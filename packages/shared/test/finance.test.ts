import { describe, expect, it } from 'vitest';
import {
  cashMovementCreateSchema,
  cashPartsFromMovements,
  closingResult,
  creditOf,
  debitOf,
  expectedCash,
  finalizeLines,
  journalForCashAdvance,
  journalForCashMovement,
  journalForCashOpening,
  journalForClosingDifference,
  journalForClosingReview,
  journalForDepositApplied,
  journalForDepositForfeited,
  journalForDepositReceived,
  journalForLateCashChange,
  journalForPayment,
  journalForPayslipApproved,
  journalForPayslipPaid,
  journalForPettySettlement,
  journalForReceiptAmount,
  journalForReimbursementApproved,
  journalForReimbursementPaid,
  journalForSale,
  journalForStockMovement,
  profitAndLoss,
  reimbursementDecisionSchema,
  type JournalLine,
} from '../src/finance';

/** Ringkas: akun → jumlah bertanda (debit +, kredit −). */
const net = (lines: JournalLine[]) => Object.fromEntries(lines.map((l) => [l.account + (l.category ? `:${l.category}` : ''), Number(l.amount)]));
const accounts = (lines: JournalLine[]) => lines.map((l) => l.account).sort();
/** Saldo gabungan beberapa jurnal. */
function ledger(...journals: JournalLine[][]) {
  const m = new Map<string, number>();
  for (const j of journals) for (const l of j) m.set(l.account, Math.round(((m.get(l.account) ?? 0) + Number(l.amount)) * 100) / 100);
  for (const [k, v] of m) if (v === 0) m.delete(k);
  return Object.fromEntries(m);
}

describe('finalizeLines', () => {
  it('menolak jurnal tidak seimbang dan membuang baris nol', () => {
    expect(() => finalizeLines([{ account: '1101', amount: 100 }])).toThrow(/tidak seimbang/);
    expect(finalizeLines([{ account: '1101', amount: 0 }, { account: '3101', amount: 0 }])).toEqual([]);
  });
  it('debit/kredit tidak pernah negatif', () => {
    const lines = journalForPayment({ method: 'CASH', amount: 50000 });
    expect(lines.map(debitOf)).toEqual(['50000.00', '0']);
    expect(lines.map(creditOf)).toEqual(['0', '50000.00']);
  });
});

describe('penjualan', () => {
  it('pendapatan dipisah makanan/minuman, diskon & pajak, dan bersih ke akun penampung pembayaran', () => {
    const sale = journalForSale({ foodGross: 60000, drinkGross: 40000, discountTotal: 10000, taxAmount: 9000, total: 99000 });
    expect(net(sale)).toEqual({ '2105': 99000, '4103': 10000, '4101': -60000, '4102': -40000, '2104': -9000 });
    const pay = journalForPayment({ method: 'CASH', amount: 99000 });
    // Setelah tagihan lunas, akun penampung kembali nol; kas laci bertambah sebesar total.
    expect(ledger(sale, pay)).toEqual({ '1101': 99000, '4103': 10000, '4101': -60000, '4102': -40000, '2104': -9000 });
  });
  it('QRIS masuk saldo merchant; pembatalan membalik', () => {
    expect(net(journalForPayment({ method: 'QRIS', amount: 25000 }))).toEqual({ '1105': 25000, '2105': -25000 });
    expect(ledger(journalForPayment({ method: 'CASH', amount: 5000 }), journalForPayment({ method: 'CASH', amount: 5000, reverse: true }))).toEqual({});
  });
  it('menolak rincian yang tidak cocok dengan total', () => {
    expect(() => journalForSale({ foodGross: 1000, drinkGross: 0, discountTotal: 0, taxAmount: 0, total: 999 })).toThrow();
  });
});

describe('persediaan & pembelian (acceptance: pembelian tidak tercatat dua kali)', () => {
  it('barang datang → persediaan (bukan beban); nominal nota melunasi penampung', () => {
    const receipt = journalForStockMovement({ kind: 'RECEIPT', valueDelta: '216000.00' });
    const amount = journalForReceiptAmount({ amount: 216000, paidFrom: 'BANK' });
    expect(ledger(receipt, amount)).toEqual({ '1201': 216000, '1104': -216000 });
  });
  it('nominal diisi belakangan: nilai sementara + koreksi = nominal final; tidak ada beban kedua', () => {
    // Datang 10 kg dengan nilai sementara 100.000; 4 kg sudah terjual (HPP 40.000); nominal final 120.000.
    const receipt = journalForStockMovement({ kind: 'RECEIPT', valueDelta: '100000.00' });
    const sale = journalForStockMovement({ kind: 'SALE', valueDelta: '-40000.00' });
    const adj = journalForStockMovement({ kind: 'COST_ADJUSTMENT', valueDelta: '12000.00', variance: '8000.00' });
    const amount = journalForReceiptAmount({ amount: 120000, paidFrom: 'CASH_DRAWER' });
    expect(ledger(receipt, sale, adj, amount)).toEqual({ '1201': 72000, '5101': 48000, '1102': -120000 });
  });
  it('koreksi nominal & sumber uang membalik yang lama', () => {
    const first = journalForReceiptAmount({ amount: 50000, paidFrom: 'OWNER' });
    const fix = journalForReceiptAmount({ amount: 45000, paidFrom: 'EMPLOYEE', previous: { amount: 50000, paidFrom: 'OWNER' } });
    expect(ledger(first, fix)).toEqual({ '2103': 45000, '2102': -45000 });
  });
  it('waste, konsumsi internal, dan selisih stok dipisah', () => {
    expect(accounts(journalForStockMovement({ kind: 'WASTE', valueDelta: '-9000' }))).toEqual(['1201', '5201']);
    expect(accounts(journalForStockMovement({ kind: 'INTERNAL_USE', valueDelta: '-3000' }))).toEqual(['1201', '5202']);
    expect(net(journalForStockMovement({ kind: 'OPNAME', valueDelta: '1500' }))).toEqual({ '1201': 1500, '5203': -1500 });
  });
  it('kas kecil untuk belanja bahan tidak dibebankan lagi; reimbursement nota juga tidak', () => {
    expect(journalForPettySettlement({ purpose: 'INVENTARIS', spent: 180000, category: null })).toEqual([]);
    expect(journalForReimbursementApproved({ amount: 180000, category: null, linkedToReceipt: true })).toEqual([]);
    // Alur lengkap: ambil 200rb dari laci, nota 180rb, sisa 20rb kembali → uang di tangan karyawan kembali nol.
    const all = ledger(
      journalForCashMovement({ kind: 'PETTY_OUT', amount: -200000 }),
      journalForStockMovement({ kind: 'RECEIPT', valueDelta: '180000' }),
      journalForReceiptAmount({ amount: 180000, paidFrom: 'PETTY_CASH' }),
      journalForCashMovement({ kind: 'PETTY_RETURN', amount: 20000 }),
    );
    expect(all).toEqual({ '1101': -180000, '1201': 180000 });
  });
});

describe('kas laci & closing', () => {
  it('kas ekspektasi sesuai rumus §9.1', () => {
    const parts = cashPartsFromMovements(500000, 1250000, [
      { kind: 'PETTY_OUT', amount: -100000 },
      { kind: 'PETTY_RETURN', amount: 15000 },
      { kind: 'REIMBURSEMENT_PAY', amount: -20000 },
      { kind: 'OWNER_WITHDRAWAL', amount: -300000 },
      { kind: 'CASH_ADD', amount: 200000 },
      { kind: 'CASH_OUT', amount: -1000000 },
    ]);
    expect(parts).toEqual({ opening: 500000, cashSales: 1250000, cashExpenses: 105000, cashRefunds: 0, ownerWithdrawals: 300000, depositsAndAdjustments: -800000, bookingDeposits: 0 });
    expect(expectedCash(parts)).toBe(500000 + 1250000 - 105000 - 0 - 300000 - 800000);
  });
  it('penarikan Owner = prive (bukan biaya); setoran dari Owner = modal', () => {
    expect(net(journalForCashMovement({ kind: 'OWNER_WITHDRAWAL', amount: -300000 }))).toEqual({ '3102': 300000, '1101': -300000 });
    expect(net(journalForCashMovement({ kind: 'CASH_ADD', amount: 100000, counterpart: 'OWNER' }))).toEqual({ '3101': -100000, '1101': 100000 });
    expect(net(journalForCashMovement({ kind: 'CASH_OUT', amount: -50000, counterpart: 'SAFE' }))).toEqual({ '1103': 50000, '1101': -50000 });
  });
  it('selisih closing masuk penampung, bukan biaya/pendapatan, sampai Owner review', () => {
    const diff = journalForClosingDifference(-7000);
    expect(net(diff)).toEqual({ '1101': -7000, '1901': 7000 });
    expect(ledger(diff, journalForClosingReview(-7000))).toEqual({ '1101': -7000, '5901': 7000 });
    expect(ledger(journalForClosingDifference(2000), journalForClosingReview(2000))).toEqual({ '1101': 2000, '4901': -2000 });
    expect(closingResult(0)).toBe('MATCH');
    expect(closingResult(-1)).toBe('SHORT');
  });
  it('pembayaran tunai yang masuk setelah closing menjelaskan selisih lebih', () => {
    // Closing lebih 30.000 karena pembayaran tablet offline belum terkirim; lalu pembayaran itu masuk.
    const all = ledger(journalForClosingDifference(30000), journalForPayment({ method: 'CASH', amount: 30000 }), journalForLateCashChange(30000));
    expect(all).toEqual({ '1101': 30000, '2105': -30000 });
  });
  it('saldo awal buku kas', () => {
    expect(net(journalForCashOpening(500000))).toEqual({ '1101': 500000, '3101': -500000 });
  });
});

describe('reimbursement', () => {
  it('operasional: beban saat disetujui, utang lunas saat dibayar', () => {
    const appr = journalForReimbursementApproved({ amount: 35000, category: 'AIR_ES', linkedToReceipt: false });
    expect(net(appr)).toEqual({ '5401:AIR_ES': 35000, '2102': -35000 });
    expect(ledger(appr, journalForReimbursementPaid({ amount: 35000, method: 'BANK' }))).toEqual({ '5401': 35000, '1104': -35000 });
    expect(ledger(appr, journalForCashMovement({ kind: 'REIMBURSEMENT_PAY', amount: -35000 }))).toEqual({ '5401': 35000, '1101': -35000 });
    expect(journalForReimbursementPaid({ amount: 1, method: 'CASH_DRAWER' })).toEqual([]);
  });
});

describe('aturan modul berikutnya (acceptance §16)', () => {
  it('DP bukan penjualan langsung', () => {
    const dp = journalForDepositReceived({ amount: 200000, source: 'QRIS' });
    expect(accounts(dp)).toEqual(['1105', '2101']);
    expect(accounts(dp)).not.toContain('4101');
    expect(net(journalForDepositForfeited({ amount: 200000 }))).toEqual({ '2101': 200000, '4201': -200000 });
    expect(net(journalForDepositApplied({ amount: 200000 }))).toEqual({ '2101': 200000, '2105': -200000 });
  });
  it('kasbon bukan beban; potongan kasbon saat gaji mengurangi piutang', () => {
    expect(net(journalForCashAdvance({ amount: 500000, source: 'CASH_DRAWER' }))).toEqual({ '1301': 500000, '1101': -500000 });
    // Slip disetujui: beban gaji (pendapatan − potongan gaji), kasbon melunasi piutang, sisanya utang gaji.
    const approved = journalForPayslipApproved({ earnings: 3000000, salaryDeductions: 0, kasbon: 500000 });
    expect(net(approved)).toEqual({ '5301': 3000000, '1301': -500000, '2106': -2500000 });
    expect(net(journalForPayslipPaid({ net: 2500000, source: 'BANK' }))).toEqual({ '2106': 2500000, '1104': -2500000 });
    expect(net(journalForCashMovement({ kind: 'PAYROLL_PAY', amount: -2500000 }))).toEqual({ '2106': 2500000, '1101': -2500000 });
    expect(net(journalForCashMovement({ kind: 'CASH_ADVANCE', amount: -500000 }))).toEqual({ '1301': 500000, '1101': -500000 });
  });
});

describe('laba rugi', () => {
  it('menghitung dari saldo akun', () => {
    const m = new Map<string, string>(
      Object.entries(
        ledger(
          journalForSale({ foodGross: 60000, drinkGross: 40000, discountTotal: 10000, taxAmount: 0, total: 90000 }),
          journalForStockMovement({ kind: 'SALE', valueDelta: '-30000' }),
          journalForStockMovement({ kind: 'WASTE', valueDelta: '-2000' }),
          journalForReimbursementApproved({ amount: 5000, category: 'GAS', linkedToReceipt: false }),
          journalForCashMovement({ kind: 'OWNER_WITHDRAWAL', amount: -50000 }),
        ),
      ).map(([k, v]) => [k, String(v)]),
    );
    const pl = profitAndLoss(m, [{ category: 'GAS', amount: '5000' }]);
    expect(pl.netSales).toBe('90000.00');
    expect(pl.grossProfit).toBe('60000.00');
    // Penarikan Owner tidak mengurangi laba.
    expect(pl.netProfit).toBe('53000.00');
    expect(pl.operatingByCategory).toEqual([{ category: 'GAS', amount: '5000.00' }]);
  });
});

describe('validasi', () => {
  it('uang dipindah ke pribadi Owner harus dicatat sebagai penarikan', () => {
    const r = cashMovementCreateSchema.safeParse({ clientId: crypto.randomUUID(), kind: 'CASH_OUT', amount: 1000, counterpart: 'OWNER' });
    expect(r.success).toBe(false);
  });
  it('penolakan reimbursement wajib alasan', () => {
    expect(reimbursementDecisionSchema.safeParse({ decision: 'REJECT' }).success).toBe(false);
    expect(reimbursementDecisionSchema.safeParse({ decision: 'APPROVE', amount: 1000 }).success).toBe(true);
  });
});
