/**
 * Kunci slot booking (Blueprint §5.3, §16).
 * - Slot hanya dikunci saat booking Confirmed (DP terverifikasi).
 * - Booking meja → kunci `table:<id>`. Satu lantai penuh → `floor:<id>` + setiap meja aktif di lantai itu.
 *   Aset portable yang dipesan → `asset:<id>`.
 * - Jendela kunci = (jam mulai − buffer persiapan) s.d. jam selesai.
 * - Aplikasi mengecek bentrok dulu supaya pesannya jelas; PostgreSQL tetap menolak bentrok (EXCLUDE, migrasi 0012).
 */
import { and, eq, sql } from 'drizzle-orm';
import { localParts, lockWindow } from '@pos/shared';
import type { DbOrTx, Tx } from '../db/client';
import { bookingAssets, bookingLocks, diningTables } from '../db/schema';
import { conflict } from './errors';
import { newId } from './ids';
import { pgError } from './pos';
import type { BookingRecord } from './booking-view';

export interface SlotConflict {
  bookingId: string;
  code: string;
  customerName: string;
  from: Date;
  to: Date;
}

export interface SlotTarget {
  kind: 'TABLE' | 'FULL_FLOOR';
  floorId: string;
  tableId: string | null;
}

/** Kunci yang dipasang untuk booking ini. */
export async function slotKeys(db: DbOrTx, t: SlotTarget, assetIds: readonly string[]): Promise<string[]> {
  const keys: string[] = [];
  if (t.kind === 'TABLE') keys.push(`table:${t.tableId}`);
  else {
    keys.push(`floor:${t.floorId}`);
    const tables = await db
      .select({ id: diningTables.id })
      .from(diningTables)
      .where(and(eq(diningTables.floorId, t.floorId), eq(diningTables.isActive, true)));
    for (const x of tables) keys.push(`table:${x.id}`);
  }
  for (const a of assetIds) keys.push(`asset:${a}`);
  return keys;
}

/** Kunci yang dicek saja: booking meja juga tidak boleh masuk lantai yang sedang dipesan penuh. */
function checkKeys(t: SlotTarget, keys: readonly string[]): string[] {
  return t.kind === 'TABLE' ? [...keys, `floor:${t.floorId}`] : [...keys];
}

export async function slotConflicts(
  db: DbOrTx,
  outletId: string,
  t: SlotTarget,
  keys: readonly string[],
  from: Date,
  to: Date,
  excludeBookingId: string | null,
): Promise<SlotConflict[]> {
  const all = checkKeys(t, keys);
  if (all.length === 0) return [];
  const rows = await db.execute<{ booking_id: string; code: string; customer_name: string; f: Date | string; t: Date | string }>(sql`
    select b.id as booking_id, b.code, b.customer_name, min(lower(l.during)) as f, max(upper(l.during)) as t
    from booking_locks l join bookings b on b.id = l.booking_id
    where l.outlet_id = ${outletId} and l.active and l.resource_key in ${all}
      and l.during && tstzrange(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz)
      ${excludeBookingId ? sql`and l.booking_id <> ${excludeBookingId}` : sql``}
    group by b.id, b.code, b.customer_name
    order by min(lower(l.during))`);
  return [...rows].map((r) => ({ bookingId: r.booking_id, code: r.code, customerName: r.customer_name, from: new Date(r.f), to: new Date(r.t) }));
}

export function conflictMessage(conflicts: readonly SlotConflict[], tz: string): string {
  const hm = (d: Date) => localParts(d, tz).time;
  const list = conflicts
    .slice(0, 3)
    .map((c) => `${c.code} (${c.customerName}) ${localParts(c.from, tz).date} jam ${hm(c.from)}–${hm(c.to)}`)
    .join('; ');
  return `Slot bentrok dengan booking Confirmed: ${list} (sudah termasuk waktu persiapan).`;
}

export async function bookingAssetIds(db: DbOrTx, bookingId: string): Promise<string[]> {
  return (await db.select({ id: bookingAssets.assetId }).from(bookingAssets).where(eq(bookingAssets.bookingId, bookingId))).map((r) => r.id);
}

/**
 * Pasang kunci slot untuk booking Confirmed. Melempar SLOT_TAKEN bila bentrok (dicek aplikasi
 * lalu dijaga database). Dijalankan di savepoint supaya penolakan database tidak merusak transaksi luar.
 */
export async function lockSlot(tx: Tx, b: BookingRecord, tz: string): Promise<void> {
  const target: SlotTarget = { kind: b.kind as SlotTarget['kind'], floorId: b.floorId, tableId: b.tableId };
  const keys = await slotKeys(tx, target, await bookingAssetIds(tx, b.id));
  const win = lockWindow(b.startAt, b.endAt, b.prepBufferMinutes);
  const conflicts = await slotConflicts(tx, b.outletId, target, keys, win.from, win.to, b.id);
  if (conflicts.length) throw conflict('SLOT_TAKEN', conflictMessage(conflicts, tz));
  const during = `[${win.from.toISOString()},${win.to.toISOString()})`;
  try {
    await tx.transaction(async (sp) => {
      await sp.insert(bookingLocks).values(keys.map((k) => ({ id: newId(), outletId: b.outletId, bookingId: b.id, resourceKey: k, during })));
    });
  } catch (err) {
    if (pgError(err)?.code === '23P01') throw conflict('SLOT_TAKEN', 'Slot ini baru saja dikunci booking lain. Muat ulang lalu pilih jadwal lain.');
    throw err;
  }
}

/** Lepas semua kunci aktif booking (tidak dihapus; active = false). */
export async function releaseLocks(tx: Tx, bookingId: string, at: Date): Promise<number> {
  const r = await tx
    .update(bookingLocks)
    .set({ active: false, releasedAt: at })
    .where(and(eq(bookingLocks.bookingId, bookingId), eq(bookingLocks.active, true)))
    .returning({ id: bookingLocks.id });
  return r.length;
}
