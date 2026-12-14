import { z } from 'zod';
import { MAX_RUPIAH } from './money';

/**
 * Validasi input POS (Fase 1). Sumber aturan: Blueprint §4, keputusan Owner G3–G11.
 * Angka batas di sini hanya pengaman salah ketik, bukan aturan bisnis.
 */

export const STATIONS = [
  { value: 'FOOD', label: 'Makanan' },
  { value: 'DRINK', label: 'Minuman' },
] as const;

/** Alasan pembatalan item (Blueprint §4.3). "Lainnya" wajib catatan. */
export const CANCEL_REASONS = [
  { code: 'SALAH_INPUT', label: 'Salah input' },
  { code: 'BERUBAH_PIKIRAN', label: 'Pelanggan berubah pikiran' },
  { code: 'STOK_HABIS', label: 'Stok habis' },
  { code: 'TERLALU_LAMA', label: 'Terlalu lama' },
  { code: 'KESALAHAN_OPERASIONAL', label: 'Kesalahan operasional' },
  { code: 'LAINNYA', label: 'Lainnya' },
] as const;
export type CancelReasonCode = (typeof CANCEL_REASONS)[number]['code'];
const CANCEL_REASON_CODES = CANCEL_REASONS.map((r) => r.code) as [CancelReasonCode, ...CancelReasonCode[]];
export const cancelReasonLabel = (code: string) => CANCEL_REASONS.find((r) => r.code === code)?.label ?? code;

/**
 * PROPOSED (Fase 7, uji data setahun): tagihan LUNAS yang masih punya item belum dicentang tetap tampil di antrean
 * dapur/bar (mis. takeaway bayar di depan), tetapi paling lama sekian jam setelah tagihan ditutup. Tanpa batas ini,
 * item yang lupa dicentang menumpuk selamanya dan layar kasir serta foto data tablet makin berat setiap hari.
 * Tagihan tetap ada di riwayat. Menunggu keputusan Owner.
 */
export const PAID_QUEUE_HOURS = 12;

/** Apakah tagihan lunas (ditutup pada `closedAt`) masih boleh tampil di antrean pada waktu `now`. */
export function paidStillQueued(closedAt: string | Date | null | undefined, now: string | Date): boolean {
  const age = new Date(now).getTime() - new Date(closedAt ?? now).getTime();
  return !Number.isFinite(age) || age < PAID_QUEUE_HOURS * 3_600_000;
}

export const PAYMENT_METHODS = [
  { value: 'CASH', label: 'Tunai' },
  { value: 'QRIS', label: 'QRIS' },
] as const;
/** DEPOSIT = DP booking yang dipakai sebagai pembayaran terdahulu (Fase 5). Tidak dipilih di dialog bayar. */
export const paymentMethodLabel = (m: string) => (m === 'DEPOSIT' ? 'DP booking' : (PAYMENT_METHODS.find((x) => x.value === m)?.label ?? m));

export const textSchema = (min: number, max: number, minMsg = 'Wajib diisi.') => z.string().trim().min(min, minMsg).max(max, `Maksimal ${max} karakter.`);
export const optionalTextSchema = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Maksimal ${max} karakter.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const sortOrder = z.number().int().min(0).max(9999);
export const rupiahSchema = z
  .number({ error: 'Isi angka rupiah.' })
  .int('Tanpa angka di belakang koma.')
  .min(0, 'Tidak boleh minus.')
  .max(MAX_RUPIAH, 'Nominal terlalu besar.');
export const stationSchema = z.enum(['FOOD', 'DRINK'], { error: 'Pilih Makanan atau Minuman.' });

// ---------- Master meja (G6: ditambah sendiri oleh Owner) ----------

export const floorCreateSchema = z.object({ name: textSchema(1, 40), sortOrder: sortOrder.optional() });
export const floorUpdateSchema = z.object({ name: textSchema(1, 40).optional(), sortOrder: sortOrder.optional(), isActive: z.boolean().optional() });

export const tableCreateSchema = z.object({
  floorId: z.uuid('Pilih lantai.'),
  code: textSchema(1, 12).regex(/^[\p{L}\p{N} .-]+$/u, 'Hanya huruf, angka, spasi, titik, dan minus.'),
  sortOrder: sortOrder.optional(),
});
export const tableUpdateSchema = z.object({
  floorId: z.uuid().optional(),
  code: textSchema(1, 12)
    .regex(/^[\p{L}\p{N} .-]+$/u, 'Hanya huruf, angka, spasi, titik, dan minus.')
    .optional(),
  sortOrder: sortOrder.optional(),
  isActive: z.boolean().optional(),
});
export const tableCleaningSchema = z.object({ needsCleaning: z.boolean() });

// ---------- Master menu (G7: diinput manual) ----------

export const menuCategoryCreateSchema = z.object({ name: textSchema(1, 40), station: stationSchema, sortOrder: sortOrder.optional() });
export const menuCategoryUpdateSchema = z.object({
  name: textSchema(1, 40).optional(),
  station: stationSchema.optional(),
  sortOrder: sortOrder.optional(),
  isActive: z.boolean().optional(),
});

export const menuItemCreateSchema = z.object({
  categoryId: z.uuid('Pilih kategori.'),
  name: textSchema(1, 80),
  /** Bila kosong mengikuti kategori. */
  station: stationSchema.optional(),
  price: rupiahSchema,
  sortOrder: sortOrder.optional(),
});
export const menuItemUpdateSchema = z.object({
  categoryId: z.uuid().optional(),
  name: textSchema(1, 80).optional(),
  station: stationSchema.optional(),
  price: rupiahSchema.optional(),
  sortOrder: sortOrder.optional(),
  isActive: z.boolean().optional(),
});

// ---------- Sesi, pesanan, antrean ----------

export const guestCountSchema = z.number().int().min(1, 'Minimal 1.').max(500).optional().nullable();

/** Takeaway tidak memakai meja; makan di tempat wajib memilih meja. */
export function refineSessionPlace(v: { kind: 'DINE_IN' | 'TAKEAWAY'; tableId?: string | null | undefined }, ctx: z.RefinementCtx): void {
  if (v.kind === 'DINE_IN' && !v.tableId) ctx.addIssue({ code: 'custom', path: ['tableId'], message: 'Pilih meja.' });
  if (v.kind === 'TAKEAWAY' && v.tableId) ctx.addIssue({ code: 'custom', path: ['tableId'], message: 'Takeaway tidak memakai meja.' });
}

export const sessionOpenSchema = z
  .object({
    /** ID dibuat di tablet supaya pengiriman ulang tidak membuat tagihan ganda. */
    id: z.uuid(),
    kind: z.enum(['DINE_IN', 'TAKEAWAY']),
    tableId: z.uuid().optional().nullable(),
    customerName: optionalTextSchema(40),
    guestCount: guestCountSchema,
  })
  .superRefine(refineSessionPlace);
export type SessionOpenInput = z.input<typeof sessionOpenSchema>;

export const sessionUpdateSchema = z.object({
  customerName: optionalTextSchema(40),
  guestCount: guestCountSchema,
});

export const orderQtySchema = z.number().int().min(1, 'Minimal 1.').max(99, 'Maksimal 99 per baris.');
export const orderNoteSchema = optionalTextSchema(120);
export const ORDER_MAX_LINES = 60;

export const orderBatchSchema = z.object({
  id: z.uuid(),
  items: z
    .array(
      z.object({
        menuItemId: z.uuid(),
        qty: orderQtySchema,
        note: orderNoteSchema,
      }),
    )
    .min(1, 'Pilih minimal satu menu.')
    .max(ORDER_MAX_LINES, 'Terlalu banyak baris dalam satu pesanan.'),
});
export type OrderBatchInput = z.input<typeof orderBatchSchema>;

export const moveTableSchema = z.object({ toTableId: z.uuid('Pilih meja tujuan.') });

export const itemCheckSchema = z.object({ checked: z.boolean() });

export const itemCancelBase = z.object({
  qty: z.number().int().min(1, 'Minimal 1.'),
  reasonCode: z.enum(CANCEL_REASON_CODES, { error: 'Pilih alasan.' }),
  note: optionalTextSchema(200),
});
export function refineItemCancel(v: { reasonCode: string; note: string | null }, ctx: z.RefinementCtx): void {
  if (v.reasonCode === 'LAINNYA' && !v.note) ctx.addIssue({ code: 'custom', path: ['note'], message: 'Catatan wajib diisi untuk alasan "Lainnya".' });
}
export const itemCancelSchema = itemCancelBase.superRefine(refineItemCancel);
export type ItemCancelInput = z.input<typeof itemCancelSchema>;

// ---------- Diskon (G8: kasir boleh; bentuk final masih K9 → keduanya didukung) ----------

export const discountCreateBase = z.object({
  /** Kosong = diskon seluruh tagihan. */
  orderItemId: z.uuid().optional().nullable(),
  kind: z.enum(['PERCENT', 'AMOUNT'], { error: 'Pilih persen atau nominal.' }),
  /** PERCENT: persen (boleh 2 angka desimal). AMOUNT: rupiah. */
  value: z.number({ error: 'Isi angka.' }).positive('Harus lebih dari 0.'),
  reason: textSchema(3, 200, 'Tulis alasan diskon (minimal 3 karakter).'),
});
export const discountCreateSchema = discountCreateBase.superRefine(refineDiscount);

export function refineDiscount(v: { kind: 'PERCENT' | 'AMOUNT'; value: number }, ctx: z.RefinementCtx): void {
  if (v.kind === 'PERCENT') {
    if (v.value > 100) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Maksimal 100%.' });
    if (Math.abs(Math.round(v.value * 100) - v.value * 100) > 1e-9) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Maksimal 2 angka di belakang koma.' });
  } else {
    if (!Number.isInteger(v.value)) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Tanpa angka di belakang koma.' });
    if (v.value > MAX_RUPIAH) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Nominal terlalu besar.' });
  }
}
export type DiscountCreateInput = z.input<typeof discountCreateSchema>;

// ---------- Pembayaran ----------

export const paymentCreateBase = z.object({
  id: z.uuid(),
  method: z.enum(['CASH', 'QRIS'], { error: 'Pilih metode bayar.' }),
  /** Porsi tagihan yang dibayar dengan metode ini. */
  amount: rupiahSchema.refine((n) => n > 0, 'Harus lebih dari 0.'),
  /** Tunai saja: uang yang diterima dari pelanggan. */
  cashReceived: rupiahSchema.optional().nullable(),
  /** QRIS: nomor referensi dari aplikasi merchant (opsional). */
  reference: optionalTextSchema(60),
  /** Total yang dilihat kasir. Jika berbeda dengan hitungan server, pembayaran ditolak. */
  expectedTotal: rupiahSchema,
});
export function refinePayment(v: { method: 'CASH' | 'QRIS'; amount: number; cashReceived?: number | null | undefined }, ctx: z.RefinementCtx): void {
  if (v.method === 'CASH') {
    if (v.cashReceived === undefined || v.cashReceived === null) ctx.addIssue({ code: 'custom', path: ['cashReceived'], message: 'Isi uang yang diterima.' });
    else if (v.cashReceived < v.amount) ctx.addIssue({ code: 'custom', path: ['cashReceived'], message: 'Uang diterima kurang dari nominal yang dibayar.' });
  }
}
export const paymentCreateSchema = paymentCreateBase.superRefine(refinePayment);
export type PaymentCreateInput = z.input<typeof paymentCreateSchema>;

export const paymentVerifySchema = z.object({ reference: optionalTextSchema(60) });

export const requiredReasonSchema = z.object({ reason: textSchema(3, 300, 'Tulis alasan (minimal 3 karakter).') });

export const receiptPrintSchema = z.object({ kind: z.enum(['BILL', 'RECEIPT']) });

/** Tanggal lokal outlet (YYYY-MM-DD) untuk riwayat dan dashboard. */
export const localDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD.');

// ---------- Tablet bersama & Quick Switch (§2.3, doc 05) ----------

export const PIN_LENGTH = 6;

/** PIN 6 angka (PROPOSED). Menolak PIN yang sangat mudah ditebak. */
export function pinProblem(pin: string): string | null {
  if (!new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin)) return `PIN harus ${PIN_LENGTH} angka.`;
  if (/^(\d)\1+$/.test(pin)) return 'PIN tidak boleh satu angka yang diulang.';
  const digits = [...pin].map(Number);
  const steps = new Set(digits.slice(1).map((d, i) => (d - digits[i]! + 10) % 10));
  if (steps.size === 1 && (steps.has(1) || steps.has(9))) return 'PIN tidak boleh angka berurutan.';
  return null;
}

export const deviceRegisterSchema = z.object({ name: textSchema(1, 60) });

export const pinSetSchema = z
  .object({
    password: z.string().min(1, 'Masukkan password Anda untuk konfirmasi.').max(128),
    pin: z.string(),
    pinConfirm: z.string(),
  })
  .superRefine((v, ctx) => {
    const p = pinProblem(v.pin);
    if (p) ctx.addIssue({ code: 'custom', path: ['pin'], message: p });
    if (v.pin !== v.pinConfirm) ctx.addIssue({ code: 'custom', path: ['pinConfirm'], message: 'Konfirmasi PIN tidak sama.' });
  });

export const quickSwitchLoginSchema = z.object({
  userId: z.uuid(),
  pin: z.string().regex(/^\d{6}$/, 'PIN harus 6 angka.'),
});
