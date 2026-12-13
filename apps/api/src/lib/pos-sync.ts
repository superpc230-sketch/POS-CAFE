/**
 * Sinkronisasi Tablet POS offline (Fase 2, Blueprint §1.3, doc 03 §4, doc 07).
 *
 * Tablet mengirim antrean event (outbox). Untuk setiap event server:
 *   1. Kirim ulang event yang sama → jawaban yang sama (id event = kunci idempoten), tidak menggandakan.
 *   2. Tanda tangan diperiksa: event harus dibuat oleh pengguna yang kuncinya ada di tablet ini.
 *   3. Bila ada event sebelumnya untuk tagihan/meja yang sama yang masih bermasalah → TERTAHAN (HELD),
 *      supaya urutan tidak kacau.
 *   4. Event diterapkan dengan aturan yang sama dengan kasir online (lib/pos-ops.ts).
 *      Gagal karena aturan (mis. total berubah, meja terisi) → KONFLIK untuk diperiksa Owner.
 *      Tidak ada data server yang ditimpa diam-diam.
 *   5. Semua event yang diterima disimpan (pos_sync_events, tidak bisa dihapus), apa pun hasilnya,
 *      sehingga tablet boleh menghapusnya dari antrean lokal.
 * Gangguan tak terduga (mis. database putus) → RETRY: tidak disimpan, tablet mengirim ulang nanti.
 *
 * Setiap event diproses dalam transaksinya sendiri dengan baris perangkat dikunci (FOR UPDATE),
 * jadi event dari satu tablet selalu diproses berurutan walau tablet mengirim dua kali bersamaan.
 */
import type { FastifyRequest } from 'fastify';
import { and, asc, desc, eq, gt, inArray, lt, ne, sql } from 'drizzle-orm';
import {
  cancelReasonLabel,
  DEVICE_BILL_NO_RE,
  effectiveEventTime,
  eventStreamKey,
  formatRupiah,
  parsePosEvent,
  paymentMethodLabel,
  posEventEnvelopeSchema,
  POS_EVENT_LABELS,
  POS_EVENT_PERMISSIONS,
  SYNC_FORCEABLE_CODES,
  type ParsedPosEvent,
  type PosEventEnvelope,
  type PosEventType,
  type PosSyncResult,
  type SyncIssueRow,
} from '@pos/shared';
import type { Db, DbOrTx, Tx } from '../db/client';
import { devices, diningTables, posSyncEvents, tableSessions, users } from '../db/schema';
import { loadUserGrants } from '../auth/sessions';
import { AppError, badRequest, conflict, notFound } from './errors';
import { actorCan, type Actor } from './actor';
import { writeAudit } from './audit';
import { findDeviceKey, touchDeviceKey, verifyEventSignature } from './device-keys';
import { isUniqueViolation, pgError, userNames } from './pos';
import * as ops from './pos-ops';

type EventRow = typeof posSyncEvents.$inferSelect;
type StoredStatus = EventRow['status'];

export interface SyncDevice {
  id: string;
  outletId: string;
  name: string;
  billPrefix: string;
}

/** Event yang belum selesai (menahan event berikutnya di tagihan yang sama). */
export const OPEN_STATUSES = ['CONFLICT', 'HELD', 'REJECTED'] as const;
/** Kode penolakan yang berarti isi event tidak bisa dipercaya: hanya bisa dibuang. */
const UNTRUSTED_CODES = new Set(['BAD_SIGNATURE', 'INVALID_EVENT', 'USER_UNKNOWN']);
/** Batas waktu aksi offline yang diterima apa adanya (PROPOSED, doc 08). */
export const MAX_EVENT_AGE_MS = 7 * 86_400_000;
/** Jam tablet boleh sedikit di depan server (jeda jaringan). */
const FUTURE_TOLERANCE_MS = 2 * 60_000;
/** Selisih jam tablet yang dicatat sebagai peringatan untuk Owner. */
const CLOCK_WARN_MS = 5 * 60_000;

interface Outcome {
  status: StoredStatus;
  code: string | null;
  message: string | null;
  warnings: string[];
  effectiveAt: Date | null;
}

const fmtRp = (n: number) => `Rp${formatRupiah(n)}`;

function toResult(row: Pick<EventRow, 'id' | 'seq' | 'status' | 'code' | 'message' | 'warnings'>): PosSyncResult {
  return { id: row.id, seq: row.seq, status: row.status, code: row.code, message: row.message, warnings: row.warnings ?? [] };
}

/** Waktu aksi yang disimpan: jam tablet + koreksi, dibatasi ke [sekarang − 7 hari, sekarang]. */
export function clampEventTime(e: Pick<PosEventEnvelope, 'deviceTime' | 'clockOffsetMs'>, now: Date): { at: Date; warnings: string[] } {
  const warnings: string[] = [];
  let at = effectiveEventTime(e);
  if (Math.abs(e.clockOffsetMs) > CLOCK_WARN_MS) {
    warnings.push(`Jam tablet selisih ${Math.round(Math.abs(e.clockOffsetMs) / 60_000)} menit dari jam server; waktu aksi sudah dikoreksi.`);
  }
  if (at.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) {
    warnings.push('Waktu aksi menurut tablet ada di masa depan; dicatat memakai jam server.');
    at = now;
  } else if (at.getTime() > now.getTime()) {
    at = now;
  } else if (at.getTime() < now.getTime() - MAX_EVENT_AGE_MS) {
    warnings.push('Waktu aksi menurut tablet lebih dari 7 hari lalu; dicatat sebagai 7 hari lalu.');
    at = new Date(now.getTime() - MAX_EVENT_AGE_MS);
  }
  return { at, warnings };
}

// ---------------- Menerapkan satu event ke data POS ----------------

async function applyEvent(tx: Tx, a: Actor, device: SyncDevice, e: ParsedPosEvent, force: boolean): Promise<string[]> {
  const opts = { force };
  switch (e.type) {
    case 'session.open': {
      const p = e.payload;
      const warnings: string[] = [];
      let billNo: string | null = p.billNo;
      // Nomor tagihan tablet harus memakai huruf tablet ini; bila tidak, server memberi nomor baru.
      if (DEVICE_BILL_NO_RE.exec(p.billNo)?.[2] !== device.billPrefix) {
        warnings.push(`Nomor tagihan ${p.billNo} bukan milik tablet ini; diganti nomor dari server.`);
        billNo = null;
      }
      const r = await ops.openSession(
        tx,
        a,
        { id: p.sessionId, kind: p.kind, tableId: p.tableId, customerName: p.customerName ?? null, guestCount: p.guestCount ?? null, billNo, tax: p.tax },
        opts,
      );
      return [...warnings, ...r.warnings];
    }
    case 'order.send': {
      const p = e.payload;
      const r = await ops.sendBatch(
        tx,
        a,
        p.sessionId,
        {
          id: p.batchId,
          items: p.items.map((i) => ({
            id: i.itemId,
            menuItemId: i.menuItemId,
            qty: i.qty,
            note: i.note ?? null,
            snapshot: { name: i.name, unitPrice: i.unitPrice, station: i.station },
          })),
        },
        opts,
      );
      return r.warnings;
    }
    case 'item.check':
      return (await ops.checkItem(tx, a, e.payload.itemId, e.payload.checked, e.payload.sessionId)).warnings;
    case 'item.cancel': {
      const p = e.payload;
      return (await ops.cancelItem(tx, a, p.itemId, { id: p.cancellationId, qty: p.qty, reasonCode: p.reasonCode, note: p.note ?? null }, p.sessionId)).warnings;
    }
    case 'discount.add': {
      const p = e.payload;
      return (await ops.addDiscount(tx, a, p.sessionId, { id: p.discountId, orderItemId: p.orderItemId ?? null, kind: p.kind, value: p.value, reason: p.reason })).warnings;
    }
    case 'discount.remove':
      return (await ops.removeDiscount(tx, a, e.payload.discountId, e.payload.reason, e.payload.sessionId)).warnings;
    case 'payment.add': {
      const p = e.payload;
      // QRIS tidak pernah dicatat dari tablet yang sedang offline (Blueprint §1.3): uangnya belum bisa dicek.
      if (a.source === 'OFFLINE' && p.method === 'QRIS') throw conflict('QRIS_OFFLINE', 'Pembayaran QRIS tidak boleh dicatat saat tablet offline.');
      const r = await ops.addPayment(
        tx,
        a,
        p.sessionId,
        { id: p.paymentId, method: p.method, amount: p.amount, cashReceived: p.cashReceived ?? null, reference: p.reference ?? null, expectedTotal: p.expectedTotal },
        opts,
      );
      return r.warnings;
    }
    case 'payment.verify':
      if (a.source === 'OFFLINE') throw conflict('QRIS_OFFLINE', 'QRIS tidak boleh diverifikasi saat tablet offline.');
      return (await ops.verifyPayment(tx, a, e.payload.paymentId, e.payload.reference ?? null, e.payload.sessionId)).warnings;
    case 'payment.cancel':
      return (await ops.cancelPayment(tx, a, e.payload.paymentId, e.payload.reason, e.payload.sessionId)).warnings;
    case 'session.move':
      return (await ops.moveSession(tx, a, e.payload.sessionId, { toTableId: e.payload.toTableId, moveId: e.payload.moveId })).warnings;
    case 'session.update':
      return (await ops.updateSession(tx, a, e.payload.sessionId, { customerName: e.payload.customerName ?? null, guestCount: e.payload.guestCount ?? null })).warnings;
    case 'session.cancel':
      return (await ops.cancelSession(tx, a, e.payload.sessionId, e.payload.reason)).warnings;
    case 'session.settle':
      return (await ops.settleZero(tx, a, e.payload.sessionId)).warnings;
    case 'receipt.print':
      return (await ops.recordPrint(tx, a, e.payload.sessionId, { id: e.payload.printId, kind: e.payload.kind })).warnings;
    case 'table.cleaning':
      await ops.setTableCleaning(tx, a, e.payload.tableId, e.payload.needsCleaning);
      return [];
  }
}

/** Pesan yang dipahami Owner untuk pelanggaran unik dari database. */
function uniqueViolationOutcome(err: unknown): { code: string; message: string } | null {
  if (isUniqueViolation(err, 'table_sessions_one_open_per_table_uq')) return { code: 'TABLE_OCCUPIED', message: 'Meja sudah terisi tagihan lain.' };
  if (isUniqueViolation(err)) return { code: 'DUPLICATE', message: 'Data yang sama sudah ada di server (mungkin sudah dicatat dari perangkat lain).' };
  return null;
}

interface EvalMode {
  /** Event sudah disimpan dan tanda tangannya sudah diperiksa saat diterima. */
  signatureChecked: boolean;
  force: boolean;
  /** Diterapkan oleh keputusan Owner. */
  resolved: boolean;
  /** Waktu efektif yang sudah dihitung saat event pertama diterima. */
  effectiveAt: Date | null;
  ip: string | null;
}

interface EvalInput {
  id: string;
  seq: number;
  type: PosEventType;
  actorUserId: string;
  deviceTime: string;
  clockOffsetMs: number;
  offline: boolean;
  payload: unknown;
  streamKey: string;
  envelope?: PosEventEnvelope;
}

async function evaluate(tx: Tx, device: SyncDevice, ev: EvalInput, mode: EvalMode): Promise<Outcome> {
  const base = { warnings: [] as string[], effectiveAt: mode.effectiveAt };
  // 1. Tanda tangan: event dibuat oleh pengguna yang kuncinya ada di tablet ini.
  if (!mode.signatureChecked) {
    const key = await findDeviceKey(tx, device.id, ev.actorUserId);
    const { sig, ...unsigned } = ev.envelope!;
    if (!key || !verifyEventSignature(key, unsigned, sig)) {
      return { ...base, status: 'REJECTED', code: 'BAD_SIGNATURE', message: 'Tanda tangan event tidak cocok: bukan dari pengguna yang masuk di tablet ini.' };
    }
    await touchDeviceKey(tx, device.id, ev.actorUserId);
  }
  // 2. Isi event sesuai aturan.
  const parsed = parsePosEvent(ev.type, ev.payload);
  if (!parsed.ok) return { ...base, status: 'REJECTED', code: 'VALIDATION_ERROR', message: parsed.message };

  // 3. Waktu aksi.
  let effectiveAt = mode.effectiveAt;
  const warnings: string[] = [];
  if (!effectiveAt) {
    const t = clampEventTime(ev, new Date());
    effectiveAt = t.at;
    warnings.push(...t.warnings);
  }

  // 4. Urutan: tahan bila event sebelumnya di tagihan/meja yang sama belum selesai.
  const [blocker] = await tx
    .select({ seq: posSyncEvents.seq, type: posSyncEvents.type })
    .from(posSyncEvents)
    .where(
      and(
        eq(posSyncEvents.deviceId, device.id),
        eq(posSyncEvents.streamKey, ev.streamKey),
        lt(posSyncEvents.seq, ev.seq),
        ne(posSyncEvents.id, ev.id),
        inArray(posSyncEvents.status, [...OPEN_STATUSES]),
      ),
    )
    .orderBy(asc(posSyncEvents.seq))
    .limit(1);
  if (blocker) {
    const label = POS_EVENT_LABELS[blocker.type as PosEventType] ?? blocker.type;
    return { status: 'HELD', code: 'HELD', message: `Menunggu masalah sebelumnya diselesaikan Owner ("${label}", nomor ${blocker.seq}).`, warnings, effectiveAt };
  }

  // 5. Siapa pelakunya dan apakah (masih) boleh.
  const [user] = await tx
    .select({ id: users.id, outletId: users.outletId, employeeId: users.employeeId, isOwner: users.isOwner, status: users.status, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, ev.actorUserId));
  if (!user || user.outletId !== device.outletId) return { status: 'REJECTED', code: 'USER_UNKNOWN', message: 'Pengguna event tidak dikenal.', warnings, effectiveAt };
  const grants = await loadUserGrants(tx, user.id, user.isOwner);
  const actor: Actor = {
    kind: 'actor',
    userId: user.id,
    outletId: device.outletId,
    employeeId: user.employeeId,
    isOwner: user.isOwner,
    permissions: grants.permissions,
    sessionId: null,
    deviceId: device.id,
    ip: mode.ip,
    at: effectiveAt,
    source: ev.offline ? 'OFFLINE' : 'ONLINE',
    deviceTime: new Date(ev.deviceTime),
    eventId: ev.id,
    syncStatus: mode.resolved ? 'RESOLVED' : 'SYNCED',
  };
  const required = POS_EVENT_PERMISSIONS[ev.type];
  if (user.status !== 'ACTIVE' || !actorCan(actor, required)) {
    const why = user.status !== 'ACTIVE' ? `akun ${user.displayName} sudah tidak aktif` : `${user.displayName} tidak punya izin "${POS_EVENT_LABELS[ev.type]}"`;
    if (!mode.force) return { status: 'CONFLICT', code: 'USER_NOT_ALLOWED', message: `Saat event diterima, ${why}.`, warnings, effectiveAt };
    // Owner memutuskan aksi ini tetap dicatat atas nama pengguna tersebut.
    actor.permissions = new Set([...grants.permissions, ...required, 'pos.payment.take']);
    warnings.push(`Diterapkan atas keputusan Owner walau ${why}.`);
  }

  // 6. Terapkan dengan aturan POS yang sama dengan kasir online (savepoint: gagal = tidak ada yang berubah).
  try {
    const w = await tx.transaction((sp) => applyEvent(sp, actor, device, parsed.event, mode.force));
    return { status: 'APPLIED', code: null, message: null, warnings: [...warnings, ...w], effectiveAt };
  } catch (err) {
    if (err instanceof AppError) return { status: 'CONFLICT', code: err.code, message: err.message, warnings, effectiveAt };
    if (pgError(err)?.code === '42501') {
      return { status: 'CONFLICT', code: 'TRANSACTION_LOCKED', message: 'Tagihan ini sudah ditutup di server dan tidak bisa diubah.', warnings, effectiveAt };
    }
    const u = uniqueViolationOutcome(err);
    if (u) return { status: 'CONFLICT', ...u, warnings, effectiveAt };
    throw err;
  }
}

// ---------------- Menerima event dari tablet ----------------

async function lockDevice(tx: Tx, deviceId: string) {
  const [d] = await tx.select({ id: devices.id, revokedAt: devices.revokedAt }).from(devices).where(eq(devices.id, deviceId)).for('update');
  if (!d || d.revokedAt) throw new AppError(403, 'DEVICE_REVOKED', 'Perangkat ini sudah dicabut Owner.');
}

/** Satu event mentah dari tablet → hasil. Dijalankan dalam transaksinya sendiri. */
async function receiveOne(tx: Tx, device: SyncDevice, raw: unknown, ip: string | null): Promise<PosSyncResult> {
  await lockDevice(tx, device.id);
  const env = posEventEnvelopeSchema.safeParse(raw);
  const r = (raw ?? {}) as Record<string, unknown>;
  const rawId = typeof r.id === 'string' && /^[0-9a-f-]{36}$/i.test(r.id) ? r.id.toLowerCase() : null;
  const id = env.success ? env.data.id : rawId;
  const seq = env.success ? env.data.seq : Number.isSafeInteger(r.seq) && (r.seq as number) > 0 ? (r.seq as number) : 0;
  if (!id) return { id: typeof r.id === 'string' ? r.id.slice(0, 64) : '', seq, status: 'REJECTED', code: 'INVALID_EVENT', message: 'Event tanpa ID yang sah.', warnings: [] };

  // Kiriman ulang: jawab dengan hasil yang tersimpan.
  const [existing] = await tx.select().from(posSyncEvents).where(eq(posSyncEvents.id, id));
  if (existing) {
    if (existing.deviceId !== device.id) return { id, seq, status: 'REJECTED', code: 'ID_CONFLICT', message: 'ID event sudah dipakai perangkat lain.', warnings: [] };
    return toResult(existing);
  }

  let outcome: Outcome;
  let row: Omit<typeof posSyncEvents.$inferInsert, 'status'>;
  if (!env.success) {
    const type = typeof r.type === 'string' ? r.type.slice(0, 40) : 'unknown';
    const payload = r.payload && typeof r.payload === 'object' ? r.payload : {};
    row = {
      id,
      outletId: device.outletId,
      deviceId: device.id,
      seq,
      type,
      streamKey: eventStreamKey({ type, payload }),
      actorUserId: null,
      payload,
      offline: r.offline === true,
    };
    const issue = env.error.issues[0];
    outcome = {
      status: 'REJECTED',
      code: 'INVALID_EVENT',
      message: `Format event tidak dikenal${issue ? ` (${issue.path.join('.') || 'event'}: ${issue.message})` : ''}.`,
      warnings: [],
      effectiveAt: null,
    };
  } else {
    const e = env.data;
    const streamKey = eventStreamKey(e);
    row = {
      id: e.id,
      outletId: device.outletId,
      deviceId: device.id,
      seq: e.seq,
      type: e.type,
      streamKey,
      actorUserId: e.actorUserId,
      deviceTime: new Date(e.deviceTime),
      clockOffsetMs: e.clockOffsetMs,
      offline: e.offline,
      payload: e.payload,
    };
    outcome = await evaluate(tx, device, { ...e, streamKey, envelope: e }, { signatureChecked: false, force: false, resolved: false, effectiveAt: null, ip });
    // Pengguna dari tanda tangan yang tidak cocok tidak dicatat sebagai pelaku.
    if (outcome.code === 'BAD_SIGNATURE' || outcome.code === 'USER_UNKNOWN') row.actorUserId = null;
  }
  const now = new Date();
  await tx.insert(posSyncEvents).values({
    ...row,
    status: outcome.status,
    code: outcome.code,
    message: outcome.message,
    warnings: outcome.warnings,
    effectiveAt: outcome.effectiveAt,
    processedAt: now,
    appliedAt: outcome.status === 'APPLIED' ? now : null,
  });
  await tx
    .update(devices)
    .set({ lastSeq: sql`greatest(${devices.lastSeq}, ${seq})` })
    .where(eq(devices.id, device.id));
  return { id, seq, status: outcome.status, code: outcome.code, message: outcome.message, warnings: outcome.warnings };
}

/**
 * Proses satu kiriman dari tablet, berurutan menurut nomor urut event.
 * Bila server terganggu di tengah jalan, event sisanya dijawab RETRY (tetap di antrean tablet).
 */
export async function receiveSyncBatch(
  db: Db,
  device: SyncDevice,
  events: unknown[],
  ip: string | null,
  log: FastifyRequest['log'],
): Promise<PosSyncResult[]> {
  const seqOf = (e: unknown) => {
    const s = (e as { seq?: unknown } | null)?.seq;
    return typeof s === 'number' && Number.isFinite(s) ? s : 0;
  };
  const ordered = events.map((e, i) => ({ e, i })).sort((x, y) => seqOf(x.e) - seqOf(y.e) || x.i - y.i);
  const results: PosSyncResult[] = [];
  let failed = false;
  for (const { e } of ordered) {
    const r = (e ?? {}) as { id?: unknown; seq?: unknown };
    if (failed) {
      results.push({ id: String(r.id ?? ''), seq: seqOf(e), status: 'RETRY', code: 'NOT_PROCESSED', message: 'Belum diproses; dikirim ulang otomatis.', warnings: [] });
      continue;
    }
    try {
      results.push(await db.transaction((tx) => receiveOne(tx, device, e, ip)));
    } catch (err) {
      if (err instanceof AppError && err.code === 'DEVICE_REVOKED') throw err;
      log.error({ err, eventId: r.id }, 'gagal memproses event sinkron');
      failed = true;
      results.push({ id: String(r.id ?? ''), seq: seqOf(e), status: 'RETRY', code: 'SERVER_ERROR', message: 'Gangguan di server. Dikirim ulang otomatis.', warnings: [] });
    }
  }
  return results;
}

// ---------------- Penyelesaian oleh Owner ----------------

function evalInputFromRow(row: EventRow): EvalInput {
  return {
    id: row.id,
    seq: row.seq,
    type: row.type as PosEventType,
    actorUserId: row.actorUserId!,
    deviceTime: (row.deviceTime ?? row.receivedAt).toISOString(),
    clockOffsetMs: row.clockOffsetMs ?? 0,
    offline: row.offline,
    payload: row.payload,
    streamKey: row.streamKey,
  };
}

async function deviceOf(tx: Tx, deviceId: string): Promise<SyncDevice> {
  const [d] = await tx
    .select({ id: devices.id, outletId: devices.outletId, name: devices.name, billPrefix: devices.billPrefix })
    .from(devices)
    .where(eq(devices.id, deviceId))
    .for('update');
  return d!;
}

async function saveOutcome(tx: Tx, row: EventRow, o: Outcome, extra: Partial<typeof posSyncEvents.$inferInsert> = {}): Promise<PosSyncResult> {
  const now = new Date();
  await tx
    .update(posSyncEvents)
    .set({
      status: o.status,
      code: o.code,
      message: o.message,
      warnings: o.warnings,
      effectiveAt: o.effectiveAt,
      attempts: row.attempts + 1,
      processedAt: now,
      appliedAt: o.status === 'APPLIED' ? now : null,
      ...extra,
    })
    .where(eq(posSyncEvents.id, row.id));
  return { id: row.id, seq: row.seq, status: o.status, code: o.code, message: o.message, warnings: o.warnings };
}

/** Setelah satu masalah selesai, proses event berikutnya yang tadinya tertahan (berurutan). */
async function processFollowers(tx: Tx, device: SyncDevice, streamKey: string, afterSeq: number, ip: string | null): Promise<PosSyncResult[]> {
  const held = await tx
    .select()
    .from(posSyncEvents)
    .where(and(eq(posSyncEvents.deviceId, device.id), eq(posSyncEvents.streamKey, streamKey), eq(posSyncEvents.status, 'HELD'), gt(posSyncEvents.seq, afterSeq)))
    .orderBy(asc(posSyncEvents.seq));
  const out: PosSyncResult[] = [];
  for (const row of held) {
    const o = await evaluate(tx, device, evalInputFromRow(row), { signatureChecked: true, force: false, resolved: false, effectiveAt: row.effectiveAt, ip });
    out.push(await saveOutcome(tx, row, o));
    if (o.status !== 'APPLIED') break;
  }
  return out;
}

async function lockIssue(tx: Tx, outletId: string, eventId: string): Promise<{ row: EventRow; device: SyncDevice }> {
  const [ref] = await tx
    .select({ deviceId: posSyncEvents.deviceId })
    .from(posSyncEvents)
    .where(and(eq(posSyncEvents.id, eventId), eq(posSyncEvents.outletId, outletId)));
  if (!ref) throw notFound('Event sinkron tidak ditemukan.');
  // Kunci perangkat dulu (urutan kunci sama dengan saat tablet mengirim) → tidak bentrok dengan sinkron yang sedang berjalan.
  const device = await deviceOf(tx, ref.deviceId);
  const [row] = await tx.select().from(posSyncEvents).where(eq(posSyncEvents.id, eventId)).for('update');
  if (!row || !(OPEN_STATUSES as readonly string[]).includes(row.status)) throw conflict('ALREADY_RESOLVED', 'Masalah ini sudah diselesaikan.');
  return { row, device };
}

/** Owner: coba terapkan lagi (opsional paksa untuk konflik tertentu). */
export async function retryIssue(db: Db, req: FastifyRequest, eventId: string, input: { force: boolean; note: string | null }) {
  const auth = req.auth!;
  return db.transaction(async (tx) => {
    const { row, device } = await lockIssue(tx, auth.outletId, eventId);
    if (row.status === 'REJECTED' && (UNTRUSTED_CODES.has(row.code ?? '') || !row.actorUserId)) {
      throw badRequest('NOT_RETRYABLE', 'Event ini tidak sah sehingga tidak bisa diterapkan. Pilih "Buang".');
    }
    if (input.force && !(SYNC_FORCEABLE_CODES as readonly string[]).includes(row.code ?? '')) {
      throw badRequest('NOT_FORCEABLE', 'Masalah jenis ini tidak bisa diterapkan paksa. Perbaiki datanya dulu atau buang event ini.');
    }
    const o = await evaluate(tx, device, evalInputFromRow(row), { signatureChecked: true, force: input.force, resolved: true, effectiveAt: row.effectiveAt, ip: req.ip ?? null });
    const applied = o.status === 'APPLIED';
    const result = await saveOutcome(
      tx,
      row,
      o,
      applied ? { resolvedBy: auth.userId, resolvedAt: new Date(), resolution: input.force ? 'FORCED' : 'RETRIED', resolutionNote: input.note } : {},
    );
    await writeAudit(tx, req, {
      action: applied ? (input.force ? 'pos.sync.forced' : 'pos.sync.retried') : 'pos.sync.retry_failed',
      entityType: 'pos_sync_event',
      entityId: row.id,
      reason: input.note,
      after: { device: device.name, seq: row.seq, type: row.type, previousCode: row.code, status: o.status, code: o.code },
    });
    const followers = applied ? await processFollowers(tx, device, row.streamKey, row.seq, req.ip ?? null) : [];
    return { result, followers };
  });
}

/** Owner: buang event (tidak diterapkan), dengan alasan. Opsional ikut buang event yang tertahan di belakangnya. */
export async function discardIssue(db: Db, req: FastifyRequest, eventId: string, input: { reason: string; includeHeld: boolean }) {
  const auth = req.auth!;
  return db.transaction(async (tx) => {
    const { row, device } = await lockIssue(tx, auth.outletId, eventId);
    const now = new Date();
    const mark = { status: 'DISCARDED' as const, resolution: 'DISCARDED' as const, resolvedBy: auth.userId, resolvedAt: now, processedAt: now };
    await tx.update(posSyncEvents).set({ ...mark, resolutionNote: input.reason }).where(eq(posSyncEvents.id, row.id));
    let alsoDiscarded = 0;
    let followers: PosSyncResult[] = [];
    if (input.includeHeld) {
      const res = await tx
        .update(posSyncEvents)
        .set({ ...mark, resolutionNote: `Ikut dibuang bersama event nomor ${row.seq}: ${input.reason}` })
        .where(and(eq(posSyncEvents.deviceId, device.id), eq(posSyncEvents.streamKey, row.streamKey), eq(posSyncEvents.status, 'HELD'), gt(posSyncEvents.seq, row.seq)))
        .returning({ id: posSyncEvents.id });
      alsoDiscarded = res.length;
    } else {
      followers = await processFollowers(tx, device, row.streamKey, row.seq, req.ip ?? null);
    }
    await writeAudit(tx, req, {
      action: 'pos.sync.discarded',
      entityType: 'pos_sync_event',
      entityId: row.id,
      reason: input.reason,
      after: { device: device.name, seq: row.seq, type: row.type, code: row.code, alsoDiscarded },
    });
    const result: PosSyncResult = { id: row.id, seq: row.seq, status: 'DISCARDED', code: row.code, message: row.message, warnings: row.warnings };
    return { result, followers, alsoDiscarded };
  });
}

// ---------------- Daftar masalah untuk Owner & tablet ----------------

/** Ringkasan isi event dalam bahasa sehari-hari. */
function summarize(type: string, p: Record<string, unknown>, tables: Map<string, string>): string {
  const rp = (v: unknown) => (typeof v === 'number' ? fmtRp(v) : '?');
  const table = (v: unknown) => (typeof v === 'string' ? (tables.get(v) ?? '?') : '?');
  switch (type) {
    case 'session.open':
      return `Buka tagihan ${String(p.billNo ?? '')} · ${p.kind === 'TAKEAWAY' ? `Takeaway${p.customerName ? ` (${String(p.customerName)})` : ''}` : `Meja ${table(p.tableId)}`}`;
    case 'order.send': {
      const items = Array.isArray(p.items) ? (p.items as { name?: unknown; qty?: unknown; unitPrice?: unknown }[]) : [];
      const total = items.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.unitPrice) || 0), 0);
      const names = items.slice(0, 3).map((i) => `${String(i.qty ?? '?')}× ${String(i.name ?? '?')}`);
      return `Pesanan: ${names.join(', ')}${items.length > 3 ? ` +${items.length - 3} lainnya` : ''} (${fmtRp(total)})`;
    }
    case 'item.check':
      return p.checked ? 'Centang item selesai' : 'Batal centang item';
    case 'item.cancel':
      return `Batalkan ${String(p.qty ?? '?')} item · ${cancelReasonLabel(String(p.reasonCode ?? ''))}${p.note ? `: ${String(p.note)}` : ''}`;
    case 'discount.add':
      return `Diskon ${p.kind === 'PERCENT' ? `${String(p.value)}%` : rp(p.value)}${p.orderItemId ? ' (per item)' : ''} · ${String(p.reason ?? '')}`;
    case 'discount.remove':
      return `Hapus diskon · ${String(p.reason ?? '')}`;
    case 'payment.add':
      return `Bayar ${paymentMethodLabel(String(p.method ?? ''))} ${rp(p.amount)}${p.method === 'CASH' && typeof p.cashReceived === 'number' ? ` (uang diterima ${rp(p.cashReceived)})` : ''} · total di tablet ${rp(p.expectedTotal)}`;
    case 'payment.verify':
      return 'Verifikasi QRIS';
    case 'payment.cancel':
      return `Batalkan pembayaran · ${String(p.reason ?? '')}`;
    case 'session.move':
      return `Pindah ke meja ${table(p.toTableId)}`;
    case 'session.update':
      return `Ubah nama/jumlah tamu${p.customerName ? ` → ${String(p.customerName)}` : ''}`;
    case 'session.cancel':
      return `Batalkan tagihan kosong · ${String(p.reason ?? '')}`;
    case 'session.settle':
      return 'Tutup tagihan Rp0';
    case 'receipt.print':
      return p.kind === 'RECEIPT' ? 'Cetak struk' : 'Cetak tagihan sementara';
    case 'table.cleaning':
      return p.needsCleaning ? `Meja ${table(p.tableId)} perlu dibersihkan` : `Meja ${table(p.tableId)} sudah bersih`;
    default:
      return 'Event tidak dikenal';
  }
}

export async function listIssues(
  db: DbOrTx,
  outletId: string,
  filter: { state: 'open' | 'resolved' | 'notes'; deviceId?: string; limit?: number },
): Promise<SyncIssueRow[]> {
  const conds = [eq(posSyncEvents.outletId, outletId)];
  if (filter.deviceId) conds.push(eq(posSyncEvents.deviceId, filter.deviceId));
  if (filter.state === 'open') conds.push(inArray(posSyncEvents.status, [...OPEN_STATUSES]));
  else if (filter.state === 'notes')
    // Diterima otomatis tapi dengan catatan (mis. harga berubah selama offline, jam tablet salah).
    conds.push(sql`${posSyncEvents.status} = 'APPLIED' and ${posSyncEvents.resolvedAt} is null and jsonb_array_length(${posSyncEvents.warnings}) > 0 and ${posSyncEvents.receivedAt} > now() - interval '30 days'`);
  else conds.push(sql`${posSyncEvents.resolvedAt} is not null and ${posSyncEvents.resolvedAt} > now() - interval '30 days'`);
  const rows = await db
    .select({ e: posSyncEvents, deviceName: devices.name })
    .from(posSyncEvents)
    .innerJoin(devices, eq(devices.id, posSyncEvents.deviceId))
    .where(and(...conds))
    .orderBy(
      filter.state === 'open' ? asc(posSyncEvents.receivedAt) : filter.state === 'notes' ? desc(posSyncEvents.receivedAt) : desc(posSyncEvents.resolvedAt),
      asc(posSyncEvents.seq),
    )
    .limit(filter.limit ?? 200);
  if (rows.length === 0) return [];

  const sessionIdOf = (p: unknown) => {
    const v = (p as { sessionId?: unknown } | null)?.sessionId;
    return typeof v === 'string' ? v : null;
  };
  const sessionIds = [...new Set(rows.map((r) => sessionIdOf(r.e.payload)).filter((x): x is string => !!x))];
  const [names, bills, tableRows, heldCounts] = await Promise.all([
    userNames(db, rows.flatMap((r) => [r.e.actorUserId, r.e.resolvedBy])),
    sessionIds.length
      ? db.select({ id: tableSessions.id, billNo: tableSessions.billNo }).from(tableSessions).where(inArray(tableSessions.id, sessionIds))
      : Promise.resolve([]),
    db.select({ id: diningTables.id, code: diningTables.code }).from(diningTables).where(eq(diningTables.outletId, outletId)),
    filter.state === 'open'
      ? db
          .select({ deviceId: posSyncEvents.deviceId, streamKey: posSyncEvents.streamKey, seq: posSyncEvents.seq })
          .from(posSyncEvents)
          .where(and(eq(posSyncEvents.outletId, outletId), eq(posSyncEvents.status, 'HELD')))
      : Promise.resolve([]),
  ]);
  const billOf = new Map(bills.map((b) => [b.id, b.billNo]));
  const tables = new Map(tableRows.map((t) => [t.id, t.code]));
  // Nomor tagihan dari event "buka tagihan" (bila tagihannya belum ada di server).
  const openBill = new Map<string, string>();
  for (const r of rows) {
    const p = r.e.payload as { sessionId?: unknown; billNo?: unknown };
    if (r.e.type === 'session.open' && typeof p.sessionId === 'string' && typeof p.billNo === 'string') openBill.set(p.sessionId, p.billNo);
  }
  return rows.map(({ e, deviceName }) => {
    const sessionId = sessionIdOf(e.payload);
    const heldCount =
      e.status === 'HELD' ? 0 : heldCounts.filter((h) => h.deviceId === e.deviceId && h.streamKey === e.streamKey && h.seq > e.seq).length;
    return {
      id: e.id,
      seq: e.seq,
      deviceId: e.deviceId,
      deviceName,
      type: e.type,
      typeLabel: POS_EVENT_LABELS[e.type as PosEventType] ?? e.type,
      status: e.status,
      code: e.code,
      message: e.message,
      warnings: e.warnings ?? [],
      actorName: e.actorUserId ? (names.get(e.actorUserId) ?? null) : null,
      at: (e.effectiveAt ?? e.deviceTime ?? e.receivedAt).toISOString(),
      receivedAt: e.receivedAt.toISOString(),
      offline: e.offline,
      summary: summarize(e.type, (e.payload ?? {}) as Record<string, unknown>, tables),
      sessionId,
      billNo: sessionId ? (billOf.get(sessionId) ?? openBill.get(sessionId) ?? null) : null,
      heldCount,
      resolvedAt: e.resolvedAt?.toISOString() ?? null,
      resolvedByName: e.resolvedBy ? (names.get(e.resolvedBy) ?? null) : null,
      resolution: e.resolution,
      resolutionNote: e.resolutionNote,
      payload: e.payload,
    };
  });
}

/** Jumlah masalah terbuka per perangkat. */
export async function openIssueCounts(db: DbOrTx, outletId: string): Promise<Map<string, number>> {
  const rows = await db
    .select({ deviceId: posSyncEvents.deviceId, n: sql<number>`count(*)::int` })
    .from(posSyncEvents)
    .where(and(eq(posSyncEvents.outletId, outletId), inArray(posSyncEvents.status, [...OPEN_STATUSES])))
    .groupBy(posSyncEvents.deviceId);
  return new Map(rows.map((r) => [r.deviceId, r.n]));
}

export type { ParsedPosEvent };
