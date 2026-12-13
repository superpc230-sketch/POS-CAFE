/**
 * Logika inti POS di server. Semua total dihitung ulang di sini dari item + diskon + pajak;
 * angka dari tablet hanya dibandingkan (docs/analisis/04-erd-database.md §2).
 */
import type { FastifyRequest } from 'fastify';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  basisPointsToPercent,
  computeBill,
  formatRupiah,
  paymentSummary,
  type BillTotals,
  type DiscountKind,
  type PaymentMethod,
  type SessionDetail,
  type TaxBase,
} from '@pos/shared';
import type { DbOrTx, Tx } from '../db/client';
import {
  billDiscounts,
  diningTables,
  floors,
  itemCancellations,
  orderBatches,
  orderItemChecks,
  orderItems,
  outlets,
  payments,
  receiptPrints,
  tableSessionMoves,
  tableSessions,
  users,
} from '../db/schema';
import { conflict, notFound } from './errors';
import { writeAudit } from './audit';

export type SessionRow = typeof tableSessions.$inferSelect;

/** Ambil sesi dan kunci barisnya sampai transaksi selesai (mencegah dua perangkat mengubah bersamaan). */
export async function lockSession(tx: Tx, sessionId: string, outletId: string): Promise<SessionRow> {
  const [s] = await tx
    .select()
    .from(tableSessions)
    .where(and(eq(tableSessions.id, sessionId), eq(tableSessions.outletId, outletId)))
    .for('update');
  if (!s) throw notFound('Tagihan tidak ditemukan.');
  return s;
}

export function requireOpen(s: SessionRow): void {
  if (s.status === 'PAID') throw conflict('SESSION_CLOSED', `Transaksi ${s.billNo} sudah lunas dan tidak bisa diubah.`);
  if (s.status === 'CANCELLED') throw conflict('SESSION_CLOSED', `Transaksi ${s.billNo} sudah dibatalkan.`);
}

export async function sessionTotals(db: DbOrTx, s: SessionRow): Promise<BillTotals> {
  const items = await db
    .select({ id: orderItems.id, qty: orderItems.qty, cancelledQty: orderItems.cancelledQty, unitPrice: orderItems.unitPriceSnapshot })
    .from(orderItems)
    .where(eq(orderItems.sessionId, s.id))
    .orderBy(asc(orderItems.createdAt), asc(orderItems.lineNo));
  const discounts = await db
    .select({ id: billDiscounts.id, orderItemId: billDiscounts.orderItemId, kind: billDiscounts.kind, value: billDiscounts.value })
    .from(billDiscounts)
    .where(and(eq(billDiscounts.sessionId, s.id), eq(billDiscounts.status, 'ACTIVE')))
    .orderBy(asc(billDiscounts.createdAt));
  return computeBill(items, discounts, { enabled: s.taxEnabled, basisPoints: s.taxBasisPoints, base: s.taxBase });
}

async function activePayments(db: DbOrTx, sessionId: string) {
  return db
    .select({ amount: payments.amount, status: payments.status })
    .from(payments)
    .where(eq(payments.sessionId, sessionId));
}

/**
 * Hitung ulang dan simpan ringkasan total. Menolak perubahan yang membuat total
 * lebih kecil dari pembayaran yang sudah dicatat (kasir harus membatalkan pembayaran dulu).
 */
export async function refreshTotals(tx: Tx, s: SessionRow): Promise<BillTotals> {
  const t = await sessionTotals(tx, s);
  const pay = paymentSummary(t.total, await activePayments(tx, s.id));
  if (pay.remaining < 0) {
    throw conflict(
      'PAYMENTS_EXCEED_TOTAL',
      `Sudah ada pembayaran Rp${formatRupiah(pay.verified + pay.pending)}, lebih besar dari total baru Rp${formatRupiah(t.total)}. Batalkan pembayaran yang perlu dulu.`,
    );
  }
  await tx
    .update(tableSessions)
    .set({ subtotal: t.subtotal, discountTotal: t.discountTotal, taxAmount: t.taxAmount, total: t.total, updatedAt: new Date() })
    .where(eq(tableSessions.id, s.id));
  return t;
}

/**
 * Tutup sesi menjadi LUNAS bila pembayaran TERVERIFIKASI sudah sama dengan total
 * dan tidak ada QRIS yang masih menunggu (Blueprint §4.4). Mengembalikan true bila ditutup.
 */
export async function trySettle(tx: Tx, req: FastifyRequest, s: SessionRow, opts: { allowZero?: boolean } = {}): Promise<boolean> {
  const t = await sessionTotals(tx, s);
  const activeQty = t.lines.reduce((n, l) => n + l.activeQty, 0);
  if (activeQty === 0) return false;
  if (t.total === 0 && !opts.allowZero) return false;
  const pays = await tx.select().from(payments).where(eq(payments.sessionId, s.id));
  const sum = paymentSummary(t.total, pays);
  if (!sum.isFullyPaid) return false;
  const now = new Date();
  await tx
    .update(tableSessions)
    .set({
      status: 'PAID',
      closedAt: now,
      closedBy: req.auth!.userId,
      subtotal: t.subtotal,
      discountTotal: t.discountTotal,
      taxAmount: t.taxAmount,
      total: t.total,
      updatedAt: now,
    })
    .where(eq(tableSessions.id, s.id));
  const verified = pays.filter((p) => p.status === 'VERIFIED');
  await writeAudit(tx, req, {
    action: 'pos.session.paid',
    entityType: 'table_session',
    entityId: s.id,
    after: {
      billNo: s.billNo,
      subtotal: t.subtotal,
      discountTotal: t.discountTotal,
      taxAmount: t.taxAmount,
      total: t.total,
      payments: verified.map((p) => ({ method: p.method, amount: p.amount, cashReceived: p.cashReceived, change: p.changeGiven })),
    },
  });
  return true;
}

/** Nomor tagihan harian berurutan per outlet: YYMMDD-NNN (tanggal lokal cafe). */
export async function nextBillNo(tx: Tx, outletId: string, timezone: string): Promise<string> {
  const rows = await tx.execute<{ day: string; last_no: number }>(sql`
    insert into bill_counters (outlet_id, day, last_no)
    values (${outletId}, (now() at time zone ${timezone})::date, 1)
    on conflict (outlet_id, day) do update set last_no = bill_counters.last_no + 1
    returning to_char(day, 'YYMMDD') as day, last_no`);
  const r = rows[0]!;
  return `${r.day}-${String(r.last_no).padStart(3, '0')}`;
}

export async function outletTimezone(db: DbOrTx, outletId: string): Promise<string> {
  const [o] = await db.select({ tz: outlets.timezone }).from(outlets).where(eq(outlets.id, outletId));
  return o?.tz ?? 'Asia/Jakarta';
}

/** Peta id pengguna → nama tampilan. */
export async function userNames(db: DbOrTx, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (unique.length === 0) return new Map();
  const rows = await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, unique));
  return new Map(rows.map((r) => [r.id, r.name]));
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function placeLabel(kind: string, tableCode: string | null, customerName: string | null): string {
  if (kind === 'DINE_IN') return `Meja ${tableCode ?? '?'}`;
  return customerName ? `Takeaway · ${customerName}` : 'Takeaway';
}

/** Detail lengkap satu tagihan untuk layar POS, riwayat, dan struk. */
export async function sessionDetail(db: DbOrTx, sessionId: string, outletId: string): Promise<SessionDetail> {
  const [s] = await db
    .select()
    .from(tableSessions)
    .where(and(eq(tableSessions.id, sessionId), eq(tableSessions.outletId, outletId)));
  if (!s) throw notFound('Tagihan tidak ditemukan.');

  const [table] = s.tableId
    ? await db
        .select({ id: diningTables.id, code: diningTables.code, floorName: floors.name })
        .from(diningTables)
        .innerJoin(floors, eq(floors.id, diningTables.floorId))
        .where(eq(diningTables.id, s.tableId))
    : [];
  const batches = await db.select().from(orderBatches).where(eq(orderBatches.sessionId, s.id)).orderBy(asc(orderBatches.batchNo));
  const items = await db.select().from(orderItems).where(eq(orderItems.sessionId, s.id)).orderBy(asc(orderItems.createdAt), asc(orderItems.lineNo));
  const cancels = await db.select().from(itemCancellations).where(eq(itemCancellations.sessionId, s.id)).orderBy(asc(itemCancellations.at));
  const discs = await db.select().from(billDiscounts).where(eq(billDiscounts.sessionId, s.id)).orderBy(asc(billDiscounts.createdAt));
  const pays = await db.select().from(payments).where(eq(payments.sessionId, s.id)).orderBy(asc(payments.createdAt));
  const moves = await db.select().from(tableSessionMoves).where(eq(tableSessionMoves.sessionId, s.id)).orderBy(asc(tableSessionMoves.movedAt));
  const itemIds = items.map((i) => i.id);
  const checks = itemIds.length
    ? await db.select().from(orderItemChecks).where(inArray(orderItemChecks.orderItemId, itemIds)).orderBy(asc(orderItemChecks.at))
    : [];
  const prints = await db.select().from(receiptPrints).where(eq(receiptPrints.sessionId, s.id)).orderBy(asc(receiptPrints.printedAt));
  const tableIds = [...new Set(moves.flatMap((m) => [m.fromTableId, m.toTableId]).filter((x): x is string => !!x))];
  const tableCodes = new Map(
    tableIds.length ? (await db.select({ id: diningTables.id, code: diningTables.code }).from(diningTables).where(inArray(diningTables.id, tableIds))).map((t) => [t.id, t.code]) : [],
  );

  const names = await userNames(db, [
    s.openedBy,
    s.closedBy,
    ...batches.map((b) => b.sentBy),
    ...items.map((i) => i.doneBy),
    ...cancels.map((c) => c.cancelledBy),
    ...discs.flatMap((d) => [d.createdBy, d.removedBy]),
    ...pays.flatMap((p) => [p.recordedBy, p.verifiedBy, p.cancelledBy]),
    ...moves.map((m) => m.movedBy),
    ...checks.map((c) => c.actorUserId),
    ...prints.map((p) => p.printedBy),
  ]);
  const name = (id: string | null) => (id ? (names.get(id) ?? null) : null);

  const totals = computeBill(
    items.map((i) => ({ id: i.id, qty: i.qty, cancelledQty: i.cancelledQty, unitPrice: i.unitPriceSnapshot })),
    discs.filter((d) => d.status === 'ACTIVE').map((d) => ({ id: d.id, orderItemId: d.orderItemId, kind: d.kind, value: d.value })),
    { enabled: s.taxEnabled, basisPoints: s.taxBasisPoints, base: s.taxBase },
  );
  const lineMap = new Map(totals.lines.map((l) => [l.id, l]));
  const discAmount = new Map(totals.discounts.map((d) => [d.id, d.amount]));
  const batchMap = new Map(batches.map((b) => [b.id, b]));
  const itemName = new Map(items.map((i) => [i.id, i.nameSnapshot]));
  const pay = paymentSummary(totals.total, pays);

  return {
    id: s.id,
    billNo: s.billNo,
    kind: s.kind,
    status: s.status,
    table: table ?? null,
    customerName: s.customerName,
    guestCount: s.guestCount,
    openedAt: s.openedAt.toISOString(),
    openedByName: name(s.openedBy),
    closedAt: iso(s.closedAt),
    closedByName: name(s.closedBy),
    cancelReason: s.cancelReason,
    tax: { enabled: s.taxEnabled, name: s.taxName, ratePercent: basisPointsToPercent(s.taxBasisPoints), base: s.taxBase as TaxBase },
    batches: batches.map((b) => ({ id: b.id, batchNo: b.batchNo, sentAt: b.sentAt.toISOString(), sentByName: name(b.sentBy) })),
    items: items.map((i) => {
      const l = lineMap.get(i.id)!;
      const b = batchMap.get(i.batchId)!;
      return {
        id: i.id,
        batchId: i.batchId,
        batchNo: b.batchNo,
        menuItemId: i.menuItemId,
        name: i.nameSnapshot,
        unitPrice: i.unitPriceSnapshot,
        qty: i.qty,
        cancelledQty: i.cancelledQty,
        activeQty: l.activeQty,
        station: i.station,
        note: i.note,
        isDone: i.isDone,
        doneAt: iso(i.doneAt),
        doneByName: name(i.doneBy),
        sentAt: b.sentAt.toISOString(),
        gross: l.gross,
        discount: l.discount,
        net: l.net,
      };
    }),
    cancellations: cancels.map((c) => ({
      id: c.id,
      orderItemId: c.orderItemId,
      itemName: itemName.get(c.orderItemId) ?? '',
      qty: c.qty,
      reasonCode: c.reasonCode as SessionDetail['cancellations'][number]['reasonCode'],
      note: c.note,
      wasDone: c.wasDone,
      value: c.valueSnapshot,
      byName: name(c.cancelledBy),
      at: c.at.toISOString(),
    })),
    discounts: discs.map((d) => ({
      id: d.id,
      orderItemId: d.orderItemId,
      itemName: d.orderItemId ? (itemName.get(d.orderItemId) ?? null) : null,
      kind: d.kind as DiscountKind,
      value: d.kind === 'PERCENT' ? basisPointsToPercent(d.value) : d.value,
      amount: d.status === 'ACTIVE' ? (discAmount.get(d.id) ?? 0) : 0,
      reason: d.reason,
      byName: name(d.createdBy),
      at: d.createdAt.toISOString(),
      status: d.status,
      removedByName: name(d.removedBy),
      removedAt: iso(d.removedAt),
      removeReason: d.removeReason,
    })),
    payments: pays.map((p) => ({
      id: p.id,
      method: p.method as PaymentMethod,
      amount: p.amount,
      cashReceived: p.cashReceived,
      change: p.changeGiven,
      status: p.status,
      reference: p.reference,
      recordedByName: name(p.recordedBy),
      createdAt: p.createdAt.toISOString(),
      verifiedByName: name(p.verifiedBy),
      verifiedAt: iso(p.verifiedAt),
      cancelledByName: name(p.cancelledBy),
      cancelledAt: iso(p.cancelledAt),
      cancelReason: p.cancelReason,
    })),
    moves: moves.map((m) => ({
      id: m.id,
      fromTableCode: m.fromTableId ? (tableCodes.get(m.fromTableId) ?? null) : null,
      toTableCode: m.toTableId ? (tableCodes.get(m.toTableId) ?? null) : null,
      byName: name(m.movedBy),
      at: m.movedAt.toISOString(),
    })),
    checks: checks.map((c) => ({
      id: c.id,
      orderItemId: c.orderItemId,
      itemName: itemName.get(c.orderItemId) ?? '',
      checked: c.checked,
      byName: name(c.actorUserId),
      at: c.at.toISOString(),
    })),
    prints: prints.map((p) => ({ id: p.id, kind: p.kind, isReprint: p.isReprint, byName: name(p.printedBy), at: p.printedAt.toISOString() })),
    totals: {
      subtotal: totals.subtotal,
      itemDiscount: totals.itemDiscount,
      billDiscount: totals.billDiscount,
      discountTotal: totals.discountTotal,
      taxAmount: totals.taxAmount,
      total: totals.total,
      cancelledValue: totals.cancelledValue,
    },
    payment: {
      verified: pay.verified,
      pending: pay.pending,
      remaining: pay.remaining,
      unpaid: pay.unpaid,
      changeGiven: pays.filter((p) => p.status === 'VERIFIED').reduce((n, p) => n + (p.changeGiven ?? 0), 0),
    },
  };
}

/** Error asli dari Postgres (Drizzle membungkusnya di `cause`). */
export function pgError(err: unknown): { code?: string; constraint_name?: string; constraint?: string; message?: string } | null {
  let e = err as { code?: string; cause?: unknown } | null;
  for (let i = 0; e && i < 5; i++) {
    if (typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code)) return e as never;
    e = (e.cause as typeof e) ?? null;
  }
  return null;
}

/** Kode pelanggaran unik Postgres. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = pgError(err);
  if (e?.code !== '23505') return false;
  return !constraint || e.constraint_name === constraint || e.constraint === constraint;
}
