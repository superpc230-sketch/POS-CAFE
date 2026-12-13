/**
 * Stock opname (Blueprint §7.5; keputusan Owner G15 & G16):
 * - Penghitung (izin `inventory.opname.count`) boleh melihat jumlah di sistem saat menghitung (bukan blind count).
 * - Saat satu barang dihitung, jumlah sistem saat itu disimpan → selisih = hitung − sistem-saat-dihitung,
 *   sehingga penjualan yang terjadi setelah barang dihitung tidak dianggap selisih.
 * - Owner / wewenang `inventory.opname.approve` menyetujui → satu mutasi OPNAME per barang yang berselisih.
 * - Hanya satu opname berjalan (COUNTING/SUBMITTED) per outlet.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  compareQty,
  costOf,
  fromScaled,
  opnameCountSchema,
  opnameDecisionSchema,
  opnameStartSchema,
  QTY_DP,
  requiredReasonSchema,
  toScaled,
  trimDecimal,
  type OpnameDetailResponse,
  type OpnameLineRow,
  type OpnameRow,
} from '@pos/shared';
import type { Deps } from '../app';
import type { DbOrTx, Tx } from '../db/client';
import { stockItems, stockOpnameLines, stockOpnames, users } from '../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { isUniqueViolation } from '../lib/pos';
import { applyMovements, canSeeCost, hasScope, lockStockItems, whoFromRequest } from '../lib/inventory';

type IdParams = { Params: { id: string } };
const SCOPE = 'inventory.opname.approve';

const diffOf = (counted: string | null, system: string | null) =>
  counted === null || system === null ? null : fromScaled(toScaled(counted, QTY_DP) - toScaled(system, QTY_DP), QTY_DP);

async function opnameRows(db: DbOrTx, outletId: string, ids?: readonly string[]): Promise<OpnameRow[]> {
  const starter = alias(users, 'starter');
  const submitter = alias(users, 'submitter');
  const decider = alias(users, 'decider');
  const rows = await db
    .select({ o: stockOpnames, startedByName: starter.displayName, submittedByName: submitter.displayName, decidedByName: decider.displayName })
    .from(stockOpnames)
    .leftJoin(starter, eq(starter.id, stockOpnames.startedBy))
    .leftJoin(submitter, eq(submitter.id, stockOpnames.submittedBy))
    .leftJoin(decider, eq(decider.id, stockOpnames.decidedBy))
    .where(and(eq(stockOpnames.outletId, outletId), ids ? inArray(stockOpnames.id, [...ids]) : undefined))
    .orderBy(desc(stockOpnames.startedAt))
    .limit(30);
  if (rows.length === 0) return [];
  const stats = await db
    .select({
      id: stockOpnameLines.opnameId,
      total: sql<number>`count(*)::int`,
      counted: sql<number>`count(${stockOpnameLines.countedQty})::int`,
      diff: sql<number>`count(*) filter (where ${stockOpnameLines.countedQty} is not null and ${stockOpnameLines.countedQty} <> ${stockOpnameLines.systemQty})::int`,
    })
    .from(stockOpnameLines)
    .where(inArray(stockOpnameLines.opnameId, rows.map((r) => r.o.id)))
    .groupBy(stockOpnameLines.opnameId);
  const byId = new Map(stats.map((s) => [s.id, s]));
  return rows.map(({ o, startedByName, submittedByName, decidedByName }) => ({
    id: o.id,
    status: o.status,
    note: o.note,
    startedByName,
    startedAt: o.startedAt.toISOString(),
    submittedByName,
    submittedAt: o.submittedAt?.toISOString() ?? null,
    decidedByName,
    decidedAt: o.decidedAt?.toISOString() ?? null,
    decisionNote: o.decisionNote,
    lineCount: byId.get(o.id)?.total ?? 0,
    countedCount: byId.get(o.id)?.counted ?? 0,
    diffCount: byId.get(o.id)?.diff ?? 0,
  }));
}

function canCount(req: FastifyRequest) {
  const a = req.auth!;
  return a.isOwner || a.permissions.has('inventory.opname.count');
}

async function lockOpname(tx: Tx, outletId: string, id: string) {
  const [o] = await tx
    .select()
    .from(stockOpnames)
    .where(and(eq(stockOpnames.id, id), eq(stockOpnames.outletId, outletId)))
    .for('update');
  if (!o) throw notFound('Stock opname tidak ditemukan.');
  return o;
}

export const opnameRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  const detail = async (req: FastifyRequest, id: string): Promise<OpnameDetailResponse> => {
    const outletId = req.auth!.outletId;
    const [opname] = await opnameRows(db, outletId, [id]);
    if (!opname) throw notFound('Stock opname tidak ditemukan.');
    const seeCost = canSeeCost(req);
    const rows = await db
      .select({ l: stockOpnameLines, s: stockItems, countedByName: users.displayName })
      .from(stockOpnameLines)
      .innerJoin(stockItems, eq(stockItems.id, stockOpnameLines.stockItemId))
      .leftJoin(users, eq(users.id, stockOpnameLines.countedBy))
      .where(eq(stockOpnameLines.opnameId, id))
      .orderBy(asc(stockItems.category), asc(stockItems.name));
    const lines: OpnameLineRow[] = rows.map(({ l, s, countedByName }) => {
      const diff = diffOf(l.countedQty, l.systemQty);
      return {
        id: l.id,
        stockItemId: s.id,
        stockItemName: s.name,
        category: s.category,
        baseUnit: s.baseUnit,
        currentQty: trimDecimal(s.qtyOnHand),
        systemQty: l.systemQty === null ? null : trimDecimal(l.systemQty),
        countedQty: l.countedQty === null ? null : trimDecimal(l.countedQty),
        diff: diff === null ? null : trimDecimal(diff),
        reason: l.reason,
        countedByName: l.countedBy ? countedByName : null,
        countedAt: l.countedAt?.toISOString() ?? null,
        ...(seeCost ? { diffValue: diff === null ? null : costOf(diff, s.avgCost) } : {}),
      };
    });
    return { opname, lines, canDecide: hasScope(req, SCOPE), canCount: canCount(req) };
  };

  app.get('/inventory/opnames', async (req): Promise<OpnameRow[]> => {
    if (!canCount(req) && !hasScope(req, SCOPE)) throw forbidden();
    return opnameRows(db, req.auth!.outletId);
  });

  app.get<IdParams>('/inventory/opnames/:id', async (req) => {
    if (!canCount(req) && !hasScope(req, SCOPE)) throw forbidden();
    return detail(req, req.params.id);
  });

  /** Mulai opname: daftar barang aktif (atau yang dipilih). */
  app.post('/inventory/opnames', { config: { permission: 'inventory.opname.count' } }, async (req, reply): Promise<OpnameDetailResponse> => {
    const input = parse(opnameStartSchema, req.body);
    const outletId = req.auth!.outletId;
    const id = newId();
    try {
      await db.transaction(async (tx) => {
        const items = await tx
          .select({ id: stockItems.id })
          .from(stockItems)
          .where(
            and(
              eq(stockItems.outletId, outletId),
              input.stockItemIds?.length ? inArray(stockItems.id, input.stockItemIds) : eq(stockItems.status, 'ACTIVE'),
              sql`${stockItems.status} <> 'INACTIVE'`,
            ),
          );
        if (items.length === 0) throw badRequest('NO_ITEMS', 'Belum ada barang aktif untuk dihitung.');
        await tx.insert(stockOpnames).values({ id, outletId, note: input.note, startedBy: req.auth!.userId });
        await tx.insert(stockOpnameLines).values(items.map((it) => ({ id: newId(), opnameId: id, stockItemId: it.id })));
        await writeAudit(tx, req, { action: 'inventory.opname.started', entityType: 'stock_opname', entityId: id, after: { items: items.length, note: input.note } });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'stock_opnames_active_uq')) throw conflict('OPNAME_RUNNING', 'Masih ada stock opname yang sedang berjalan. Selesaikan atau batalkan dulu.');
      throw err;
    }
    reply.status(201);
    return detail(req, id);
  });

  /** Simpan hitungan fisik (satuan dasar). Jumlah sistem saat itu ikut disimpan. */
  app.post<IdParams>('/inventory/opnames/:id/counts', { config: { permission: 'inventory.opname.count' } }, async (req): Promise<OpnameDetailResponse> => {
    const input = parse(opnameCountSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const o = await lockOpname(tx, outletId, req.params.id);
      if (o.status !== 'COUNTING') throw conflict('NOT_COUNTING', 'Opname ini sudah dikirim atau ditutup.');
      const lines = await tx.select().from(stockOpnameLines).where(and(eq(stockOpnameLines.opnameId, o.id), inArray(stockOpnameLines.id, input.lines.map((l) => l.lineId))));
      const byId = new Map(lines.map((l) => [l.id, l]));
      const qtys = await tx
        .select({ id: stockItems.id, qty: stockItems.qtyOnHand })
        .from(stockItems)
        .where(inArray(stockItems.id, lines.map((l) => l.stockItemId)));
      const qtyOf = new Map(qtys.map((q) => [q.id, q.qty]));
      const now = new Date();
      for (const [i, inp] of input.lines.entries()) {
        const l = byId.get(inp.lineId);
        if (!l) throw badRequest('LINE_NOT_FOUND', 'Baris opname tidak dikenal. Muat ulang halaman.', { [`lines.${i}`]: 'Tidak dikenal.' });
        if (inp.countedQty === null) {
          await tx.update(stockOpnameLines).set({ countedQty: null, systemQty: null, reason: null, countedBy: null, countedAt: null }).where(eq(stockOpnameLines.id, l.id));
        } else {
          await tx
            .update(stockOpnameLines)
            .set({ countedQty: String(inp.countedQty), systemQty: qtyOf.get(l.stockItemId)!, reason: inp.reason, countedBy: req.auth!.userId, countedAt: now })
            .where(eq(stockOpnameLines.id, l.id));
        }
      }
    });
    return detail(req, req.params.id);
  });

  app.post<IdParams>('/inventory/opnames/:id/submit', { config: { permission: 'inventory.opname.count' } }, async (req): Promise<OpnameDetailResponse> => {
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const o = await lockOpname(tx, outletId, req.params.id);
      if (o.status !== 'COUNTING') throw conflict('NOT_COUNTING', 'Opname ini sudah dikirim atau ditutup.');
      const [{ n }] = (await tx
        .select({ n: sql<number>`count(${stockOpnameLines.countedQty})::int` })
        .from(stockOpnameLines)
        .where(eq(stockOpnameLines.opnameId, o.id))) as [{ n: number }];
      if (n === 0) throw badRequest('NOTHING_COUNTED', 'Belum ada barang yang dihitung.');
      await tx.update(stockOpnames).set({ status: 'SUBMITTED', submittedBy: req.auth!.userId, submittedAt: new Date() }).where(eq(stockOpnames.id, o.id));
      await writeAudit(tx, req, { action: 'inventory.opname.submitted', entityType: 'stock_opname', entityId: o.id, after: { counted: n } });
    });
    return detail(req, req.params.id);
  });

  /** Setujui → stok disesuaikan dengan hitungan fisik (hanya barang yang dihitung & berselisih). */
  app.post<IdParams>('/inventory/opnames/:id/decision', async (req): Promise<OpnameDetailResponse> => {
    if (!hasScope(req, SCOPE)) throw forbidden('Hanya Owner atau yang diberi wewenang yang bisa menyetujui stock opname.');
    const input = parse(opnameDecisionSchema, req.body);
    const outletId = req.auth!.outletId;
    const who = whoFromRequest(req);
    await db.transaction(async (tx) => {
      const o = await lockOpname(tx, outletId, req.params.id);
      if (o.status !== 'SUBMITTED') throw conflict('NOT_SUBMITTED', 'Opname ini belum dikirim atau sudah diputuskan.');
      const lines = await tx.select().from(stockOpnameLines).where(eq(stockOpnameLines.opnameId, o.id));
      const diffs = lines
        .map((l) => ({ l, diff: diffOf(l.countedQty, l.systemQty) }))
        .filter((x): x is { l: (typeof lines)[number]; diff: string } => x.diff !== null && compareQty(x.diff, 0) !== 0);
      if (input.decision === 'APPROVE' && diffs.length) {
        const items = await lockStockItems(tx, outletId, diffs.map((d) => d.l.stockItemId));
        await applyMovements(
          tx,
          who,
          diffs.map(({ l, diff }) => ({
            kind: 'OPNAME' as const,
            stockItemId: l.stockItemId,
            refType: 'opname_line',
            refId: l.id,
            qtyDelta: diff,
            reason: l.reason ?? 'Selisih stock opname',
          })),
          items,
        );
      }
      await tx
        .update(stockOpnames)
        .set({ status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', decidedBy: req.auth!.userId, decidedAt: who.at, decisionNote: input.note })
        .where(eq(stockOpnames.id, o.id));
      await writeAudit(tx, req, {
        action: input.decision === 'APPROVE' ? 'inventory.opname.approved' : 'inventory.opname.rejected',
        entityType: 'stock_opname',
        entityId: o.id,
        after: { differences: diffs.map((d) => ({ stockItemId: d.l.stockItemId, diff: d.diff, reason: d.l.reason })) },
        reason: input.note,
      });
    });
    return detail(req, req.params.id);
  });

  app.post<IdParams>('/inventory/opnames/:id/cancel', async (req): Promise<OpnameDetailResponse> => {
    if (!canCount(req) && !hasScope(req, SCOPE)) throw forbidden();
    const { reason } = parse(requiredReasonSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const o = await lockOpname(tx, outletId, req.params.id);
      if (o.status !== 'COUNTING' && o.status !== 'SUBMITTED') throw conflict('NOT_CANCELLABLE', 'Opname ini sudah ditutup.');
      await tx.update(stockOpnames).set({ status: 'CANCELLED', decisionNote: reason, decidedBy: req.auth!.userId, decidedAt: new Date() }).where(eq(stockOpnames.id, o.id));
      await writeAudit(tx, req, { action: 'inventory.opname.cancelled', entityType: 'stock_opname', entityId: o.id, before: { status: o.status }, reason });
    });
    return detail(req, req.params.id);
  });
};
