/**
 * Hitungan uang POS. Dipakai server (sumber kebenaran) dan tablet (tampilan).
 *
 * Aturan:
 * - Semua nominal adalah bilangan bulat Rupiah. Tidak ada angka desimal.
 * - Persen disimpan sebagai basis poin: 1% = 100, 100% = 10.000.
 * - Hasil persen (diskon/pajak) yang jatuh di pecahan rupiah dibulatkan ke rupiah terdekat
 *   (0,5 ke atas). Ini hanya pembulatan teknis ke satuan rupiah, BUKAN pembulatan uang tunai.
 * - Pembayaran tunai tidak dibulatkan (keputusan Owner G10): kembalian = uang diterima − tagihan.
 * - Item yang dibatalkan tidak masuk total (Blueprint §4.3).
 */

export const BASIS_POINTS_100_PERCENT = 10_000;

/** Nominal maksimum satu tagihan/harga yang diterima sistem (pengaman salah ketik, bukan aturan bisnis). */
export const MAX_RUPIAH = 1_000_000_000;

export type Station = 'FOOD' | 'DRINK';
export type DiscountKind = 'PERCENT' | 'AMOUNT';
/** Urutan pajak terhadap diskon masih TBD 5; Owner memilih saat mengaktifkan pajak. */
export type TaxBase = 'AFTER_DISCOUNT' | 'BEFORE_DISCOUNT';

export function assertRupiah(n: number, what = 'nominal'): void {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`${what} harus bilangan bulat rupiah ≥ 0 (dapat ${n})`);
}

/** `basisPoints` persen dari `amount`, dibulatkan ke rupiah terdekat (0,5 ke atas). */
export function percentOf(amount: number, basisPoints: number): number {
  assertRupiah(amount);
  if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > BASIS_POINTS_100_PERCENT) {
    throw new RangeError(`basis poin harus 0–10000 (dapat ${basisPoints})`);
  }
  return Math.floor((amount * basisPoints + 5_000) / BASIS_POINTS_100_PERCENT);
}

/** Persen yang diketik orang (mis. 12,5) → basis poin (1250). */
export function percentToBasisPoints(percent: number): number {
  return Math.round(percent * 100);
}

export function basisPointsToPercent(bp: number): number {
  return bp / 100;
}

export interface BillLineInput {
  id: string;
  qty: number;
  cancelledQty: number;
  unitPrice: number;
}

export interface BillDiscountInput {
  id: string;
  /** null = diskon untuk seluruh tagihan. */
  orderItemId: string | null;
  kind: DiscountKind;
  /** PERCENT: basis poin. AMOUNT: rupiah. */
  value: number;
}

export interface BillTaxInput {
  enabled: boolean;
  basisPoints: number;
  base: TaxBase;
}

/**
 * Biaya tambahan di tagihan yang bukan menu (Fase 5: ekstensi karaoke).
 * Tidak kena diskon dan tidak dihitung pajaknya oleh aplikasi (pajak hiburan menunggu keputusan Owner).
 */
export interface BillChargeInput {
  id: string;
  amount: number;
}

export interface BillLineResult {
  id: string;
  activeQty: number;
  /** Harga × jumlah yang tidak dibatalkan. */
  gross: number;
  discount: number;
  net: number;
}

export interface BillTotals {
  lines: BillLineResult[];
  /** Nominal rupiah yang benar-benar dipotong oleh setiap diskon. */
  discounts: { id: string; amount: number }[];
  /** Jumlah harga item aktif sebelum diskon. */
  subtotal: number;
  itemDiscount: number;
  billDiscount: number;
  discountTotal: number;
  taxBase: number;
  taxAmount: number;
  /** Jumlah biaya tambahan (ekstensi karaoke). */
  chargeTotal: number;
  total: number;
  /** Nilai item yang dibatalkan (informasi, tidak ditagih). */
  cancelledValue: number;
}

function discountAmount(kind: DiscountKind, value: number, base: number): number {
  if (base <= 0) return 0;
  const raw = kind === 'PERCENT' ? percentOf(base, value) : value;
  return Math.min(Math.max(raw, 0), base);
}

/**
 * Hitung total tagihan dari item, diskon, dan pajak.
 * Urutan: diskon per item → diskon tagihan (dari sisa setelah diskon item) → pajak → biaya tambahan.
 * Diskon tidak pernah membuat nominal negatif.
 */
export function computeBill(
  items: readonly BillLineInput[],
  discounts: readonly BillDiscountInput[],
  tax: BillTaxInput,
  charges: readonly BillChargeInput[] = [],
): BillTotals {
  const discountResults = new Map<string, number>();
  let subtotal = 0;
  let cancelledValue = 0;

  const lines = items.map((it) => {
    assertRupiah(it.unitPrice, 'harga');
    if (!Number.isInteger(it.qty) || it.qty < 1) throw new RangeError('jumlah item minimal 1');
    if (!Number.isInteger(it.cancelledQty) || it.cancelledQty < 0 || it.cancelledQty > it.qty) throw new RangeError('jumlah batal tidak valid');
    const activeQty = it.qty - it.cancelledQty;
    const gross = activeQty * it.unitPrice;
    subtotal += gross;
    cancelledValue += it.cancelledQty * it.unitPrice;
    let remaining = gross;
    for (const d of discounts) {
      if (d.orderItemId !== it.id) continue;
      const amt = discountAmount(d.kind, d.value, remaining);
      discountResults.set(d.id, amt);
      remaining -= amt;
    }
    return { id: it.id, activeQty, gross, discount: gross - remaining, net: remaining };
  });

  const itemDiscount = lines.reduce((s, l) => s + l.discount, 0);
  let afterItems = subtotal - itemDiscount;
  for (const d of discounts) {
    if (d.orderItemId !== null) {
      // Diskon untuk item yang tidak ada di tagihan ini tidak berlaku.
      if (!discountResults.has(d.id)) discountResults.set(d.id, 0);
      continue;
    }
    const amt = discountAmount(d.kind, d.value, afterItems);
    discountResults.set(d.id, amt);
    afterItems -= amt;
  }
  const discountTotal = subtotal - afterItems;
  const billDiscount = discountTotal - itemDiscount;

  const taxBase = tax.enabled ? (tax.base === 'BEFORE_DISCOUNT' ? subtotal : afterItems) : 0;
  const taxAmount = tax.enabled ? percentOf(taxBase, tax.basisPoints) : 0;
  let chargeTotal = 0;
  for (const c of charges) {
    assertRupiah(c.amount, 'biaya tambahan');
    if (c.amount <= 0) throw new RangeError('biaya tambahan harus lebih dari 0');
    chargeTotal += c.amount;
  }
  const total = afterItems + taxAmount + chargeTotal;

  return {
    lines,
    discounts: discounts.map((d) => ({ id: d.id, amount: discountResults.get(d.id) ?? 0 })),
    subtotal,
    itemDiscount,
    billDiscount,
    discountTotal,
    taxBase,
    taxAmount,
    chargeTotal,
    total,
    cancelledValue,
  };
}

/** Tunai: hitung kembalian atau kekurangan. Tidak ada pembulatan (keputusan Owner G10). */
export function cashChange(amountDue: number, cashReceived: number): { change: number; shortfall: number } {
  assertRupiah(amountDue, 'tagihan');
  assertRupiah(cashReceived, 'uang diterima');
  return { change: Math.max(0, cashReceived - amountDue), shortfall: Math.max(0, amountDue - cashReceived) };
}

export type PaymentStatus = 'PENDING_VERIFICATION' | 'VERIFIED' | 'CANCELLED';

/**
 * Ringkasan pembayaran satu tagihan.
 * Lunas hanya jika pembayaran TERVERIFIKASI = total (QRIS menunggu verifikasi tidak dihitung, C5).
 */
export function paymentSummary(total: number, payments: readonly { amount: number; status: PaymentStatus }[]) {
  let verified = 0;
  let pending = 0;
  for (const p of payments) {
    if (p.status === 'VERIFIED') verified += p.amount;
    else if (p.status === 'PENDING_VERIFICATION') pending += p.amount;
  }
  return {
    verified,
    pending,
    /** Sisa yang belum dicatat sama sekali (boleh dibayar dengan metode lain). */
    remaining: total - verified - pending,
    /** Sisa yang belum pasti diterima. */
    unpaid: total - verified,
    isFullyPaid: verified === total && pending === 0,
  };
}

/** Format Rupiah tanpa desimal: 133000 → "133.000". */
export function formatRupiah(n: number, withPrefix = false): string {
  const s = Math.abs(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${n < 0 ? '-' : ''}${withPrefix ? 'Rp' : ''}${s}`;
}
