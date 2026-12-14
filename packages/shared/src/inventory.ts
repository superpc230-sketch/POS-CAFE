import { z } from 'zod';
import { optionalTextSchema, rupiahSchema, textSchema } from './pos';

/**
 * Inventaris & pembelian (Fase 3). Sumber aturan: Blueprint §7, §8, §16 dan keputusan Owner:
 * - G13: metode modal = rata-rata bergerak (moving average).
 * - G14: Opsi B — karyawan mengisi barang/jumlah/foto nota; nominal final diisi Owner/akun berizin.
 * - G15: penghitung stock opname boleh melihat jumlah di sistem.
 * - G16: penyetuju waste/penyesuaian/opname/pembelian = Owner saja dulu (bisa diberikan per orang).
 *
 * Batas angka di sini hanya pengaman salah ketik, bukan aturan bisnis.
 */

// ---------------------------------------------------------------------------------------------
// Angka desimal tepat (tanpa galat pecahan biner).
// Jumlah stok: 3 angka di belakang koma (satuan dasar). Nilai stok: 2 (sen). Modal rata-rata: 6.
// ---------------------------------------------------------------------------------------------

export const QTY_DP = 3;
export const VALUE_DP = 2;
export const AVG_DP = 6;
/** Pengaman salah ketik: jumlah maksimum dalam satu isian. */
export const MAX_QTY = 10_000_000;
/** Pengaman salah ketik: faktor konversi maksimum (1 satuan = berapa satuan dasar). */
export const MAX_FACTOR = 1_000_000;

const DECIMAL_RE = /^(-)?(\d+)(?:\.(\d+))?$/;

/** Bagi bulat setengah menjauhi nol (0,5 → 1; −0,5 → −1). */
export function divRound(n: bigint, d: bigint): bigint {
  if (d === 0n) throw new RangeError('pembagian dengan nol');
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const neg = n < 0n;
  const a = neg ? -n : n;
  const q = (a * 2n + d) / (2n * d);
  return neg ? -q : q;
}

/** "12.345" / 12.345 → bilangan bulat berskala (dp angka di belakang koma), dibulatkan setengah menjauhi nol. */
export function toScaled(v: string | number, dp: number): bigint {
  const s = typeof v === 'number' ? numberToPlain(v) : v.trim();
  const m = DECIMAL_RE.exec(s);
  if (!m) throw new RangeError(`bukan angka desimal: ${s}`);
  const [, sign, int, frac = ''] = m;
  const digits = BigInt((int ?? '0') + frac.padEnd(dp, '0').slice(0, dp));
  let out = digits;
  const rest = frac.slice(dp);
  if (rest.length > 0 && rest.charCodeAt(0) >= 53 /* '5' */) out += 1n;
  return sign ? -out : out;
}

function numberToPlain(n: number): string {
  if (!Number.isFinite(n)) throw new RangeError(`bukan angka: ${n}`);
  // 12 angka di belakang koma cukup untuk input yang sudah dibatasi 3 desimal.
  const s = n.toFixed(12);
  return s.replace(/\.?0+$/, '') || '0';
}

/** Bilangan bulat berskala → "12.345" (selalu dp angka di belakang koma). */
export function fromScaled(b: bigint, dp: number): string {
  const neg = b < 0n;
  const a = (neg ? -b : b).toString().padStart(dp + 1, '0');
  const int = a.slice(0, a.length - dp);
  const frac = a.slice(a.length - dp);
  const out = dp > 0 ? `${int}.${frac}` : int;
  return neg && b !== 0n ? `-${out}` : out;
}

export const qtyToScaled = (v: string | number) => toScaled(v, QTY_DP);
export const formatQtyPlain = (b: bigint) => fromScaled(b, QTY_DP);

/** Normalkan teks jumlah dari database: "1.500" → "1.5", "2.000" → "2". */
export function trimDecimal(s: string): string {
  if (!s.includes('.')) return s;
  const t = s.replace(/0+$/, '').replace(/\.$/, '');
  return t === '-0' ? '0' : t;
}

/** Jumlah di satuan tertentu → satuan dasar: qty × faktor, dibulatkan ke 3 desimal. */
export function toBaseQty(qty: string | number, factorToBase: string | number): string {
  const q = toScaled(qty, QTY_DP);
  const f = toScaled(factorToBase, QTY_DP);
  return fromScaled(divRound(q * f, 10n ** BigInt(QTY_DP)), QTY_DP);
}

/** Bandingkan dua jumlah desimal: −1, 0, 1. */
export function compareQty(a: string | number, b: string | number): number {
  const x = toScaled(a, QTY_DP);
  const y = toScaled(b, QTY_DP);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function addQty(a: string | number, b: string | number): string {
  return fromScaled(toScaled(a, QTY_DP) + toScaled(b, QTY_DP), QTY_DP);
}

/** Tampilan jumlah gaya Indonesia: 1234.5 → "1.234,5". */
export function formatQty(v: string | number): string {
  const s = trimDecimal(typeof v === 'number' ? fromScaled(toScaled(v, QTY_DP), QTY_DP) : v);
  const neg = s.startsWith('-');
  const [int = '0', frac] = (neg ? s.slice(1) : s).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '−' : ''}${grouped}${frac ? `,${frac}` : ''}`;
}

/** Tampilan rupiah untuk nilai yang bisa berpecahan (nilai stok, modal per satuan). */
export function formatRupiahDecimal(v: string | number, maxDp = 0): string {
  const dp = Math.max(0, Math.min(AVG_DP, maxDp));
  const scaled = toScaled(typeof v === 'number' ? numberToPlain(v) : v, dp);
  const s = trimDecimal(fromScaled(scaled, dp));
  const neg = s.startsWith('-');
  const [int = '0', frac] = (neg ? s.slice(1) : s).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '−' : ''}Rp${grouped}${frac ? `,${frac}` : ''}`;
}

// ---------------------------------------------------------------------------------------------
// Modal rata-rata bergerak (keputusan Owner G13).
//
// Setiap item menyimpan: jumlah di tangan (qty), nilai persediaan (value) dan modal rata-rata per
// satuan dasar (avg). Aturan (PROPOSED, dijelaskan di dokumen 08):
// 1. Barang datang: value += nominal; avg = value / qty bila qty > 0 (tidak pernah di bawah 0).
//    Bila nominal belum diisi (Opsi B), nilai sementara = jumlah × avg saat itu.
// 2. Barang keluar (terjual, waste, pemakaian internal, penyesuaian/opname minus):
//    value −= jumlah × avg; avg tidak berubah. Bila stok tepat habis, value dibuat 0 (buang sisa pembulatan).
// 3. Barang ditemukan (penyesuaian/opname plus): value += jumlah × avg; avg tidak berubah.
// 4. Nominal nota diisi belakangan: selisih (final − sementara) masuk ke nilai persediaan sebesar
//    porsi barang yang masih ada; porsi yang sudah terpakai dicatat sebagai koreksi HPP (variance).
// Stok boleh minus (penjualan tidak diblokir, Blueprint §7.3).
// ---------------------------------------------------------------------------------------------

export interface StockValuation {
  /** Jumlah di tangan, satuan dasar, 3 desimal. */
  qty: string;
  /** Nilai persediaan rupiah, 2 desimal. */
  value: string;
  /** Modal rata-rata per satuan dasar, 6 desimal. */
  avg: string;
}

export interface ValuationStep {
  next: StockValuation;
  qtyDelta: string;
  /** Perubahan nilai persediaan. */
  valueDelta: string;
  /** Bagian yang langsung menjadi koreksi HPP (hanya koreksi nominal nota). */
  variance: string;
  /** Modal per satuan dasar yang dipakai langkah ini. */
  unitCost: string;
}

interface Scaled {
  q: bigint; // QTY_DP
  v: bigint; // VALUE_DP
  a: bigint; // AVG_DP
}

function load(s: StockValuation): Scaled {
  return { q: toScaled(s.qty, QTY_DP), v: toScaled(s.value, VALUE_DP), a: toScaled(s.avg, AVG_DP) };
}
function dump(s: Scaled): StockValuation {
  return { qty: fromScaled(s.q, QTY_DP), value: fromScaled(s.v, VALUE_DP), avg: fromScaled(s.a, AVG_DP) };
}
/** qty (QTY_DP) × avg (AVG_DP) → nilai (VALUE_DP). */
function qtyTimesAvg(q: bigint, a: bigint): bigint {
  return divRound(q * a, 10n ** BigInt(QTY_DP + AVG_DP - VALUE_DP));
}
/** value (VALUE_DP) / qty (QTY_DP) → avg (AVG_DP). */
function valuePerQty(v: bigint, q: bigint): bigint {
  return divRound(v * 10n ** BigInt(AVG_DP - VALUE_DP + QTY_DP), q);
}
function recomputeAvg(v: bigint, q: bigint, fallback: bigint): bigint {
  if (q <= 0n) return fallback;
  const a = valuePerQty(v, q);
  return a < 0n ? 0n : a;
}

function step(before: Scaled, after: Scaled, unitCost: bigint, variance = 0n): ValuationStep {
  return {
    next: dump(after),
    qtyDelta: fromScaled(after.q - before.q, QTY_DP),
    valueDelta: fromScaled(after.v - before.v, VALUE_DP),
    variance: fromScaled(variance, VALUE_DP),
    unitCost: fromScaled(unitCost, AVG_DP),
  };
}

/** Nilai sementara barang datang yang nominalnya belum diisi: jumlah × modal rata-rata saat ini. */
export function provisionalValue(state: StockValuation, qtyIn: string | number): string {
  const s = load(state);
  return fromScaled(qtyTimesAvg(toScaled(qtyIn, QTY_DP), s.a), VALUE_DP);
}

/** Barang datang. `value` = nominal (rupiah); null = belum diisi (pakai nilai sementara). */
export function valueReceipt(state: StockValuation, qtyIn: string | number, value: string | number | null): ValuationStep {
  const s = load(state);
  const q = toScaled(qtyIn, QTY_DP);
  if (q <= 0n) throw new RangeError('jumlah barang datang harus > 0');
  const v = value === null ? qtyTimesAvg(q, s.a) : toScaled(value, VALUE_DP);
  const next: Scaled = { q: s.q + q, v: s.v + v, a: 0n };
  next.a = recomputeAvg(next.v, next.q, s.a);
  return step(s, next, valuePerQty(v, q));
}

/** Barang keluar (terjual/waste/pemakaian/minus). `qtyOut` > 0. */
export function valueIssue(state: StockValuation, qtyOut: string | number): ValuationStep {
  const s = load(state);
  const q = toScaled(qtyOut, QTY_DP);
  if (q <= 0n) throw new RangeError('jumlah keluar harus > 0');
  const nextQ = s.q - q;
  const v = nextQ === 0n ? s.v : qtyTimesAvg(q, s.a);
  return step(s, { q: nextQ, v: s.v - v, a: s.a }, s.a);
}

/** Barang ditemukan (penyesuaian/opname plus). `qtyIn` > 0. Dinilai dengan modal rata-rata saat ini. */
export function valueFound(state: StockValuation, qtyIn: string | number): ValuationStep {
  const s = load(state);
  const q = toScaled(qtyIn, QTY_DP);
  if (q <= 0n) throw new RangeError('jumlah masuk harus > 0');
  return step(s, { q: s.q + q, v: s.v + qtyTimesAvg(q, s.a), a: s.a }, s.a);
}

/** Perubahan jumlah bertanda (penyesuaian/opname): minus → keluar, plus → ditemukan. */
export function valueQtyChange(state: StockValuation, delta: string | number): ValuationStep | null {
  const d = toScaled(delta, QTY_DP);
  if (d === 0n) return null;
  return d < 0n ? valueIssue(state, fromScaled(-d, QTY_DP)) : valueFound(state, fromScaled(d, QTY_DP));
}

/**
 * Nominal nota diisi/dikoreksi setelah barang tercatat (Opsi B).
 * `delta` = nominal final − nilai yang sudah dibukukan untuk baris itu.
 * `receiptQty` = jumlah (satuan dasar) baris nota tersebut.
 * Porsi yang masih ada di gudang = min(qty sekarang, receiptQty) / receiptQty (paling kecil 0).
 */
export function valueCostAdjustment(state: StockValuation, delta: string | number, receiptQty: string | number): ValuationStep {
  const s = load(state);
  const d = toScaled(delta, VALUE_DP);
  const rq = toScaled(receiptQty, QTY_DP);
  if (rq <= 0n) throw new RangeError('jumlah nota harus > 0');
  const remaining = s.q <= 0n ? 0n : s.q < rq ? s.q : rq;
  const toStock = divRound(d * remaining, rq);
  const variance = d - toStock;
  const next: Scaled = { q: s.q, v: s.v + toStock, a: 0n };
  next.a = recomputeAvg(next.v, next.q, s.a);
  return step(s, next, next.a, variance);
}

/** Nilai pemakaian sejumlah qty dengan modal rata-rata (untuk HPP resep dan nilai waste). */
export function costOf(qty: string | number, avg: string | number): string {
  return fromScaled(qtyTimesAvg(toScaled(qty, QTY_DP), toScaled(avg, AVG_DP)), VALUE_DP);
}

/** Jumlah nilai rupiah desimal. */
export function sumValues(values: Array<string | number>): string {
  return fromScaled(
    values.reduce<bigint>((acc, v) => acc + toScaled(v, VALUE_DP), 0n),
    VALUE_DP,
  );
}

// ---------------------------------------------------------------------------------------------
// Daftar pilihan
// ---------------------------------------------------------------------------------------------

export type StockItemStatus = 'NEEDS_OWNER_SETUP' | 'ACTIVE' | 'INACTIVE';
export const STOCK_ITEM_STATUS_LABEL: Record<StockItemStatus, string> = {
  NEEDS_OWNER_SETUP: 'Menunggu setup Owner',
  ACTIVE: 'Aktif',
  INACTIVE: 'Tidak dipakai',
};

/** Saran satuan dasar. Owner/karyawan boleh mengetik satuan lain. */
export const BASE_UNIT_SUGGESTIONS = ['g', 'ml', 'pcs', 'botol', 'bungkus', 'porsi', 'lembar', 'butir'] as const;

/** Konversi umum yang bisa ditambahkan dengan satu klik bila satuan dasarnya cocok. */
export const COMMON_UNIT_CONVERSIONS: ReadonlyArray<{ base: string; name: string; factor: number }> = [
  { base: 'g', name: 'kg', factor: 1000 },
  { base: 'ml', name: 'L', factor: 1000 },
];

export type StockMovementKind = 'RECEIPT' | 'SALE' | 'WASTE' | 'INTERNAL_USE' | 'ADJUSTMENT' | 'OPNAME' | 'COST_ADJUSTMENT';
export const STOCK_MOVEMENT_LABEL: Record<StockMovementKind, string> = {
  RECEIPT: 'Barang datang',
  SALE: 'Terpakai pesanan',
  WASTE: 'Waste',
  INTERNAL_USE: 'Pemakaian internal',
  ADJUSTMENT: 'Penyesuaian',
  OPNAME: 'Stock opname',
  COST_ADJUSTMENT: 'Nominal nota diisi',
};

export type WasteClassification = 'LOSS' | 'INTERNAL_USE';
/** Kategori waste (Blueprint §7.4). Klasifikasi "Lainnya" = kerugian kecuali Owner memilih lain saat menyetujui (PROPOSED). */
export const WASTE_CATEGORIES = [
  { code: 'KEDALUWARSA', label: 'Kedaluwarsa', classification: 'LOSS' },
  { code: 'RUSAK', label: 'Rusak / busuk', classification: 'LOSS' },
  { code: 'TUMPAH', label: 'Tumpah / jatuh', classification: 'LOSS' },
  { code: 'GAGAL_PRODUKSI', label: 'Gagal produksi', classification: 'LOSS' },
  { code: 'MAKAN_KARYAWAN', label: 'Makanan karyawan', classification: 'INTERNAL_USE' },
  { code: 'SAMPEL_PROMO', label: 'Sampel / promo', classification: 'INTERNAL_USE' },
  { code: 'PEMAKAIAN_INTERNAL', label: 'Pemakaian internal', classification: 'INTERNAL_USE' },
  { code: 'LAINNYA', label: 'Lainnya', classification: 'LOSS' },
] as const satisfies ReadonlyArray<{ code: string; label: string; classification: WasteClassification }>;
export type WasteCategory = (typeof WASTE_CATEGORIES)[number]['code'];
const WASTE_CODES = WASTE_CATEGORIES.map((c) => c.code) as [WasteCategory, ...WasteCategory[]];
export const wasteCategoryLabel = (code: string) => WASTE_CATEGORIES.find((c) => c.code === code)?.label ?? code;
export const wasteClassificationOf = (code: WasteCategory): WasteClassification =>
  WASTE_CATEGORIES.find((c) => c.code === code)?.classification ?? 'LOSS';
export const WASTE_CLASSIFICATION_LABEL: Record<WasteClassification, string> = {
  LOSS: 'Kerugian (waste)',
  INTERNAL_USE: 'Pemakaian internal',
};

/** Sumber uang pembelian (dicatat bersama nominal; ditautkan ke modul keuangan di Fase 4). PROPOSED. */
export const PAID_FROM_OPTIONS = [
  { value: 'CASH_DRAWER', label: 'Kas laci kasir' },
  { value: 'PETTY_CASH', label: 'Kas kecil' },
  { value: 'OWNER', label: 'Uang Owner' },
  { value: 'BANK', label: 'Transfer / rekening cafe' },
  { value: 'EMPLOYEE', label: 'Uang karyawan (diganti nanti)' },
  { value: 'OTHER', label: 'Lainnya' },
] as const;
export type PaidFrom = (typeof PAID_FROM_OPTIONS)[number]['value'];
const PAID_FROM_VALUES = PAID_FROM_OPTIONS.map((p) => p.value) as [PaidFrom, ...PaidFrom[]];
export const paidFromLabel = (v: string) => PAID_FROM_OPTIONS.find((p) => p.value === v)?.label ?? v;

export type WasteStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
export type ShoppingStatus = 'OPEN' | 'REQUESTED' | 'DONE' | 'CANCELLED';
export type ShoppingSource = 'AUTO_MIN_STOCK' | 'MANUAL';
export type PurchaseRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'RECEIVED' | 'CANCELLED';
export type ReceiptAmountStatus = 'PENDING' | 'FINAL';
export type OpnameStatus = 'COUNTING' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type RecipeStatus = 'DRAFT' | 'APPROVED' | 'RETIRED';
/** Fase 5: BOOKING_PROOF = bukti DP (screenshot transfer/QRIS), DAMAGE_PHOTO = foto kerusakan aset. Fase 6: PAYROLL_PROOF = bukti transfer gaji (privat). */
export type FilePurpose = 'RECEIPT_PHOTO' | 'WASTE_PHOTO' | 'FINANCE_PROOF' | 'BOOKING_PROOF' | 'DAMAGE_PHOTO' | 'PAYROLL_PROOF';

export const PURCHASE_STATUS_LABEL: Record<PurchaseRequestStatus, string> = {
  PENDING: 'Menunggu persetujuan',
  APPROVED: 'Disetujui — silakan beli',
  REJECTED: 'Ditolak',
  RECEIVED: 'Barang sudah datang',
  CANCELLED: 'Dibatalkan',
};
export const OPNAME_STATUS_LABEL: Record<OpnameStatus, string> = {
  COUNTING: 'Sedang dihitung',
  SUBMITTED: 'Menunggu persetujuan',
  APPROVED: 'Disetujui',
  REJECTED: 'Ditolak',
  CANCELLED: 'Dibatalkan',
};
export const WASTE_STATUS_LABEL: Record<WasteStatus, string> = {
  PENDING_APPROVAL: 'Menunggu persetujuan',
  APPROVED: 'Disetujui',
  REJECTED: 'Ditolak',
};

// ---------------------------------------------------------------------------------------------
// Skema validasi input
// ---------------------------------------------------------------------------------------------

function hasMaxDecimals(v: number, dp: number): boolean {
  const f = 10 ** dp;
  return Math.abs(v * f - Math.round(v * f)) < 1e-6;
}

export const qtySchema = z
  .number({ error: 'Isi angka.' })
  .positive('Harus lebih dari 0.')
  .max(MAX_QTY, 'Jumlah terlalu besar.')
  .refine((v) => hasMaxDecimals(v, QTY_DP), 'Maksimal 3 angka di belakang koma.');
export const qtyOrZeroSchema = z
  .number({ error: 'Isi angka.' })
  .min(0, 'Tidak boleh minus.')
  .max(MAX_QTY, 'Jumlah terlalu besar.')
  .refine((v) => hasMaxDecimals(v, QTY_DP), 'Maksimal 3 angka di belakang koma.');
export const factorSchema = z
  .number({ error: 'Isi angka.' })
  .positive('Harus lebih dari 0.')
  .max(MAX_FACTOR, 'Angka terlalu besar.')
  .refine((v) => hasMaxDecimals(v, QTY_DP), 'Maksimal 3 angka di belakang koma.');

const unitNameSchema = textSchema(1, 24);
const stockNameSchema = textSchema(2, 80, 'Nama minimal 2 karakter.');
const categorySchema = textSchema(1, 40);
const reasonSchema = textSchema(3, 300, 'Tulis alasan (minimal 3 karakter).');
const optionalNote = optionalTextSchema(300);
const idSchema = z.uuid();
const optionalId = z.uuid().optional().nullable().transform((v) => v ?? null);

/** Semua karyawan: buat item baru (status menunggu setup Owner). */
export const stockItemCreateSchema = z.object({
  name: stockNameSchema,
  category: categorySchema,
  baseUnit: unitNameSchema,
});
export type StockItemCreateInput = z.input<typeof stockItemCreateSchema>;

export const stockUnitInputSchema = z.object({
  name: unitNameSchema,
  factorToBase: factorSchema,
  /** Berat/isi tidak tetap (mis. ayam utuh): penerima wajib mengisi jumlah satuan dasar aktual. */
  variableWeight: z.boolean().default(false),
});
export type StockUnitInput = z.input<typeof stockUnitInputSchema>;

/** Owner: lengkapi/ubah setup item. Daftar satuan menggantikan seluruh daftar lama. */
export const stockItemSetupSchema = z
  .object({
    name: stockNameSchema.optional(),
    category: categorySchema.optional(),
    baseUnit: unitNameSchema.optional(),
    minStock: qtyOrZeroSchema.nullable().optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    units: z.array(stockUnitInputSchema).max(10, 'Maksimal 10 satuan tambahan.').optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.units) return;
    const seen = new Set<string>();
    v.units.forEach((u, i) => {
      const key = u.name.trim().toLowerCase();
      if (seen.has(key) || (v.baseUnit && key === v.baseUnit.trim().toLowerCase())) {
        ctx.addIssue({ code: 'custom', path: ['units', i, 'name'], message: 'Nama satuan tidak boleh kembar.' });
      }
      seen.add(key);
    });
  });
export type StockItemSetupInput = z.input<typeof stockItemSetupSchema>;

export const stockUnavailableSchema = z.object({ unavailable: z.boolean(), note: optionalNote });

/** Baris jumlah: satuan (null = satuan dasar) + jumlah; untuk satuan berat variabel isi jumlah dasar aktual. */
const qtyLineShape = {
  stockItemId: idSchema,
  unitId: optionalId,
  qty: qtySchema,
  actualBaseQty: qtySchema.optional().nullable().transform((v) => v ?? null),
};

export const RECEIPT_MAX_LINES = 40;
/** Semua karyawan: catat barang datang (tanpa nominal — Opsi B). */
export const goodsReceiptCreateSchema = z.object({
  /** Kunci anti-dobel dari perangkat; kirim ulang dengan kunci sama tidak menambah stok dua kali. */
  clientId: idSchema,
  purchaseRequestId: optionalId,
  supplierName: optionalTextSchema(80),
  note: optionalNote,
  photoFileId: optionalId,
  lines: z.array(z.object(qtyLineShape)).min(1, 'Tambahkan minimal 1 barang.').max(RECEIPT_MAX_LINES),
});
export type GoodsReceiptCreateInput = z.input<typeof goodsReceiptCreateSchema>;

/** Owner/akun berizin: isi atau koreksi nominal final nota (Opsi B). */
export const receiptAmountSchema = z.object({
  lines: z
    .array(z.object({ lineId: idSchema, amount: rupiahSchema }))
    .min(1)
    .max(RECEIPT_MAX_LINES),
  paidFrom: z.enum(PAID_FROM_VALUES, { error: 'Pilih sumber uang.' }),
  /** Wajib bila nominal sudah pernah diisi (koreksi). */
  reason: optionalTextSchema(300),
});
export type ReceiptAmountInput = z.input<typeof receiptAmountSchema>;

export const wasteReportCreateSchema = z
  .object({
    clientId: idSchema,
    ...qtyLineShape,
    category: z.enum(WASTE_CODES, { error: 'Pilih kategori.' }),
    note: optionalNote,
    photoFileId: optionalId,
    markUnavailable: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (v.category === 'LAINNYA' && !v.note) ctx.addIssue({ code: 'custom', path: ['note'], message: 'Kategori "Lainnya" wajib diberi catatan.' });
  });
export type WasteReportCreateInput = z.input<typeof wasteReportCreateSchema>;

const decisionShape = {
  decision: z.enum(['APPROVE', 'REJECT'], { error: 'Pilih setujui atau tolak.' }),
  note: optionalNote,
};
function refineDecision(v: { decision: 'APPROVE' | 'REJECT'; note: string | null }, ctx: z.RefinementCtx) {
  if (v.decision === 'REJECT' && (!v.note || v.note.length < 3)) {
    ctx.addIssue({ code: 'custom', path: ['note'], message: 'Tulis alasan penolakan (minimal 3 karakter).' });
  }
}

export const wasteDecisionSchema = z
  .object({ ...decisionShape, classification: z.enum(['LOSS', 'INTERNAL_USE']).optional() })
  .superRefine(refineDecision);
export type WasteDecisionInput = z.input<typeof wasteDecisionSchema>;

/** Penyesuaian stok manual (mis. bahan layak dikembalikan setelah item batal). Wajib alasan. */
export const stockAdjustmentSchema = z.object({
  clientId: idSchema,
  stockItemId: idSchema,
  direction: z.enum(['IN', 'OUT'], { error: 'Pilih tambah atau kurangi.' }),
  unitId: optionalId,
  qty: qtySchema,
  reason: reasonSchema,
});
export type StockAdjustmentInput = z.input<typeof stockAdjustmentSchema>;

export const RECIPE_MAX_LINES = 30;
export const recipeDraftSchema = z
  .object({
    lines: z
      .array(z.object({ stockItemId: idSchema, unitId: optionalId, qty: qtySchema }))
      .min(1, 'Tambahkan minimal 1 bahan.')
      .max(RECIPE_MAX_LINES),
    note: optionalNote,
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.lines.forEach((l, i) => {
      if (seen.has(l.stockItemId)) ctx.addIssue({ code: 'custom', path: ['lines', i, 'stockItemId'], message: 'Bahan ini sudah ada di resep.' });
      seen.add(l.stockItemId);
    });
  });
export type RecipeDraftInput = z.input<typeof recipeDraftSchema>;

export const shoppingAddSchema = z
  .object({
    stockItemId: optionalId,
    /** Untuk barang yang belum ada di daftar stok. */
    name: optionalTextSchema(80),
    qty: qtySchema.optional().nullable().transform((v) => v ?? null),
    unit: optionalTextSchema(24),
    note: optionalNote,
  })
  .superRefine((v, ctx) => {
    if (!v.stockItemId && !v.name) ctx.addIssue({ code: 'custom', path: ['name'], message: 'Pilih barang atau tulis namanya.' });
  });
export type ShoppingAddInput = z.input<typeof shoppingAddSchema>;

export const purchaseRequestCreateSchema = z.object({
  items: z
    .array(
      z.object({
        shoppingItemId: idSchema,
        qty: qtySchema.optional().nullable().transform((v) => v ?? null),
        unit: optionalTextSchema(24),
      }),
    )
    .min(1, 'Pilih minimal 1 barang.')
    .max(RECEIPT_MAX_LINES),
  note: optionalNote,
});
export type PurchaseRequestCreateInput = z.input<typeof purchaseRequestCreateSchema>;

export const purchaseDecisionSchema = z.object(decisionShape).superRefine(refineDecision);
export type PurchaseDecisionInput = z.input<typeof purchaseDecisionSchema>;

export const opnameStartSchema = z.object({
  /** Kosong = semua item aktif. */
  stockItemIds: z.array(idSchema).max(500).optional(),
  note: optionalNote,
});
export type OpnameStartInput = z.input<typeof opnameStartSchema>;

export const opnameCountSchema = z.object({
  lines: z
    .array(
      z.object({
        lineId: idSchema,
        /** Jumlah fisik dalam satuan dasar; null = hapus hitungan. */
        countedQty: qtyOrZeroSchema.nullable(),
        reason: optionalTextSchema(200),
      }),
    )
    .min(1)
    .max(500),
});
export type OpnameCountInput = z.input<typeof opnameCountSchema>;

export const opnameDecisionSchema = z.object(decisionShape).superRefine(refineDecision);

// ---------------------------------------------------------------------------------------------
// Foto (nota & waste). Dikecilkan di perangkat lalu dikirim sebagai base64.
// ---------------------------------------------------------------------------------------------

export const FILE_MAX_BYTES = 2 * 1024 * 1024;
export const FILE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const fileUploadSchema = z.object({
  purpose: z.enum(['RECEIPT_PHOTO', 'WASTE_PHOTO', 'FINANCE_PROOF', 'BOOKING_PROOF', 'DAMAGE_PHOTO', 'PAYROLL_PROOF']),
  mime: z.enum(FILE_MIMES, { error: 'Format foto harus JPG, PNG, atau WEBP.' }),
  dataBase64: z
    .string()
    .min(20, 'Foto kosong.')
    .max(Math.ceil((FILE_MAX_BYTES * 4) / 3) + 8, 'Foto terlalu besar (maksimal 2 MB).')
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Data foto tidak valid.'),
});
export type FileUploadInput = z.input<typeof fileUploadSchema>;

/** Cek tanda tangan berkas (magic bytes) agar bukan berkas lain yang diganti namanya. */
export function sniffImageMime(bytes: Uint8Array): (typeof FILE_MIMES)[number] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return 'image/webp';
  return null;
}
