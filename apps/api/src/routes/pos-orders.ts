/**
 * Operasional POS online (Blueprint §4): sesi meja/takeaway, pesanan, antrean, pembatalan,
 * diskon, pembayaran, dan cetak struk. Aturannya ada di lib/pos-ops.ts, dipakai bersama
 * dengan event dari Tablet POS offline (lib/pos-sync.ts).
 *
 * - ID sesi/pesanan/pembayaran dibuat di perangkat → kirim ulang tidak membuat data ganda.
 * - Transaksi yang sudah lunas/dibatalkan tidak bisa diubah (G11), dijaga juga oleh trigger database.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, eq, sql } from 'drizzle-orm';
import {
  discountCreateSchema,
  itemCancelSchema,
  itemCheckSchema,
  moveTableSchema,
  orderBatchSchema,
  paymentCreateSchema,
  PAID_QUEUE_HOURS,
  paymentVerifySchema,
  receiptPrintSchema,
  requiredReasonSchema,
  sessionOpenSchema,
  sessionUpdateSchema,
  localParts,
  type PosBoardResponse,
  type QueueItem,
  type SessionDetail,
} from '@pos/shared';
import type { Deps } from '../app';
import type { Tx } from '../db/client';
import { diningTables, orderBatches, orderItems, tableSessions } from '../db/schema';
import { conflict } from '../lib/errors';
import { parse } from '../lib/validate';
import { actorFromRequest, type Actor } from '../lib/actor';
import { isUniqueViolation, outletTimezone, placeLabel, sessionDetail, userNames } from '../lib/pos';
import { tableLockedNow } from '../lib/booking';
import * as ops from '../lib/pos-ops';
import { loadFloors, POS_ANY } from './pos-master';

type IdParams = { Params: { id: string } };
export const VIEW_BILL = ['pos.order.manage', 'pos.payment.take', 'pos.history.view', 'pos.reports.view'] as const;

export const posOrderRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  const detail = (req: FastifyRequest, id: string) => sessionDetail(db, id, req.auth!.outletId);
  /** Jalankan satu aksi POS dalam satu transaksi database atas nama pengguna yang login. */
  const run = <T>(req: FastifyRequest, fn: (tx: Tx, a: Actor) => Promise<T>) => {
    const a = actorFromRequest(req);
    return db.transaction((tx) => fn(tx, a));
  };

  /**
   * Meja yang sedang dikunci booking (termasuk 30 menit persiapan) tidak bisa dibuka/dipindahi tamu lain
   * dari layar POS online. Pelanggan booking dibukakan tagihan dari menu Booking ("Pelanggan datang").
   */
  const requireNotReserved = async (tx: Tx, outletId: string, tableId: string | null | undefined) => {
    if (!tableId) return;
    const r = await tableLockedNow(tx, outletId, tableId);
    if (!r) return;
    const tz = await outletTimezone(tx, outletId);
    const hm = (d: Date) => localParts(d, tz).time;
    throw conflict(
      'TABLE_RESERVED',
      `Meja ini dipesan booking ${r.code} (${r.customerName}) jam ${hm(r.startAt)}–${hm(r.endAt)}, termasuk waktu persiapan. Bila pelanggan booking sudah datang, buka tagihannya dari menu Booking.`,
    );
  };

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
        itemCount: sql<number>`(select coalesce(sum(oi.qty - oi.cancelled_qty), 0)::int from order_items oi where oi.session_id = table_sessions.id)`,
        pendingQris: sql<number>`(select count(*)::int from payments p where p.session_id = table_sessions.id and p.status = 'PENDING_VERIFICATION')`,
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
          sql`(${tableSessions.status} = 'OPEN' or (${tableSessions.status} = 'PAID'
            and ${tableSessions.closedAt} > now() - make_interval(hours => ${PAID_QUEUE_HOURS}) and exists (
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
    let created = false;
    try {
      created = (
        await run(req, async (tx, a) => {
          const [dup] = await tx.select({ id: tableSessions.id }).from(tableSessions).where(eq(tableSessions.id, input.id));
          if (!dup) await requireNotReserved(tx, a.outletId, input.tableId);
          return ops.openSession(tx, a, { id: input.id, kind: input.kind, tableId: input.tableId ?? null, customerName: input.customerName, guestCount: input.guestCount ?? null });
        })
      ).created;
    } catch (err) {
      if (isUniqueViolation(err, 'table_sessions_one_open_per_table_uq')) throw conflict('TABLE_OCCUPIED', 'Meja ini baru saja dibuka di perangkat lain. Muat ulang.');
      if (!isUniqueViolation(err, 'table_sessions_pkey')) throw err;
    }
    if (created) reply.status(201);
    return detail(req, input.id);
  });

  app.patch<IdParams>('/pos/sessions/:id', { config: { permission: 'pos.order.manage' } }, async (req): Promise<SessionDetail> => {
    const input = parse(sessionUpdateSchema, req.body);
    await run(req, (tx, a) => ops.updateSession(tx, a, req.params.id, input));
    return detail(req, req.params.id);
  });

  /** Kirim pesanan (Pesanan 1, 2, …). Pesanan tambahan masuk ke tagihan yang sama (§4.1). */
  app.post<IdParams>('/pos/sessions/:id/batches', { config: { permission: 'pos.order.manage' } }, async (req, reply): Promise<SessionDetail> => {
    const input = parse(orderBatchSchema, req.body);
    const r = await run(req, (tx, a) => ops.sendBatch(tx, a, req.params.id, { id: input.id, items: input.items }));
    if (r.created) reply.status(201);
    const d = await detail(req, req.params.id);
    return r.stockWarnings?.length ? { ...d, stockWarnings: r.stockWarnings } : d;
  });

  /** Pindah meja: sesi, tagihan, dan riwayat ikut pindah (§4.1). */
  app.post<IdParams>('/pos/sessions/:id/move', { config: { permission: 'pos.order.manage' } }, async (req): Promise<SessionDetail> => {
    const input = parse(moveTableSchema, req.body);
    try {
      await run(req, async (tx, a) => {
        await requireNotReserved(tx, a.outletId, input.toTableId);
        return ops.moveSession(tx, a, req.params.id, input);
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
    await run(req, (tx, a) => ops.cancelSession(tx, a, req.params.id, reason));
    return detail(req, req.params.id);
  });

  /** Untuk tagihan Rp0 (mis. diskon 100%): tutup tanpa pembayaran. */
  app.post<IdParams>('/pos/sessions/:id/settle', { config: { permission: 'pos.payment.take' } }, async (req): Promise<SessionDetail> => {
    await run(req, (tx, a) => ops.settleZero(tx, a, req.params.id));
    return detail(req, req.params.id);
  });

  // ---------------- Item: centang antrean & pembatalan ----------------

  app.post<IdParams>('/pos/items/:id/check', { config: { permission: 'pos.queue.check' } }, async (req) => {
    const input = parse(itemCheckSchema, req.body);
    await run(req, (tx, a) => ops.checkItem(tx, a, req.params.id, input.checked));
    return { ok: true };
  });

  app.post<IdParams>('/pos/items/:id/cancel', { config: { permission: 'pos.item.cancel' } }, async (req): Promise<SessionDetail & { warning: string | null }> => {
    const input = parse(itemCancelSchema, req.body);
    const r = await run(req, (tx, a) => ops.cancelItem(tx, a, req.params.id, input));
    return { ...(await detail(req, r.sessionId)), warning: r.warning };
  });

  // ---------------- Diskon ----------------

  app.post<IdParams>('/pos/sessions/:id/discounts', { config: { permission: 'pos.discount.give' } }, async (req, reply): Promise<SessionDetail> => {
    const input = parse(discountCreateSchema, req.body);
    try {
      await run(req, (tx, a) => ops.addDiscount(tx, a, req.params.id, { orderItemId: input.orderItemId ?? null, kind: input.kind, value: input.value, reason: input.reason }));
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict('DISCOUNT_EXISTS', 'Sudah ada diskon untuk tagihan/item ini. Hapus dulu bila ingin mengganti.');
      throw err;
    }
    reply.status(201);
    return detail(req, req.params.id);
  });

  app.post<IdParams>('/pos/discounts/:id/remove', { config: { permission: 'pos.discount.give' } }, async (req): Promise<SessionDetail> => {
    const { reason } = parse(requiredReasonSchema, req.body);
    const r = await run(req, (tx, a) => ops.removeDiscount(tx, a, req.params.id, reason));
    return detail(req, r.sessionId);
  });

  // ---------------- Pembayaran ----------------

  app.post<IdParams>('/pos/sessions/:id/payments', { config: { permission: 'pos.payment.take' } }, async (req, reply): Promise<SessionDetail> => {
    const input = parse(paymentCreateSchema, req.body);
    const r = await run(req, (tx, a) =>
      ops.addPayment(tx, a, req.params.id, {
        id: input.id,
        method: input.method,
        amount: input.amount,
        cashReceived: input.cashReceived ?? null,
        reference: input.reference,
        expectedTotal: input.expectedTotal,
      }),
    );
    if (r.created) reply.status(201);
    return detail(req, req.params.id);
  });

  app.post<IdParams>('/pos/payments/:id/verify', { config: { permission: 'pos.qris.verify' } }, async (req): Promise<SessionDetail> => {
    const input = parse(paymentVerifySchema, req.body);
    const r = await run(req, (tx, a) => ops.verifyPayment(tx, a, req.params.id, input.reference));
    return detail(req, r.sessionId);
  });

  app.post<IdParams>('/pos/payments/:id/cancel', { config: { permission: 'pos.payment.take' } }, async (req): Promise<SessionDetail> => {
    const { reason } = parse(requiredReasonSchema, req.body);
    const r = await run(req, (tx, a) => ops.cancelPayment(tx, a, req.params.id, reason));
    return detail(req, r.sessionId);
  });

  // ---------------- Cetak ----------------

  app.post<IdParams>('/pos/sessions/:id/prints', { config: { anyPermission: VIEW_BILL } }, async (req): Promise<{ isReprint: boolean; detail: SessionDetail }> => {
    const input = parse(receiptPrintSchema, req.body);
    const r = await run(req, (tx, a) => ops.recordPrint(tx, a, req.params.id, input));
    return { isReprint: r.isReprint, detail: await detail(req, req.params.id) };
  });
};
