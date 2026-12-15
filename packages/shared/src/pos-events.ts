import { z } from 'zod';
import {
  discountCreateBase,
  guestCountSchema,
  itemCancelBase,
  optionalTextSchema,
  orderNoteSchema,
  orderQtySchema,
  ORDER_MAX_LINES,
  paymentCreateBase,
  receiptPrintSchema,
  refineDiscount,
  refineItemCancel,
  refinePayment,
  refineSessionPlace,
  rupiahSchema,
  stationSchema,
  textSchema,
} from './pos';
import { stripNul } from './validation';

/**
 * Event POS dari Tablet POS offline (Fase 2, Blueprint §1.3, doc 03 §4).
 *
 * Setiap aksi kasir di tablet ditulis dulu sebagai event ke antrean lokal (IndexedDB),
 * lalu dikirim ke server. Online maupun offline memakai jalur yang sama.
 *
 * - `id` event = kunci idempoten: kiriman ulang mengembalikan hasil yang sama, tidak menggandakan.
 * - `seq` = nomor urut per tablet; server memproses sesuai urutan.
 * - ID data baru (tagihan, pesanan, item, pembayaran, …) dibuat di tablet, supaya event
 *   berikutnya bisa merujuknya walau server belum menerimanya.
 * - Setiap event ditandatangani (HMAC-SHA256) dengan kunci milik pengguna di tablet itu,
 *   supaya server tahu event benar-benar dibuat oleh orang yang masuk dengan PIN-nya.
 */
export const POS_EVENT_VERSION = 1;

/** Nomor tagihan dari tablet: YYMMDD-<huruf tablet><urut>, mis. 261213-A007 (PROPOSED). */
export const DEVICE_BILL_NO_RE = /^(\d{6})-([A-Z]{1,2})(\d{3,5})$/;

const id = z.uuid();
const reasonText = textSchema(3, 300, 'Tulis alasan (minimal 3 karakter).');

export const POS_EVENT_PAYLOADS = {
  'session.open': z
    .object({
      sessionId: id,
      billNo: z.string().regex(DEVICE_BILL_NO_RE, 'Format nomor tagihan tidak dikenal.'),
      kind: z.enum(['DINE_IN', 'TAKEAWAY']),
      tableId: id.nullable(),
      customerName: optionalTextSchema(40),
      guestCount: guestCountSchema,
      /** Pajak yang dipakai tablet saat tagihan dibuka (dari pengaturan terakhir yang tersimpan). */
      tax: z.object({
        enabled: z.boolean(),
        name: z.string().trim().min(1).max(40),
        basisPoints: z.number().int().min(0).max(10_000),
        base: z.enum(['AFTER_DISCOUNT', 'BEFORE_DISCOUNT']),
      }),
    })
    .superRefine(refineSessionPlace),
  'order.send': z.object({
    sessionId: id,
    batchId: id,
    items: z
      .array(
        z.object({
          itemId: id,
          menuItemId: id,
          /** Nama & harga yang dilihat kasir di tablet saat memesan (snapshot). */
          name: textSchema(1, 80),
          unitPrice: rupiahSchema,
          station: stationSchema,
          qty: orderQtySchema,
          note: orderNoteSchema,
        }),
      )
      .min(1, 'Pilih minimal satu menu.')
      .max(ORDER_MAX_LINES, 'Terlalu banyak baris dalam satu pesanan.'),
  }),
  'item.check': z.object({ sessionId: id, itemId: id, checked: z.boolean() }),
  'item.cancel': itemCancelBase.extend({ sessionId: id, itemId: id, cancellationId: id }).superRefine(refineItemCancel),
  'discount.add': discountCreateBase.extend({ sessionId: id, discountId: id }).superRefine(refineDiscount),
  'discount.remove': z.object({ sessionId: id, discountId: id, reason: reasonText }),
  'payment.add': paymentCreateBase.omit({ id: true }).extend({ sessionId: id, paymentId: id }).superRefine(refinePayment),
  'payment.verify': z.object({ sessionId: id, paymentId: id, reference: optionalTextSchema(60) }),
  'payment.cancel': z.object({ sessionId: id, paymentId: id, reason: reasonText }),
  'session.move': z.object({ sessionId: id, moveId: id, toTableId: id }),
  'session.update': z.object({ sessionId: id, customerName: optionalTextSchema(40), guestCount: guestCountSchema }),
  'session.cancel': z.object({ sessionId: id, reason: reasonText }),
  'session.settle': z.object({ sessionId: id }),
  'receipt.print': receiptPrintSchema.extend({ sessionId: id, printId: id }),
  'table.cleaning': z.object({ tableId: id, needsCleaning: z.boolean() }),
} as const;

export type PosEventType = keyof typeof POS_EVENT_PAYLOADS;
export const POS_EVENT_TYPES = Object.keys(POS_EVENT_PAYLOADS) as [PosEventType, ...PosEventType[]];
export type PosEventPayload<T extends PosEventType> = z.output<(typeof POS_EVENT_PAYLOADS)[T]>;
export type PosEventInput<T extends PosEventType> = z.input<(typeof POS_EVENT_PAYLOADS)[T]>;

/** Satu event yang sudah dibaca & divalidasi (payload sesuai tipenya). */
export type ParsedPosEvent = { [T in PosEventType]: { type: T; payload: PosEventPayload<T> } }[PosEventType];

export const POS_EVENT_LABELS: Record<PosEventType, string> = {
  'session.open': 'Buka tagihan',
  'order.send': 'Kirim pesanan',
  'item.check': 'Centang antrean',
  'item.cancel': 'Batalkan item',
  'discount.add': 'Beri diskon',
  'discount.remove': 'Hapus diskon',
  'payment.add': 'Catat pembayaran',
  'payment.verify': 'Verifikasi QRIS',
  'payment.cancel': 'Batalkan pembayaran',
  'session.move': 'Pindah meja',
  'session.update': 'Ubah nama/jumlah tamu',
  'session.cancel': 'Batalkan tagihan kosong',
  'session.settle': 'Tutup tagihan Rp0',
  'receipt.print': 'Cetak tagihan/struk',
  'table.cleaning': 'Tanda meja perlu dibersihkan',
};

/** Izin yang diperlukan per event (Owner selalu boleh). Sama dengan endpoint online Fase 1. */
export const POS_EVENT_PERMISSIONS: Record<PosEventType, readonly string[]> = {
  'session.open': ['pos.order.manage'],
  'order.send': ['pos.order.manage'],
  'item.check': ['pos.queue.check'],
  'item.cancel': ['pos.item.cancel'],
  'discount.add': ['pos.discount.give'],
  'discount.remove': ['pos.discount.give'],
  'payment.add': ['pos.payment.take'],
  'payment.verify': ['pos.qris.verify'],
  'payment.cancel': ['pos.payment.take'],
  'session.move': ['pos.order.manage'],
  'session.update': ['pos.order.manage'],
  'session.cancel': ['pos.order.manage'],
  'session.settle': ['pos.payment.take'],
  'receipt.print': ['pos.order.manage', 'pos.payment.take', 'pos.history.view', 'pos.reports.view'],
  'table.cleaning': ['pos.order.manage'],
};

/** Tagihan yang disentuh event (untuk menahan event berikutnya bila event sebelumnya bermasalah). */
export function eventStreamKey(e: { type: string; payload: unknown }): string {
  const p = (e.payload ?? {}) as { sessionId?: unknown; tableId?: unknown };
  if (typeof p.sessionId === 'string') return `session:${p.sessionId}`;
  if (typeof p.tableId === 'string') return `table:${p.tableId}`;
  return 'device';
}

export const posEventEnvelopeSchema = z.object({
  id,
  seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  type: z.enum(POS_EVENT_TYPES),
  actorUserId: id,
  /** Jam tablet saat aksi dilakukan (apa adanya). */
  deviceTime: z.iso.datetime({ offset: true }),
  /** Selisih jam server − jam tablet terakhir yang diketahui tablet (ms). */
  clockOffsetMs: z.number().int().min(-10 * 365 * 86_400_000).max(10 * 365 * 86_400_000),
  /** Tablet sedang offline saat event dibuat. */
  offline: z.boolean(),
  v: z.literal(POS_EVENT_VERSION),
  payload: z.record(z.string(), z.unknown()),
  /** HMAC-SHA256 base64url atas canonicalEventString(). */
  sig: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export type PosEventEnvelope = z.infer<typeof posEventEnvelopeSchema>;
export type UnsignedPosEvent = Omit<PosEventEnvelope, 'sig'>;

export const POS_SYNC_MAX_EVENTS = 50;

export const posSyncRequestSchema = z.object({
  /** Dibiarkan mentah: setiap event divalidasi sendiri supaya satu event rusak tidak menggagalkan satu batch. */
  events: z.array(z.unknown()).max(POS_SYNC_MAX_EVENTS),
  status: z
    .object({
      pending: z.number().int().min(0).max(1_000_000),
      appVersion: z.string().max(40).optional(),
      lastError: z.string().max(300).nullable().optional(),
    })
    .optional(),
});

/** JSON dengan kunci diurutkan → teks yang sama persis di tablet dan server untuk tanda tangan. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('angka tidak valid');
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

/** Teks yang ditandatangani untuk satu event (tanpa field `sig`). */
export function canonicalEventString(e: UnsignedPosEvent): string {
  const { id: eid, seq, type, actorUserId, deviceTime, clockOffsetMs, offline, v, payload } = e;
  return `pos-event/v1\n${canonicalJson({ id: eid, seq, type, actorUserId, deviceTime, clockOffsetMs, offline, v, payload })}`;
}

/** Teks yang ditandatangani untuk melanjutkan sesi server setelah ganti pengguna offline. */
export function resumeChallengeString(deviceId: string, userId: string, challenge: string): string {
  return `pos-resume/v1\n${deviceId}\n${userId}\n${challenge}`;
}

/** Waktu efektif event: jam tablet dikoreksi selisih jam server (PROPOSED, doc 08). */
export function effectiveEventTime(e: Pick<UnsignedPosEvent, 'deviceTime' | 'clockOffsetMs'>): Date {
  return new Date(Date.parse(e.deviceTime) + e.clockOffsetMs);
}

/** Baca payload sesuai tipe event. Pesan galat diambil dari aturan validasi yang sama dengan endpoint online. */
export function parsePosEvent(
  type: PosEventType,
  payload: unknown,
): { ok: true; event: ParsedPosEvent } | { ok: false; message: string; fields: Record<string, string> } {
  const r = POS_EVENT_PAYLOADS[type].safeParse(stripNul(payload));
  if (r.success) return { ok: true, event: { type, payload: r.data } as ParsedPosEvent };
  const fields: Record<string, string> = {};
  for (const i of r.error.issues) {
    const k = i.path.join('.') || '_';
    if (!fields[k]) fields[k] = i.message;
  }
  return { ok: false, message: r.error.issues[0]?.message ?? 'Data event tidak valid.', fields };
}

// ---------------- Penyelesaian masalah sinkron (Owner) ----------------

export const syncRetrySchema = z.object({
  /** Terapkan walau total/harga/nomor berbeda (hanya untuk konflik yang boleh dipaksa). */
  force: z.boolean().optional().default(false),
  note: optionalTextSchema(300),
});

export const syncDiscardSchema = z.object({
  reason: reasonText,
  /** Ikut buang event berikutnya yang tertahan karena event ini. */
  includeHeld: z.boolean().optional().default(false),
});

/** Konflik yang boleh diterapkan paksa oleh Owner (data di tablet memang sudah terjadi). */
export const SYNC_FORCEABLE_CODES = ['TOTAL_CHANGED', 'PRICE_INVALID', 'BILL_NO_TAKEN', 'USER_NOT_ALLOWED'] as const;

export const resumeSchema = z.object({
  userId: id,
  challenge: z.string().min(10).max(200),
  sig: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
