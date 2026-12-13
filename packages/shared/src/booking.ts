/**
 * Booking, DP, karaoke, aset (Fase 5). Sumber aturan: Blueprint §5, §6, §13, §16.
 *
 * CONFIRMED (dari blueprint, bisa diubah Owner di Pengaturan):
 * - Booking meja mengunci 1 meja; acara/karaoke mengunci SELURUH lantai yang dipilih (FULL_FLOOR).
 * - Buffer persiapan 30 menit; booking karaoke/acara minimal H-1.
 * - DP standar 50% estimasi tagihan. Confirmed hanya setelah DP diverifikasi; slot tidak dikunci sebelum Confirmed.
 * - DP = uang muka pelanggan (liabilitas), dipakai sebagai pembayaran terdahulu, bukan diskon.
 * - Karaoke: minimum order Rp200.000 per kelompok sebelum pajak, gratis 1 jam, peringatan 10 menit,
 *   tanpa pemutusan otomatis, ekstensi dicatat (durasi + tarif) sebelum dimulai.
 * TBD (tidak dikarang): tarif ekstensi karaoke (TBD 3) kosong sampai Owner mengisi; ambang DP hangus/refund
 * (TBD 4) diputuskan Owner per kasus.
 */
import { z } from 'zod';
import { percentOf } from './money';
import { optionalTextSchema, rupiahSchema, textSchema } from './pos';

// ---------------------------------------------------------------------------------------------
// Pengaturan
// ---------------------------------------------------------------------------------------------

export interface BookingSettings {
  /** Buffer persiapan sebelum jam mulai (menit). CONFIRMED 30. */
  prepBufferMinutes: number;
  /** Booking karaoke/acara minimal H-n. CONFIRMED H-1. */
  minLeadDays: number;
  /** DP standar (% estimasi tagihan). CONFIRMED 50. */
  depositPercent: number;
  /** Minimum order karaoke gratis, sebelum pajak. CONFIRMED Rp200.000. */
  karaokeMinOrder: number;
  /** Durasi karaoke gratis (menit). CONFIRMED 60. */
  karaokeFreeMinutes: number;
  /** Peringatan sebelum waktu habis (menit). CONFIRMED 10. */
  karaokeWarningMinutes: number;
  /** Tarif ekstensi per jam. TBD 3: kosong sampai Owner mengisi. */
  karaokeExtensionRatePerHour: number | null;
}

export const BOOKING_DEFAULTS: BookingSettings = {
  prepBufferMinutes: 30,
  minLeadDays: 1,
  depositPercent: 50,
  karaokeMinOrder: 200_000,
  karaokeFreeMinutes: 60,
  karaokeWarningMinutes: 10,
  karaokeExtensionRatePerHour: null,
};

export const bookingSettingsSchema = z.object({
  prepBufferMinutes: z.number().int('Bilangan bulat.').min(0, 'Minimal 0.').max(240, 'Maksimal 240 menit.'),
  minLeadDays: z.number().int('Bilangan bulat.').min(0, 'Minimal 0.').max(60, 'Maksimal 60 hari.'),
  depositPercent: z.number().int('Bilangan bulat.').min(0, 'Minimal 0%.').max(100, 'Maksimal 100%.'),
  karaokeMinOrder: rupiahSchema,
  karaokeFreeMinutes: z.number().int('Bilangan bulat.').min(0, 'Minimal 0.').max(600, 'Maksimal 600 menit.'),
  karaokeWarningMinutes: z.number().int('Bilangan bulat.').min(1, 'Minimal 1 menit.').max(60, 'Maksimal 60 menit.'),
  karaokeExtensionRatePerHour: rupiahSchema.refine((n) => n > 0, 'Harus lebih dari 0.').nullable(),
});
export type BookingSettingsInput = z.input<typeof bookingSettingsSchema>;

// ---------------------------------------------------------------------------------------------
// Pilihan & label
// ---------------------------------------------------------------------------------------------

export type BookingKind = 'TABLE' | 'FULL_FLOOR';
export type BookingStatus = 'DRAFT' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';
export type PrepStatus = 'BELUM' | 'SEDANG' | 'SIAP';
/** Tampilan: TERLAMBAT = belum siap padahal jam mulai sudah lewat. */
export type PrepDisplay = PrepStatus | 'TERLAMBAT';
export type DepositMethod = 'TRANSFER_OWNER' | 'QRIS' | 'CASH';
export type DepositStatus = 'UNVERIFIED' | 'VERIFIED' | 'VOID';
export type RefundMethod = 'CASH_DRAWER' | 'TRANSFER';

export const BOOKING_CHANNELS = [
  { value: 'WA_OWNER', label: 'WhatsApp Owner' },
  { value: 'INSTAGRAM', label: 'Instagram cafe' },
  { value: 'WALK_IN', label: 'Datang langsung' },
  { value: 'TELEPON', label: 'Telepon' },
  { value: 'LAINNYA', label: 'Lainnya' },
] as const;
export type BookingChannel = (typeof BOOKING_CHANNELS)[number]['value'];
const CHANNEL_VALUES = BOOKING_CHANNELS.map((c) => c.value) as [BookingChannel, ...BookingChannel[]];
export const bookingChannelLabel = (v: string) => BOOKING_CHANNELS.find((c) => c.value === v)?.label ?? v;

export const BOOKING_KIND_LABEL: Record<BookingKind, string> = {
  TABLE: 'Meja',
  FULL_FLOOR: 'Satu lantai penuh (acara/karaoke)',
};
export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  DRAFT: 'Draft',
  CONFIRMED: 'Confirmed',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
};
export const PREP_LABEL: Record<PrepDisplay, string> = {
  BELUM: 'Belum disiapkan',
  SEDANG: 'Sedang disiapkan',
  SIAP: 'Siap',
  TERLAMBAT: 'Terlambat',
};
export const DEPOSIT_METHODS = [
  { value: 'TRANSFER_OWNER', label: 'Transfer ke Owner' },
  { value: 'QRIS', label: 'QRIS' },
  { value: 'CASH', label: 'Tunai di cafe' },
] as const;
const DEPOSIT_METHOD_VALUES = DEPOSIT_METHODS.map((m) => m.value) as [DepositMethod, ...DepositMethod[]];
export const depositMethodLabel = (v: string) => DEPOSIT_METHODS.find((m) => m.value === v)?.label ?? v;
export const DEPOSIT_STATUS_LABEL: Record<DepositStatus, string> = {
  UNVERIFIED: 'Belum diverifikasi',
  VERIFIED: 'Terverifikasi',
  VOID: 'Dibatalkan (salah catat)',
};
export const REFUND_METHODS = [
  { value: 'CASH_DRAWER', label: 'Tunai dari kas laci' },
  { value: 'TRANSFER', label: 'Transfer dari rekening cafe' },
] as const;
export const refundMethodLabel = (v: string) => REFUND_METHODS.find((m) => m.value === v)?.label ?? v;

/** Sumber uang DP untuk jurnal (lihat finance.ts journalForDepositReceived). Transfer ke Owner = rekening cafe (PROPOSED). */
export function depositMoneySource(m: DepositMethod): 'CASH_DRAWER' | 'QRIS' | 'BANK' {
  return m === 'CASH' ? 'CASH_DRAWER' : m === 'QRIS' ? 'QRIS' : 'BANK';
}

// ---------------------------------------------------------------------------------------------
// Waktu
// ---------------------------------------------------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MINUTE = 60_000;

/** Selisih zona waktu (menit) pada saat `at`, mis. Asia/Jakarta = 420. */
export function tzOffsetMinutes(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const v = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(v('year'), v('month') - 1, v('day'), v('hour'), v('minute'), v('second'));
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / MINUTE);
}

/** Tanggal + jam lokal cafe → waktu UTC. */
export function zonedTimeToUtc(date: string, time: string, tz: string): Date {
  if (!DATE_RE.test(date) || !TIME_RE.test(time)) throw new RangeError('format tanggal/jam tidak valid');
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off = tzOffsetMinutes(new Date(guess), tz);
  return new Date(guess - off * MINUTE);
}

/** Jam mulai & selesai booking. Jam selesai ≤ jam mulai berarti melewati tengah malam (besoknya). */
export function bookingTimes(date: string, startTime: string, endTime: string, tz: string): { startAt: Date; endAt: Date } {
  const startAt = zonedTimeToUtc(date, startTime, tz);
  let endAt = zonedTimeToUtc(date, endTime, tz);
  if (endAt.getTime() <= startAt.getTime()) endAt = new Date(endAt.getTime() + 24 * 60 * MINUTE);
  return { startAt, endAt };
}

/** Tanggal & jam lokal (YYYY-MM-DD, HH:MM) dari waktu UTC. */
export function localParts(at: Date, tz: string): { date: string; time: string } {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const p = f.formatToParts(at);
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? '00';
  return { date: `${v('year')}-${v('month')}-${v('day')}`, time: `${v('hour')}:${v('minute')}` };
}

/** Jendela kunci slot: (jam mulai − buffer persiapan) s.d. jam selesai. */
export function lockWindow(startAt: Date, endAt: Date, bufferMinutes: number): { from: Date; to: Date } {
  return { from: new Date(startAt.getTime() - bufferMinutes * MINUTE), to: endAt };
}

export function rangesOverlap(a: { from: Date; to: Date }, b: { from: Date; to: Date }): boolean {
  return a.from.getTime() < b.to.getTime() && b.from.getTime() < a.to.getTime();
}

/** Jumlah hari kalender antara dua tanggal lokal (YYYY-MM-DD). */
export function daysBetween(fromDate: string, toDate: string): number {
  const a = Date.UTC(+fromDate.slice(0, 4), +fromDate.slice(5, 7) - 1, +fromDate.slice(8, 10));
  const b = Date.UTC(+toDate.slice(0, 4), +toDate.slice(5, 7) - 1, +toDate.slice(8, 10));
  return Math.round((b - a) / (24 * 60 * MINUTE));
}

/** Booking acara/karaoke minimal H-n (§5.3). */
export function leadTimeOk(todayLocal: string, bookingLocalDate: string, minLeadDays: number): boolean {
  return daysBetween(todayLocal, bookingLocalDate) >= minLeadDays;
}

// ---------------------------------------------------------------------------------------------
// DP
// ---------------------------------------------------------------------------------------------

/** DP standar = persen dari estimasi tagihan (dibulatkan ke rupiah). */
export function suggestedDeposit(estimatedBill: number | null, percent: number): number | null {
  if (estimatedBill === null || estimatedBill <= 0) return null;
  return percentOf(estimatedBill, Math.round(percent * 100));
}

export interface DepositSummary {
  /** DP terverifikasi (uang sudah dicek). */
  verified: number;
  /** DP tercatat tetapi belum diverifikasi. */
  unverified: number;
  /** DP yang sudah dipakai membayar tagihan. */
  applied: number;
  refunded: number;
  forfeited: number;
  /** Sisa DP terverifikasi yang masih bisa dipakai/dikembalikan/dihanguskan. */
  available: number;
}

export function depositSummary(
  deposits: ReadonlyArray<{ amount: number; status: DepositStatus }>,
  applied: number,
  settlements: ReadonlyArray<{ kind: 'REFUND' | 'FORFEIT'; amount: number }>,
): DepositSummary {
  const verified = deposits.filter((d) => d.status === 'VERIFIED').reduce((n, d) => n + d.amount, 0);
  const unverified = deposits.filter((d) => d.status === 'UNVERIFIED').reduce((n, d) => n + d.amount, 0);
  const refunded = settlements.filter((s) => s.kind === 'REFUND').reduce((n, s) => n + s.amount, 0);
  const forfeited = settlements.filter((s) => s.kind === 'FORFEIT').reduce((n, s) => n + s.amount, 0);
  return { verified, unverified, applied, refunded, forfeited, available: verified - applied - refunded - forfeited };
}

/** Status persiapan untuk tampilan: belum siap saat jam mulai sudah lewat → TERLAMBAT. */
export function prepDisplay(prep: PrepStatus, status: BookingStatus, startAt: Date, now: Date, arrived: boolean): PrepDisplay {
  if (status === 'CONFIRMED' && !arrived && prep !== 'SIAP' && now.getTime() >= startAt.getTime()) return 'TERLAMBAT';
  return prep;
}

// ---------------------------------------------------------------------------------------------
// Karaoke
// ---------------------------------------------------------------------------------------------

/** Nilai pesanan untuk minimum order karaoke: harga menu setelah diskon, SEBELUM pajak, tanpa biaya karaoke. */
export function karaokeOrderValue(t: { subtotal: number; discountTotal: number }): number {
  return Math.max(0, t.subtotal - t.discountTotal);
}

/** Biaya ekstensi = tarif per jam × durasi (dibulatkan ke rupiah). */
export function extensionAmount(ratePerHour: number, minutes: number): number {
  if (!Number.isSafeInteger(ratePerHour) || ratePerHour <= 0) throw new RangeError('tarif harus lebih dari 0');
  if (!Number.isInteger(minutes) || minutes <= 0) throw new RangeError('durasi harus lebih dari 0');
  return Math.round((ratePerHour * minutes) / 60);
}

/** Waktu habis karaoke = mulai + gratis + semua ekstensi aktif. */
export function karaokeEndsAt(startedAt: Date, freeMinutes: number, extensionMinutes: readonly number[]): Date {
  const total = freeMinutes + extensionMinutes.reduce((n, m) => n + m, 0);
  return new Date(startedAt.getTime() + total * MINUTE);
}

export type KaraokeTimerState = 'RUNNING' | 'WARNING' | 'OVERTIME';

/** Peringatan X menit sebelum habis; lewat waktu tetap berjalan (tidak ada pemutusan otomatis). */
export function karaokeTimer(endsAt: Date, now: Date, warningMinutes: number): { state: KaraokeTimerState; remainingSeconds: number } {
  const remainingSeconds = Math.floor((endsAt.getTime() - now.getTime()) / 1000);
  const state: KaraokeTimerState = remainingSeconds <= 0 ? 'OVERTIME' : remainingSeconds <= warningMinutes * 60 ? 'WARNING' : 'RUNNING';
  return { state, remainingSeconds };
}

// ---------------------------------------------------------------------------------------------
// Aset
// ---------------------------------------------------------------------------------------------

export type AssetKind = 'FIXED' | 'PORTABLE';
export type AssetCategory = 'TV' | 'SPEAKER' | 'MIC' | 'LAINNYA';
export type AssetStatus = 'AVAILABLE' | 'IN_USE' | 'DAMAGED' | 'OUT_OF_SERVICE';
export type DamageStatus = 'REPORTED' | 'OUT_OF_SERVICE' | 'IN_REPAIR' | 'DONE' | 'NO_ACTION';

export const ASSET_CATEGORY_LABEL: Record<AssetCategory, string> = { TV: 'TV', SPEAKER: 'Speaker', MIC: 'Mikrofon', LAINNYA: 'Lainnya' };
export const ASSET_KIND_LABEL: Record<AssetKind, string> = { FIXED: 'Tetap di tempat', PORTABLE: 'Bisa dibawa' };
export const ASSET_STATUS_LABEL: Record<AssetStatus, string> = {
  AVAILABLE: 'Tersedia',
  IN_USE: 'Sedang dipakai',
  DAMAGED: 'Dilaporkan rusak',
  OUT_OF_SERVICE: 'Tidak bisa dipakai',
};
export const DAMAGE_STATUS_LABEL: Record<DamageStatus, string> = {
  REPORTED: 'Baru dilaporkan',
  OUT_OF_SERVICE: 'Tidak bisa dipakai',
  IN_REPAIR: 'Sedang diperbaiki',
  DONE: 'Selesai diperbaiki',
  NO_ACTION: 'Tidak perlu tindakan',
};
export const DAMAGE_OPEN: readonly DamageStatus[] = ['REPORTED', 'OUT_OF_SERVICE', 'IN_REPAIR'];

/** Aset awal dari blueprint §6 (CONFIRMED). Owner menambahkannya dengan satu tombol, bisa diubah. */
export const INITIAL_ASSETS: ReadonlyArray<{ name: string; category: AssetCategory; kind: AssetKind; normalLocation: string }> = [
  { name: 'TV karaoke', category: 'TV', kind: 'FIXED', normalLocation: 'Lantai 2' },
  { name: 'Speaker JBL portable', category: 'SPEAKER', kind: 'PORTABLE', normalLocation: 'Lantai 2' },
  { name: 'Mikrofon 1', category: 'MIC', kind: 'PORTABLE', normalLocation: 'Lantai 2' },
  { name: 'Mikrofon 2', category: 'MIC', kind: 'PORTABLE', normalLocation: 'Lantai 2' },
  { name: 'Mikrofon 3', category: 'MIC', kind: 'PORTABLE', normalLocation: 'Lantai 2' },
  { name: 'Mikrofon 4', category: 'MIC', kind: 'PORTABLE', normalLocation: 'Lantai 2' },
];

/** Status aset dihitung dari laporan kerusakan yang masih terbuka dan pemakaian yang sedang berjalan. */
export function assetStatusOf(openDamage: DamageStatus | null, inUse: boolean): AssetStatus {
  if (openDamage === 'OUT_OF_SERVICE' || openDamage === 'IN_REPAIR') return 'OUT_OF_SERVICE';
  if (openDamage === 'REPORTED') return 'DAMAGED';
  return inUse ? 'IN_USE' : 'AVAILABLE';
}

// ---------------------------------------------------------------------------------------------
// Validasi input
// ---------------------------------------------------------------------------------------------

const id = z.uuid();
const optionalId = z.uuid().optional().nullable().transform((v) => v ?? null);
const positiveRupiah = rupiahSchema.refine((n) => n > 0, 'Harus lebih dari 0.');
const reason = textSchema(3, 300, 'Tulis alasannya (minimal 3 huruf).');
const note = optionalTextSchema(300);
const dateSchema = z.string().regex(DATE_RE, 'Pilih tanggal.');
const timeSchema = z.string().regex(TIME_RE, 'Isi jam (JJ:MM).');
const phoneSchema = z
  .string()
  .trim()
  .max(30, 'Maksimal 30 karakter.')
  .regex(/^[0-9+()\-\s]*$/, 'Hanya angka, spasi, +, -, ( ).')
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));

const slotFields = {
  kind: z.enum(['TABLE', 'FULL_FLOOR'], { error: 'Pilih jenis booking.' }),
  tableId: optionalId,
  floorId: optionalId,
  karaoke: z.boolean().optional().default(false),
  date: dateSchema,
  startTime: timeSchema,
  endTime: timeSchema,
  /** Aset portable yang ikut dipesan (mis. speaker JBL, mikrofon). */
  assetIds: z.array(id).max(20).optional().default([]),
  /** Hanya Owner: lewati aturan minimal H-1 untuk acara/karaoke. */
  allowShortNotice: z.boolean().optional().default(false),
};

function refineSlot(v: { kind: BookingKind; tableId: string | null; floorId: string | null; karaoke: boolean; startTime: string; endTime: string }, ctx: z.RefinementCtx) {
  if (v.kind === 'TABLE' && !v.tableId) ctx.addIssue({ code: 'custom', path: ['tableId'], message: 'Pilih meja.' });
  if (v.kind === 'FULL_FLOOR' && !v.floorId) ctx.addIssue({ code: 'custom', path: ['floorId'], message: 'Pilih lantai.' });
  if (v.kind === 'TABLE' && v.karaoke) ctx.addIssue({ code: 'custom', path: ['karaoke'], message: 'Karaoke memakai booking satu lantai penuh.' });
  if (v.startTime === v.endTime) ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'Jam selesai harus berbeda dari jam mulai.' });
}

const detailFields = {
  customerName: textSchema(2, 80, 'Nama pemesan minimal 2 huruf.'),
  customerPhone: phoneSchema,
  channel: z.enum(CHANNEL_VALUES, { error: 'Pilih asal booking.' }),
  guestEstimate: z.number().int('Bilangan bulat.').min(1, 'Minimal 1.').max(1000, 'Terlalu banyak.').optional().nullable().transform((v) => v ?? null),
  estimatedBill: rupiahSchema.optional().nullable().transform((v) => (v ? v : null)),
  note,
};

export const bookingCreateSchema = z
  .object({ clientId: id, ...slotFields, ...detailFields })
  .superRefine((v, ctx) => refineSlot(v, ctx));
export type BookingCreateInput = z.input<typeof bookingCreateSchema>;

export const bookingUpdateSchema = z.object(detailFields);
export type BookingUpdateInput = z.input<typeof bookingUpdateSchema>;

/** Pindah tanggal/jam/meja (DP tetap). Booking Confirmed dicek bentrok lalu dikunci ulang. */
export const bookingRescheduleSchema = z
  .object({ ...slotFields, reason })
  .superRefine((v, ctx) => refineSlot(v, ctx));
export type BookingRescheduleInput = z.input<typeof bookingRescheduleSchema>;

export const depositCreateSchema = z.object({
  clientId: id,
  method: z.enum(DEPOSIT_METHOD_VALUES, { error: 'Pilih cara bayar DP.' }),
  amount: positiveRupiah,
  /** Nomor referensi transfer/QRIS dari bank/aplikasi merchant (opsional). */
  reference: optionalTextSchema(60),
  /** Screenshot bukti: pendukung saja, bukan verifikasi (§5.3). */
  proofFileId: optionalId,
  note,
});
export type DepositCreateInput = z.input<typeof depositCreateSchema>;

export const depositVerifySchema = z.object({ note });
export const depositVoidSchema = z.object({ reason });

export const prepUpdateSchema = z.object({ prepStatus: z.enum(['BELUM', 'SEDANG', 'SIAP'], { error: 'Pilih status persiapan.' }) });

/** Pelanggan terlambat: tetap ditunggu, atau slot dilepas (DP diputuskan Owner kemudian). */
export const lateDecisionSchema = z.object({ decision: z.enum(['KEEP', 'RELEASE'], { error: 'Pilih keputusan.' }), reason });

/** Pelanggan datang: tautkan tagihan yang sudah dibuka, atau buka tagihan baru di meja. */
export const bookingArriveSchema = z
  .object({
    sessionId: optionalId,
    tableId: optionalId,
    newSessionId: optionalId,
    guestCount: z.number().int().min(1).max(1000).optional().nullable().transform((v) => v ?? null),
  })
  .superRefine((v, ctx) => {
    if (!v.sessionId && !(v.tableId && v.newSessionId)) ctx.addIssue({ code: 'custom', path: ['tableId'], message: 'Pilih tagihan yang sudah dibuka atau meja untuk tagihan baru.' });
  });
export type BookingArriveInput = z.input<typeof bookingArriveSchema>;

export const applyDepositSchema = z.object({
  /** Total tagihan yang dilihat kasir; ditolak bila tagihan sudah berubah. */
  expectedTotal: rupiahSchema,
  /** Kosong = pakai sebanyak mungkin (sisa DP atau sisa tagihan, mana yang lebih kecil). */
  amount: positiveRupiah.optional().nullable().transform((v) => v ?? null),
  paymentId: id,
});
export type ApplyDepositInput = z.input<typeof applyDepositSchema>;

/** Keputusan Owner atas sisa DP: dikembalikan dan/atau hangus. */
const settlementFields = {
  refundAmount: rupiahSchema.optional().default(0),
  refundMethod: z.enum(['CASH_DRAWER', 'TRANSFER']).optional().nullable().transform((v) => v ?? null),
  forfeitAmount: rupiahSchema.optional().default(0),
  reason,
};
function refineSettlement(v: { refundAmount: number; refundMethod: RefundMethod | null }, ctx: z.RefinementCtx) {
  if (v.refundAmount > 0 && !v.refundMethod) ctx.addIssue({ code: 'custom', path: ['refundMethod'], message: 'Pilih cara pengembalian.' });
}
export const bookingCancelSchema = z.object(settlementFields).superRefine(refineSettlement);
export type BookingCancelInput = z.input<typeof bookingCancelSchema>;
export const depositSettleSchema = z.object(settlementFields).superRefine(refineSettlement);
export type DepositSettleInput = z.input<typeof depositSettleSchema>;

export const karaokeStartSchema = z.object({
  sessionId: id,
  bookingId: optionalId,
  /** Wajib bila minimum order belum terpenuhi (hanya Owner / wewenang karaoke.min_order_override). */
  overrideNote: optionalTextSchema(300),
});
export type KaraokeStartInput = z.input<typeof karaokeStartSchema>;

export const karaokeExtendSchema = z.object({
  clientId: id,
  minutes: z.number().int('Bilangan bulat.').min(5, 'Minimal 5 menit.').max(600, 'Maksimal 600 menit.'),
  ratePerHour: positiveRupiah,
});
export type KaraokeExtendInput = z.input<typeof karaokeExtendSchema>;
export const karaokeVoidSchema = z.object({ reason });

const assetCategories = ['TV', 'SPEAKER', 'MIC', 'LAINNYA'] as const;
export const assetSchema = z.object({
  name: textSchema(2, 60, 'Nama minimal 2 huruf.'),
  category: z.enum(assetCategories, { error: 'Pilih kategori.' }),
  kind: z.enum(['FIXED', 'PORTABLE'], { error: 'Pilih jenis.' }),
  normalLocation: textSchema(1, 60, 'Isi lokasi normal.'),
  note,
});
export type AssetInput = z.input<typeof assetSchema>;
export const assetActiveSchema = z.object({ isActive: z.boolean() });

export const assetUseSchema = z.object({ bookingId: optionalId, note });

export const damageReportSchema = z.object({
  clientId: id,
  assetId: id,
  bookingId: optionalId,
  description: textSchema(5, 500, 'Ceritakan kerusakannya (minimal 5 huruf).'),
  photoFileId: optionalId,
});
export type DamageReportInput = z.input<typeof damageReportSchema>;

export const repairEntrySchema = z.object({
  status: z.enum(['OUT_OF_SERVICE', 'IN_REPAIR', 'DONE', 'NO_ACTION'], { error: 'Pilih status.' }),
  action: textSchema(3, 300, 'Tulis tindakannya.'),
  spareParts: optionalTextSchema(200),
  /** Biaya perbaikan untuk riwayat. Pembayarannya dicatat lewat kas kecil / reimbursement (tidak dobel). */
  cost: rupiahSchema.optional().nullable().transform((v) => v ?? null),
});
export type RepairEntryInput = z.input<typeof repairEntrySchema>;

export const incidentSchema = z.object({
  clientId: id,
  assetId: optionalId,
  problem: textSchema(3, 500, 'Tulis masalahnya.'),
  solution: textSchema(3, 500, 'Tulis solusi yang disepakati.'),
  compensation: optionalTextSchema(300),
  needsOwnerApproval: z.boolean().optional().default(false),
});
export type IncidentInput = z.input<typeof incidentSchema>;
export const incidentApproveSchema = z.object({ note });
