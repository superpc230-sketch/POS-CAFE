/**
 * Operasional POS (Blueprint §4): sesi meja/takeaway, pesanan, antrean, pembatalan,
 * diskon, pembayaran, dan cetak struk.
 *
 * Prinsip:
 * - ID sesi/pesanan/pembayaran dibuat di tablet → kirim ulang tidak membuat data ganda.
 * - Setiap perubahan uang mengunci baris sesi (SELECT … FOR UPDATE) dan menghitung ulang total.
 * - Transaksi yang sudah lunas/dibatalkan tidak bisa diubah (G11), dijaga juga oleh trigger database.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, eq, inArray, max, sql } from 'drizzle-orm';
import {
  cancelReasonLabel,
  discountCreateSchema,
  formatRupiah,
  itemCancelSchema,
  itemCheckSchema,
  moveTableSchema,
  orderBatchSchema,
  paymentCreateSchema,
  paymentMethodLabel,
  paymentSummary,
  paymentVerifySchema,
  percentToBasisPoints,
  receiptPrintSchema,
  requiredReasonSchema,
  sessionOpenSchema,
  sessionUpdateSchema,
  type PosBoardResponse,
  type QueueItem,
  type SessionDetail,
} from '@pos/shared';
import type { Deps } from '../app';
import type { Tx } from '../db/client';
import {
  billDiscounts,
  diningTables,
  floors,
  itemCancellations,
  menuCategories,
  menuItems,
  orderBatches,
  orderItemChecks,
  orderItems,
  payments,
  receiptPrints,
  tableSessionMoves,
  tableSessions,
} from '../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { readSettings } from '../lib/settings';
import {
  isUniqueViolation,
  lockSession,
  nextBillNo,
  outletTimezone,
  placeLabel,
  refreshTotals,
  requireOpen,
  sessionDetail,
  sessionTotals,
  trySettle,
  userNames,
  type SessionRow,
} from '../lib/pos';
import { loadFloors, POS_ANY } from './pos-master';

type IdParams = { Params: { id: string } };
const VIEW_BILL = ['pos.order.manage', 'pos.payment.take', 'pos.history.view', 'pos.reports.view'] as const;

/** Cari sesi dari item pesanan, kunci sesinya, lalu kunci itemnya. */
async function lockItem(tx: Tx, itemId: string, outletId: string) {
  const [ref] = await tx
    .select({ sessionId: orderItems.sessionId })
    .from(orderItems)
    .where(and(eq(orderItems.id, itemId), eq(orderItems.outletId, outletId)));
  if (!ref) throw notFound('Item pesanan tidak ditemukan.');
  const session = await lockSession(tx, ref.sessionId, outletId);
  const [item] = await tx.select().from(orderItems).where(eq(orderItems.id, itemId)).for('update');
  return { session, item: item! };
}

async function lockPayment(tx: Tx, paymentId: string, outletId: string) {
  const [ref] = await tx
    .select({ sessionId: payments.sessionId })
    .from(payments)
    .where(and(eq(payments.id, paymentId), eq(payments.outletId, outletId)));
  if (!ref) throw notFound('Pembayaran tidak ditemukan.');
  const session = await lockSession(tx, ref.sessionId, outletId);
  const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update');
  return { session, payment: payment! };
}

async function lockActiveTable(tx: Tx, tableId: string, outletId: string) {
  const [t] = await tx
    .select({ id: diningTables.id, code: diningTables.code, isActive: diningTables.isActive, floorActive: floors.isActive })
    .from(diningTables)
    .innerJoin(floors, eq(floors.id, diningTables.floorId))
    .where(and(eq(diningTables.id, tableId), eq(diningTables.outletId, outletId)))
    .for('update', { of: diningTables });
  if (!t || !t.isActive || !t.floorActive) throw badRequest('VALIDATION_ERROR', 'Meja tidak ditemukan atau nonaktif.', { tableId: 'Meja tidak ditemukan.' });
  return t;
}

async function tableOccupied(tx: Tx, tableId: string): Promise<SessionRow | undefined> {
  const [s] = await tx.select().from(tableSessions).where(and(eq(tableSessions.tableId, tableId), eq(tableSessions.status, 'OPEN')));
  return s;
}

function canSee(req: FastifyRequest, codes: readonly string[]) {
  return req.auth!.isOwner || codes.some((c) => req.auth!.permissions.has(c));
}

export const posOrderRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  const detail = (req: FastifyRequest, id: string) => sessionDetail(db, id, req.auth!.outletId);

  // ---------------- Papan POS: meja + takeaway + antrean ----------------

  app.get('/pos/board', { config: { anyPermission: POS_ANY } }, async (req): Promise<PosBoardResponse> => {
    const outletId = req.auth!.outletId;
    const floorRows = await loadFloors(db, outletId, false);
    const takeawayRows = await db
      .select({
        id: tableSessions.id,
        billNo: tableSessions.billNo,
        customerName: tableSessions.customerName,
        guestCount: tableSessions.guestCount,
        openedAt: tableSessions.openedAt,
        total: tableSessions.total,
        itemCount: sql<number>`(select coalesce(sum(qty - cancelled_qty), 0)::int from order_items where session_id = ${tableSessions.id})`,
        pendingQris: sql<number>`(select count(*)::int from payments where session_id = ${tableSessions.id} and status = 'PENDING_VERIFICATION')`,
      })
      .from(tableSessions)
      .where(and(eq(tableSessions.outletId, outletId), eq(tableSessions.status, 'OPEN'), eq(tableSessions.kind, 'TAKEAWAY')))
      .orderBy(asc(tableSessions.openedAt));

    // Antrean: item dari sesi terbuka, ditambah sesi lunas yang masih punya item belum selesai
    // (mis. takeaway bayar di depan). Item selesai tetap di posisinya sampai sesi ditutup (§4.2).
    const q = await db
      .select({
        id: orderItems.id,
        sessionId: orderItems.sessionId,
        billNo: tableSessions.billNo,
        kind: tableSessions.kind,
        customerName: tableSessions.customerName,
        tableCode: diningTables.code,
        name: orderItems.nameSnapshot,
        qty: orderItems.qty,
        cancelledQty: orderItems.cancelledQty,
        note: orderItems.note,
        station: orderItems.station,
        batchNo: orderBatches.batchNo,
        sentAt: orderBatches.sentAt,
        isDone: orderItems.isDone,
        doneAt: orderItems.doneAt,
        doneBy: orderItems.doneBy,
        sessionStatus: tableSessions.status,
      })
      .from(orderItems)
      .innerJoin(tableSessions, eq(tableSessions.id, orderItems.sessionId))
      .innerJoin(orderBatches, eq(orderBatches.id, orderItems.batchId))
      .leftJoin(diningTables, eq(diningTables.id, tableSessions.tableId))
      .where(
        and(
          eq(tableSessions.outletId, outletId),
          sql`(${tableSessions.status} = 'OPEN' or (${tableSessions.status} = 'PAID' and exists (
            select 1 from order_items x where x.session_id = ${tableSessions.id} and not x.is_done and x.cancelled_qty < x.qty)))`,
        ),
      )
      .orderBy(asc(orderBatches.sentAt), asc(orderBatches.id), asc(orderItems.lineNo));
    const names = await userNames(db, q.map((r) => r.doneBy));
    const queue: QueueItem[] = q.map((r) => ({
      id: r.id,
      sessionId: r.sessionId,
      billNo: r.billNo,
      place: placeLabel(r.kind, r.tableCode, r.customerName),
      name: r.name,
      qty: r.qty,
      cancelledQty: r.cancelledQty,
      note: r.note,
      station: r.station,
      batchNo: r.batchNo,
      sentAt: r.sentAt.toISOString(),
      isDone: r.isDone,
      doneAt: r.doneAt?.toISOString() ?? null,
      doneByName: r.doneBy ? (names.get(r.doneBy) ?? null) : null,
      sessionStatus: r.sessionStatus,
    }));

    return {
      floors: floorRows,
      takeaways: takeawayRows.map((t) => ({
        id: t.id,
        billNo: t.billNo,
        kind: 'TAKEAWAY',
        tableId: null,
        tableCode: null,
        customerName: t.customerName,
        guestCount: t.guestCount,
        openedAt: t.openedAt.toISOString(),
        total: t.total,
        itemCount: t.itemCount,
        pendingQris: t.pendingQris,
      })),
      queue,
      serverTime: new Date().toISOString(),
    };
  });

  // ---------------- Sesi / tagihan ----------------

  app.get<IdParams>('/pos/sessions/:id', { config: { anyPermission: VIEW_BILL } }, async (req): Promise<SessionDetail> => detail(req, req.params.id));

  app.post('/pos/sessions', { config: { permission: 'pos.order.manage' } }, async (req, reply): Promise<SessionDetail> => {
    const input = parse(sessionOpenSchema, req.body);
    const outletId = req.auth!.outletId;

    const [existing] = await db.select({ id: tableSessions.id, outletId: tableSessions.outletId }).from(tableSessions).where(eq(tableSessions.id, input.id));
    if (existing) {
      if (existing.outletId !== outletId) throw conflict('ID_CONFLICT', 'ID tagihan bentrok. Muat ulang halaman.');
      return detail(req, existing.id); // kiriman ulang
    }

    try {
      await db.transaction(async (tx) => {
        let tableCode: string | null = null;
        if (input.tableId) {
          const t = await lockActiveTable(tx, input.tableId, outletId);
          tableCode = t.code;
          const open = await tableOccupied(tx, t.id);
          if (open) throw conflict('TABLE_OCCUPIED', `Meja ${t.code} sudah terisi (tagihan ${open.billNo}). Pesanan tambahan masuk ke tagihan itu.`);
        }
        const settings = await readSettings(tx, outletId);
        const tz = await outletTimezone(tx, outletId);
        const billNo = await nextBillNo(tx, outletId, tz);
        const row = {
          id: input.id,
          outletId,
          billNo,
          kind: input.kind,
          tableId: input.tableId ?? null,
          customerName: input.customerName,
          guestCount: input.guestCount ?? null,
          openedBy: req.auth!.userId,
          taxEnabled: settings.tax.enabled,
          taxName: settings.tax.name,
          taxBasisPoints: Math.round(settings.tax.ratePercent * 100),
          taxBase: settings.tax.base,
          deviceId: req.device?.id ?? null,
        };
        await tx.insert(tableSessions).values(row);
        // Meja dipakai tamu baru → tanda "perlu dibersihkan" dari tamu sebelumnya tidak berlaku lagi.
        if (input.tableId) await tx.update(diningTables).set({ needsCleaning: false }).where(eq(diningTables.id, input.tableId));
        await writeAudit(tx, req, {
          action: 'pos.session.opened',
          entityType: 'table_session',
          entityId: input.id,
          after: { billNo, kind: input.kind, table: tableCode, customerName: input.customerName, guestCount: input.guestCount ?? null, tax: { enabled: row.taxEnabled, basisPoints: row.taxBasisPoints, base: row.taxBase } },
        });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'table_sessions_one_open_per_table_uq')) throw conflict('TABLE_OCCUPIED', 'Meja ini baru saja dibuka di perangkat lain. Muat ulang.');
      if (isUniqueViolation(err, 'table_sessions_pkey')) return detail(req, input.id);
      throw err;
    }
    reply.status(201);
    return detail(req, input.id);
  });

  app.patch<IdParams>('/pos/sessions/:id', { config: { permission: 'pos.order.manage' } }, async (req): Promise<SessionDetail> => {
    const input = parse(sessionUpdateSchema, req.body);
    await db.transaction(async (tx) => {
      const s = await lockSession(tx, req.params.id, req.auth!.outletId);
      requireOpen(s);
      const patch: Partial<SessionRow> = {};
      if (input.customerName !== undefined) patch.customerName = input.customerName;
      if (input.guestCount !== undefined) patch.guestCount = input.guestCount;
      await tx.update(tableSessions).set({ ...patch, updatedAt: new Date() }).where(eq(tableSessions.id, s.id));
      await writeAudit(tx, req, {
        action: 'pos.session.updated',
        entityType: 'table_session',
        entityId: s.id,
        before: { customerName: s.customerName, guestCount: s.guestCount },
        after: patch,
      });
    });
    return detail(req, req.params.id);
  });

  /** Kirim pesanan (Pesanan 1, 2, …). Pesanan tambahan masuk ke tagihan yang sama (§4.1). */
  app.post<IdParams>('/pos/sessions/:id/batches', { config: { permission: 'pos.order.manage' } }, async (req, reply): Promise<SessionDetail> => {
    const input = parse(orderBatchSchema, req.body);
    const outletId = req.auth!.outletId;
    let created = false;
    await db.transaction(async (tx) => {
      const s = await lockSession(tx, req.params.id, outletId);
      const [dup] = await tx.select({ sessionId: orderBatches.sessionId }).from(orderBatches).where(eq(orderBatches.id, input.id));
      if (dup) {
        if (dup.sessionId !== s.id) throw conflict('ID_CONFLICT', 'ID pesanan bentrok. Muat ulang halaman.');
        return; // kiriman ulang
      }
      requireOpen(s);

      const ids = [...new Set(input.items.map((i) => i.menuItemId))];
      const menu = await tx
        .select({ id: menuItems.id, name: menuItems.name, price: menuItems.price, station: menuItems.station, isActive: menuItems.isActive, catActive: menuCategories.isActive })
        .from(menuItems)
        .innerJoin(menuCategories, eq(menuCategories.id, menuItems.categoryId))
        .where(and(eq(menuItems.outletId, outletId), inArray(menuItems.id, ids)));
      const byId = new Map(menu.map((m) => [m.id, m]));
      for (const [idx, it] of input.items.entries()) {
        const m = byId.get(it.menuItemId);
        if (!m || !m.isActive || !m.catActive) {
          throw badRequest('MENU_UNAVAILABLE', `Menu "${m?.name ?? 'tidak dikenal'}" sudah tidak tersedia. Muat ulang daftar menu.`, { [`items.${idx}`]: 'Tidak tersedia.' });
        }
      }

      const [{ last }] = (await tx.select({ last: max(orderBatches.batchNo) }).from(orderBatches).where(eq(orderBatches.sessionId, s.id))) as [{ last: number | null }];
      const batchNo = (last ?? 0) + 1;
      await tx.insert(orderBatches).values({ id: input.id, sessionId: s.id, batchNo, sentBy: req.auth!.userId });
      const rows = input.items.map((it, i) => {
        const m = byId.get(it.menuItemId)!;
        return {
          id: newId(),
          outletId,
          sessionId: s.id,
          batchId: input.id,
          lineNo: i + 1,
          menuItemId: m.id,
          nameSnapshot: m.name,
          unitPriceSnapshot: m.price,
          qty: it.qty,
          station: m.station,
          note: it.note,
        };
      });
      await tx.insert(orderItems).values(rows);
      const totals = await refreshTotals(tx, s);
      await writeAudit(tx, req, {
        action: 'pos.order.sent',
        entityType: 'table_session',
        entityId: s.id,
        after: {
          billNo: s.billNo,
          batchNo,
          items: rows.map((r) => ({ name: r.nameSnapshot, qty: r.qty, unitPrice: r.unitPriceSnapshot, station: r.station, note: r.note })),
          total: totals.total,
        },
      });
      created = true;
    });
    if (created) reply.status(201);
    return detail(req, req.params.id);
  });

  /** Pindah meja: sesi, tagihan, dan riwayat ikut pindah (§4.1). */
  app.post<IdParams>('/pos/sessions/:id/move', { config: { permission: 'pos.order.manage' } }, async (req): Promise<SessionDetail> => {
    const input = parse(moveTableSchema, req.body);
    const outletId = req.auth!.outletId;
    try {
      await db.transaction(async (tx) => {
        const s = await lockSession(tx, req.params.id, outletId);
        requireOpen(s);
        if (s.kind !== 'DINE_IN' || !s.tableId) throw badRequest('NOT_DINE_IN', 'Takeaway tidak memakai meja.');
        if (s.tableId === input.toTableId) throw badRequest('SAME_TABLE', 'Pilih meja yang berbeda.', { toTableId: 'Meja sama.' });
        const to = await lockActiveTable(tx, input.toTableId, outletId);
        const open = await tableOccupied(tx, to.id);
        if (open) throw conflict('TABLE_OCCUPIED', `Meja ${to.code} sedang terisi.`);
        const [from] = await tx.select({ code: diningTables.code }).from(diningTables).where(eq(diningTables.id, s.tableId));
        await tx.update(tableSessions).set({ tableId: to.id, updatedAt: new Date() }).where(eq(tableSessions.id, s.id));
        await tx.update(diningTables).set({ needsCleaning: false }).where(eq(diningTables.id, to.id));
        await tx.insert(tableSessionMoves).values({ id: newId(), sessionId: s.id, fromTableId: s.tableId, toTableId: to.id, movedBy: req.auth!.userId });
        await writeAudit(tx, req, {
          action: 'pos.session.moved',
          entityType: 'table_session',
          entityId: s.id,
          before: { table: from?.code ?? null },
          after: { billNo: s.billNo, table: to.code },
        });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'table_sessions_one_open_per_table_uq')) throw conflict('TABLE_OCCUPIED', 'Meja tujuan baru saja terisi.');
      throw err;
    }
    return detail(req, req.params.id);
  });

  /** Tutup sesi tanpa transaksi: hanya bila tidak ada item aktif dan tidak ada pembayaran. */
  app.post<IdParams>('/pos/sessions/:id/cancel', { config: { permission: 'pos.order.manage' } }, async (req): Promise<SessionDetail> => {
    const { reason } = parse(requiredReasonSchema, req.body);
    await db.transaction(async (tx) => {
      const s = await lockSession(tx, req.params.id, req.auth!.outletId);
      requireOpen(s);
      const t = await sessionTotals(tx, s);
      if (t.lines.some((l) => l.activeQty > 0)) throw conflict('HAS_ACTIVE_ITEMS', 'Masih ada item aktif. Batalkan item satu per satu dengan alasan, atau selesaikan pembayaran.');
      const pays = await tx.select({ status: payments.status }).from(payments).where(eq(payments.sessionId, s.id));
      if (pays.some((p) => p.status !== 'CANCELLED')) throw conflict('HAS_PAYMENTS', 'Masih ada pembayaran tercatat. Batalkan pembayarannya dulu.');
      await tx
        .update(tableSessions)
        .set({ status: 'CANCELLED', cancelReason: reason, closedAt: new Date(), closedBy: req.auth!.userId, updatedAt: new Date() })
        .where(eq(tableSessions.id, s.id));
      await writeAudit(tx, req, { action: 'pos.session.cancelled', entityType: 'table_session', entityId: s.id, reason, after: { billNo: s.billNo, cancelledValue: t.cancelledValue } });
    });
    return detail(req, req.params.id);
  });

  /** Untuk tagihan Rp0 (mis. diskon 100%): tutup tanpa pembayaran. */
  app.post<IdParams>('/pos/sessions/:id/settle', { config: { permission: 'pos.payment.take' } }, async (req): Promise<SessionDetail> => {
    await db.transaction(async (tx) => {
      const s = await lockSession(tx, req.params.id, req.auth!.outletId);
      requireOpen(s);
      const t = await refreshTotals(tx, s);
      if (t.total !== 0) throw conflict('NOT_ZERO', `Tagihan masih Rp${formatRupiah(t.total)}. Catat pembayarannya.`);
      const settled = await trySettle(tx, req, s, { allowZero: true });
      if (!settled) throw conflict('NOTHING_TO_SETTLE', 'Tidak ada item aktif. Gunakan "Tutup tanpa transaksi".');
    });
    return detail(req, req.params.id);
  });

  // ---------------- Item: centang antrean & pembatalan ----------------

  /** Centang/uncheck antrean. Boleh juga setelah lunas (status dapur/bar, bukan uang). */
  app.post<IdParams>('/pos/items/:id/check', { config: { permission: 'pos.queue.check' } }, async (req) => {
    const input = parse(itemCheckSchema, req.body);
    await db.transaction(async (tx) => {
      const [ref] = await tx
        .select({ sessionId: orderItems.sessionId })
        .from(orderItems)
        .where(and(eq(orderItems.id, req.params.id), eq(orderItems.outletId, req.auth!.outletId)));
      if (!ref) throw notFound('Item pesanan tidak ditemukan.');
      const [s] = await tx.select({ status: tableSessions.status, billNo: tableSessions.billNo }).from(tableSessions).where(eq(tableSessions.id, ref.sessionId));
      if (s!.status === 'CANCELLED') throw conflict('SESSION_CLOSED', 'Tagihan ini sudah dibatalkan.');
      const [item] = await tx.select().from(orderItems).where(eq(orderItems.id, req.params.id)).for('update');
      if (item!.cancelledQty >= item!.qty) throw conflict('ITEM_CANCELLED', 'Item ini sudah dibatalkan.');
      if (item!.isDone === input.checked) return; // tidak ada perubahan
      const now = new Date();
      await tx
        .update(orderItems)
        .set(input.checked ? { isDone: true, doneAt: now, doneBy: req.auth!.userId } : { isDone: false, doneAt: null, doneBy: null })
        .where(eq(orderItems.id, item!.id));
      await tx.insert(orderItemChecks).values({ id: newId(), orderItemId: item!.id, checked: input.checked, actorUserId: req.auth!.userId, at: now });
      await writeAudit(tx, req, {
        action: input.checked ? 'pos.queue.checked' : 'pos.queue.unchecked',
        entityType: 'order_item',
        entityId: item!.id,
        after: { billNo: s!.billNo, item: item!.nameSnapshot, qty: item!.qty },
      });
    });
    return { ok: true };
  });

  /** Batalkan item tanpa approval (§4.3). Item tidak dihapus; jumlah batal tercatat beserta alasan. */
  app.post<IdParams>('/pos/items/:id/cancel', { config: { permission: 'pos.item.cancel' } }, async (req): Promise<SessionDetail & { warning: string | null }> => {
    const input = parse(itemCancelSchema, req.body);
    let warning: string | null = null;
    let sessionId = '';
    await db.transaction(async (tx) => {
      const { session, item } = await lockItem(tx, req.params.id, req.auth!.outletId);
      sessionId = session.id;
      requireOpen(session);
      const remaining = item.qty - item.cancelledQty;
      if (remaining <= 0) throw conflict('ITEM_CANCELLED', 'Item ini sudah dibatalkan semua.');
      if (input.qty > remaining) throw badRequest('VALIDATION_ERROR', `Maksimal ${remaining}.`, { qty: `Maksimal ${remaining}.` });
      const value = input.qty * item.unitPriceSnapshot;
      await tx.insert(itemCancellations).values({
        id: newId(),
        orderItemId: item.id,
        sessionId: session.id,
        qty: input.qty,
        reasonCode: input.reasonCode,
        note: input.note,
        wasDone: item.isDone,
        valueSnapshot: value,
        cancelledBy: req.auth!.userId,
      });
      await tx.update(orderItems).set({ cancelledQty: item.cancelledQty + input.qty }).where(eq(orderItems.id, item.id));
      const totals = await refreshTotals(tx, session);
      await writeAudit(tx, req, {
        action: 'pos.item.cancelled',
        entityType: 'order_item',
        entityId: item.id,
        reason: `${cancelReasonLabel(input.reasonCode)}${input.note ? `: ${input.note}` : ''}`,
        after: { billNo: session.billNo, item: item.nameSnapshot, qty: input.qty, value, wasDone: item.isDone, newTotal: totals.total },
      });
      if (item.isDone) warning = 'Item ini sudah ditandai selesai. Pembatalan dicatat di laporan pengecualian Owner.';
    });
    return { ...(await detail(req, sessionId)), warning };
  });

  // ---------------- Diskon ----------------

  app.post<IdParams>('/pos/sessions/:id/discounts', { config: { permission: 'pos.discount.give' } }, async (req, reply): Promise<SessionDetail> => {
    const input = parse(discountCreateSchema, req.body);
    try {
      await db.transaction(async (tx) => {
        const s = await lockSession(tx, req.params.id, req.auth!.outletId);
        requireOpen(s);
        let itemName: string | null = null;
        if (input.orderItemId) {
          const [it] = await tx.select().from(orderItems).where(and(eq(orderItems.id, input.orderItemId), eq(orderItems.sessionId, s.id)));
          if (!it) throw badRequest('VALIDATION_ERROR', 'Item tidak ada di tagihan ini.', { orderItemId: 'Item tidak ditemukan.' });
          if (it.cancelledQty >= it.qty) throw conflict('ITEM_CANCELLED', 'Item ini sudah dibatalkan.');
          itemName = it.nameSnapshot;
        }
        const value = input.kind === 'PERCENT' ? percentToBasisPoints(input.value) : input.value;
        const id = newId();
        await tx.insert(billDiscounts).values({
          id,
          sessionId: s.id,
          orderItemId: input.orderItemId ?? null,
          kind: input.kind,
          value,
          reason: input.reason,
          createdBy: req.auth!.userId,
        });
        const before = s.total;
        const totals = await refreshTotals(tx, s);
        const amount = totals.discounts.find((d) => d.id === id)?.amount ?? 0;
        await writeAudit(tx, req, {
          action: 'pos.discount.added',
          entityType: 'table_session',
          entityId: s.id,
          reason: input.reason,
          after: { billNo: s.billNo, target: itemName ?? 'Seluruh tagihan', kind: input.kind, value: input.value, amount, totalBefore: before, totalAfter: totals.total },
        });
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict('DISCOUNT_EXISTS', 'Sudah ada diskon untuk tagihan/item ini. Hapus dulu bila ingin mengganti.');
      throw err;
    }
    reply.status(201);
    return detail(req, req.params.id);
  });

  app.post<IdParams>('/pos/discounts/:id/remove', { config: { permission: 'pos.discount.give' } }, async (req): Promise<SessionDetail> => {
    const { reason } = parse(requiredReasonSchema, req.body);
    let sessionId = '';
    await db.transaction(async (tx) => {
      const [ref] = await tx.select({ sessionId: billDiscounts.sessionId }).from(billDiscounts).where(eq(billDiscounts.id, req.params.id));
      if (!ref) throw notFound('Diskon tidak ditemukan.');
      const s = await lockSession(tx, ref.sessionId, req.auth!.outletId);
      sessionId = s.id;
      requireOpen(s);
      const [d] = await tx.select().from(billDiscounts).where(eq(billDiscounts.id, req.params.id)).for('update');
      if (d!.status !== 'ACTIVE') throw conflict('ALREADY_REMOVED', 'Diskon ini sudah dihapus.');
      await tx.update(billDiscounts).set({ status: 'REMOVED', removedAt: new Date(), removedBy: req.auth!.userId, removeReason: reason }).where(eq(billDiscounts.id, d!.id));
      const totals = await refreshTotals(tx, s);
      await writeAudit(tx, req, { action: 'pos.discount.removed', entityType: 'table_session', entityId: s.id, reason, after: { billNo: s.billNo, discountId: d!.id, totalAfter: totals.total } });
    });
    return detail(req, sessionId);
  });

  // ---------------- Pembayaran ----------------

  /**
   * Catat satu porsi pembayaran (split = beberapa kali panggil).
   * Tunai langsung terverifikasi; QRIS menunggu verifikasi manual kasir (G4).
   * Sesi otomatis LUNAS saat pembayaran terverifikasi = total.
   */
  app.post<IdParams>('/pos/sessions/:id/payments', { config: { permission: 'pos.payment.take' } }, async (req, reply): Promise<SessionDetail> => {
    const input = parse(paymentCreateSchema, req.body);
    const outletId = req.auth!.outletId;
    let created = false;
    await db.transaction(async (tx) => {
      const s = await lockSession(tx, req.params.id, outletId);
      const [dup] = await tx.select({ sessionId: payments.sessionId }).from(payments).where(eq(payments.id, input.id));
      if (dup) {
        if (dup.sessionId !== s.id) throw conflict('ID_CONFLICT', 'ID pembayaran bentrok. Muat ulang halaman.');
        return; // kiriman ulang
      }
      requireOpen(s);
      const t = await refreshTotals(tx, s);
      if (t.total !== input.expectedTotal) {
        throw conflict('TOTAL_CHANGED', `Total tagihan berubah menjadi Rp${formatRupiah(t.total)} (mungkin ada perubahan dari perangkat lain). Periksa lagi sebelum menerima uang.`);
      }
      if (t.lines.every((l) => l.activeQty === 0)) throw conflict('EMPTY_BILL', 'Tagihan belum berisi item aktif.');
      const pays = await tx.select().from(payments).where(eq(payments.sessionId, s.id));
      const sum = paymentSummary(t.total, pays);
      if (input.amount > sum.remaining) {
        const msg = sum.remaining === 0 ? 'Tagihan sudah tertutup oleh pembayaran yang ada.' : `Melebihi sisa tagihan Rp${formatRupiah(sum.remaining)}.`;
        throw badRequest('VALIDATION_ERROR', msg, { amount: msg });
      }
      const now = new Date();
      const isCash = input.method === 'CASH';
      const row = {
        id: input.id,
        outletId,
        sessionId: s.id,
        method: input.method,
        amount: input.amount,
        cashReceived: isCash ? input.cashReceived! : null,
        changeGiven: isCash ? input.cashReceived! - input.amount : null,
        status: isCash ? ('VERIFIED' as const) : ('PENDING_VERIFICATION' as const),
        reference: isCash ? null : input.reference,
        recordedBy: req.auth!.userId,
        verifiedBy: isCash ? req.auth!.userId : null,
        verifiedAt: isCash ? now : null,
      };
      await tx.insert(payments).values(row);
      await writeAudit(tx, req, {
        action: 'pos.payment.recorded',
        entityType: 'payment',
        entityId: input.id,
        after: { billNo: s.billNo, method: input.method, amount: input.amount, cashReceived: row.cashReceived, change: row.changeGiven, status: row.status },
      });
      await trySettle(tx, req, s);
      created = true;
    });
    if (created) reply.status(201);
    return detail(req, req.params.id);
  });

  /** Kasir menandai QRIS sudah masuk setelah mengecek aplikasi merchant (G4, C5). */
  app.post<IdParams>('/pos/payments/:id/verify', { config: { permission: 'pos.qris.verify' } }, async (req): Promise<SessionDetail> => {
    const input = parse(paymentVerifySchema, req.body);
    let sessionId = '';
    await db.transaction(async (tx) => {
      const { session, payment } = await lockPayment(tx, req.params.id, req.auth!.outletId);
      sessionId = session.id;
      requireOpen(session);
      if (payment.status !== 'PENDING_VERIFICATION') throw conflict('NOT_PENDING', 'Pembayaran ini tidak sedang menunggu verifikasi.');
      await tx
        .update(payments)
        .set({ status: 'VERIFIED', verifiedAt: new Date(), verifiedBy: req.auth!.userId, reference: input.reference ?? payment.reference })
        .where(eq(payments.id, payment.id));
      await writeAudit(tx, req, {
        action: 'pos.payment.verified',
        entityType: 'payment',
        entityId: payment.id,
        after: { billNo: session.billNo, method: payment.method, amount: payment.amount, reference: input.reference ?? payment.reference },
      });
      await trySettle(tx, req, session);
    });
    return detail(req, sessionId);
  });

  /** Batalkan pembayaran yang salah catat / QRIS yang tidak masuk. Hanya selama tagihan belum lunas. */
  app.post<IdParams>('/pos/payments/:id/cancel', { config: { permission: 'pos.payment.take' } }, async (req): Promise<SessionDetail> => {
    const { reason } = parse(requiredReasonSchema, req.body);
    let sessionId = '';
    await db.transaction(async (tx) => {
      const { session, payment } = await lockPayment(tx, req.params.id, req.auth!.outletId);
      sessionId = session.id;
      requireOpen(session);
      if (payment.status === 'CANCELLED') throw conflict('ALREADY_CANCELLED', 'Pembayaran ini sudah dibatalkan.');
      await tx.update(payments).set({ status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: req.auth!.userId, cancelReason: reason }).where(eq(payments.id, payment.id));
      await writeAudit(tx, req, {
        action: 'pos.payment.cancelled',
        entityType: 'payment',
        entityId: payment.id,
        reason,
        after: { billNo: session.billNo, method: paymentMethodLabel(payment.method), amount: payment.amount, previousStatus: payment.status },
      });
    });
    return detail(req, sessionId);
  });

  // ---------------- Cetak ----------------

  /** Catat cetak tagihan/struk (hanya saat kasir menekan tombol, §4.4). Cetak ulang ditandai. */
  app.post<IdParams>('/pos/sessions/:id/prints', { config: { anyPermission: VIEW_BILL } }, async (req): Promise<{ isReprint: boolean; detail: SessionDetail }> => {
    const input = parse(receiptPrintSchema, req.body);
    let isReprint = false;
    await db.transaction(async (tx) => {
      const s = await lockSession(tx, req.params.id, req.auth!.outletId);
      if (input.kind === 'BILL' && s.status !== 'OPEN') throw conflict('SESSION_CLOSED', 'Tagihan sementara hanya untuk transaksi yang belum lunas.');
      if (input.kind === 'RECEIPT' && s.status !== 'PAID') throw conflict('NOT_PAID', 'Struk lunas hanya untuk transaksi yang sudah lunas.');
      if (input.kind === 'RECEIPT' && !canSee(req, ['pos.payment.take', 'pos.history.view'])) throw forbidden('Anda tidak punya izin mencetak struk.');
      const [prev] = await tx
        .select({ id: receiptPrints.id })
        .from(receiptPrints)
        .where(and(eq(receiptPrints.sessionId, s.id), eq(receiptPrints.kind, input.kind)))
        .limit(1);
      isReprint = !!prev;
      await tx.insert(receiptPrints).values({ id: newId(), sessionId: s.id, kind: input.kind, isReprint, printedBy: req.auth!.userId });
      await writeAudit(tx, req, {
        action: isReprint ? 'pos.receipt.reprinted' : 'pos.receipt.printed',
        entityType: 'table_session',
        entityId: s.id,
        after: { billNo: s.billNo, kind: input.kind },
      });
    });
    return { isReprint, detail: await detail(req, req.params.id) };
  });
};
