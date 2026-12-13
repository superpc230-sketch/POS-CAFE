/**
 * Data bersama Booking & Karaoke (Fase 5) yang juga dipakai POS: pengaturan, biaya tambahan
 * (ekstensi karaoke) di tagihan, dan sisa DP per booking. Tidak mengimpor lib/pos supaya tidak melingkar.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { BOOKING_DEFAULTS, bookingSettingsSchema, depositSummary, type BookingSettings, type DepositSummary } from '@pos/shared';
import type { DbOrTx } from '../db/client';
import { appSettings, bookingDepositSettlements, bookingDeposits, karaokeExtensions, payments } from '../db/schema';

export const BOOKING_SETTINGS_KEY = 'booking';

/** Pengaturan booking/karaoke (app_settings 'booking'); nilai yang belum diisi Owner memakai bawaan blueprint. */
export async function readBookingSettings(db: DbOrTx, outletId: string): Promise<BookingSettings> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(and(eq(appSettings.outletId, outletId), eq(appSettings.key, BOOKING_SETTINGS_KEY)));
  const merged = { ...BOOKING_DEFAULTS, ...((row?.value as Partial<BookingSettings> | undefined) ?? {}) };
  const parsed = bookingSettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : BOOKING_DEFAULTS;
}

export interface ChargeRow {
  id: string;
  sessionId: string;
  amount: number;
  label: string;
  recordedBy: string;
  at: Date;
}

/** Biaya tambahan aktif per tagihan (saat ini: ekstensi karaoke). Tidak didiskon dan tidak dipajaki. */
export async function sessionCharges(db: DbOrTx, sessionIds: readonly string[]): Promise<Map<string, ChargeRow[]>> {
  const out = new Map<string, ChargeRow[]>();
  if (sessionIds.length === 0) return out;
  const rows = await db
    .select()
    .from(karaokeExtensions)
    .where(and(inArray(karaokeExtensions.tableSessionId, [...sessionIds]), eq(karaokeExtensions.status, 'ACTIVE')))
    .orderBy(asc(karaokeExtensions.recordedAt), asc(karaokeExtensions.seq));
  for (const r of rows) {
    const list = out.get(r.tableSessionId) ?? [];
    list.push({
      id: r.id,
      sessionId: r.tableSessionId,
      amount: r.amount,
      label: `Ekstensi karaoke ${r.seq} · ${r.minutes} menit`,
      recordedBy: r.recordedBy,
      at: r.recordedAt,
    });
    out.set(r.tableSessionId, list);
  }
  return out;
}

/** Ringkasan DP per booking: terverifikasi, dipakai di tagihan, dikembalikan, hangus, sisa. */
export async function depositSummaries(db: DbOrTx, bookingIds: readonly string[]): Promise<Map<string, DepositSummary>> {
  const ids = [...new Set(bookingIds)];
  const out = new Map<string, DepositSummary>();
  if (ids.length === 0) return out;
  const [deps, applied, settles] = await Promise.all([
    db.select({ bookingId: bookingDeposits.bookingId, amount: bookingDeposits.amount, status: bookingDeposits.status }).from(bookingDeposits).where(inArray(bookingDeposits.bookingId, ids)),
    db
      .select({ bookingId: payments.bookingId, amount: payments.amount })
      .from(payments)
      .where(and(inArray(payments.bookingId, ids), eq(payments.method, 'DEPOSIT'), eq(payments.status, 'VERIFIED'))),
    db
      .select({ bookingId: bookingDepositSettlements.bookingId, kind: bookingDepositSettlements.kind, amount: bookingDepositSettlements.amount })
      .from(bookingDepositSettlements)
      .where(inArray(bookingDepositSettlements.bookingId, ids)),
  ]);
  for (const id of ids) {
    out.set(
      id,
      depositSummary(
        deps.filter((d) => d.bookingId === id),
        applied.filter((p) => p.bookingId === id).reduce((n, p) => n + p.amount, 0),
        settles.filter((s) => s.bookingId === id),
      ),
    );
  }
  return out;
}

export interface TableReservation {
  bookingId: string;
  code: string;
  customerName: string;
  startAt: Date;
  endAt: Date;
  /** Kunci slot (termasuk buffer persiapan) sedang berlaku sekarang. */
  lockedNow: boolean;
  /** Pelanggan booking sudah datang (tagihan sudah ditautkan). */
  arrived: boolean;
}

/**
 * Booking Confirmed yang mengunci meja sekarang atau nanti hari ini (tanggal lokal cafe), satu per meja
 * (yang paling awal). Untuk papan meja POS.
 */
export async function tableReservations(db: DbOrTx, outletId: string): Promise<Map<string, TableReservation>> {
  const rows = await db.execute<{
    resource_key: string;
    booking_id: string;
    code: string;
    customer_name: string;
    start_at: Date | string;
    end_at: Date | string;
    locked_now: boolean;
    arrived: boolean;
  }>(sql`
    select l.resource_key, b.id as booking_id, b.code, b.customer_name, b.start_at, b.end_at,
           (l.during @> now()) as locked_now, (b.session_id is not null) as arrived
    from booking_locks l
    join bookings b on b.id = l.booking_id
    join outlets o on o.id = l.outlet_id
    where l.outlet_id = ${outletId} and l.active and l.resource_key like 'table:%'
      and l.during && tstzrange(now(), (date_trunc('day', now() at time zone o.timezone) + interval '1 day') at time zone o.timezone)
    order by lower(l.during)`);
  const out = new Map<string, TableReservation>();
  for (const r of rows) {
    const tableId = r.resource_key.slice('table:'.length);
    const prev = out.get(tableId);
    if (prev && (prev.lockedNow || !r.locked_now)) continue;
    out.set(tableId, {
      bookingId: r.booking_id,
      code: r.code,
      customerName: r.customer_name,
      startAt: new Date(r.start_at),
      endAt: new Date(r.end_at),
      lockedNow: r.locked_now,
      arrived: r.arrived,
    });
  }
  return out;
}

/** Booking yang sedang mengunci meja ini sekarang (termasuk buffer persiapan), bila ada. */
export async function tableLockedNow(db: DbOrTx, outletId: string, tableId: string): Promise<{ code: string; customerName: string; startAt: Date; endAt: Date } | null> {
  const rows = await db.execute<{ code: string; customer_name: string; start_at: Date | string; end_at: Date | string }>(sql`
    select b.code, b.customer_name, b.start_at, b.end_at
    from booking_locks l join bookings b on b.id = l.booking_id
    where l.outlet_id = ${outletId} and l.active and l.resource_key = ${`table:${tableId}`} and l.during @> now()
    limit 1`);
  const r = rows[0];
  return r ? { code: r.code, customerName: r.customer_name, startAt: new Date(r.start_at), endAt: new Date(r.end_at) } : null;
}
