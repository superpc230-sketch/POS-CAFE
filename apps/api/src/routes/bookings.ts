/**
 * Booking & DP (Blueprint §5, §16). Aturan utama:
 * - Booking dibuat Draft. Slot TIDAK dikunci sebelum Confirmed.
 * - Confirmed hanya setelah DP diverifikasi (Owner / wewenang booking.deposit.verify; DP tunai yang
 *   diterima sendiri bisa diverifikasi pemegang izin booking.deposit.verify_own_cash).
 * - DP = uang muka pelanggan (liabilitas), dipakai sebagai pembayaran terdahulu di tagihan POS, bukan diskon.
 * - Sisa DP (batal / tidak datang / sisa setelah tagihan) diputuskan Owner per kasus: dikembalikan atau hangus (TBD 4).
 * - Tidak ada yang dihapus; semua langkah tercatat di riwayat booking dan catatan aktivitas.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import {
  applyDepositSchema,
  bookingArriveSchema,
  bookingCancelSchema,
  bookingCreateSchema,
  bookingRescheduleSchema,
  bookingSettingsSchema,
  bookingTimes,
  bookingUpdateSchema,
  DAMAGE_OPEN,
  depositCreateSchema,
  depositMethodLabel,
  depositSettleSchema,
  depositVerifySchema,
  depositVoidSchema,
  incidentApproveSchema,
  incidentSchema,
  karaokeEndsAt,
  karaokeTimer,
  lateDecisionSchema,
  leadTimeOk,
  localParts,
  lockWindow,
  paymentSummary,
  PREP_LABEL,
  prepUpdateSchema,
  refundMethodLabel,
  suggestedDeposit,
  zonedTimeToUtc,
  type AssetCategory,
  type BookingFormOptions,
  type BookingListResponse,
  type BookingRow,
  type BookingSettings,
  type BookingSummary,
  type DamageStatus,
  type RefundMethod,
  type SessionDetail,
  type SlotRow,
} from '@pos/shared';
import type { Deps } from '../app';
import type { DbOrTx, Tx } from '../db/client';
import {
  assets,
  assetUsages,
  bookingAssets,
  bookingDepositSettlements,
  bookingDeposits,
  bookingEvents,
  bookingIncidents,
  bookings,
  cashMovements,
  damageReports,
  diningTables,
  floors,
  karaokeExtensions,
  karaokeSessions,
  payments,
  tableSessions,
} from '../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { actorCan, actorFromRequest } from '../lib/actor';
import { assetStatusOf } from '@pos/shared';
import { BOOKING_SETTINGS_KEY, depositSummaries, readBookingSettings } from '../lib/booking';
import { bookingAuditView, bookingPerms, bookingRowById, bookingRows, canVerifyDeposit, fmtRp, placeOf, type BookingRecord } from '../lib/booking-view';
import { bookingAssetIds, conflictMessage, lockSlot, releaseLocks, slotConflicts, slotKeys, type SlotTarget } from '../lib/booking-slots';
import { openPeriod } from '../lib/finance';
import { isUniqueViolation, lockSession, outletTimezone, placeLabel, refreshTotals, requireOpen, sessionDetail, trySettle } from '../lib/pos';
import * as ops from '../lib/pos-ops';
import { writeSetting } from '../lib/settings';
import { checkAttachablePhoto } from './files';

type IdParams = { Params: { id: string } };
const OWNER = { config: { access: 'owner' as const } };
const MANAGE = { config: { permission: 'booking.manage' } };
/** Yang bekerja dengan booking boleh melihat daftar booking. */
export const BOOKING_ANY = ['booking.manage', 'booking.deposit.verify_own_cash', 'karaoke.operate'] as const;

// ---------------------------------------------------------------------------------------------
// Bantuan
// ---------------------------------------------------------------------------------------------

function addDays(date: string, n: number): string {
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + n));
  return d.toISOString().slice(0, 10);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Nomor dokumen harian: BK-YYMMDD-NN (booking) atau DP-YYMMDD-NN (DP). */
async function nextDocNo(tx: Tx, outletId: string, kind: 'BK' | 'DP', tz: string): Promise<string> {
  const rows = await tx.execute<{ day: string; last_no: number }>(sql`
    insert into doc_counters (outlet_id, kind, day, last_no)
    values (${outletId}, ${kind}, (now() at time zone ${tz})::date, 1)
    on conflict (outlet_id, kind, day) do update set last_no = doc_counters.last_no + 1
    returning to_char(day, 'YYMMDD') as day, last_no`);
  const r = rows[0]!;
  return `${kind}-${r.day}-${String(r.last_no).padStart(2, '0')}`;
}

async function lockBooking(tx: Tx, id: string, outletId: string): Promise<BookingRecord> {
  const [b] = await tx
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, id), eq(bookings.outletId, outletId)))
    .for('update');
  if (!b) throw notFound('Booking tidak ditemukan.');
  return b;
}

function requireActive(b: BookingRecord): void {
  if (b.status === 'COMPLETED') throw conflict('BOOKING_CLOSED', `Booking ${b.code} sudah selesai.`);
  if (b.status === 'CANCELLED') throw conflict('BOOKING_CLOSED', `Booking ${b.code} sudah dibatalkan.`);
}

async function addEvent(tx: Tx, bookingId: string, kind: string, by: string | null, note: string | null = null, data: unknown = null): Promise<void> {
  await tx.insert(bookingEvents).values({ id: newId(), bookingId, kind, note, data, by, at: new Date() });
}

async function requireOpenCash(tx: Tx, outletId: string) {
  const p = await openPeriod(tx, outletId, true);
  if (!p) throw conflict('CASH_NOT_STARTED', 'Buku kas laci belum dimulai. Owner perlu mengisi saldo awal kas laci dulu sebelum menerima/mengembalikan DP tunai.');
  return p;
}

interface ResolvedSlot extends SlotTarget {
  karaoke: boolean;
  startAt: Date;
  endAt: Date;
  date: string;
  assetIds: string[];
}

/** Periksa tempat, jam, aturan H-1, dan aset untuk booking baru / pindah jadwal. */
async function resolveSlot(
  tx: DbOrTx,
  req: FastifyRequest,
  input: { kind: 'TABLE' | 'FULL_FLOOR'; tableId: string | null; floorId: string | null; karaoke: boolean; date: string; startTime: string; endTime: string; assetIds: string[]; allowShortNotice: boolean },
  tz: string,
  settings: BookingSettings,
): Promise<ResolvedSlot> {
  const outletId = req.auth!.outletId;
  let floorId: string;
  let tableId: string | null = null;
  if (input.kind === 'TABLE') {
    const [t] = await tx
      .select({ id: diningTables.id, floorId: diningTables.floorId, active: diningTables.isActive, floorActive: floors.isActive })
      .from(diningTables)
      .innerJoin(floors, eq(floors.id, diningTables.floorId))
      .where(and(eq(diningTables.id, input.tableId!), eq(diningTables.outletId, outletId)));
    if (!t || !t.active || !t.floorActive) throw badRequest('VALIDATION_ERROR', 'Meja tidak ditemukan atau nonaktif.', { tableId: 'Meja tidak ditemukan.' });
    floorId = t.floorId;
    tableId = t.id;
  } else {
    const [f] = await tx
      .select({ id: floors.id, active: floors.isActive })
      .from(floors)
      .where(and(eq(floors.id, input.floorId!), eq(floors.outletId, outletId)));
    if (!f || !f.active) throw badRequest('VALIDATION_ERROR', 'Lantai tidak ditemukan atau nonaktif.', { floorId: 'Lantai tidak ditemukan.' });
    floorId = f.id;
  }
  const { startAt, endAt } = bookingTimes(input.date, input.startTime, input.endTime, tz);
  if (endAt.getTime() <= Date.now()) throw badRequest('VALIDATION_ERROR', 'Jam booking sudah lewat.', { date: 'Jam booking sudah lewat.' });
  if (input.kind === 'FULL_FLOOR') {
    const today = localParts(new Date(), tz).date;
    if (!leadTimeOk(today, input.date, settings.minLeadDays)) {
      if (!input.allowShortNotice) {
        const msg = `Booking acara/karaoke minimal H-${settings.minLeadDays}. Owner bisa mengizinkan pengecualian.`;
        throw badRequest('LEAD_TIME', msg, { date: msg });
      }
      if (!req.auth!.isOwner) throw forbidden('Hanya Owner yang bisa mengizinkan booking acara/karaoke kurang dari H-1.');
    }
  }
  const assetIds = [...new Set(input.assetIds)];
  if (assetIds.length) {
    const rows = await tx
      .select({ id: assets.id, kind: assets.kind, active: assets.isActive })
      .from(assets)
      .where(and(inArray(assets.id, assetIds), eq(assets.outletId, outletId)));
    if (rows.length !== assetIds.length || rows.some((r) => !r.active || r.kind !== 'PORTABLE')) {
      throw badRequest('VALIDATION_ERROR', 'Aset tidak ditemukan, nonaktif, atau bukan aset portable.', { assetIds: 'Pilih aset portable yang aktif.' });
    }
  }
  return { kind: input.kind, floorId, tableId, karaoke: input.kind === 'FULL_FLOOR' && input.karaoke, startAt, endAt, date: input.date, assetIds };
}

async function bookingResponse(db: DbOrTx, req: FastifyRequest, id: string): Promise<BookingRow> {
  const row = await bookingRowById(db, req, id, await outletTimezone(db, req.auth!.outletId));
  if (!row) throw notFound('Booking tidak ditemukan.');
  return row;
}

/** Catat pengembalian/hangus DP (keputusan Owner). Pengembalian tunai keluar dari kas laci. */
async function settleDeposit(
  tx: Tx,
  req: FastifyRequest,
  b: BookingRecord,
  input: { refundAmount: number; refundMethod: RefundMethod | null; forfeitAmount: number; reason: string },
): Promise<void> {
  const a = req.auth!;
  const now = new Date();
  if (input.refundAmount > 0) {
    const id = newId();
    await tx.insert(bookingDepositSettlements).values({ id, outletId: a.outletId, bookingId: b.id, kind: 'REFUND', amount: input.refundAmount, method: input.refundMethod, reason: input.reason, decidedBy: a.userId, decidedAt: now });
    if (input.refundMethod === 'CASH_DRAWER') {
      const p = await requireOpenCash(tx, a.outletId);
      await tx.insert(cashMovements).values({
        id: newId(),
        outletId: a.outletId,
        periodId: p.id,
        kind: 'BOOKING_REFUND',
        amount: -input.refundAmount,
        refType: 'booking_settlement',
        refId: id,
        note: `Booking ${b.code} (${b.customerName})`,
        recordedBy: a.userId,
        at: now,
      });
    }
    await addEvent(tx, b.id, 'DEPOSIT_REFUNDED', a.userId, `${fmtRp(input.refundAmount)} · ${refundMethodLabel(input.refundMethod ?? '')} · ${input.reason}`);
  }
  if (input.forfeitAmount > 0) {
    await tx.insert(bookingDepositSettlements).values({ id: newId(), outletId: a.outletId, bookingId: b.id, kind: 'FORFEIT', amount: input.forfeitAmount, method: null, reason: input.reason, decidedBy: a.userId, decidedAt: now });
    await addEvent(tx, b.id, 'DEPOSIT_FORFEITED', a.userId, `${fmtRp(input.forfeitAmount)} · ${input.reason}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Rute
// ---------------------------------------------------------------------------------------------

export const bookingRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  // ---------------- Pengaturan booking & karaoke ----------------

  app.get('/bookings/settings', async (req): Promise<BookingSettings> => readBookingSettings(db, req.auth!.outletId));

  app.put('/bookings/settings', OWNER, async (req): Promise<BookingSettings> => {
    const input = parse(bookingSettingsSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const before = await readBookingSettings(tx, outletId);
      await writeSetting(tx, outletId, BOOKING_SETTINGS_KEY, input, req.auth!.userId);
      await writeAudit(tx, req, { action: 'booking.settings.updated', entityType: 'settings', entityId: outletId, before, after: input });
    });
    return readBookingSettings(db, outletId);
  });

  // ---------------- Daftar, detail, pilihan form, jadwal ----------------

  app.get<{ Querystring: { from?: string; to?: string; scope?: string } }>('/bookings', { config: { anyPermission: BOOKING_ANY } }, async (req): Promise<BookingListResponse> => {
    const outletId = req.auth!.outletId;
    const tz = await outletTimezone(db, outletId);
    const today = localParts(new Date(), tz).date;
    let list: BookingRecord[];
    if (req.query.scope === 'attention') {
      // Perlu tindakan: DP belum diverifikasi, slot dilepas, sisa DP setelah selesai, kompensasi menunggu Owner.
      const ids = await db.execute<{ id: string }>(sql`
        select b.id from bookings b where b.outlet_id = ${outletId} and (
          exists (select 1 from booking_deposits d where d.booking_id = b.id and d.status = 'UNVERIFIED')
          or (b.status = 'CONFIRMED' and b.released_at is not null)
          or exists (select 1 from booking_incidents i where i.booking_id = b.id and i.needs_owner_approval and i.approved_at is null)
          or (b.status = 'COMPLETED' and
              coalesce((select sum(amount) from booking_deposits d where d.booking_id = b.id and d.status = 'VERIFIED'), 0)
              - coalesce((select sum(amount) from payments p where p.booking_id = b.id and p.method = 'DEPOSIT' and p.status = 'VERIFIED'), 0)
              - coalesce((select sum(amount) from booking_deposit_settlements s where s.booking_id = b.id), 0) > 0))`);
      const idList = [...ids].map((r) => r.id);
      list = idList.length ? await db.select().from(bookings).where(inArray(bookings.id, idList)).orderBy(asc(bookings.startAt)) : [];
    } else {
      const from = req.query.from && DATE_RE.test(req.query.from) ? req.query.from : today;
      const to = req.query.to && DATE_RE.test(req.query.to) ? req.query.to : addDays(from, 30);
      if (to < from) throw badRequest('VALIDATION_ERROR', 'Tanggal akhir harus setelah tanggal awal.');
      list = await db
        .select()
        .from(bookings)
        .where(and(eq(bookings.outletId, outletId), gte(bookings.startAt, zonedTimeToUtc(from, '00:00', tz)), lt(bookings.startAt, zonedTimeToUtc(addDays(to, 1), '00:00', tz))))
        .orderBy(asc(bookings.startAt), asc(bookings.code))
        .limit(500);
    }
    return {
      rows: await bookingRows(db, req, list, tz),
      perms: bookingPerms(req),
      settings: await readBookingSettings(db, outletId),
      today,
      serverTime: new Date().toISOString(),
    };
  });

  app.get('/bookings/options', { config: { anyPermission: BOOKING_ANY } }, async (req): Promise<BookingFormOptions> => {
    const outletId = req.auth!.outletId;
    const tz = await outletTimezone(db, outletId);
    const [fl, tb, as, damages, usages, open] = await Promise.all([
      db.select().from(floors).where(and(eq(floors.outletId, outletId), eq(floors.isActive, true))).orderBy(asc(floors.sortOrder), asc(floors.name)),
      db.select().from(diningTables).where(and(eq(diningTables.outletId, outletId), eq(diningTables.isActive, true))).orderBy(asc(diningTables.sortOrder), asc(diningTables.code)),
      db.select().from(assets).where(and(eq(assets.outletId, outletId), eq(assets.isActive, true))).orderBy(asc(assets.category), asc(assets.name)),
      db.select({ assetId: damageReports.assetId, status: damageReports.status }).from(damageReports).where(and(eq(damageReports.outletId, outletId), inArray(damageReports.status, [...DAMAGE_OPEN]))),
      db.select({ assetId: assetUsages.assetId }).from(assetUsages).where(and(eq(assetUsages.outletId, outletId), sql`${assetUsages.endedAt} is null`)),
      db
        .select({ id: tableSessions.id, billNo: tableSessions.billNo, kind: tableSessions.kind, tableId: tableSessions.tableId, customerName: tableSessions.customerName, total: tableSessions.total, code: diningTables.code, floorId: diningTables.floorId })
        .from(tableSessions)
        .leftJoin(diningTables, eq(diningTables.id, tableSessions.tableId))
        .where(and(eq(tableSessions.outletId, outletId), eq(tableSessions.status, 'OPEN')))
        .orderBy(asc(tableSessions.openedAt)),
    ]);
    const damageBy = new Map<string, DamageStatus>();
    for (const d of damages) if (!damageBy.has(d.assetId) || d.status !== 'REPORTED') damageBy.set(d.assetId, d.status as DamageStatus);
    const inUse = new Set(usages.map((u) => u.assetId));
    return {
      floors: fl.map((f) => ({ id: f.id, name: f.name, tables: tb.filter((t) => t.floorId === f.id).map((t) => ({ id: t.id, code: t.code })) })),
      assets: as
        .filter((x) => x.kind === 'PORTABLE')
        .map((x) => ({ id: x.id, name: x.name, category: x.category as AssetCategory, status: assetStatusOf(damageBy.get(x.id) ?? null, inUse.has(x.id)) })),
      settings: await readBookingSettings(db, outletId),
      today: localParts(new Date(), tz).date,
      openSessions: open.map((o) => ({ id: o.id, billNo: o.billNo, place: placeLabel(o.kind, o.code, o.customerName), floorId: o.floorId, tableId: o.tableId, total: o.total })),
    };
  });

  /** Slot terkunci pada satu tanggal (lihat jadwal sebelum membuat/memindah booking). */
  app.get<{ Querystring: { date?: string } }>('/bookings/slots', { config: { anyPermission: BOOKING_ANY } }, async (req): Promise<SlotRow[]> => {
    const outletId = req.auth!.outletId;
    const tz = await outletTimezone(db, outletId);
    const date = req.query.date && DATE_RE.test(req.query.date) ? req.query.date : localParts(new Date(), tz).date;
    const from = zonedTimeToUtc(date, '00:00', tz);
    const to = zonedTimeToUtc(addDays(date, 1), '00:00', tz);
    const rows = await db.execute<{ id: string; code: string; customer_name: string; kind: 'TABLE' | 'FULL_FLOOR'; floor_name: string; table_code: string | null; f: Date | string; t: Date | string; start_at: Date | string }>(sql`
      select b.id, b.code, b.customer_name, b.kind, fl.name as floor_name, dt.code as table_code, b.start_at,
             min(lower(l.during)) as f, max(upper(l.during)) as t
      from booking_locks l join bookings b on b.id = l.booking_id
      join floors fl on fl.id = b.floor_id left join dining_tables dt on dt.id = b.table_id
      where l.outlet_id = ${outletId} and l.active and l.during && tstzrange(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz)
      group by b.id, b.code, b.customer_name, b.kind, fl.name, dt.code, b.start_at
      order by min(lower(l.during))`);
    return [...rows].map((r) => ({
      bookingId: r.id,
      code: r.code,
      customerName: r.customer_name,
      place: placeOf(r.kind, r.floor_name, r.table_code),
      from: new Date(r.f).toISOString(),
      to: new Date(r.t).toISOString(),
      startAt: new Date(r.start_at).toISOString(),
    }));
  });

  /** Ringkasan untuk Beranda. */
  app.get('/bookings/summary', async (req): Promise<BookingSummary> => {
    const outletId = req.auth!.outletId;
    const tz = await outletTimezone(db, outletId);
    const today = localParts(new Date(), tz).date;
    const from = zonedTimeToUtc(today, '00:00', tz);
    const to = zonedTimeToUtc(addDays(today, 1), '00:00', tz);
    const [counts] = await db.execute<{ today: number; not_ready: number; pending: number; awaiting: number; damages: number }>(sql`
      select
        (select count(*)::int from bookings where outlet_id = ${outletId} and status in ('DRAFT','CONFIRMED') and start_at >= ${from.toISOString()}::timestamptz and start_at < ${to.toISOString()}::timestamptz) as today,
        (select count(*)::int from bookings where outlet_id = ${outletId} and status = 'CONFIRMED' and prep_status <> 'SIAP' and arrived_at is null and released_at is null
           and start_at >= ${from.toISOString()}::timestamptz and start_at < ${to.toISOString()}::timestamptz) as not_ready,
        (select count(*)::int from booking_deposits where outlet_id = ${outletId} and status = 'UNVERIFIED') as pending,
        (select count(*)::int from bookings b where b.outlet_id = ${outletId} and (
           (b.status = 'CONFIRMED' and b.released_at is not null)
           or exists (select 1 from booking_incidents i where i.booking_id = b.id and i.needs_owner_approval and i.approved_at is null)
           or (b.status = 'COMPLETED' and
              coalesce((select sum(amount) from booking_deposits d where d.booking_id = b.id and d.status = 'VERIFIED'), 0)
              - coalesce((select sum(amount) from payments p where p.booking_id = b.id and p.method = 'DEPOSIT' and p.status = 'VERIFIED'), 0)
              - coalesce((select sum(amount) from booking_deposit_settlements s where s.booking_id = b.id), 0) > 0))) as awaiting,
        (select count(*)::int from damage_reports where outlet_id = ${outletId} and status in ('REPORTED','OUT_OF_SERVICE','IN_REPAIR')) as damages`);
    const running = await db.select().from(karaokeSessions).where(and(eq(karaokeSessions.outletId, outletId), eq(karaokeSessions.status, 'RUNNING')));
    let warning = 0;
    const settings = await readBookingSettings(db, outletId);
    for (const k of running) {
      const ext = await db
        .select({ minutes: karaokeExtensions.minutes })
        .from(karaokeExtensions)
        .where(and(eq(karaokeExtensions.karaokeSessionId, k.id), eq(karaokeExtensions.status, 'ACTIVE')));
      const t = karaokeTimer(karaokeEndsAt(k.startedAt, k.freeMinutes, ext.map((e) => e.minutes)), new Date(), settings.karaokeWarningMinutes);
      if (t.state !== 'RUNNING') warning += 1;
    }
    return {
      today: counts?.today ?? 0,
      todayNotReady: counts?.not_ready ?? 0,
      pendingDeposits: counts?.pending ?? 0,
      awaitingOwner: counts?.awaiting ?? 0,
      karaokeRunning: running.length,
      karaokeWarning: warning,
      openDamages: counts?.damages ?? 0,
    };
  });

  app.get<IdParams>('/bookings/:id', { config: { anyPermission: BOOKING_ANY } }, async (req): Promise<BookingRow> => bookingResponse(db, req, req.params.id));

  // ---------------- Buat, ubah data, pindah jadwal ----------------

  app.post('/bookings', MANAGE, async (req, reply): Promise<BookingRow> => {
    const input = parse(bookingCreateSchema, req.body);
    const a = req.auth!;
    const [dup] = await db.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.outletId, a.outletId), eq(bookings.clientId, input.clientId)));
    if (dup) return bookingResponse(db, req, dup.id);
    const id = newId();
    try {
      await db.transaction(async (tx) => {
        const tz = await outletTimezone(tx, a.outletId);
        const settings = await readBookingSettings(tx, a.outletId);
        const slot = await resolveSlot(tx, req, input, tz, settings);
        // Belum dikunci (Draft), tetapi slot yang sudah Confirmed milik booking lain tidak bisa dipesan lagi.
        const win = lockWindow(slot.startAt, slot.endAt, settings.prepBufferMinutes);
        const conflicts = await slotConflicts(tx, a.outletId, slot, await slotKeys(tx, slot, slot.assetIds), win.from, win.to, null);
        if (conflicts.length) throw conflict('SLOT_TAKEN', conflictMessage(conflicts, tz));
        const code = await nextDocNo(tx, a.outletId, 'BK', tz);
        const row = {
          id,
          outletId: a.outletId,
          code,
          clientId: input.clientId,
          kind: slot.kind,
          karaoke: slot.karaoke,
          floorId: slot.floorId,
          tableId: slot.tableId,
          startAt: slot.startAt,
          endAt: slot.endAt,
          prepBufferMinutes: settings.prepBufferMinutes,
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          channel: input.channel,
          guestEstimate: input.guestEstimate,
          estimatedBill: input.estimatedBill,
          depositPercent: settings.depositPercent,
          note: input.note,
          createdBy: a.userId,
        };
        await tx.insert(bookings).values(row);
        if (slot.assetIds.length) await tx.insert(bookingAssets).values(slot.assetIds.map((assetId) => ({ bookingId: id, assetId })));
        await addEvent(tx, id, 'CREATED', a.userId, input.allowShortNotice && slot.kind === 'FULL_FLOOR' ? 'Pengecualian H-1 diizinkan Owner' : null);
        await writeAudit(tx, req, { action: 'booking.created', entityType: 'booking', entityId: id, after: { ...row, assetIds: slot.assetIds } });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'bookings_client_uq')) {
        const [again] = await db.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.outletId, a.outletId), eq(bookings.clientId, input.clientId)));
        if (again) return bookingResponse(db, req, again.id);
      }
      throw err;
    }
    reply.status(201);
    return bookingResponse(db, req, id);
  });

  app.patch<IdParams>('/bookings/:id', MANAGE, async (req): Promise<BookingRow> => {
    const input = parse(bookingUpdateSchema, req.body);
    await db.transaction(async (tx) => {
      const b = await lockBooking(tx, req.params.id, req.auth!.outletId);
      requireActive(b);
      const patch = {
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        channel: input.channel,
        guestEstimate: input.guestEstimate,
        estimatedBill: input.estimatedBill,
        note: input.note,
      };
      await tx.update(bookings).set({ ...patch, updatedAt: new Date() }).where(eq(bookings.id, b.id));
      await addEvent(tx, b.id, 'UPDATED', req.auth!.userId);
      await writeAudit(tx, req, {
        action: 'booking.updated',
        entityType: 'booking',
        entityId: b.id,
        before: { customerName: b.customerName, customerPhone: b.customerPhone, channel: b.channel, guestEstimate: b.guestEstimate, estimatedBill: b.estimatedBill, note: b.note },
        after: patch,
      });
    });
    return bookingResponse(db, req, req.params.id);
  });

  /** Pindah tanggal/jam/meja. DP tetap. Booking Confirmed dicek bentrok lalu dikunci ulang (kunci lama dilepas). */
  app.post<IdParams>('/bookings/:id/reschedule', MANAGE, async (req): Promise<BookingRow> => {
    const input = parse(bookingRescheduleSchema, req.body);
    const a = req.auth!;
    await db.transaction(async (tx) => {
      const b = await lockBooking(tx, req.params.id, a.outletId);
      requireActive(b);
      if (b.sessionId) throw conflict('ALREADY_ARRIVED', 'Pelanggan sudah datang dan tagihannya sudah dibuka. Pindah meja lewat layar POS.');
      const tz = await outletTimezone(tx, a.outletId);
      const settings = await readBookingSettings(tx, a.outletId);
      const slot = await resolveSlot(tx, req, input, tz, settings);
      const before = bookingAuditView(b);
      if (b.status === 'CONFIRMED') await releaseLocks(tx, b.id, new Date());
      await tx
        .update(bookings)
        .set({
          kind: slot.kind,
          karaoke: slot.karaoke,
          floorId: slot.floorId,
          tableId: slot.tableId,
          startAt: slot.startAt,
          endAt: slot.endAt,
          prepBufferMinutes: settings.prepBufferMinutes,
          releasedAt: null,
          releaseReason: null,
          updatedAt: new Date(),
        })
        .where(eq(bookings.id, b.id));
      await tx.delete(bookingAssets).where(eq(bookingAssets.bookingId, b.id));
      if (slot.assetIds.length) await tx.insert(bookingAssets).values(slot.assetIds.map((assetId) => ({ bookingId: b.id, assetId })));
      const [updated] = await tx.select().from(bookings).where(eq(bookings.id, b.id));
      if (b.status === 'CONFIRMED') {
        await lockSlot(tx, updated!, tz);
      } else {
        const win = lockWindow(slot.startAt, slot.endAt, settings.prepBufferMinutes);
        const conflicts = await slotConflicts(tx, a.outletId, slot, await slotKeys(tx, slot, slot.assetIds), win.from, win.to, b.id);
        if (conflicts.length) throw conflict('SLOT_TAKEN', conflictMessage(conflicts, tz));
      }
      const fromTxt = `${localParts(b.startAt, tz).date} ${localParts(b.startAt, tz).time}`;
      const toTxt = `${slot.date} ${localParts(slot.startAt, tz).time}`;
      await addEvent(tx, b.id, 'RESCHEDULED', a.userId, `${fromTxt} → ${toTxt} · ${input.reason}`);
      await writeAudit(tx, req, { action: 'booking.rescheduled', entityType: 'booking', entityId: b.id, reason: input.reason, before, after: bookingAuditView(updated!) });
    });
    return bookingResponse(db, req, req.params.id);
  });

  // ---------------- DP ----------------

  app.post<IdParams>('/bookings/:id/deposits', MANAGE, async (req, reply): Promise<BookingRow> => {
    const input = parse(depositCreateSchema, req.body);
    const a = req.auth!;
    const [dup] = await db.select({ bookingId: bookingDeposits.bookingId }).from(bookingDeposits).where(and(eq(bookingDeposits.outletId, a.outletId), eq(bookingDeposits.clientId, input.clientId)));
    if (dup) {
      if (dup.bookingId !== req.params.id) throw conflict('ID_CONFLICT', 'ID DP bentrok. Muat ulang halaman.');
      return bookingResponse(db, req, dup.bookingId);
    }
    if (input.proofFileId) await checkAttachablePhoto(db, req, input.proofFileId, 'BOOKING_PROOF');
    await db.transaction(async (tx) => {
      const b = await lockBooking(tx, req.params.id, a.outletId);
      requireActive(b);
      const tz = await outletTimezone(tx, a.outletId);
      const id = newId();
      const no = await nextDocNo(tx, a.outletId, 'DP', tz);
      const now = new Date();
      await tx.insert(bookingDeposits).values({
        id,
        outletId: a.outletId,
        bookingId: b.id,
        no,
        clientId: input.clientId,
        method: input.method,
        amount: input.amount,
        reference: input.reference,
        proofFileId: input.proofFileId,
        note: input.note,
        recordedBy: a.userId,
        recordedAt: now,
      });
      if (input.method === 'CASH') {
        // Uang tunai masuk laci sekarang → tercatat di buku kas laci sebagai DP (bukan penjualan).
        const p = await requireOpenCash(tx, a.outletId);
        await tx.insert(cashMovements).values({
          id: newId(),
          outletId: a.outletId,
          periodId: p.id,
          kind: 'BOOKING_DP',
          amount: input.amount,
          refType: 'booking_deposit',
          refId: id,
          note: `${no} · booking ${b.code} (${b.customerName})`,
          recordedBy: a.userId,
          at: now,
        });
      }
      await addEvent(tx, b.id, 'DEPOSIT_RECORDED', a.userId, `${no} · ${depositMethodLabel(input.method)} · ${fmtRp(input.amount)}`);
      await writeAudit(tx, req, {
        action: 'booking.deposit.recorded',
        entityType: 'booking_deposit',
        entityId: id,
        after: { booking: b.code, no, method: input.method, amount: input.amount, reference: input.reference, hasProof: !!input.proofFileId },
      });
    });
    reply.status(201);
    return bookingResponse(db, req, req.params.id);
  });

  /** Verifikasi DP. Booking Draft otomatis Confirmed (slot dikunci) bila slotnya masih kosong. */
  app.post<IdParams>('/bookings/deposits/:id/verify', { config: { anyPermission: ['booking.manage', 'booking.deposit.verify_own_cash'] } }, async (req): Promise<{ booking: BookingRow; warning: string | null }> => {
    const input = parse(depositVerifySchema, req.body);
    const a = req.auth!;
    const perms = bookingPerms(req);
    /** tryConfirm = false: slot ternyata baru saja diambil booking lain → verifikasi saja, booking tetap Draft. */
    const verify = (tryConfirm: boolean) =>
      db.transaction(async (tx) => {
        const [ref] = await tx.select({ bookingId: bookingDeposits.bookingId }).from(bookingDeposits).where(and(eq(bookingDeposits.id, req.params.id), eq(bookingDeposits.outletId, a.outletId)));
        if (!ref) throw notFound('DP tidak ditemukan.');
        const b = await lockBooking(tx, ref.bookingId, a.outletId);
        const [d] = await tx.select().from(bookingDeposits).where(eq(bookingDeposits.id, req.params.id)).for('update');
        if (d!.status !== 'UNVERIFIED') throw conflict('NOT_PENDING', `DP ${d!.no} tidak sedang menunggu verifikasi.`);
        if (!canVerifyDeposit(perms, a.userId, d!)) {
          throw forbidden(d!.method === 'CASH' ? 'Anda hanya bisa memverifikasi DP tunai yang Anda terima sendiri, bila Owner memberi izin itu.' : 'Verifikasi DP transfer/QRIS hanya oleh Owner atau orang yang diberi wewenang.');
        }
        requireActive(b);
        const now = new Date();
        await tx.update(bookingDeposits).set({ status: 'VERIFIED', verifiedBy: a.userId, verifiedAt: now, verifyNote: input.note }).where(eq(bookingDeposits.id, d!.id));
        await addEvent(tx, b.id, 'DEPOSIT_VERIFIED', a.userId, `${d!.no} · ${fmtRp(d!.amount)}${input.note ? ` · ${input.note}` : ''}`);
        await writeAudit(tx, req, { action: 'booking.deposit.verified', entityType: 'booking_deposit', entityId: d!.id, after: { booking: b.code, no: d!.no, method: d!.method, amount: d!.amount }, reason: input.note });
        const notes: string[] = [];
        if (b.status === 'DRAFT') {
          const tz = await outletTimezone(tx, a.outletId);
          const target: SlotTarget = { kind: b.kind as SlotTarget['kind'], floorId: b.floorId, tableId: b.tableId };
          const win = lockWindow(b.startAt, b.endAt, b.prepBufferMinutes);
          const conflicts = tryConfirm ? await slotConflicts(tx, a.outletId, target, await slotKeys(tx, target, await bookingAssetIds(tx, b.id)), win.from, win.to, b.id) : [];
          if (b.endAt.getTime() <= now.getTime()) {
            notes.push('Jam booking sudah lewat, jadi booking tidak dikonfirmasi. Pindahkan jadwal dulu.');
          } else if (!tryConfirm || conflicts.length) {
            const why = conflicts.length ? conflictMessage(conflicts, tz) : 'Slot baru saja dikunci booking lain.';
            await addEvent(tx, b.id, 'CONFIRM_BLOCKED', a.userId, why);
            notes.push(`DP sudah diverifikasi, tetapi booking belum bisa Confirmed. ${why} Pindahkan jadwal/tempat lalu tekan Konfirmasi.`);
          } else {
            await tx.update(bookings).set({ status: 'CONFIRMED', updatedAt: now }).where(eq(bookings.id, b.id));
            await lockSlot(tx, { ...b, status: 'CONFIRMED' }, tz);
            await addEvent(tx, b.id, 'CONFIRMED', a.userId);
            await writeAudit(tx, req, { action: 'booking.confirmed', entityType: 'booking', entityId: b.id, after: bookingAuditView({ ...b, status: 'CONFIRMED' }) });
          }
        }
        const sum = (await depositSummaries(tx, [b.id])).get(b.id)!;
        const standard = suggestedDeposit(b.estimatedBill, b.depositPercent);
        if (standard !== null && sum.verified < standard) notes.push(`DP terverifikasi ${fmtRp(sum.verified)} masih di bawah DP standar ${fmtRp(standard)}.`);
        return { bookingId: b.id, warning: notes.join(' ') || null };
      });
    let r: { bookingId: string; warning: string | null };
    try {
      r = await verify(true);
    } catch (err) {
      if ((err as { code?: string }).code !== 'SLOT_TAKEN') throw err;
      r = await verify(false);
    }
    return { booking: await bookingResponse(db, req, r.bookingId), warning: r.warning };
  });

  /** Batalkan DP yang salah catat (hanya yang belum diverifikasi). DP tunai dikeluarkan lagi dari buku kas laci. */
  app.post<IdParams>('/bookings/deposits/:id/void', MANAGE, async (req): Promise<BookingRow> => {
    const { reason } = parse(depositVoidSchema, req.body);
    const a = req.auth!;
    const perms = bookingPerms(req);
    let bookingId = '';
    await db.transaction(async (tx) => {
      const [ref] = await tx.select({ bookingId: bookingDeposits.bookingId }).from(bookingDeposits).where(and(eq(bookingDeposits.id, req.params.id), eq(bookingDeposits.outletId, a.outletId)));
      if (!ref) throw notFound('DP tidak ditemukan.');
      bookingId = ref.bookingId;
      const b = await lockBooking(tx, ref.bookingId, a.outletId);
      const [d] = await tx.select().from(bookingDeposits).where(eq(bookingDeposits.id, req.params.id)).for('update');
      if (d!.status !== 'UNVERIFIED') throw conflict('NOT_PENDING', 'DP yang sudah diverifikasi tidak bisa dibatalkan. Sisa DP diputuskan Owner (dikembalikan/hangus).');
      if (d!.recordedBy !== a.userId && !perms.verifyAll) throw forbidden('DP ini dicatat orang lain. Minta Owner untuk membatalkannya.');
      const now = new Date();
      await tx.update(bookingDeposits).set({ status: 'VOID', voidedBy: a.userId, voidedAt: now, voidReason: reason }).where(eq(bookingDeposits.id, d!.id));
      if (d!.method === 'CASH') {
        const p = await requireOpenCash(tx, a.outletId);
        await tx.insert(cashMovements).values({
          id: newId(),
          outletId: a.outletId,
          periodId: p.id,
          kind: 'BOOKING_DP_VOID',
          amount: -d!.amount,
          refType: 'booking_deposit',
          refId: d!.id,
          note: `${d!.no} · ${reason}`,
          recordedBy: a.userId,
          at: now,
        });
      }
      await addEvent(tx, b.id, 'DEPOSIT_VOIDED', a.userId, `${d!.no} · ${fmtRp(d!.amount)} · ${reason}`);
      await writeAudit(tx, req, { action: 'booking.deposit.voided', entityType: 'booking_deposit', entityId: d!.id, reason, after: { booking: b.code, no: d!.no, method: d!.method, amount: d!.amount } });
    });
    return bookingResponse(db, req, bookingId);
  });

  /** Konfirmasi manual (mis. setelah pindah jadwal karena slot bentrok saat verifikasi DP). */
  app.post<IdParams>('/bookings/:id/confirm', MANAGE, async (req): Promise<BookingRow> => {
    const a = req.auth!;
    await db.transaction(async (tx) => {
      const b = await lockBooking(tx, req.params.id, a.outletId);
      if (b.status !== 'DRAFT') throw conflict('NOT_DRAFT', b.status === 'CONFIRMED' ? 'Booking ini sudah Confirmed.' : `Booking ${b.code} tidak bisa dikonfirmasi.`);
      const sum = (await depositSummaries(tx, [b.id])).get(b.id)!;
      if (sum.verified <= 0) throw conflict('NO_VERIFIED_DEPOSIT', 'Booking hanya bisa Confirmed setelah DP diverifikasi.');
      if (b.endAt.getTime() <= Date.now()) throw conflict('PAST', 'Jam booking sudah lewat. Pindahkan jadwal dulu.');
      const tz = await outletTimezone(tx, a.outletId);
      await tx.update(bookings).set({ status: 'CONFIRMED', updatedAt: new Date() }).where(eq(bookings.id, b.id));
      await lockSlot(tx, { ...b, status: 'CONFIRMED' }, tz);
      await addEvent(tx, b.id, 'CONFIRMED', a.userId);
      await writeAudit(tx, req, { action: 'booking.confirmed', entityType: 'booking', entityId: b.id, after: bookingAuditView({ ...b, status: 'CONFIRMED' }) });
    });
    return bookingResponse(db, req, req.params.id);
  });

  // ---------------- Persiapan, terlambat, datang ----------------

  app.post<IdParams>('/bookings/:id/prep', MANAGE, async (req): Promise<BookingRow> => {
    const { prepStatus } = parse(prepUpdateSchema, req.body);
    await db.transaction(async (tx) => {
      const b = await lockBooking(tx, req.params.id, req.auth!.outletId);
      requireActive(b);
      if (b.status !== 'CONFIRMED') throw conflict('NOT_CONFIRMED', 'Status persiapan hanya untuk booking Confirmed.');
      if (b.prepStatus === prepStatus) return;
      await tx.update(bookings).set({ prepStatus, updatedAt: new Date() }).where(eq(bookings.id, b.id));
      await addEvent(tx, b.id, 'PREP', req.auth!.userId, PREP_LABEL[prepStatus]);
    });
    return bookingResponse(db, req, req.params.id);
  });

  /** Pelanggan terlambat: tetap ditunggu, atau slot dilepas. Nasib DP diputuskan Owner kemudian. */
  app.post<IdParams>('/bookings/:id/late', MANAGE, async (req): Promise<BookingRow> => {
    const input = parse(lateDecisionSchema, req.body);
    const a = req.auth!;
    await db.transaction(async (tx) => {
      const b = await lockBooking(tx, req.params.id, a.outletId);
      if (b.status !== 'CONFIRMED') throw conflict('NOT_CONFIRMED', 'Hanya untuk booking Confirmed.');
      if (b.sessionId) throw conflict('ALREADY_ARRIVED', 'Pelanggan sudah datang.');
      if (b.releasedAt) throw conflict('ALREADY_RELEASED', 'Slot booking ini sudah dilepas.');
      if (Date.now() < b.startAt.getTime()) throw conflict('NOT_LATE', 'Jam booking belum dimulai.');
      if (input.decision === 'KEEP') {
        await addEvent(tx, b.id, 'LATE_KEEP', a.userId, input.reason);
      } else {
        const now = new Date();
        await releaseLocks(tx, b.id, now);
        await tx.update(bookings).set({ releasedAt: now, releaseReason: input.reason, updatedAt: now }).where(eq(bookings.id, b.id));
        await addEvent(tx, b.id, 'RELEASED', a.userId, input.reason);
      }
      await writeAudit(tx, req, { action: input.decision === 'KEEP' ? 'booking.late.keep' : 'booking.released', entityType: 'booking', entityId: b.id, reason: input.reason, after: { code: b.code } });
    });
    return bookingResponse(db, req, req.params.id);
  });

  /** Pelanggan datang: tautkan tagihan yang sudah dibuka, atau buka tagihan baru di meja yang dipesan. */
  app.post<IdParams>('/bookings/:id/arrive', MANAGE, async (req): Promise<BookingRow & { warning?: string | null }> => {
    const input = parse(bookingArriveSchema, req.body);
    const actor = actorFromRequest(req);
    let warning: string | null = null;
    try {
      await db.transaction(async (tx) => {
        const b = await lockBooking(tx, req.params.id, actor.outletId);
        if (b.status !== 'CONFIRMED') throw conflict('NOT_CONFIRMED', 'Hanya booking Confirmed yang bisa ditandai datang.');
        if (b.sessionId) throw conflict('ALREADY_ARRIVED', 'Booking ini sudah ditautkan ke tagihan.');
        if (b.releasedAt) throw conflict('RELEASED', 'Slot booking ini sudah dilepas. Pindahkan jadwal dulu bila pelanggan tetap datang.');
        let sessionId: string;
        if (input.sessionId) {
          const s = await lockSession(tx, input.sessionId, actor.outletId);
          requireOpen(s);
          const [other] = await tx.select({ code: bookings.code }).from(bookings).where(eq(bookings.sessionId, s.id));
          if (other) throw conflict('SESSION_LINKED', `Tagihan ${s.billNo} sudah ditautkan ke booking ${other.code}.`);
          const [t] = s.tableId ? await tx.select({ floorId: diningTables.floorId }).from(diningTables).where(eq(diningTables.id, s.tableId)) : [];
          const samePlace = b.kind === 'TABLE' ? s.tableId === b.tableId : t?.floorId === b.floorId;
          if (!samePlace) warning = 'Tagihan ini bukan di tempat yang dipesan. Periksa lagi bila perlu.';
          sessionId = s.id;
        } else {
          if (!actorCan(actor, ['pos.order.manage'])) throw forbidden('Anda tidak punya izin membuka tagihan.');
          const [t] = await tx.select({ id: diningTables.id, floorId: diningTables.floorId }).from(diningTables).where(and(eq(diningTables.id, input.tableId!), eq(diningTables.outletId, actor.outletId)));
          if (!t) throw badRequest('VALIDATION_ERROR', 'Meja tidak ditemukan.', { tableId: 'Meja tidak ditemukan.' });
          const ok = b.kind === 'TABLE' ? t.id === b.tableId : t.floorId === b.floorId;
          if (!ok) throw badRequest('VALIDATION_ERROR', 'Pilih meja yang dipesan booking ini.', { tableId: 'Bukan meja booking ini.' });
          await ops.openSession(tx, actor, { id: input.newSessionId!, kind: 'DINE_IN', tableId: t.id, customerName: b.customerName, guestCount: input.guestCount ?? b.guestEstimate });
          sessionId = input.newSessionId!;
        }
        const now = new Date();
        await tx.update(bookings).set({ sessionId, arrivedAt: now, updatedAt: now }).where(eq(bookings.id, b.id));
        const [s] = await tx.select({ billNo: tableSessions.billNo }).from(tableSessions).where(eq(tableSessions.id, sessionId));
        await addEvent(tx, b.id, 'ARRIVED', actor.userId, `Tagihan ${s!.billNo}`);
        await writeAudit(tx, req, { action: 'booking.arrived', entityType: 'booking', entityId: b.id, after: { code: b.code, billNo: s!.billNo } });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'table_sessions_one_open_per_table_uq')) throw conflict('TABLE_OCCUPIED', 'Meja ini baru saja dibuka di perangkat lain. Muat ulang.');
      if (isUniqueViolation(err, 'bookings_session_uq')) throw conflict('SESSION_LINKED', 'Tagihan ini sudah ditautkan ke booking lain.');
      throw err;
    }
    return { ...(await bookingResponse(db, req, req.params.id)), warning };
  });

  /**
   * Pakai DP sebagai pembayaran terdahulu di tagihan POS (bukan diskon). Jumlah kosong = sebanyak mungkin
   * (sisa DP atau sisa tagihan, mana yang lebih kecil). Tagihan otomatis lunas bila sudah tertutup.
   */
  app.post<IdParams>('/pos/sessions/:id/deposit', { config: { permission: 'pos.payment.take' } }, async (req, reply): Promise<SessionDetail> => {
    const input = parse(applyDepositSchema, req.body);
    const actor = actorFromRequest(req);
    let created = false;
    await db.transaction(async (tx) => {
      const s = await lockSession(tx, req.params.id, actor.outletId);
      const [dup] = await tx.select({ sessionId: payments.sessionId }).from(payments).where(eq(payments.id, input.paymentId));
      if (dup) {
        if (dup.sessionId !== s.id) throw conflict('ID_CONFLICT', 'ID pembayaran bentrok. Muat ulang halaman.');
        return;
      }
      requireOpen(s);
      const [link] = await tx.select({ id: bookings.id }).from(bookings).where(eq(bookings.sessionId, s.id));
      if (!link) throw conflict('NO_BOOKING', 'Tagihan ini tidak ditautkan ke booking.');
      const b = await lockBooking(tx, link.id, actor.outletId);
      const t = await refreshTotals(tx, s);
      if (t.total !== input.expectedTotal) throw conflict('TOTAL_CHANGED', `Total tagihan berubah menjadi ${fmtRp(t.total)}. Periksa lagi.`);
      if (t.lines.every((l) => l.activeQty === 0)) throw conflict('EMPTY_BILL', 'Tagihan belum berisi item aktif.');
      const pays = await tx.select().from(payments).where(eq(payments.sessionId, s.id));
      const remaining = paymentSummary(t.total, pays).remaining;
      const available = (await depositSummaries(tx, [b.id])).get(b.id)!.available;
      if (available <= 0) throw conflict('NO_DEPOSIT', 'Tidak ada sisa DP terverifikasi yang bisa dipakai.');
      if (remaining <= 0) throw conflict('NOTHING_DUE', 'Tagihan sudah tertutup oleh pembayaran yang ada.');
      const amount = input.amount ?? Math.min(available, remaining);
      if (amount > available) throw badRequest('VALIDATION_ERROR', `Sisa DP hanya ${fmtRp(available)}.`, { amount: `Maksimal ${fmtRp(available)}.` });
      if (amount > remaining) throw badRequest('VALIDATION_ERROR', `Melebihi sisa tagihan ${fmtRp(remaining)}.`, { amount: `Maksimal ${fmtRp(remaining)}.` });
      await tx.insert(payments).values({
        id: input.paymentId,
        outletId: actor.outletId,
        sessionId: s.id,
        method: 'DEPOSIT',
        amount,
        status: 'VERIFIED',
        bookingId: b.id,
        recordedBy: actor.userId,
        createdAt: actor.at,
        verifiedBy: actor.userId,
        verifiedAt: actor.at,
      });
      created = true;
      await addEvent(tx, b.id, 'DEPOSIT_APPLIED', actor.userId, `${fmtRp(amount)} ke tagihan ${s.billNo}`);
      await writeAudit(tx, actor, { action: 'pos.payment.recorded', entityType: 'payment', entityId: input.paymentId, after: { billNo: s.billNo, method: 'DEPOSIT', booking: b.code, amount, status: 'VERIFIED' } });
      await trySettle(tx, actor, s);
    });
    if (created) reply.status(201);
    return sessionDetail(db, req.params.id, actor.outletId);
  });

  // ---------------- Batal & keputusan DP ----------------

  /**
   * Batalkan booking. Staf: hanya Draft tanpa DP. Owner: boleh Draft/Confirmed; sisa DP terverifikasi
   * wajib diputuskan seluruhnya (dikembalikan dan/atau hangus). DP transfer/QRIS yang belum diverifikasi ikut dibatalkan.
   */
  app.post<IdParams>('/bookings/:id/cancel', MANAGE, async (req): Promise<BookingRow> => {
    const input = parse(bookingCancelSchema, req.body);
    const a = req.auth!;
    await db.transaction(async (tx) => {
      const b = await lockBooking(tx, req.params.id, a.outletId);
      requireActive(b);
      if (b.sessionId) throw conflict('ALREADY_ARRIVED', 'Pelanggan sudah datang dan tagihannya masih terbuka. Selesaikan atau batalkan tagihannya dulu.');
      const deps = await tx.select().from(bookingDeposits).where(eq(bookingDeposits.bookingId, b.id)).for('update');
      const pending = deps.filter((d) => d.status === 'UNVERIFIED');
      if (pending.some((d) => d.method === 'CASH')) throw conflict('PENDING_CASH_DEPOSIT', 'Ada DP tunai yang belum diverifikasi. Verifikasi atau batalkan DP itu dulu.');
      const sum = (await depositSummaries(tx, [b.id])).get(b.id)!;
      const decided = input.refundAmount + input.forfeitAmount;
      if (!a.isOwner) {
        if (b.status !== 'DRAFT' || sum.verified > 0 || pending.length > 0) {
          throw forbidden('Booking yang sudah ada DP-nya hanya bisa dibatalkan Owner (Owner memutuskan DP dikembalikan atau hangus).');
        }
        if (decided > 0) throw forbidden('Keputusan DP hanya oleh Owner.');
      }
      if (decided !== sum.available) {
        const msg = `Sisa DP ${fmtRp(sum.available)} harus diputuskan seluruhnya (dikembalikan + hangus = ${fmtRp(sum.available)}).`;
        throw badRequest('VALIDATION_ERROR', msg, { refundAmount: msg });
      }
      const now = new Date();
      for (const d of pending) {
        await tx.update(bookingDeposits).set({ status: 'VOID', voidedBy: a.userId, voidedAt: now, voidReason: `Booking dibatalkan: ${input.reason}` }).where(eq(bookingDeposits.id, d.id));
        await addEvent(tx, b.id, 'DEPOSIT_VOIDED', a.userId, `${d.no} · ${fmtRp(d.amount)} · belum diverifikasi, ikut dibatalkan`);
      }
      await settleDeposit(tx, req, b, input);
      await releaseLocks(tx, b.id, now);
      await tx.update(bookings).set({ status: 'CANCELLED', cancelledAt: now, cancelledBy: a.userId, cancelReason: input.reason, updatedAt: now }).where(eq(bookings.id, b.id));
      await addEvent(tx, b.id, 'CANCELLED', a.userId, input.reason);
      await writeAudit(tx, req, {
        action: 'booking.cancelled',
        entityType: 'booking',
        entityId: b.id,
        reason: input.reason,
        before: bookingAuditView(b),
        after: { refund: input.refundAmount, refundMethod: input.refundMethod, forfeit: input.forfeitAmount, voidedPending: pending.map((d) => d.no) },
      });
    });
    return bookingResponse(db, req, req.params.id);
  });

  /** Sisa DP setelah tagihan lunas: Owner memutuskan dikembalikan dan/atau hangus. */
  app.post<IdParams>('/bookings/:id/settle-deposit', OWNER, async (req): Promise<BookingRow> => {
    const input = parse(depositSettleSchema, req.body);
    await db.transaction(async (tx) => {
      const b = await lockBooking(tx, req.params.id, req.auth!.outletId);
      if (b.status !== 'COMPLETED') {
        throw conflict('NOT_COMPLETED', b.status === 'CANCELLED' ? 'Booking ini sudah dibatalkan.' : 'Untuk booking yang belum selesai, pakai DP di tagihan atau batalkan booking.');
      }
      const sum = (await depositSummaries(tx, [b.id])).get(b.id)!;
      const decided = input.refundAmount + input.forfeitAmount;
      if (decided <= 0) throw badRequest('VALIDATION_ERROR', 'Isi nominal yang dikembalikan atau hangus.', { refundAmount: 'Isi nominal.' });
      if (decided > sum.available) throw badRequest('VALIDATION_ERROR', `Sisa DP hanya ${fmtRp(sum.available)}.`, { refundAmount: `Maksimal ${fmtRp(sum.available)}.` });
      await settleDeposit(tx, req, b, input);
      await writeAudit(tx, req, { action: 'booking.deposit.settled', entityType: 'booking', entityId: b.id, reason: input.reason, after: { code: b.code, refund: input.refundAmount, refundMethod: input.refundMethod, forfeit: input.forfeitAmount } });
    });
    return bookingResponse(db, req, req.params.id);
  });

  // ---------------- Alat rusak saat booking ----------------

  app.post<IdParams>('/bookings/:id/incidents', { config: { anyPermission: ['booking.manage', 'karaoke.operate'] } }, async (req, reply): Promise<BookingRow> => {
    const input = parse(incidentSchema, req.body);
    const a = req.auth!;
    const [dup] = await db.select({ bookingId: bookingIncidents.bookingId }).from(bookingIncidents).where(and(eq(bookingIncidents.outletId, a.outletId), eq(bookingIncidents.clientId, input.clientId)));
    if (dup) return bookingResponse(db, req, dup.bookingId);
    await db.transaction(async (tx) => {
      const b = await lockBooking(tx, req.params.id, a.outletId);
      if (input.assetId) {
        const [x] = await tx.select({ id: assets.id }).from(assets).where(and(eq(assets.id, input.assetId), eq(assets.outletId, a.outletId)));
        if (!x) throw badRequest('VALIDATION_ERROR', 'Aset tidak ditemukan.', { assetId: 'Aset tidak ditemukan.' });
      }
      const id = newId();
      await tx.insert(bookingIncidents).values({
        id,
        outletId: a.outletId,
        clientId: input.clientId,
        bookingId: b.id,
        assetId: input.assetId,
        problem: input.problem,
        solution: input.solution,
        compensation: input.compensation,
        needsOwnerApproval: input.needsOwnerApproval,
        recordedBy: a.userId,
      });
      await addEvent(tx, b.id, 'INCIDENT', a.userId, input.problem);
      await writeAudit(tx, req, { action: 'booking.incident.recorded', entityType: 'booking_incident', entityId: id, after: { booking: b.code, ...input } });
    });
    reply.status(201);
    return bookingResponse(db, req, req.params.id);
  });

  app.post<IdParams>('/bookings/incidents/:id/approve', OWNER, async (req): Promise<BookingRow> => {
    const { note } = parse(incidentApproveSchema, req.body);
    let bookingId = '';
    await db.transaction(async (tx) => {
      const [i] = await tx
        .select()
        .from(bookingIncidents)
        .where(and(eq(bookingIncidents.id, req.params.id), eq(bookingIncidents.outletId, req.auth!.outletId)))
        .for('update');
      if (!i) throw notFound('Catatan tidak ditemukan.');
      bookingId = i.bookingId;
      if (!i.needsOwnerApproval) throw conflict('NO_APPROVAL_NEEDED', 'Catatan ini tidak memerlukan persetujuan.');
      if (i.approvedAt) throw conflict('ALREADY_APPROVED', 'Sudah disetujui.');
      await tx.update(bookingIncidents).set({ approvedBy: req.auth!.userId, approvedAt: new Date(), approvalNote: note }).where(eq(bookingIncidents.id, i.id));
      await addEvent(tx, i.bookingId, 'INCIDENT_APPROVED', req.auth!.userId, note);
      await writeAudit(tx, req, { action: 'booking.incident.approved', entityType: 'booking_incident', entityId: i.id, reason: note, after: { compensation: i.compensation } });
    });
    return bookingResponse(db, req, bookingId);
  });
};

/** Dipakai rute lain (karaoke): booking terbaru yang ditautkan ke tagihan. */
export async function bookingOfSession(db: DbOrTx, sessionId: string): Promise<{ id: string; code: string; customerName: string } | null> {
  const [b] = await db.select({ id: bookings.id, code: bookings.code, customerName: bookings.customerName }).from(bookings).where(eq(bookings.sessionId, sessionId)).orderBy(desc(bookings.createdAt)).limit(1);
  return b ?? null;
}
