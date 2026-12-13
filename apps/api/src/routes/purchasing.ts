/**
 * Shopping List & pengajuan pembelian (Blueprint §8; keputusan Owner G16):
 * - Daftar belanja terisi otomatis saat stok ≤ minimum, atau ditambah manual oleh karyawan.
 * - Karyawan mengajukan pembelian dari daftar belanja → Owner / wewenang `purchase.approve` setujui/tolak.
 *   Tidak ada batas anggaran.
 * - Setelah dibeli, barang dicatat di "Barang datang" dengan tautan ke pengajuan (stok bertambah di sana).
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  purchaseDecisionSchema,
  purchaseRequestCreateSchema,
  requiredReasonSchema,
  shoppingAddSchema,
  trimDecimal,
  type PurchaseRequestRow,
  type PurchasingResponse,
  type ShoppingItemRow,
} from '@pos/shared';
import type { Deps } from '../app';
import type { DbOrTx, Tx } from '../db/client';
import { goodsReceipts, purchaseRequestLines, purchaseRequests, shoppingListItems, stockItems, users } from '../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { isUniqueViolation, outletTimezone } from '../lib/pos';
import { hasScope } from '../lib/inventory';

type IdParams = { Params: { id: string } };
const SCOPE = 'purchase.approve';

async function nextRequestNo(tx: Tx, outletId: string): Promise<string> {
  const tz = await outletTimezone(tx, outletId);
  const rows = await tx.execute<{ day: string; last_no: number }>(sql`
    insert into doc_counters (outlet_id, kind, day, last_no)
    values (${outletId}, 'PB', (now() at time zone ${tz})::date, 1)
    on conflict (outlet_id, kind, day) do update set last_no = doc_counters.last_no + 1
    returning to_char(day, 'YYMMDD') as day, last_no`);
  const r = rows[0]!;
  return `PB-${r.day}-${String(r.last_no).padStart(2, '0')}`;
}

async function shoppingRows(db: DbOrTx, outletId: string): Promise<ShoppingItemRow[]> {
  const rows = await db
    .select({ s: shoppingListItems, addedByName: users.displayName, qtyOnHand: stockItems.qtyOnHand, minStock: stockItems.minStock, baseUnit: stockItems.baseUnit })
    .from(shoppingListItems)
    .leftJoin(users, eq(users.id, shoppingListItems.addedBy))
    .leftJoin(stockItems, eq(stockItems.id, shoppingListItems.stockItemId))
    .where(and(eq(shoppingListItems.outletId, outletId), inArray(shoppingListItems.status, ['OPEN', 'REQUESTED'])))
    .orderBy(asc(shoppingListItems.status), asc(shoppingListItems.addedAt));
  return rows.map(({ s, addedByName, qtyOnHand, minStock, baseUnit }) => ({
    id: s.id,
    stockItemId: s.stockItemId,
    name: s.name,
    qty: s.qty === null ? null : trimDecimal(s.qty),
    unit: s.unit,
    note: s.note,
    source: s.source,
    status: s.status,
    addedByName: s.addedBy ? addedByName : null,
    addedAt: s.addedAt.toISOString(),
    qtyOnHand: qtyOnHand === null ? null : trimDecimal(qtyOnHand),
    minStock: minStock === null ? null : trimDecimal(minStock),
    baseUnit,
    purchaseRequestId: s.purchaseRequestId,
  }));
}

async function requestRows(db: DbOrTx, outletId: string, ids?: readonly string[]): Promise<PurchaseRequestRow[]> {
  const requester = alias(users, 'requester');
  const decider = alias(users, 'decider');
  const base = db
    .select({ r: purchaseRequests, requestedByName: requester.displayName, decidedByName: decider.displayName })
    .from(purchaseRequests)
    .leftJoin(requester, eq(requester.id, purchaseRequests.requestedBy))
    .leftJoin(decider, eq(decider.id, purchaseRequests.decidedBy));
  const rows = ids
    ? await base.where(and(eq(purchaseRequests.outletId, outletId), inArray(purchaseRequests.id, [...ids])))
    : await base
        .where(eq(purchaseRequests.outletId, outletId))
        .orderBy(
          sql`case ${purchaseRequests.status} when 'PENDING' then 0 when 'APPROVED' then 1 else 2 end`,
          desc(purchaseRequests.requestedAt),
        )
        .limit(60);
  if (rows.length === 0) return [];
  const rIds = rows.map((r) => r.r.id);
  const lines = await db.select().from(purchaseRequestLines).where(inArray(purchaseRequestLines.purchaseRequestId, rIds)).orderBy(asc(purchaseRequestLines.lineNo));
  const receipts = await db.select({ id: goodsReceipts.id, pr: goodsReceipts.purchaseRequestId }).from(goodsReceipts).where(inArray(goodsReceipts.purchaseRequestId, rIds));
  return rows.map(({ r, requestedByName, decidedByName }) => ({
    id: r.id,
    requestNo: r.requestNo,
    status: r.status,
    note: r.note,
    requestedById: r.requestedBy,
    requestedByName,
    requestedAt: r.requestedAt.toISOString(),
    decidedByName,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionNote: r.decisionNote,
    lines: lines
      .filter((l) => l.purchaseRequestId === r.id)
      .map((l) => ({ id: l.id, stockItemId: l.stockItemId, name: l.name, qty: l.qty === null ? null : trimDecimal(l.qty), unit: l.unit })),
    receiptIds: receipts.filter((x) => x.pr === r.id).map((x) => x.id),
  }));
}

function requireViewer(req: FastifyRequest) {
  const a = req.auth!;
  if (!a.isOwner && !a.permissions.has('purchase.request') && !a.permissions.has('inventory.receive') && !hasScope(req, SCOPE)) throw forbidden();
}

export const purchasingRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  const one = async (outletId: string, id: string) => {
    const [row] = await requestRows(db, outletId, [id]);
    if (!row) throw notFound('Pengajuan pembelian tidak ditemukan.');
    return row;
  };

  app.get('/purchasing', async (req): Promise<PurchasingResponse> => {
    requireViewer(req);
    const outletId = req.auth!.outletId;
    const [shopping, requests] = await Promise.all([shoppingRows(db, outletId), requestRows(db, outletId)]);
    return { shopping, requests, canDecide: hasScope(req, SCOPE) };
  });

  app.post('/purchasing/shopping', { config: { permission: 'purchase.request' } }, async (req, reply): Promise<ShoppingItemRow[]> => {
    const input = parse(shoppingAddSchema, req.body);
    const outletId = req.auth!.outletId;
    try {
      await db.transaction(async (tx) => {
        let name = input.name;
        let unit = input.unit;
        if (input.stockItemId) {
          const [it] = await tx.select().from(stockItems).where(and(eq(stockItems.id, input.stockItemId), eq(stockItems.outletId, outletId)));
          if (!it) throw badRequest('ITEM_NOT_FOUND', 'Barang tidak ditemukan.', { stockItemId: 'Tidak ditemukan.' });
          name = it.name;
          unit = unit ?? it.baseUnit;
        }
        const id = newId();
        await tx.insert(shoppingListItems).values({
          id,
          outletId,
          stockItemId: input.stockItemId,
          name: name!,
          qty: input.qty === null ? null : String(input.qty),
          unit,
          note: input.note,
          source: 'MANUAL',
          addedBy: req.auth!.userId,
        });
        await writeAudit(tx, req, { action: 'purchase.shopping.added', entityType: 'shopping_list_item', entityId: id, after: { name, qty: input.qty, unit, note: input.note } });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'shopping_list_items_open_uq')) throw conflict('ALREADY_ON_LIST', 'Barang ini sudah ada di daftar belanja.');
      throw err;
    }
    reply.status(201);
    return shoppingRows(db, outletId);
  });

  app.post<IdParams>('/purchasing/shopping/:id/cancel', { config: { permission: 'purchase.request' } }, async (req): Promise<ShoppingItemRow[]> => {
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const [s] = await tx
        .select()
        .from(shoppingListItems)
        .where(and(eq(shoppingListItems.id, req.params.id), eq(shoppingListItems.outletId, outletId)))
        .for('update');
      if (!s) throw notFound('Barang tidak ada di daftar belanja.');
      if (s.status !== 'OPEN') throw conflict('NOT_OPEN', 'Barang ini sudah diajukan atau sudah selesai.');
      await tx.update(shoppingListItems).set({ status: 'CANCELLED', closedAt: new Date(), closedBy: req.auth!.userId }).where(eq(shoppingListItems.id, s.id));
      await writeAudit(tx, req, { action: 'purchase.shopping.removed', entityType: 'shopping_list_item', entityId: s.id, before: { name: s.name, source: s.source } });
    });
    return shoppingRows(db, outletId);
  });

  /** Ajukan pembelian dari barang-barang di daftar belanja. */
  app.post('/purchasing/requests', { config: { permission: 'purchase.request' } }, async (req, reply): Promise<PurchaseRequestRow> => {
    const input = parse(purchaseRequestCreateSchema, req.body);
    const outletId = req.auth!.outletId;
    const ids = input.items.map((i) => i.shoppingItemId);
    if (new Set(ids).size !== ids.length) throw badRequest('VALIDATION_ERROR', 'Barang yang sama dipilih dua kali.');
    const id = newId();
    await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(shoppingListItems)
        .where(and(eq(shoppingListItems.outletId, outletId), inArray(shoppingListItems.id, ids)))
        .orderBy(asc(shoppingListItems.id))
        .for('update');
      const byId = new Map(rows.map((r) => [r.id, r]));
      input.items.forEach((it, i) => {
        const s = byId.get(it.shoppingItemId);
        if (!s || s.status !== 'OPEN') throw conflict('NOT_OPEN', `Barang ke-${i + 1} sudah diajukan atau dihapus dari daftar. Muat ulang halaman.`);
      });
      const requestNo = await nextRequestNo(tx, outletId);
      await tx.insert(purchaseRequests).values({ id, outletId, requestNo, note: input.note, requestedBy: req.auth!.userId });
      const lines = input.items.map((it, i) => {
        const s = byId.get(it.shoppingItemId)!;
        const qty = it.qty !== null ? String(it.qty) : s.qty;
        return { id: newId(), purchaseRequestId: id, lineNo: i + 1, shoppingItemId: s.id, stockItemId: s.stockItemId, name: s.name, qty, unit: it.unit ?? s.unit };
      });
      await tx.insert(purchaseRequestLines).values(lines);
      for (const it of input.items) {
        const qty = it.qty !== null ? String(it.qty) : undefined;
        await tx
          .update(shoppingListItems)
          .set({ status: 'REQUESTED', purchaseRequestId: id, ...(qty ? { qty } : {}), ...(it.unit ? { unit: it.unit } : {}) })
          .where(eq(shoppingListItems.id, it.shoppingItemId));
      }
      await writeAudit(tx, req, {
        action: 'purchase.requested',
        entityType: 'purchase_request',
        entityId: id,
        after: { requestNo, note: input.note, lines: lines.map((l) => ({ name: l.name, qty: l.qty, unit: l.unit })) },
      });
    });
    reply.status(201);
    return one(outletId, id);
  });

  /** Owner / wewenang: setujui atau tolak. Ditolak → barang kembali ke daftar belanja. */
  app.post<IdParams>('/purchasing/requests/:id/decision', async (req): Promise<PurchaseRequestRow> => {
    if (!hasScope(req, SCOPE)) throw forbidden('Hanya Owner atau yang diberi wewenang yang bisa menyetujui pembelian.');
    const input = parse(purchaseDecisionSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const [r] = await tx
        .select()
        .from(purchaseRequests)
        .where(and(eq(purchaseRequests.id, req.params.id), eq(purchaseRequests.outletId, outletId)))
        .for('update');
      if (!r) throw notFound('Pengajuan pembelian tidak ditemukan.');
      if (r.status !== 'PENDING') throw conflict('ALREADY_DECIDED', 'Pengajuan ini sudah diputuskan sebelumnya.');
      const now = new Date();
      await tx
        .update(purchaseRequests)
        .set({ status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', decidedBy: req.auth!.userId, decidedAt: now, decisionNote: input.note })
        .where(eq(purchaseRequests.id, r.id));
      if (input.decision === 'REJECT') {
        await tx
          .update(shoppingListItems)
          .set({ status: 'OPEN', purchaseRequestId: null })
          .where(and(eq(shoppingListItems.purchaseRequestId, r.id), eq(shoppingListItems.status, 'REQUESTED')));
      }
      await writeAudit(tx, req, {
        action: input.decision === 'APPROVE' ? 'purchase.approved' : 'purchase.rejected',
        entityType: 'purchase_request',
        entityId: r.id,
        before: { status: r.status },
        after: { requestNo: r.requestNo, status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED' },
        reason: input.note,
      });
    });
    return one(outletId, req.params.id);
  });

  /** Batalkan pengajuan (pengaju, Owner, atau wewenang). Barang kembali ke daftar belanja. */
  app.post<IdParams>('/purchasing/requests/:id/cancel', async (req): Promise<PurchaseRequestRow> => {
    const { reason } = parse(requiredReasonSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const [r] = await tx
        .select()
        .from(purchaseRequests)
        .where(and(eq(purchaseRequests.id, req.params.id), eq(purchaseRequests.outletId, outletId)))
        .for('update');
      if (!r) throw notFound('Pengajuan pembelian tidak ditemukan.');
      if (r.requestedBy !== req.auth!.userId && !hasScope(req, SCOPE)) throw forbidden('Hanya pengaju atau Owner yang bisa membatalkan.');
      if (r.status !== 'PENDING' && r.status !== 'APPROVED') throw conflict('NOT_CANCELLABLE', 'Pengajuan ini sudah selesai atau ditutup.');
      await tx.update(purchaseRequests).set({ status: 'CANCELLED', closedBy: req.auth!.userId, closedAt: new Date() }).where(eq(purchaseRequests.id, r.id));
      await tx
        .update(shoppingListItems)
        .set({ status: 'OPEN', purchaseRequestId: null })
        .where(and(eq(shoppingListItems.purchaseRequestId, r.id), eq(shoppingListItems.status, 'REQUESTED')));
      await writeAudit(tx, req, { action: 'purchase.cancelled', entityType: 'purchase_request', entityId: r.id, before: { status: r.status }, after: { requestNo: r.requestNo, status: 'CANCELLED' }, reason });
    });
    return one(outletId, req.params.id);
  });

};
