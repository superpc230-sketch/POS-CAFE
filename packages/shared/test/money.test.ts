import { describe, expect, it } from 'vitest';
import {
  cashChange,
  computeBill,
  discountCreateSchema,
  formatRupiah,
  itemCancelSchema,
  paymentCreateSchema,
  paymentSummary,
  percentOf,
  pinProblem,
  sessionOpenSchema,
  type BillLineInput,
} from '../src';

const NO_TAX = { enabled: false, basisPoints: 0, base: 'AFTER_DISCOUNT' as const };
const line = (id: string, qty: number, unitPrice: number, cancelledQty = 0): BillLineInput => ({ id, qty, unitPrice, cancelledQty });

describe('percentOf (pembulatan teknis ke rupiah)', () => {
  it.each([
    [100_000, 1000, 10_000],
    [133_000, 1000, 13_300],
    [12_345, 1000, 1_235], // 1.234,5 → 1.235 (0,5 ke atas)
    [12_344, 1000, 1_234], // 1.234,4 → 1.234
    [99_999, 1, 10], // 9,9999 → 10
    [0, 1000, 0],
    [50_000, 10_000, 50_000],
    [50_000, 0, 0],
  ])('%i × %i bp = %i', (amount, bp, expected) => {
    expect(percentOf(amount, bp)).toBe(expected);
  });

  it('menolak angka tidak valid', () => {
    expect(() => percentOf(1.5, 100)).toThrow();
    expect(() => percentOf(-1, 100)).toThrow();
    expect(() => percentOf(100, 10_001)).toThrow();
  });
});

describe('computeBill', () => {
  it('menjumlahkan item aktif dan mengabaikan item batal (Blueprint §4.3)', () => {
    const b = computeBill([line('a', 2, 25_000), line('b', 3, 8_000), line('c', 1, 20_000, 1)], [], NO_TAX);
    expect(b.subtotal).toBe(74_000);
    expect(b.cancelledValue).toBe(20_000);
    expect(b.total).toBe(74_000);
    expect(b.lines.find((l) => l.id === 'c')).toMatchObject({ activeQty: 0, gross: 0 });
  });

  it('batal sebagian: hanya jumlah yang tidak batal yang ditagih', () => {
    const b = computeBill([line('a', 3, 18_000, 1)], [], NO_TAX);
    expect(b.total).toBe(36_000);
    expect(b.cancelledValue).toBe(18_000);
  });

  it('pajak nonaktif (bawaan G3) tidak menambah apa pun', () => {
    const b = computeBill([line('a', 1, 10_000)], [], { enabled: false, basisPoints: 1000, base: 'AFTER_DISCOUNT' });
    expect(b.taxAmount).toBe(0);
    expect(b.total).toBe(10_000);
  });

  it('pajak aktif 0% tetap 0', () => {
    const b = computeBill([line('a', 1, 10_000)], [], { enabled: true, basisPoints: 0, base: 'AFTER_DISCOUNT' });
    expect(b.taxAmount).toBe(0);
    expect(b.total).toBe(10_000);
  });

  it('diskon persen + nominal per item, lalu diskon tagihan', () => {
    const b = computeBill(
      [line('a', 2, 25_000), line('b', 1, 18_000)],
      [
        { id: 'd1', orderItemId: 'a', kind: 'PERCENT', value: 1000 }, // 10% dari 50.000 = 5.000
        { id: 'd2', orderItemId: 'b', kind: 'AMOUNT', value: 3_000 },
        { id: 'd3', orderItemId: null, kind: 'AMOUNT', value: 10_000 },
      ],
      NO_TAX,
    );
    expect(b.subtotal).toBe(68_000);
    expect(b.itemDiscount).toBe(8_000);
    expect(b.billDiscount).toBe(10_000);
    expect(b.total).toBe(50_000);
    expect(b.discounts).toEqual([
      { id: 'd1', amount: 5_000 },
      { id: 'd2', amount: 3_000 },
      { id: 'd3', amount: 10_000 },
    ]);
  });

  it('diskon tidak pernah membuat total minus', () => {
    const b = computeBill([line('a', 1, 10_000)], [{ id: 'd', orderItemId: null, kind: 'AMOUNT', value: 50_000 }], NO_TAX);
    expect(b.total).toBe(0);
    expect(b.discounts[0]!.amount).toBe(10_000);
  });

  it('diskon item yang seluruhnya dibatalkan tidak memotong apa pun', () => {
    const b = computeBill([line('a', 1, 10_000, 1), line('b', 1, 5_000)], [{ id: 'd', orderItemId: 'a', kind: 'AMOUNT', value: 2_000 }], NO_TAX);
    expect(b.discounts[0]!.amount).toBe(0);
    expect(b.total).toBe(5_000);
  });

  it('pajak setelah diskon vs sebelum diskon (TBD 5, dipilih Owner)', () => {
    const items = [line('a', 1, 100_000)];
    const disc = [{ id: 'd', orderItemId: null, kind: 'PERCENT' as const, value: 2000 }]; // 20%
    const after = computeBill(items, disc, { enabled: true, basisPoints: 1000, base: 'AFTER_DISCOUNT' });
    expect(after.taxBase).toBe(80_000);
    expect(after.taxAmount).toBe(8_000);
    expect(after.total).toBe(88_000);
    const before = computeBill(items, disc, { enabled: true, basisPoints: 1000, base: 'BEFORE_DISCOUNT' });
    expect(before.taxBase).toBe(100_000);
    expect(before.taxAmount).toBe(10_000);
    expect(before.total).toBe(90_000);
  });

  it('pajak pecahan dibulatkan ke rupiah terdekat, total tetap bilangan bulat', () => {
    const b = computeBill([line('a', 1, 12_345)], [], { enabled: true, basisPoints: 1000, base: 'AFTER_DISCOUNT' });
    expect(b.taxAmount).toBe(1_235);
    expect(b.total).toBe(13_580);
  });

  it('total = subtotal − diskon + pajak untuk banyak kombinasi acak', () => {
    let seed = 42;
    const rnd = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    for (let i = 0; i < 500; i++) {
      const items = Array.from({ length: 1 + rnd(6) }, (_, k) => {
        const qty = 1 + rnd(5);
        return line(`i${k}`, qty, rnd(60) * 1_000 + rnd(2) * 500, rnd(qty + 1));
      });
      const discounts = [
        ...(rnd(2) ? [{ id: 'x', orderItemId: 'i0', kind: 'PERCENT' as const, value: rnd(10_001) }] : []),
        ...(rnd(2) ? [{ id: 'y', orderItemId: null, kind: 'AMOUNT' as const, value: rnd(80_000) }] : []),
      ];
      const tax = { enabled: rnd(2) === 1, basisPoints: rnd(2_000), base: rnd(2) ? ('AFTER_DISCOUNT' as const) : ('BEFORE_DISCOUNT' as const) };
      const b = computeBill(items, discounts, tax);
      expect(Number.isInteger(b.total)).toBe(true);
      expect(b.total).toBe(b.subtotal - b.discountTotal + b.taxAmount);
      expect(b.discountTotal).toBeLessThanOrEqual(b.subtotal);
      expect(b.total).toBeGreaterThanOrEqual(0);
      expect(b.subtotal).toBe(items.reduce((s, it) => s + (it.qty - it.cancelledQty) * it.unitPrice, 0));
    }
  });
});

describe('kembalian tunai tanpa pembulatan (G10)', () => {
  it.each([
    [133_000, 150_000, 17_000, 0],
    [133_000, 133_000, 0, 0],
    [133_000, 100_000, 0, 33_000],
    [47_500, 50_000, 2_500, 0],
    [12_345, 20_000, 7_655, 0], // tidak dibulatkan ke 7.700/7.600
    [1, 100_000, 99_999, 0],
    [0, 0, 0, 0],
  ])('tagihan %i, uang %i → kembali %i, kurang %i', (due, received, change, shortfall) => {
    expect(cashChange(due, received)).toEqual({ change, shortfall });
  });

  it('kembalian + tagihan selalu sama dengan uang diterima (banyak kombinasi)', () => {
    for (let due = 0; due <= 200_000; due += 1_337) {
      for (const received of [due, due + 1, due + 500, due + 2_000, Math.ceil(due / 50_000) * 50_000, Math.ceil(due / 100_000) * 100_000 + 100_000]) {
        const r = cashChange(due, received);
        expect(r.shortfall).toBe(0);
        expect(r.change + due).toBe(received);
      }
    }
  });
});

describe('paymentSummary', () => {
  it('QRIS menunggu verifikasi tidak membuat lunas', () => {
    const s = paymentSummary(100_000, [{ amount: 100_000, status: 'PENDING_VERIFICATION' }]);
    expect(s.isFullyPaid).toBe(false);
    expect(s.remaining).toBe(0);
    expect(s.unpaid).toBe(100_000);
  });

  it('split lunas hanya jika seluruh nominal terpenuhi', () => {
    expect(paymentSummary(100_000, [{ amount: 60_000, status: 'VERIFIED' }]).isFullyPaid).toBe(false);
    expect(
      paymentSummary(100_000, [
        { amount: 60_000, status: 'VERIFIED' },
        { amount: 40_000, status: 'VERIFIED' },
      ]).isFullyPaid,
    ).toBe(true);
    expect(
      paymentSummary(100_000, [
        { amount: 60_000, status: 'VERIFIED' },
        { amount: 40_000, status: 'CANCELLED' },
      ]).remaining,
    ).toBe(40_000);
  });
});

describe('validasi input POS', () => {
  it('dine-in wajib meja, takeaway tanpa meja', () => {
    const id = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    expect(sessionOpenSchema.safeParse({ id, kind: 'DINE_IN' }).success).toBe(false);
    expect(sessionOpenSchema.safeParse({ id, kind: 'TAKEAWAY', tableId: id }).success).toBe(false);
    expect(sessionOpenSchema.safeParse({ id, kind: 'TAKEAWAY', customerName: 'Budi' }).success).toBe(true);
  });

  it('alasan "Lainnya" wajib catatan', () => {
    expect(itemCancelSchema.safeParse({ qty: 1, reasonCode: 'LAINNYA' }).success).toBe(false);
    expect(itemCancelSchema.safeParse({ qty: 1, reasonCode: 'LAINNYA', note: 'tumpah' }).success).toBe(true);
    expect(itemCancelSchema.safeParse({ qty: 1, reasonCode: 'STOK_HABIS' }).success).toBe(true);
    expect(itemCancelSchema.safeParse({ qty: 1, reasonCode: 'NGASAL' }).success).toBe(false);
  });

  it('diskon: persen maksimal 100 dan nominal bilangan bulat, alasan wajib', () => {
    expect(discountCreateSchema.safeParse({ kind: 'PERCENT', value: 101, reason: 'promo' }).success).toBe(false);
    expect(discountCreateSchema.safeParse({ kind: 'PERCENT', value: 12.5, reason: 'promo' }).success).toBe(true);
    expect(discountCreateSchema.safeParse({ kind: 'AMOUNT', value: 1500.5, reason: 'promo' }).success).toBe(false);
    expect(discountCreateSchema.safeParse({ kind: 'AMOUNT', value: 1500 }).success).toBe(false);
  });

  it('tunai: uang diterima wajib dan tidak boleh kurang', () => {
    const base = { id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', method: 'CASH', amount: 50_000, expectedTotal: 50_000 };
    expect(paymentCreateSchema.safeParse(base).success).toBe(false);
    expect(paymentCreateSchema.safeParse({ ...base, cashReceived: 40_000 }).success).toBe(false);
    expect(paymentCreateSchema.safeParse({ ...base, cashReceived: 50_000 }).success).toBe(true);
    expect(paymentCreateSchema.safeParse({ ...base, amount: 50_000.5, cashReceived: 60_000 }).success).toBe(false);
  });

  it('PIN 6 angka dan tidak mudah ditebak', () => {
    expect(pinProblem('12345')).toContain('6 angka');
    expect(pinProblem('12345a')).toContain('6 angka');
    expect(pinProblem('111111')).toContain('diulang');
    expect(pinProblem('123456')).toContain('berurutan');
    expect(pinProblem('987654')).toContain('berurutan');
    expect(pinProblem('890123')).toContain('berurutan');
    expect(pinProblem('482915')).toBeNull();
  });
});

describe('formatRupiah', () => {
  it('memakai titik ribuan', () => {
    expect(formatRupiah(133_000)).toBe('133.000');
    expect(formatRupiah(1_234_567, true)).toBe('Rp1.234.567');
    expect(formatRupiah(0)).toBe('0');
    expect(formatRupiah(-5_000)).toBe('-5.000');
  });
});
