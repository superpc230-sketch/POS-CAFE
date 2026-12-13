import { describe, expect, it } from 'vitest';
import {
  costOf,
  divRound,
  formatQty,
  formatRupiahDecimal,
  fromScaled,
  goodsReceiptCreateSchema,
  provisionalValue,
  recipeDraftSchema,
  sniffImageMime,
  stockItemSetupSchema,
  toBaseQty,
  toScaled,
  trimDecimal,
  valueCostAdjustment,
  valueFound,
  valueIssue,
  valueQtyChange,
  valueReceipt,
  wasteClassificationOf,
  wasteDecisionSchema,
  wasteReportCreateSchema,
  type StockValuation,
} from '../src';

const EMPTY: StockValuation = { qty: '0.000', value: '0.00', avg: '0.000000' };
const ID = '0190f8a0-0000-7000-8000-000000000001';
const ID2 = '0190f8a0-0000-7000-8000-000000000002';

describe('angka desimal tepat', () => {
  it('divRound membulatkan setengah menjauhi nol', () => {
    expect(divRound(5n, 2n)).toBe(3n);
    expect(divRound(-5n, 2n)).toBe(-3n);
    expect(divRound(4n, 3n)).toBe(1n);
    expect(divRound(-4n, 3n)).toBe(-1n);
    expect(divRound(7n, -2n)).toBe(-4n);
  });
  it('toScaled/fromScaled bolak-balik tanpa galat pecahan', () => {
    expect(toScaled('0.1', 3) + toScaled('0.2', 3)).toBe(300n);
    expect(toScaled(0.1, 3) + toScaled(0.2, 3)).toBe(300n);
    expect(toScaled('1.2345', 3)).toBe(1235n);
    expect(toScaled('-1.2345', 3)).toBe(-1235n);
    expect(fromScaled(-5n, 3)).toBe('-0.005');
    expect(fromScaled(0n, 2)).toBe('0.00');
    expect(trimDecimal('1250.500')).toBe('1250.5');
    expect(trimDecimal('2.000')).toBe('2');
    expect(() => toScaled('1e3', 3)).toThrow();
  });
  it('format tampilan Indonesia', () => {
    expect(formatQty('1250.500')).toBe('1.250,5');
    expect(formatQty(-3)).toBe('−3');
    expect(formatRupiahDecimal('12000.50')).toBe('Rp12.001');
    expect(formatRupiahDecimal('15.123456', 2)).toBe('Rp15,12');
  });
});

describe('konversi satuan (Blueprint §7.2)', () => {
  it('kg → g, L → ml, pack tetap 20 × 200 g', () => {
    expect(toBaseQty(5, 1000)).toBe('5000.000');
    expect(toBaseQty(1.5, 1000)).toBe('1500.000');
    expect(toBaseQty(2, 4000)).toBe('8000.000'); // 2 pack × (20 × 200 g)
    expect(toBaseQty(3, 1)).toBe('3.000');
    expect(toBaseQty(0.333, 3)).toBe('0.999');
  });
});

describe('modal rata-rata bergerak (keputusan Owner G13)', () => {
  it('barang datang pertama menetapkan modal rata-rata', () => {
    const r = valueReceipt(EMPTY, '5000', '75000'); // gula 5 kg Rp75.000
    expect(r.next).toEqual({ qty: '5000.000', value: '75000.00', avg: '15.000000' });
    expect(r.valueDelta).toBe('75000.00');
    expect(r.unitCost).toBe('15.000000');
  });

  it('barang datang kedua merata-ratakan modal', () => {
    const a = valueReceipt(EMPTY, '1000', '10000').next; // 10/g
    const b = valueReceipt(a, '1000', '14000').next; // 14/g
    expect(b).toEqual({ qty: '2000.000', value: '24000.00', avg: '12.000000' });
  });

  it('barang keluar memakai modal rata-rata dan tidak mengubahnya', () => {
    const a = valueReceipt(EMPTY, '3000', '10000').next; // 3,333333/g
    const out = valueIssue(a, '18');
    expect(out.valueDelta).toBe('-60.00');
    expect(out.next.avg).toBe(a.avg);
    expect(out.qtyDelta).toBe('-18.000');
  });

  it('stok tepat habis → nilai jadi 0 (sisa pembulatan dibuang)', () => {
    const a = valueReceipt(EMPTY, '3', '10000').next; // 3.333,33/pcs
    const b = valueIssue(a, '1').next;
    const c = valueIssue(b, '2');
    expect(c.next.qty).toBe('0.000');
    expect(c.next.value).toBe('0.00');
    expect(c.next.avg).toBe(a.avg);
  });

  it('stok boleh minus; modal terakhir tetap dipakai', () => {
    const a = valueReceipt(EMPTY, '100', '1000').next; // 10/g
    const b = valueIssue(a, '150');
    expect(b.next.qty).toBe('-50.000');
    expect(b.next.value).toBe('-500.00');
    expect(b.next.avg).toBe('10.000000');
    // Barang datang menutup minus
    const c = valueReceipt(b.next, '1000', '12000').next;
    expect(c.qty).toBe('950.000');
    expect(c.value).toBe('11500.00');
    expect(Number(c.avg)).toBeCloseTo(12.105263, 6);
  });

  it('Opsi B: nominal belum diisi → nilai sementara = jumlah × modal saat ini', () => {
    const a = valueReceipt(EMPTY, '1000', '10000').next;
    expect(provisionalValue(a, '500')).toBe('5000.00');
    const b = valueReceipt(a, '500', null);
    expect(b.valueDelta).toBe('5000.00');
    expect(b.next.avg).toBe('10.000000');
    // Item baru tanpa modal: nilai sementara 0
    expect(valueReceipt(EMPTY, '10', null).next).toEqual({ qty: '10.000', value: '0.00', avg: '0.000000' });
  });

  it('nominal diisi belakangan saat barang masih utuh → seluruh selisih masuk nilai persediaan', () => {
    const a = valueReceipt(EMPTY, '1000', null).next; // sementara 0
    const adj = valueCostAdjustment(a, '12000', '1000');
    expect(adj.valueDelta).toBe('12000.00');
    expect(adj.variance).toBe('0.00');
    expect(adj.next).toEqual({ qty: '1000.000', value: '12000.00', avg: '12.000000' });
  });

  it('nominal diisi setelah sebagian terpakai → porsi terpakai jadi koreksi HPP, modal tidak melonjak', () => {
    const a = valueReceipt(EMPTY, '1000', null).next; // sementara 0
    const b = valueIssue(a, '400').next; // terpakai 400 g bernilai 0
    const adj = valueCostAdjustment(b, '12000', '1000');
    expect(adj.valueDelta).toBe('7200.00'); // 600/1000 × 12.000
    expect(adj.variance).toBe('4800.00'); // 400/1000 × 12.000
    expect(adj.next).toEqual({ qty: '600.000', value: '7200.00', avg: '12.000000' });
    // Total = nominal nota (tidak ada dobel hitung, tidak ada yang hilang)
    expect(Number(adj.valueDelta) + Number(adj.variance)).toBe(12000);
  });

  it('koreksi nominal turun', () => {
    const a = valueReceipt(EMPTY, '1000', '12000').next;
    const adj = valueCostAdjustment(a, '-2000', '1000');
    expect(adj.next).toEqual({ qty: '1000.000', value: '10000.00', avg: '10.000000' });
  });

  it('koreksi nominal saat stok sudah habis → seluruhnya koreksi HPP', () => {
    const a = valueReceipt(EMPTY, '10', null).next;
    const b = valueIssue(a, '10').next;
    const adj = valueCostAdjustment(b, '5000', '10');
    expect(adj.valueDelta).toBe('0.00');
    expect(adj.variance).toBe('5000.00');
  });

  it('penyesuaian/opname plus & minus memakai modal rata-rata', () => {
    const a = valueReceipt(EMPTY, '1000', '12000').next;
    expect(valueFound(a, '10').valueDelta).toBe('120.00');
    expect(valueQtyChange(a, '-10')?.valueDelta).toBe('-120.00');
    expect(valueQtyChange(a, 0)).toBeNull();
  });

  it('nilai pemakaian resep', () => {
    expect(costOf('18', '3.333333')).toBe('60.00');
    expect(costOf('0.5', '15000')).toBe('7500.00');
  });

  it('menolak jumlah nol/minus', () => {
    expect(() => valueReceipt(EMPTY, '0', '1')).toThrow();
    expect(() => valueIssue(EMPTY, '-1')).toThrow();
  });
});

describe('validasi isian', () => {
  it('barang datang: tanpa nominal, jumlah maksimal 3 desimal', () => {
    const ok = goodsReceiptCreateSchema.safeParse({ clientId: ID, lines: [{ stockItemId: ID2, qty: 1.25 }] });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.lines[0]?.unitId).toBeNull();
      expect(ok.data).not.toHaveProperty('amount');
    }
    const bad = goodsReceiptCreateSchema.safeParse({ clientId: ID, lines: [{ stockItemId: ID2, qty: 1.2345 }] });
    expect(bad.success).toBe(false);
    expect(goodsReceiptCreateSchema.safeParse({ clientId: ID, lines: [] }).success).toBe(false);
  });

  it('waste "Lainnya" wajib catatan; klasifikasi otomatis', () => {
    expect(wasteReportCreateSchema.safeParse({ clientId: ID, stockItemId: ID2, qty: 1, category: 'LAINNYA' }).success).toBe(false);
    expect(wasteReportCreateSchema.safeParse({ clientId: ID, stockItemId: ID2, qty: 1, category: 'LAINNYA', note: 'dimakan kucing' }).success).toBe(true);
    expect(wasteClassificationOf('MAKAN_KARYAWAN')).toBe('INTERNAL_USE');
    expect(wasteClassificationOf('TUMPAH')).toBe('LOSS');
  });

  it('tolak wajib alasan', () => {
    expect(wasteDecisionSchema.safeParse({ decision: 'REJECT' }).success).toBe(false);
    expect(wasteDecisionSchema.safeParse({ decision: 'REJECT', note: 'Foto tidak jelas' }).success).toBe(true);
    expect(wasteDecisionSchema.safeParse({ decision: 'APPROVE' }).success).toBe(true);
  });

  it('resep: bahan tidak boleh dobel', () => {
    const r = recipeDraftSchema.safeParse({ lines: [{ stockItemId: ID, qty: 18 }, { stockItemId: ID, qty: 2 }] });
    expect(r.success).toBe(false);
  });

  it('setup item: nama satuan tidak boleh kembar dengan satuan dasar', () => {
    const r = stockItemSetupSchema.safeParse({ baseUnit: 'g', units: [{ name: 'G', factorToBase: 1 }] });
    expect(r.success).toBe(false);
    const ok = stockItemSetupSchema.safeParse({ baseUnit: 'g', units: [{ name: 'kg', factorToBase: 1000 }, { name: 'pack 20', factorToBase: 4000 }] });
    expect(ok.success).toBe(true);
  });

  it('foto dicek dari isi berkas, bukan nama', () => {
    expect(sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffImageMime(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeNull();
  });
});
