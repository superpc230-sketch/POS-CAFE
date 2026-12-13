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

export const PAYMENT_METHODS = [
  { value: 'CASH', label: 'Tunai' },
  { value: 'QRIS', label: 'QRIS' },
] as const;
export const paymentMethodLabel = (m: string) => PAYMENT_METHODS.find((x) => x.value === m)?.label ?? m;

const text = (min: number, max: number, minMsg = 'Wajib diisi.') => z.string().trim().min(min, minMsg).max(max, `Maksimal ${max} karakter.`);
const optionalText = (max: number) =>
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
const station = z.enum(['FOOD', 'DRINK'], { error: 'Pilih Makanan atau Minuman.' });

// ---------- Master meja (G6: ditambah sendiri oleh Owner) ----------

export const floorCreateSchema = z.object({ name: text(1, 40), sortOrder: sortOrder.optional() });
export const floorUpdateSchema = z.object({ name: text(1, 40).optional(), sortOrder: sortOrder.optional(), isActive: z.boolean().optional() });

export const tableCreateSchema = z.object({
  floorId: z.uuid('Pilih lantai.'),
  code: text(1, 12).regex(/^[\p{L}\p{N} .-]+$/u, 'Hanya huruf, angka, spasi, titik, dan minus.'),
  sortOrder: sortOrder.optional(),
});
export const tableUpdateSchema = z.object({
  floorId: z.uuid().optional(),
  code: text(1, 12)
    .regex(/^[\p{L}\p{N} .-]+$/u, 'Hanya huruf, angka, spasi, titik, dan minus.')
    .optional(),
  sortOrder: sortOrder.optional(),
  isActive: z.boolean().optional(),
});
export const tableCleaningSchema = z.object({ needsCleaning: z.boolean() });

// ---------- Master menu (G7: diinput manual) ----------

export const menuCategoryCreateSchema = z.object({ name: text(1, 40), station, sortOrder: sortOrder.optional() });
export const menuCategoryUpdateSchema = z.object({
  name: text(1, 40).optional(),
  station: station.optional(),
  sortOrder: sortOrder.optional(),
  isActive: z.boolean().optional(),
});

export const menuItemCreateSchema = z.object({
  categoryId: z.uuid('Pilih kategori.'),
  name: text(1, 80),
  /** Bila kosong mengikuti kategori. */
  station: station.optional(),
  price: rupiahSchema,
  sortOrder: sortOrder.optional(),
});
export const menuItemUpdateSchema = z.object({
  categoryId: z.uuid().optional(),
  name: text(1, 80).optional(),
  station: station.optional(),
  price: rupiahSchema.optional(),
  sortOrder: sortOrder.optional(),
  isActive: z.boolean().optional(),
});

// ---------- Sesi, pesanan, antrean ----------

export const sessionOpenSchema = z
  .object({
    /** ID dibuat di tablet supaya pengiriman ulang tidak membuat tagihan ganda. */
    id: z.uuid(),
    kind: z.enum(['DINE_IN', 'TAKEAWAY']),
    tableId: z.uuid().optional().nullable(),
    customerName: optionalText(40),
    guestCount: z.number().int().min(1, 'Minimal 1.').max(500).optional().nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'DINE_IN' && !v.tableId) ctx.addIssue({ code: 'custom', path: ['tableId'], message: 'Pilih meja.' });
    if (v.kind === 'TAKEAWAY' && v.tableId) ctx.addIssue({ code: 'custom', path: ['tableId'], message: 'Takeaway tidak memakai meja.' });
  });
export type SessionOpenInput = z.input<typeof sessionOpenSchema>;

export const sessionUpdateSchema = z.object({
  customerName: optionalText(40),
  guestCount: z.number().int().min(1, 'Minimal 1.').max(500).optional().nullable(),
});

export const orderBatchSchema = z.object({
  id: z.uuid(),
  items: z
    .array(
      z.object({
        menuItemId: z.uuid(),
        qty: z.number().int().min(1, 'Minimal 1.').max(99, 'Maksimal 99 per baris.'),
        note: optionalText(120),
      }),
    )
    .min(1, 'Pilih minimal satu menu.')
    .max(60, 'Terlalu banyak baris dalam satu pesanan.'),
});
export type OrderBatchInput = z.input<typeof orderBatchSchema>;

export const moveTableSchema = z.object({ toTableId: z.uuid('Pilih meja tujuan.') });

export const itemCheckSchema = z.object({ checked: z.boolean() });

export const itemCancelSchema = z
  .object({
    qty: z.number().int().min(1, 'Minimal 1.'),
    reasonCode: z.enum(CANCEL_REASON_CODES, { error: 'Pilih alasan.' }),
    note: optionalText(200),
  })
  .superRefine((v, ctx) => {
    if (v.reasonCode === 'LAINNYA' && !v.note) ctx.addIssue({ code: 'custom', path: ['note'], message: 'Catatan wajib diisi untuk alasan "Lainnya".' });
  });
export type ItemCancelInput = z.input<typeof itemCancelSchema>;

// ---------- Diskon (G8: kasir boleh; bentuk final masih K9 → keduanya didukung) ----------

export const discountCreateSchema = z
  .object({
    /** Kosong = diskon seluruh tagihan. */
    orderItemId: z.uuid().optional().nullable(),
    kind: z.enum(['PERCENT', 'AMOUNT'], { error: 'Pilih persen atau nominal.' }),
    /** PERCENT: persen (boleh 2 angka desimal). AMOUNT: rupiah. */
    value: z.number({ error: 'Isi angka.' }).positive('Harus lebih dari 0.'),
    reason: text(3, 200, 'Tulis alasan diskon (minimal 3 karakter).'),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'PERCENT') {
      if (v.value > 100) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Maksimal 100%.' });
      if (Math.abs(Math.round(v.value * 100) - v.value * 100) > 1e-9) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Maksimal 2 angka di belakang koma.' });
    } else {
      if (!Number.isInteger(v.value)) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Tanpa angka di belakang koma.' });
      if (v.value > MAX_RUPIAH) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Nominal terlalu besar.' });
    }
  });
export type DiscountCreateInput = z.input<typeof discountCreateSchema>;

// ---------- Pembayaran ----------

export const paymentCreateSchema = z
  .object({
    id: z.uuid(),
    method: z.enum(['CASH', 'QRIS'], { error: 'Pilih metode bayar.' }),
    /** Porsi tagihan yang dibayar dengan metode ini. */
    amount: rupiahSchema.refine((n) => n > 0, 'Harus lebih dari 0.'),
    /** Tunai saja: uang yang diterima dari pelanggan. */
    cashReceived: rupiahSchema.optional().nullable(),
    /** QRIS: nomor referensi dari aplikasi merchant (opsional). */
    reference: optionalText(60),
    /** Total yang dilihat kasir. Jika berbeda dengan hitungan server, pembayaran ditolak. */
    expectedTotal: rupiahSchema,
  })
  .superRefine((v, ctx) => {
    if (v.method === 'CASH') {
      if (v.cashReceived === undefined || v.cashReceived === null) ctx.addIssue({ code: 'custom', path: ['cashReceived'], message: 'Isi uang yang diterima.' });
      else if (v.cashReceived < v.amount) ctx.addIssue({ code: 'custom', path: ['cashReceived'], message: 'Uang diterima kurang dari nominal yang dibayar.' });
    }
  });
export type PaymentCreateInput = z.input<typeof paymentCreateSchema>;

export const paymentVerifySchema = z.object({ reference: optionalText(60) });

export const requiredReasonSchema = z.object({ reason: text(3, 300, 'Tulis alasan (minimal 3 karakter).') });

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

export const deviceRegisterSchema = z.object({ name: text(1, 60) });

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
