/**
 * Karaoke (Blueprint §5.4, §16). CONFIRMED: minimum order Rp200.000 per kelompok sebelum pajak,
 * gratis 1 jam, peringatan 10 menit sebelum habis, tanpa pemutusan otomatis, ekstensi dicatat
 * (durasi + tarif) sebelum dimulai. Tarif ekstensi = TBD 3: kosong sampai Owner mengisi di Pengaturan.
 *
 * PROPOSED (bisa diubah Owner):
 * - Satu karaoke berjalan dalam satu waktu (TV karaoke hanya satu).
 * - Minimum order dicek saat aktivasi; di bawah minimum hanya dengan izin Owner/wewenang + catatan.
 * - Biaya ekstensi masuk tagihan POS sebagai biaya tambahan (tidak didiskon, tidak dipajaki sampai Owner memutuskan).
 * - Staf memakai tarif dari Pengaturan; hanya Owner yang boleh mengetik tarif lain.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, inArray, max } from 'drizzle-orm';
import {
  extensionAmount,
  karaokeEndsAt,
  karaokeExtendSchema,
  karaokeOrderValue,
  karaokeStartSchema,
  karaokeTimer,
  karaokeVoidSchema,
  localParts,
  type BookingSettings,
  type KaraokeCandidate,
  type KaraokeResponse,
  type KaraokeRow,
} from '@pos/shared';
import type { Deps } from '../app';
import type { DbOrTx, Tx } from '../db/client';
import { bookingEvents, bookings, diningTables, karaokeExtensions, karaokeSessions, tableSessions } from '../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { hasScope } from '../lib/inventory';
import { readBookingSettings } from '../lib/booking';
import { conflictMessage, slotConflicts } from '../lib/booking-slots';
import { fmtRp } from '../lib/booking-view';
import { isUniqueViolation, lockSession, outletTimezone, placeLabel, refreshTotals, requireOpen, sessionTotals, userNames } from '../lib/pos';

type IdParams = { Params: { id: string } };
const OPERATE = { config: { permission: 'karaoke.operate' } };
const KARAOKE_ANY = ['karaoke.operate', 'booking.manage'] as const;

type KaraokeRecord = typeof karaokeSessions.$inferSelect;

async function karaokeRows(db: DbOrTx, req: FastifyRequest, list: readonly KaraokeRecord[], settings: BookingSettings): Promise<KaraokeRow[]> {
  if (list.length === 0) return [];
  const ids = list.map((k) => k.id);
  const sids = [...new Set(list.map((k) => k.tableSessionId))];
  const bids = [...new Set(list.map((k) => k.bookingId).filter((x): x is string => !!x))];
  const [exts, sess, bks] = await Promise.all([
    db.select().from(karaokeExtensions).where(inArray(karaokeExtensions.karaokeSessionId, ids)).orderBy(asc(karaokeExtensions.seq)),
    db
      .select({ id: tableSessions.id, billNo: tableSessions.billNo, kind: tableSessions.kind, status: tableSessions.status, customerName: tableSessions.customerName, code: diningTables.code })
      .from(tableSessions)
      .leftJoin(diningTables, eq(diningTables.id, tableSessions.tableId))
      .where(inArray(tableSessions.id, sids)),
    bids.length ? db.select({ id: bookings.id, code: bookings.code, customerName: bookings.customerName }).from(bookings).where(inArray(bookings.id, bids)) : Promise.resolve([]),
  ]);
  const names = await userNames(db, [...list.flatMap((k) => [k.startedBy, k.overrideBy, k.endedBy]), ...exts.flatMap((e) => [e.recordedBy, e.voidedBy])]);
  const name = (id: string | null) => (id ? (names.get(id) ?? '-') : null);
  const sessionById = new Map(sess.map((s) => [s.id, s]));
  const bookingById = new Map(bks.map((b) => [b.id, b]));
  const now = new Date();
  const me = req.auth!.userId;
  return list.map((k) => {
    const s = sessionById.get(k.tableSessionId)!;
    const b = k.bookingId ? bookingById.get(k.bookingId) : undefined;
    const mine = exts.filter((e) => e.karaokeSessionId === k.id);
    const active = mine.filter((e) => e.status === 'ACTIVE');
    const endsAt = karaokeEndsAt(k.startedAt, k.freeMinutes, active.map((e) => e.minutes));
    return {
      id: k.id,
      sessionId: k.tableSessionId,
      billNo: s.billNo,
      place: placeLabel(s.kind, s.code, s.customerName),
      sessionStatus: s.status as KaraokeRow['sessionStatus'],
      bookingId: k.bookingId,
      bookingCode: b?.code ?? null,
      customerName: b?.customerName ?? s.customerName,
      status: k.status as KaraokeRow['status'],
      startedAt: k.startedAt.toISOString(),
      startedByName: name(k.startedBy) ?? '-',
      freeMinutes: k.freeMinutes,
      endsAt: endsAt.toISOString(),
      timer: k.status === 'RUNNING' ? karaokeTimer(endsAt, now, settings.karaokeWarningMinutes) : null,
      orderValueAtStart: k.orderValueAtStart,
      minOrder: k.minOrder,
      minOrderMet: k.minOrderMet,
      overrideByName: name(k.overrideBy),
      overrideNote: k.overrideNote,
      extensions: mine.map((e) => ({
        id: e.id,
        seq: e.seq,
        minutes: e.minutes,
        ratePerHour: e.ratePerHour,
        amount: e.amount,
        startsAt: e.startsAt.toISOString(),
        endsAt: e.endsAt.toISOString(),
        status: e.status as 'ACTIVE' | 'VOID',
        recordedByName: name(e.recordedBy) ?? '-',
        recordedAt: e.recordedAt.toISOString(),
        voidReason: e.voidReason,
        voidedByName: name(e.voidedBy),
        paid: s.status === 'PAID',
        canVoid: e.status === 'ACTIVE' && s.status === 'OPEN' && (req.auth!.isOwner || (e.recordedBy === me && e.startsAt.getTime() > now.getTime())),
      })),
      extensionTotal: active.reduce((n, e) => n + e.amount, 0),
      endedAt: k.endedAt?.toISOString() ?? null,
      endedByName: name(k.endedBy),
    };
  });
}

async function lockKaraoke(tx: Tx, id: string, outletId: string): Promise<KaraokeRecord> {
  const [k] = await tx
    .select()
    .from(karaokeSessions)
    .where(and(eq(karaokeSessions.id, id), eq(karaokeSessions.outletId, outletId)))
    .for('update');
  if (!k) throw notFound('Karaoke tidak ditemukan.');
  return k;
}

export const karaokeRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  const one = async (req: FastifyRequest, id: string): Promise<KaraokeRow> => {
    const [k] = await db.select().from(karaokeSessions).where(and(eq(karaokeSessions.id, id), eq(karaokeSessions.outletId, req.auth!.outletId)));
    if (!k) throw notFound('Karaoke tidak ditemukan.');
    return (await karaokeRows(db, req, [k], await readBookingSettings(db, req.auth!.outletId)))[0]!;
  };

  app.get('/karaoke', { config: { anyPermission: KARAOKE_ANY } }, async (req): Promise<KaraokeResponse> => {
    const outletId = req.auth!.outletId;
    const settings = await readBookingSettings(db, outletId);
    const running = await db.select().from(karaokeSessions).where(and(eq(karaokeSessions.outletId, outletId), eq(karaokeSessions.status, 'RUNNING')));
    const recent = await db
      .select()
      .from(karaokeSessions)
      .where(and(eq(karaokeSessions.outletId, outletId), eq(karaokeSessions.status, 'ENDED')))
      .orderBy(desc(karaokeSessions.endedAt))
      .limit(20);
    const open = await db
      .select({ id: tableSessions.id, billNo: tableSessions.billNo, kind: tableSessions.kind, customerName: tableSessions.customerName, code: diningTables.code })
      .from(tableSessions)
      .leftJoin(diningTables, eq(diningTables.id, tableSessions.tableId))
      .where(and(eq(tableSessions.outletId, outletId), eq(tableSessions.status, 'OPEN')))
      .orderBy(asc(tableSessions.openedAt));
    const linked = open.length
      ? await db
          .select({ id: bookings.id, code: bookings.code, sessionId: bookings.sessionId })
          .from(bookings)
          .where(inArray(bookings.sessionId, open.map((o) => o.id)))
      : [];
    const bySession = new Map(linked.map((b) => [b.sessionId!, b]));
    const candidates: KaraokeCandidate[] = [];
    for (const o of open) {
      const [s] = await db.select().from(tableSessions).where(eq(tableSessions.id, o.id));
      const t = await sessionTotals(db, s!);
      const b = bySession.get(o.id);
      candidates.push({ sessionId: o.id, billNo: o.billNo, place: placeLabel(o.kind, o.code, o.customerName), orderValue: karaokeOrderValue(t), bookingId: b?.id ?? null, bookingCode: b?.code ?? null });
    }
    const a = req.auth!;
    return {
      running: await karaokeRows(db, req, running, settings),
      recent: await karaokeRows(db, req, recent, settings),
      candidates,
      settings,
      perms: { operate: a.isOwner || a.permissions.has('karaoke.operate'), override: hasScope(req, 'karaoke.min_order_override'), owner: a.isOwner },
      serverTime: new Date().toISOString(),
    };
  });

  /** Aktivasi karaoke untuk satu tagihan terbuka. Nilai pesanan saat itu disimpan sebagai bukti minimum order. */
  app.post('/karaoke/start', OPERATE, async (req, reply): Promise<KaraokeRow> => {
    const input = parse(karaokeStartSchema, req.body);
    const a = req.auth!;
    const id = newId();
    try {
      await db.transaction(async (tx) => {
        const s = await lockSession(tx, input.sessionId, a.outletId);
        requireOpen(s);
        const settings = await readBookingSettings(tx, a.outletId);
        const t = await sessionTotals(tx, s);
        const orderValue = karaokeOrderValue(t);
        const met = orderValue >= settings.karaokeMinOrder;
        let overrideBy: string | null = null;
        if (!met) {
          if (!hasScope(req, 'karaoke.min_order_override')) {
            throw conflict(
              'MIN_ORDER',
              `Pesanan baru ${fmtRp(orderValue)} (sebelum pajak). Minimum order karaoke ${fmtRp(settings.karaokeMinOrder)}. Tambah pesanan dulu, atau minta izin Owner.`,
            );
          }
          if (!input.overrideNote) throw badRequest('VALIDATION_ERROR', 'Tulis alasan mengizinkan karaoke di bawah minimum order.', { overrideNote: 'Wajib diisi.' });
          overrideBy = a.userId;
        }
        let bookingId = input.bookingId;
        const [linked] = await tx.select({ id: bookings.id, code: bookings.code }).from(bookings).where(eq(bookings.sessionId, s.id));
        if (bookingId && linked && bookingId !== linked.id) throw badRequest('VALIDATION_ERROR', 'Booking tidak sesuai dengan tagihan.', { bookingId: 'Booking tidak sesuai.' });
        if (bookingId && !linked) {
          const [b] = await tx.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.id, bookingId), eq(bookings.outletId, a.outletId)));
          if (!b) throw badRequest('VALIDATION_ERROR', 'Booking tidak ditemukan.', { bookingId: 'Booking tidak ditemukan.' });
        }
        bookingId = bookingId ?? linked?.id ?? null;
        const now = new Date();
        await tx.insert(karaokeSessions).values({
          id,
          outletId: a.outletId,
          tableSessionId: s.id,
          bookingId,
          startedAt: now,
          startedBy: a.userId,
          freeMinutes: settings.karaokeFreeMinutes,
          minOrder: settings.karaokeMinOrder,
          orderValueAtStart: orderValue,
          minOrderMet: met,
          overrideBy,
          overrideNote: met ? null : input.overrideNote,
        });
        if (bookingId) {
          await tx.insert(bookingEvents).values({ id: newId(), bookingId, kind: 'KARAOKE_STARTED', note: `Tagihan ${s.billNo}`, by: a.userId, at: now });
        }
        await writeAudit(tx, req, {
          action: met ? 'karaoke.started' : 'karaoke.started_below_minimum',
          entityType: 'karaoke_session',
          entityId: id,
          reason: met ? null : input.overrideNote,
          after: { billNo: s.billNo, orderValue, minOrder: settings.karaokeMinOrder, freeMinutes: settings.karaokeFreeMinutes },
        });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'karaoke_one_running_uq')) throw conflict('KARAOKE_RUNNING', 'Masih ada karaoke yang berjalan. Selesaikan dulu sebelum memulai yang baru.');
      throw err;
    }
    reply.status(201);
    return one(req, id);
  });

  /** Catat ekstensi SEBELUM dimulai: durasi + tarif. Biayanya langsung masuk tagihan POS. */
  app.post<IdParams>('/karaoke/:id/extend', OPERATE, async (req, reply): Promise<KaraokeRow> => {
    const input = parse(karaokeExtendSchema, req.body);
    const a = req.auth!;
    const [dup] = await db.select({ k: karaokeExtensions.karaokeSessionId }).from(karaokeExtensions).where(and(eq(karaokeExtensions.outletId, a.outletId), eq(karaokeExtensions.clientId, input.clientId)));
    if (dup) return one(req, dup.k);
    await db.transaction(async (tx) => {
      const k = await lockKaraoke(tx, req.params.id, a.outletId);
      if (k.status !== 'RUNNING') throw conflict('KARAOKE_ENDED', 'Karaoke ini sudah selesai.');
      const s = await lockSession(tx, k.tableSessionId, a.outletId);
      requireOpen(s);
      const settings = await readBookingSettings(tx, a.outletId);
      if (!a.isOwner) {
        if (settings.karaokeExtensionRatePerHour === null) {
          throw conflict('RATE_NOT_SET', 'Tarif ekstensi karaoke belum diisi Owner di Pengaturan. Minta Owner mengisi tarifnya dulu.');
        }
        if (input.ratePerHour !== settings.karaokeExtensionRatePerHour) {
          throw forbidden(`Tarif ekstensi mengikuti Pengaturan (${fmtRp(settings.karaokeExtensionRatePerHour)}/jam). Hanya Owner yang bisa memakai tarif lain.`);
        }
      }
      const active = await tx
        .select({ minutes: karaokeExtensions.minutes })
        .from(karaokeExtensions)
        .where(and(eq(karaokeExtensions.karaokeSessionId, k.id), eq(karaokeExtensions.status, 'ACTIVE')));
      const startsAt = karaokeEndsAt(k.startedAt, k.freeMinutes, active.map((e) => e.minutes));
      const endsAt = new Date(startsAt.getTime() + input.minutes * 60_000);
      // Lantai tidak boleh bentrok dengan booking Confirmed lain.
      if (s.tableId) {
        const [t] = await tx.select({ floorId: diningTables.floorId }).from(diningTables).where(eq(diningTables.id, s.tableId));
        const target = { kind: 'TABLE' as const, floorId: t!.floorId, tableId: s.tableId };
        const conflicts = await slotConflicts(tx, a.outletId, target, [`table:${s.tableId}`], startsAt, endsAt, k.bookingId);
        if (conflicts.length) throw conflict('SLOT_TAKEN', `Ekstensi tidak bisa: ${conflictMessage(conflicts, await outletTimezone(tx, a.outletId))}`);
      }
      const [{ seq } = { seq: 0 }] = await tx.select({ seq: max(karaokeExtensions.seq) }).from(karaokeExtensions).where(eq(karaokeExtensions.karaokeSessionId, k.id));
      const amount = extensionAmount(input.ratePerHour, input.minutes);
      const id = newId();
      await tx.insert(karaokeExtensions).values({
        id,
        outletId: a.outletId,
        karaokeSessionId: k.id,
        tableSessionId: s.id,
        clientId: input.clientId,
        seq: (seq ?? 0) + 1,
        minutes: input.minutes,
        ratePerHour: input.ratePerHour,
        amount,
        startsAt,
        endsAt,
        recordedBy: a.userId,
      });
      const totals = await refreshTotals(tx, s);
      const tz = await outletTimezone(tx, a.outletId);
      await writeAudit(tx, req, {
        action: 'karaoke.extended',
        entityType: 'karaoke_extension',
        entityId: id,
        after: {
          billNo: s.billNo,
          minutes: input.minutes,
          ratePerHour: input.ratePerHour,
          rateFromSettings: settings.karaokeExtensionRatePerHour === input.ratePerHour,
          amount,
          from: localParts(startsAt, tz).time,
          to: localParts(endsAt, tz).time,
          newTotal: totals.total,
        },
      });
    });
    reply.status(201);
    return one(req, req.params.id);
  });

  /** Batalkan ekstensi yang salah catat: pencatat sebelum ekstensi dimulai, atau Owner. Tagihan dihitung ulang. */
  app.post<IdParams>('/karaoke/extensions/:id/void', OPERATE, async (req): Promise<KaraokeRow> => {
    const { reason } = parse(karaokeVoidSchema, req.body);
    const a = req.auth!;
    let karaokeId = '';
    await db.transaction(async (tx) => {
      const [ref] = await tx.select().from(karaokeExtensions).where(and(eq(karaokeExtensions.id, req.params.id), eq(karaokeExtensions.outletId, a.outletId)));
      if (!ref) throw notFound('Ekstensi tidak ditemukan.');
      karaokeId = ref.karaokeSessionId;
      const s = await lockSession(tx, ref.tableSessionId, a.outletId);
      requireOpen(s);
      const [e] = await tx.select().from(karaokeExtensions).where(eq(karaokeExtensions.id, ref.id)).for('update');
      if (e!.status !== 'ACTIVE') throw conflict('ALREADY_VOID', 'Ekstensi ini sudah dibatalkan.');
      if (!a.isOwner && !(e!.recordedBy === a.userId && e!.startsAt.getTime() > Date.now())) {
        throw forbidden('Ekstensi yang sudah berjalan atau dicatat orang lain hanya bisa dibatalkan Owner.');
      }
      await tx.update(karaokeExtensions).set({ status: 'VOID', voidedBy: a.userId, voidedAt: new Date(), voidReason: reason }).where(eq(karaokeExtensions.id, e!.id));
      const totals = await refreshTotals(tx, s);
      await writeAudit(tx, req, { action: 'karaoke.extension.voided', entityType: 'karaoke_extension', entityId: e!.id, reason, after: { billNo: s.billNo, amount: e!.amount, newTotal: totals.total } });
    });
    return one(req, karaokeId);
  });

  /** Selesai karaoke (manual; tidak ada pemutusan otomatis). */
  app.post<IdParams>('/karaoke/:id/end', OPERATE, async (req): Promise<KaraokeRow> => {
    await db.transaction(async (tx) => {
      const k = await lockKaraoke(tx, req.params.id, req.auth!.outletId);
      if (k.status !== 'RUNNING') throw conflict('KARAOKE_ENDED', 'Karaoke ini sudah selesai.');
      await tx.update(karaokeSessions).set({ status: 'ENDED', endedAt: new Date(), endedBy: req.auth!.userId }).where(eq(karaokeSessions.id, k.id));
      await writeAudit(tx, req, { action: 'karaoke.ended', entityType: 'karaoke_session', entityId: k.id });
    });
    return one(req, req.params.id);
  });
};
