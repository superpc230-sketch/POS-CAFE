/**
 * Bentuk tampilan booking (BookingRow) dari database. Jumlah query tetap, tidak bergantung jumlah booking.
 */
import type { FastifyRequest } from 'fastify';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  BOOKING_STATUS_LABEL,
  depositMethodLabel,
  formatRupiah,
  localParts,
  lockWindow,
  prepDisplay,
  PREP_LABEL,
  refundMethodLabel,
  suggestedDeposit,
  type BookingChannel,
  type BookingEventRow,
  type BookingKind,
  type BookingPerms,
  type BookingRow,
  type BookingStatus,
  type DepositMethod,
  type DepositRow,
  type DepositStatus,
  type PrepStatus,
  type RefundMethod,
} from '@pos/shared';
import type { DbOrTx } from '../db/client';
import {
  assets,
  bookingAssets,
  bookingDepositSettlements,
  bookingDeposits,
  bookingEvents,
  bookingIncidents,
  bookings,
  diningTables,
  floors,
  tableSessions,
} from '../db/schema';
import { depositSummaries } from './booking';
import { hasScope } from './inventory';
import { userNames } from './pos';

export type BookingRecord = typeof bookings.$inferSelect;

export function bookingPerms(req: FastifyRequest): BookingPerms {
  const a = req.auth!;
  const has = (p: string) => a.isOwner || a.permissions.has(p);
  return {
    manage: has('booking.manage'),
    verifyAll: hasScope(req, 'booking.deposit.verify'),
    verifyOwnCash: has('booking.deposit.verify_own_cash'),
    karaoke: has('karaoke.operate'),
    karaokeOverride: hasScope(req, 'karaoke.min_order_override'),
    owner: a.isOwner,
  };
}

/** Boleh memverifikasi DP ini: Owner/wewenang verifikasi DP, atau DP tunai yang dicatat sendiri (izin khusus). */
export function canVerifyDeposit(perms: BookingPerms, userId: string, d: { method: string; recordedBy: string; status: string }): boolean {
  if (d.status !== 'UNVERIFIED') return false;
  if (perms.verifyAll) return true;
  return perms.verifyOwnCash && d.method === 'CASH' && d.recordedBy === userId;
}

const EVENT_LABEL: Record<string, string> = {
  CREATED: 'Booking dibuat (Draft)',
  UPDATED: 'Data pemesan diubah',
  RESCHEDULED: 'Pindah jadwal/tempat',
  DEPOSIT_RECORDED: 'DP dicatat',
  DEPOSIT_VERIFIED: 'DP diverifikasi',
  DEPOSIT_VOIDED: 'DP dibatalkan (salah catat)',
  CONFIRMED: 'Confirmed — slot dikunci',
  CONFIRM_BLOCKED: 'Belum bisa Confirmed (slot bentrok)',
  PREP: 'Status persiapan',
  LATE_KEEP: 'Pelanggan terlambat — tetap ditunggu',
  RELEASED: 'Slot dilepas (pelanggan tidak datang/terlambat)',
  ARRIVED: 'Pelanggan datang — tagihan ditautkan',
  UNLINKED: 'Tautan tagihan dilepas',
  DEPOSIT_APPLIED: 'DP dipakai membayar tagihan',
  DEPOSIT_UNAPPLIED: 'Pemakaian DP dibatalkan',
  DEPOSIT_REFUNDED: 'DP dikembalikan',
  DEPOSIT_FORFEITED: 'DP hangus',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
  INCIDENT: 'Catatan alat rusak saat booking',
  INCIDENT_APPROVED: 'Kompensasi disetujui Owner',
  KARAOKE_STARTED: 'Karaoke dimulai',
};
export const eventLabel = (kind: string) => EVENT_LABEL[kind] ?? kind;

export function placeOf(kind: BookingKind, floorName: string, tableCode: string | null): string {
  return kind === 'TABLE' ? `Meja ${tableCode ?? '?'} · ${floorName}` : `${floorName} (semua meja)`;
}

/** Ringkasan untuk catatan aktivitas (tanpa data uang yang tidak perlu). */
export function bookingAuditView(b: BookingRecord) {
  return {
    code: b.code,
    kind: b.kind,
    karaoke: b.karaoke,
    status: BOOKING_STATUS_LABEL[b.status as BookingStatus],
    startAt: b.startAt.toISOString(),
    endAt: b.endAt.toISOString(),
    floorId: b.floorId,
    tableId: b.tableId,
    customerName: b.customerName,
    channel: b.channel,
    estimatedBill: b.estimatedBill,
  };
}

export const fmtRp = (n: number) => `Rp${formatRupiah(n)}`;
export { depositMethodLabel, refundMethodLabel, PREP_LABEL };

export async function bookingRows(db: DbOrTx, req: FastifyRequest, list: readonly BookingRecord[], tz: string, now = new Date()): Promise<BookingRow[]> {
  if (list.length === 0) return [];
  const ids = list.map((b) => b.id);
  const perms = bookingPerms(req);
  const me = req.auth!.userId;
  const floorIds = [...new Set(list.map((b) => b.floorId))];
  const tableIds = [...new Set(list.map((b) => b.tableId).filter((x): x is string => !!x))];
  const sessionIds = [...new Set(list.map((b) => b.sessionId).filter((x): x is string => !!x))];
  const [fl, tb, deps, settles, evs, incs, bas, sess, activeLocks, sums] = await Promise.all([
    db.select({ id: floors.id, name: floors.name }).from(floors).where(inArray(floors.id, floorIds)),
    tableIds.length ? db.select({ id: diningTables.id, code: diningTables.code }).from(diningTables).where(inArray(diningTables.id, tableIds)) : Promise.resolve([]),
    db.select().from(bookingDeposits).where(inArray(bookingDeposits.bookingId, ids)).orderBy(asc(bookingDeposits.recordedAt), asc(bookingDeposits.id)),
    db.select().from(bookingDepositSettlements).where(inArray(bookingDepositSettlements.bookingId, ids)).orderBy(asc(bookingDepositSettlements.decidedAt)),
    db.select().from(bookingEvents).where(inArray(bookingEvents.bookingId, ids)).orderBy(asc(bookingEvents.at), asc(bookingEvents.id)),
    db
      .select({ i: bookingIncidents, assetName: assets.name })
      .from(bookingIncidents)
      .leftJoin(assets, eq(assets.id, bookingIncidents.assetId))
      .where(inArray(bookingIncidents.bookingId, ids))
      .orderBy(asc(bookingIncidents.recordedAt)),
    db.select({ bookingId: bookingAssets.bookingId, id: assets.id, name: assets.name }).from(bookingAssets).innerJoin(assets, eq(assets.id, bookingAssets.assetId)).where(inArray(bookingAssets.bookingId, ids)),
    sessionIds.length
      ? db.select({ id: tableSessions.id, billNo: tableSessions.billNo, status: tableSessions.status, total: tableSessions.total }).from(tableSessions).where(inArray(tableSessions.id, sessionIds))
      : Promise.resolve([]),
    // Kunci aktif per booking (untuk tanda "slot dikunci").
    db.execute<{ booking_id: string }>(sql`select distinct booking_id from booking_locks where active and booking_id in ${ids}`),
    depositSummaries(db, ids),
  ]);
  const names = await userNames(db, [
    ...list.flatMap((b) => [b.createdBy, b.cancelledBy]),
    ...deps.flatMap((d) => [d.recordedBy, d.verifiedBy, d.voidedBy]),
    ...settles.map((s) => s.decidedBy),
    ...evs.map((e) => e.by),
    ...incs.flatMap((x) => [x.i.recordedBy, x.i.approvedBy]),
  ]);
  const name = (id: string | null) => (id ? (names.get(id) ?? '-') : null);
  const floorName = new Map(fl.map((f) => [f.id, f.name]));
  const tableCode = new Map(tb.map((t) => [t.id, t.code]));
  const sessionById = new Map(sess.map((s) => [s.id, s]));
  const locked = new Set([...activeLocks].map((r) => r.booking_id));

  return list.map((b): BookingRow => {
    const start = localParts(b.startAt, tz);
    const end = localParts(b.endAt, tz);
    const lockFrom = lockWindow(b.startAt, b.endAt, b.prepBufferMinutes).from;
    const s = b.sessionId ? sessionById.get(b.sessionId) : undefined;
    const myDeps = deps.filter((d) => d.bookingId === b.id);
    return {
      id: b.id,
      code: b.code,
      kind: b.kind as BookingKind,
      karaoke: b.karaoke,
      status: b.status as BookingStatus,
      prepStatus: b.prepStatus as PrepStatus,
      prep: prepDisplay(b.prepStatus as PrepStatus, b.status as BookingStatus, b.startAt, now, !!b.arrivedAt),
      floor: { id: b.floorId, name: floorName.get(b.floorId) ?? '?' },
      table: b.tableId ? { id: b.tableId, code: tableCode.get(b.tableId) ?? '?' } : null,
      place: placeOf(b.kind as BookingKind, floorName.get(b.floorId) ?? '?', b.tableId ? (tableCode.get(b.tableId) ?? null) : null),
      date: start.date,
      startTime: start.time,
      endTime: end.time,
      startAt: b.startAt.toISOString(),
      endAt: b.endAt.toISOString(),
      lockFrom: lockFrom.toISOString(),
      prepBufferMinutes: b.prepBufferMinutes,
      customerName: b.customerName,
      customerPhone: b.customerPhone,
      channel: b.channel as BookingChannel,
      guestEstimate: b.guestEstimate,
      estimatedBill: b.estimatedBill,
      suggestedDeposit: suggestedDeposit(b.estimatedBill, b.depositPercent),
      note: b.note,
      deposit: sums.get(b.id)!,
      deposits: myDeps.map(
        (d): DepositRow => ({
          id: d.id,
          no: d.no,
          method: d.method as DepositMethod,
          amount: d.amount,
          status: d.status as DepositStatus,
          reference: d.reference,
          proofFileId: d.proofFileId,
          note: d.note,
          recordedByName: name(d.recordedBy) ?? '-',
          recordedAt: d.recordedAt.toISOString(),
          verifiedByName: name(d.verifiedBy),
          verifiedAt: d.verifiedAt?.toISOString() ?? null,
          voidedByName: name(d.voidedBy),
          voidedAt: d.voidedAt?.toISOString() ?? null,
          voidReason: d.voidReason,
          canVerify: canVerifyDeposit(perms, me, d),
        }),
      ),
      settlements: settles
        .filter((x) => x.bookingId === b.id)
        .map((x) => ({ id: x.id, kind: x.kind as 'REFUND' | 'FORFEIT', amount: x.amount, method: x.method as RefundMethod | null, reason: x.reason, byName: name(x.decidedBy) ?? '-', at: x.decidedAt.toISOString() })),
      assets: bas.filter((x) => x.bookingId === b.id).map((x) => ({ id: x.id, name: x.name })),
      locked: locked.has(b.id),
      releasedAt: b.releasedAt?.toISOString() ?? null,
      session: s ? { id: s.id, billNo: s.billNo, status: s.status as 'OPEN' | 'PAID' | 'CANCELLED', total: s.total } : null,
      arrivedAt: b.arrivedAt?.toISOString() ?? null,
      completedAt: b.completedAt?.toISOString() ?? null,
      cancelledAt: b.cancelledAt?.toISOString() ?? null,
      cancelReason: b.cancelReason,
      createdByName: name(b.createdBy) ?? '-',
      createdAt: b.createdAt.toISOString(),
      events: evs
        .filter((e) => e.bookingId === b.id)
        .map((e): BookingEventRow => ({ id: e.id, kind: e.kind, label: eventLabel(e.kind), note: e.note, byName: name(e.by), at: e.at.toISOString() })),
      incidents: incs
        .filter((x) => x.i.bookingId === b.id)
        .map((x) => ({
          id: x.i.id,
          bookingId: b.id,
          assetId: x.i.assetId,
          assetName: x.assetName,
          problem: x.i.problem,
          solution: x.i.solution,
          compensation: x.i.compensation,
          needsOwnerApproval: x.i.needsOwnerApproval,
          approvedByName: name(x.i.approvedBy),
          approvedAt: x.i.approvedAt?.toISOString() ?? null,
          approvalNote: x.i.approvalNote,
          recordedByName: name(x.i.recordedBy) ?? '-',
          recordedAt: x.i.recordedAt.toISOString(),
        })),
    };
  });
}

export async function bookingRowById(db: DbOrTx, req: FastifyRequest, id: string, tz: string): Promise<BookingRow | null> {
  const [b] = await db.select().from(bookings).where(and(eq(bookings.id, id), eq(bookings.outletId, req.auth!.outletId)));
  if (!b) return null;
  return (await bookingRows(db, req, [b], tz))[0] ?? null;
}
