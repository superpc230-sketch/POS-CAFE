import { z } from 'zod';
import { VALUE_DP, fromScaled, toScaled } from './inventory';
import { optionalTextSchema, rupiahSchema, textSchema } from './pos';

/**
 * Kas & keuangan (Fase 4). Sumber aturan: Blueprint §9 dan §16.
 * - §9.1 Kas ekspektasi = saldo awal + penerimaan tunai − pengeluaran tunai − refund tunai − penarikan Owner
 *   + setoran/penyesuaian sah. Closing hanya akhir hari; selisih wajib alasan; kasir tetap boleh closing;
 *   selisih disimpan untuk review Owner, BUKAN otomatis dianggap biaya/pendapatan.
 * - §9.2 Kas kecil: catat pengambil uang, uang diambil, jumlah dibelanjakan, uang kembali, kategori, waktu.
 * - §9.3 Reimbursement: nominal awal tetap tersimpan bila Owner mengubah; status pending → approved/unpaid → paid.
 * - §9.4 Klasifikasi: DP = liabilitas; pembelian inventaris = persediaan; kasbon = piutang; gaji = beban;
 *   penarikan Owner = bukan beban; waste & konsumsi internal dipisah; pendapatan pembatalan booking terpisah.
 *
 * Owner tidak perlu mengerti debit/kredit: setiap kejadian otomatis menjadi satu jurnal seimbang.
 * Daftar akun di bawah adalah USULAN (PROPOSED) dan sebaiknya dicek akuntan.
 */

// ---------------------------------------------------------------------------------------------
// Daftar akun (PROPOSED)
// ---------------------------------------------------------------------------------------------

export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';

export const ACCOUNTS = [
  { code: '1101', name: 'Kas laci kasir', type: 'ASSET' },
  { code: '1102', name: 'Uang belanja di tangan karyawan', type: 'ASSET' },
  { code: '1103', name: 'Kas disimpan (brankas / dipegang Owner)', type: 'ASSET' },
  { code: '1104', name: 'Rekening bank cafe', type: 'ASSET' },
  { code: '1105', name: 'Saldo QRIS (merchant)', type: 'ASSET' },
  { code: '1201', name: 'Persediaan bahan', type: 'ASSET' },
  { code: '1301', name: 'Piutang karyawan (kasbon)', type: 'ASSET' },
  { code: '1901', name: 'Selisih kas menunggu review Owner', type: 'ASSET' },
  { code: '2101', name: 'Uang muka pelanggan (DP booking)', type: 'LIABILITY' },
  { code: '2102', name: 'Utang penggantian ke karyawan (reimbursement)', type: 'LIABILITY' },
  { code: '2103', name: 'Barang datang belum diisi nominal', type: 'LIABILITY' },
  { code: '2104', name: 'Utang pajak penjualan', type: 'LIABILITY' },
  { code: '2105', name: 'Pembayaran tagihan yang belum ditutup', type: 'LIABILITY' },
  { code: '2106', name: 'Utang gaji karyawan (slip disetujui, belum dibayar)', type: 'LIABILITY' },
  { code: '3101', name: 'Modal / setoran Owner', type: 'EQUITY' },
  { code: '3102', name: 'Penarikan Owner (prive)', type: 'EQUITY' },
  { code: '4101', name: 'Penjualan makanan', type: 'REVENUE' },
  { code: '4102', name: 'Penjualan minuman', type: 'REVENUE' },
  { code: '4103', name: 'Diskon penjualan', type: 'REVENUE' },
  { code: '4104', name: 'Pendapatan karaoke (ekstensi)', type: 'REVENUE' },
  { code: '4201', name: 'Pendapatan pembatalan booking', type: 'REVENUE' },
  { code: '4901', name: 'Selisih kas lebih', type: 'REVENUE' },
  { code: '5101', name: 'Harga pokok penjualan (HPP)', type: 'EXPENSE' },
  { code: '5201', name: 'Beban waste', type: 'EXPENSE' },
  { code: '5202', name: 'Konsumsi internal', type: 'EXPENSE' },
  { code: '5203', name: 'Selisih stok (opname & penyesuaian)', type: 'EXPENSE' },
  { code: '5301', name: 'Beban gaji', type: 'EXPENSE' },
  { code: '5401', name: 'Beban operasional', type: 'EXPENSE' },
  { code: '5901', name: 'Selisih kas kurang', type: 'EXPENSE' },
] as const satisfies ReadonlyArray<{ code: string; name: string; type: AccountType }>;

export type AccountCode = (typeof ACCOUNTS)[number]['code'];
export const ACCOUNT_CODES = ACCOUNTS.map((a) => a.code) as AccountCode[];
export const accountName = (code: string) => ACCOUNTS.find((a) => a.code === code)?.name ?? code;
export const accountType = (code: string): AccountType => ACCOUNTS.find((a) => a.code === code)?.type ?? 'ASSET';
/** Akun yang saldonya normal di debit (aset, beban; diskon = pengurang pendapatan; prive = pengurang modal). */
export const isDebitNormal = (code: string) => {
  const t = accountType(code);
  return t === 'ASSET' || t === 'EXPENSE' || code === '4103' || code === '3102';
};

// ---------------------------------------------------------------------------------------------
// Kategori pengeluaran operasional (PROPOSED; contoh dari Blueprint §9.2: air galon, es)
// ---------------------------------------------------------------------------------------------

export const EXPENSE_CATEGORIES = [
  { code: 'AIR_ES', label: 'Air galon & es' },
  { code: 'GAS', label: 'Gas & bahan bakar' },
  { code: 'KEBERSIHAN', label: 'Kebersihan' },
  { code: 'PERLENGKAPAN', label: 'Perlengkapan & alat kecil' },
  { code: 'TRANSPORT', label: 'Transport & ongkos kirim' },
  { code: 'PERBAIKAN', label: 'Perbaikan & perawatan' },
  { code: 'UTILITAS', label: 'Listrik, air, internet' },
  { code: 'LAINNYA', label: 'Lainnya' },
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]['code'];
const EXPENSE_CODES = EXPENSE_CATEGORIES.map((c) => c.code) as [ExpenseCategory, ...ExpenseCategory[]];
export const expenseCategoryLabel = (code: string | null | undefined) =>
  EXPENSE_CATEGORIES.find((c) => c.code === code)?.label ?? (code ? code : 'Tanpa kategori');

// ---------------------------------------------------------------------------------------------
// Baris jurnal. Nilai bertanda, 2 desimal: positif = debit, negatif = kredit. Jumlah satu jurnal = 0.
// ---------------------------------------------------------------------------------------------

export interface JournalLine {
  account: AccountCode;
  amount: string;
  category?: string | null;
}

type Amount = string | number;
const sc = (v: Amount) => toScaled(v, VALUE_DP);
const str = (b: bigint) => fromScaled(b, VALUE_DP);

/** Rapikan: gabung akun+kategori yang sama, buang nol, pastikan seimbang. */
export function finalizeLines(lines: ReadonlyArray<{ account: AccountCode; amount: Amount; category?: string | null }>): JournalLine[] {
  const map = new Map<string, { account: AccountCode; category: string | null; total: bigint }>();
  for (const l of lines) {
    const key = `${l.account}|${l.category ?? ''}`;
    const cur = map.get(key) ?? { account: l.account, category: l.category ?? null, total: 0n };
    cur.total += sc(l.amount);
    map.set(key, cur);
  }
  const out: JournalLine[] = [];
  let sum = 0n;
  for (const v of map.values()) {
    sum += v.total;
    if (v.total !== 0n) out.push({ account: v.account, amount: str(v.total), ...(v.category ? { category: v.category } : {}) });
  }
  if (sum !== 0n) throw new Error(`Jurnal tidak seimbang (selisih ${str(sum)}).`);
  return out;
}

export const debitOf = (l: JournalLine) => (sc(l.amount) > 0n ? l.amount : '0');
export const creditOf = (l: JournalLine) => (sc(l.amount) < 0n ? str(-sc(l.amount)) : '0');

/** Satu perpindahan nilai: debit `to`, kredit `from`. Nilai minus = arah sebaliknya. */
function move(to: AccountCode, from: AccountCode, amount: Amount, category?: string | null) {
  const a = sc(amount);
  return [
    { account: to, amount: str(a), category: category ?? null },
    { account: from, amount: str(-a) },
  ];
}

// --- Penjualan (POS) -------------------------------------------------------------------------

/** Tagihan lunas: pendapatan diakui saat tagihan ditutup. Pembayaran yang sudah masuk dipindah dari akun penampung. */
export function journalForSale(s: { foodGross: number; drinkGross: number; discountTotal: number; taxAmount: number; total: number; chargeTotal?: number }) {
  const charges = s.chargeTotal ?? 0;
  if (s.foodGross + s.drinkGross - s.discountTotal + s.taxAmount + charges !== s.total) {
    throw new Error('Total tagihan tidak cocok dengan rinciannya.');
  }
  return finalizeLines([
    { account: '2105', amount: s.total },
    { account: '4103', amount: s.discountTotal },
    { account: '4101', amount: -s.foodGross },
    { account: '4102', amount: -s.drinkGross },
    { account: '4104', amount: -charges },
    { account: '2104', amount: -s.taxAmount },
  ]);
}

/**
 * Pembayaran tagihan diterima (tunai ke laci, QRIS ke saldo merchant, DP booking dari uang muka pelanggan).
 * `reverse` = pembayaran dibatalkan.
 */
export function journalForPayment(p: { method: 'CASH' | 'QRIS' | 'DEPOSIT'; amount: number; reverse?: boolean }) {
  const to: AccountCode = p.method === 'CASH' ? '1101' : p.method === 'QRIS' ? '1105' : '2101';
  return finalizeLines(move(to, '2105', p.reverse ? -p.amount : p.amount));
}

// --- Persediaan (Fase 3) ---------------------------------------------------------------------

export type StockMovementKindForJournal = 'RECEIPT' | 'SALE' | 'WASTE' | 'INTERNAL_USE' | 'ADJUSTMENT' | 'OPNAME' | 'COST_ADJUSTMENT';

/**
 * Mutasi stok → jurnal. `valueDelta` = perubahan nilai persediaan (bertanda), `variance` = koreksi HPP
 * (hanya COST_ADJUSTMENT). Barang datang menambah PERSEDIAAN, bukan beban (§9.4).
 */
export function journalForStockMovement(m: { kind: StockMovementKindForJournal; valueDelta: Amount; variance?: Amount }) {
  const v = sc(m.valueDelta);
  switch (m.kind) {
    case 'RECEIPT':
      return finalizeLines(move('1201', '2103', str(v)));
    case 'COST_ADJUSTMENT': {
      const variance = sc(m.variance ?? 0);
      return finalizeLines([
        { account: '1201', amount: str(v) },
        { account: '5101', amount: str(variance) },
        { account: '2103', amount: str(-(v + variance)) },
      ]);
    }
    case 'SALE':
      return finalizeLines(move('5101', '1201', str(-v)));
    case 'WASTE':
      return finalizeLines(move('5201', '1201', str(-v)));
    case 'INTERNAL_USE':
      return finalizeLines(move('5202', '1201', str(-v)));
    case 'ADJUSTMENT':
    case 'OPNAME':
      return finalizeLines(move('5203', '1201', str(-v)));
  }
}

/** Sumber uang nota pembelian (Fase 3, PAID_FROM_OPTIONS) → akun yang dikredit. */
export function paidFromAccount(paidFrom: string): AccountCode {
  switch (paidFrom) {
    case 'CASH_DRAWER':
    case 'PETTY_CASH':
      // Uang laci keluar lewat "Kas kecil / uang belanja", jadi nota mengurangi uang di tangan karyawan.
      return '1102';
    case 'BANK':
      return '1104';
    case 'EMPLOYEE':
      return '2102';
    case 'OWNER':
    case 'OTHER':
    default:
      return '3101';
  }
}

/**
 * Nominal nota diisi/dikoreksi. Nilai persediaan sudah dicatat lewat mutasi stok (akun penampung 2103);
 * di sini penampung itu dilunasi dari sumber uang. Pembelian tidak pernah dicatat dua kali (§16).
 */
export function journalForReceiptAmount(e: { amount: number; paidFrom: string; previous?: { amount: number; paidFrom: string } | null }) {
  const lines = [...move('2103', paidFromAccount(e.paidFrom), e.amount)];
  if (e.previous) lines.push(...move(paidFromAccount(e.previous.paidFrom), '2103', e.previous.amount));
  return finalizeLines(lines);
}

// --- Kas laci --------------------------------------------------------------------------------

export const CASH_MOVEMENT_KINDS = [
  'PETTY_OUT',
  'PETTY_RETURN',
  'REIMBURSEMENT_PAY',
  'OWNER_WITHDRAWAL',
  'CASH_ADD',
  'CASH_OUT',
  // Fase 5: DP booking tunai masuk/dibatalkan, dan pengembalian DP dari laci. Dicatat otomatis dari menu Booking.
  'BOOKING_DP',
  'BOOKING_DP_VOID',
  'BOOKING_REFUND',
  // Fase 6: kasbon tunai dari laci (dan pembatalannya), gaji dibayar tunai dari laci. Dicatat otomatis dari menu Gaji.
  'CASH_ADVANCE',
  'CASH_ADVANCE_VOID',
  'PAYROLL_PAY',
] as const;
export type CashMovementKind = (typeof CASH_MOVEMENT_KINDS)[number];

export const CASH_MOVEMENT_LABEL: Record<CashMovementKind, string> = {
  PETTY_OUT: 'Uang belanja diambil',
  PETTY_RETURN: 'Sisa uang belanja kembali',
  REIMBURSEMENT_PAY: 'Bayar penggantian karyawan',
  OWNER_WITHDRAWAL: 'Penarikan Owner',
  CASH_ADD: 'Tambah uang ke laci',
  CASH_OUT: 'Uang dipindah dari laci',
  BOOKING_DP: 'DP booking tunai diterima',
  BOOKING_DP_VOID: 'DP booking tunai dibatalkan (salah catat)',
  BOOKING_REFUND: 'DP booking dikembalikan tunai',
  CASH_ADVANCE: 'Kasbon karyawan (tunai)',
  CASH_ADVANCE_VOID: 'Kasbon dibatalkan (salah catat), uang kembali',
  PAYROLL_PAY: 'Gaji dibayar tunai',
};

/** Asal uang tambahan / tujuan uang yang dipindah dari laci. */
export const CASH_COUNTERPARTS = [
  { value: 'SAFE', label: 'Brankas / dipegang Owner (uang cafe)' },
  { value: 'BANK', label: 'Rekening bank cafe' },
  { value: 'OWNER', label: 'Uang pribadi Owner (modal)' },
] as const;
export type CashCounterpart = (typeof CASH_COUNTERPARTS)[number]['value'];
const COUNTERPART_VALUES = CASH_COUNTERPARTS.map((c) => c.value) as [CashCounterpart, ...CashCounterpart[]];
export const cashCounterpartLabel = (v: string | null | undefined) => CASH_COUNTERPARTS.find((c) => c.value === v)?.label ?? '';
const counterpartAccount = (c: string | null | undefined): AccountCode => (c === 'BANK' ? '1104' : c === 'OWNER' ? '3101' : '1103');

/** Pergerakan laci → jurnal. `amount` bertanda dari sisi laci (+ masuk, − keluar). */
export function journalForCashMovement(m: { kind: CashMovementKind; amount: number; counterpart?: string | null }) {
  const out = -m.amount; // nilai yang keluar dari laci
  switch (m.kind) {
    case 'PETTY_OUT':
    case 'PETTY_RETURN':
      return finalizeLines(move('1102', '1101', out));
    case 'REIMBURSEMENT_PAY':
      return finalizeLines(move('2102', '1101', out));
    case 'OWNER_WITHDRAWAL':
      // Penarikan Owner mengurangi modal (prive), bukan biaya (§9.4).
      return finalizeLines(move('3102', '1101', out));
    case 'CASH_ADD':
    case 'CASH_OUT':
      return finalizeLines(move(counterpartAccount(m.counterpart), '1101', out));
    case 'BOOKING_DP':
    case 'BOOKING_DP_VOID':
      // DP tunai masuk laci = uang muka pelanggan (liabilitas), BUKAN penjualan (§5.3, §9.4).
      return finalizeLines(move('1101', '2101', m.amount));
    case 'BOOKING_REFUND':
      return finalizeLines(move('2101', '1101', out));
    case 'CASH_ADVANCE':
    case 'CASH_ADVANCE_VOID':
      // Kasbon = piutang karyawan, BUKAN beban (§9.4, §16).
      return finalizeLines(move('1301', '1101', out));
    case 'PAYROLL_PAY':
      // Gaji yang sudah diakui saat slip disetujui; pembayaran melunasi utang gaji.
      return finalizeLines(move('2106', '1101', out));
  }
}

/** Saldo awal buku kas: Kas laci disamakan dengan hitungan fisik; selisihnya dianggap setoran/penarikan Owner. */
export function journalForCashOpening(adjustment: number) {
  return finalizeLines(move('1101', '3101', adjustment));
}

/**
 * Selisih closing (hitungan fisik − kas ekspektasi). Disimpan di akun penampung sampai Owner me-review (§9.1),
 * supaya tidak otomatis dianggap biaya/pendapatan.
 */
export function journalForClosingDifference(difference: number) {
  return finalizeLines(move('1101', '1901', difference));
}

/** Transaksi tunai yang baru masuk setelah closing (mis. dari tablet offline) untuk periode yang sudah ditutup. */
export function journalForLateCashChange(delta: number) {
  return finalizeLines(move('1901', '1101', delta));
}

/** Owner selesai me-review selisih: dipindah dari penampung ke "selisih kas kurang/lebih". */
export function journalForClosingReview(difference: number) {
  if (difference < 0) return finalizeLines(move('5901', '1901', -difference));
  return finalizeLines(move('1901', '4901', difference));
}

// --- Kas kecil & reimbursement ---------------------------------------------------------------

export type PettyPurpose = 'OPERASIONAL' | 'INVENTARIS';
export const PETTY_PURPOSE_LABEL: Record<PettyPurpose, string> = {
  OPERASIONAL: 'Keperluan operasional',
  INVENTARIS: 'Belanja bahan / stok',
};

/**
 * Kas kecil dipertanggungjawabkan. Operasional → beban. Belanja bahan → TIDAK dibebankan di sini:
 * nilainya masuk persediaan lewat nota barang datang (dibayar dari "kas laci/kas kecil").
 */
export function journalForPettySettlement(p: { purpose: PettyPurpose; spent: number; category: string | null }) {
  if (p.purpose === 'INVENTARIS') return [];
  return finalizeLines(move('5401', '1102', p.spent, p.category));
}

export type ReimbursementPayMethod = 'CASH_DRAWER' | 'BANK' | 'OWNER';
export const REIMBURSEMENT_PAY_METHODS = [
  { value: 'CASH_DRAWER', label: 'Dari kas laci' },
  { value: 'BANK', label: 'Transfer rekening cafe' },
  { value: 'OWNER', label: 'Uang pribadi Owner' },
] as const;

/** Reimbursement disetujui. Bila untuk nota barang datang, nilainya sudah tercatat sebagai persediaan → tidak ada beban kedua. */
export function journalForReimbursementApproved(r: { amount: number; category: string | null; linkedToReceipt: boolean }) {
  if (r.linkedToReceipt) return [];
  return finalizeLines(move('5401', '2102', r.amount, r.category));
}

/** Reimbursement dibayar di luar laci. (Dari laci tercatat lewat pergerakan kas laci.) */
export function journalForReimbursementPaid(r: { amount: number; method: ReimbursementPayMethod }) {
  if (r.method === 'CASH_DRAWER') return [];
  return finalizeLines(move('2102', r.method === 'BANK' ? '1104' : '3101', r.amount));
}

// --- DP booking (Fase 5), kasbon dan gaji (Fase 6). ---

export type MoneySource = 'CASH_DRAWER' | 'QRIS' | 'BANK';
const sourceAccount = (s: MoneySource): AccountCode => (s === 'CASH_DRAWER' ? '1101' : s === 'QRIS' ? '1105' : '1104');

/** DP booking diterima: liabilitas, BUKAN penjualan (§9.4, §16). */
export function journalForDepositReceived(d: { amount: number; source: MoneySource }) {
  return finalizeLines(move(sourceAccount(d.source), '2101', d.amount));
}
/** DP dipakai untuk membayar tagihan: liabilitas berkurang, tagihan dianggap terbayar. */
export function journalForDepositApplied(d: { amount: number }) {
  return finalizeLines(move('2101', '2105', d.amount));
}
/** DP hangus karena pembatalan: pendapatan pembatalan booking, terpisah dari penjualan makanan/minuman. */
export function journalForDepositForfeited(d: { amount: number }) {
  return finalizeLines(move('2101', '4201', d.amount));
}
/** DP dikembalikan ke pelanggan lewat transfer dari rekening cafe (yang tunai lewat buku kas laci). */
export function journalForDepositRefund(d: { amount: number; source: MoneySource }) {
  return finalizeLines(move('2101', sourceAccount(d.source), d.amount));
}
/** Kasbon dicairkan: piutang karyawan, BUKAN beban (§9.4, §16). */
export function journalForCashAdvance(k: { amount: number; source: MoneySource }) {
  return finalizeLines(move('1301', sourceAccount(k.source), k.amount));
}
/** Kasbon lewat transfer dibatalkan (salah catat): kebalikan dari pencairan. */
export function journalForCashAdvanceVoid(k: { amount: number; source: MoneySource }) {
  return finalizeLines(move(sourceAccount(k.source), '1301', k.amount));
}
/**
 * Slip gaji disetujui (§10.4): beban gaji diakui sebesar pendapatan dikurangi potongan gaji (telat, tidak hadir,
 * potongan lain); potongan kasbon melunasi piutang karyawan; sisanya utang gaji sampai dibayar.
 */
export function journalForPayslipApproved(p: { earnings: number; salaryDeductions: number; kasbon: number }) {
  const expense = p.earnings - p.salaryDeductions;
  const net = expense - p.kasbon;
  if (expense < 0 || net < 0) throw new Error('Gaji bersih minus.');
  return finalizeLines([
    { account: '5301', amount: expense },
    { account: '1301', amount: -p.kasbon },
    { account: '2106', amount: -net },
  ]);
}
/** Gaji dibayar penuh lewat transfer (yang tunai lewat buku kas laci: PAYROLL_PAY). */
export function journalForPayslipPaid(p: { net: number; source: MoneySource }) {
  return finalizeLines(move('2106', sourceAccount(p.source), p.net));
}

// ---------------------------------------------------------------------------------------------
// Kas ekspektasi (§9.1)
// ---------------------------------------------------------------------------------------------

export interface CashParts {
  opening: number;
  /** Penerimaan tunai: pembayaran tagihan tunai (nominal tagihan, sudah dikurangi kembalian). */
  cashSales: number;
  /** Pengeluaran tunai bersih: uang belanja diambil − sisa kembali + bayar reimbursement + kasbon & gaji tunai (Fase 6). Positif = keluar. */
  cashExpenses: number;
  /** Refund tunai: pengembalian DP booking dari laci (Fase 5). Refund transaksi lunas belum ada (K12). */
  cashRefunds: number;
  /** Penarikan Owner. Positif = keluar. */
  ownerWithdrawals: number;
  /** Setoran/penyesuaian sah bersih: tambah uang ke laci − uang dipindah ke brankas/bank. */
  depositsAndAdjustments: number;
  /** DP booking tunai yang diterima di laci (bersih setelah DP salah catat dibatalkan). Fase 5. */
  bookingDeposits: number;
}

export function expectedCash(p: CashParts): number {
  return p.opening + p.cashSales - p.cashExpenses - p.cashRefunds - p.ownerWithdrawals + p.depositsAndAdjustments + (p.bookingDeposits ?? 0);
}

/** Kelompokkan pergerakan laci ke rumus §9.1. */
export function cashPartsFromMovements(opening: number, cashSales: number, movements: ReadonlyArray<{ kind: CashMovementKind; amount: number }>): CashParts {
  const parts: CashParts = { opening, cashSales, cashExpenses: 0, cashRefunds: 0, ownerWithdrawals: 0, depositsAndAdjustments: 0, bookingDeposits: 0 };
  for (const m of movements) {
    if (m.kind === 'PETTY_OUT' || m.kind === 'PETTY_RETURN' || m.kind === 'REIMBURSEMENT_PAY' || m.kind === 'CASH_ADVANCE' || m.kind === 'CASH_ADVANCE_VOID' || m.kind === 'PAYROLL_PAY') parts.cashExpenses -= m.amount;
    else if (m.kind === 'OWNER_WITHDRAWAL') parts.ownerWithdrawals -= m.amount;
    else if (m.kind === 'BOOKING_DP' || m.kind === 'BOOKING_DP_VOID') parts.bookingDeposits += m.amount;
    else if (m.kind === 'BOOKING_REFUND') parts.cashRefunds -= m.amount;
    else parts.depositsAndAdjustments += m.amount;
  }
  return parts;
}

export type ClosingResult = 'MATCH' | 'SHORT' | 'OVER';
export const closingResult = (difference: number): ClosingResult => (difference === 0 ? 'MATCH' : difference < 0 ? 'SHORT' : 'OVER');
export const CLOSING_RESULT_LABEL: Record<ClosingResult, string> = { MATCH: 'Cocok', SHORT: 'Kurang', OVER: 'Lebih' };

// ---------------------------------------------------------------------------------------------
// Laporan laba rugi sederhana dari saldo akun
// ---------------------------------------------------------------------------------------------

export interface ProfitAndLoss {
  foodSales: string;
  drinkSales: string;
  discounts: string;
  /** Biaya ekstensi karaoke (Fase 5). */
  karaokeSales: string;
  netSales: string;
  cogs: string;
  grossProfit: string;
  waste: string;
  internalUse: string;
  stockDifference: string;
  operating: string;
  operatingByCategory: Array<{ category: string; amount: string }>;
  payroll: string;
  cashDifference: string;
  bookingCancellation: string;
  netProfit: string;
}

/**
 * `movements` = jumlah bertanda (debit − kredit) per akun dalam periode.
 * Pendapatan bersaldo kredit → ditampilkan positif.
 */
export function profitAndLoss(
  movements: ReadonlyMap<string, Amount>,
  operatingByCategory: ReadonlyArray<{ category: string | null; amount: Amount }> = [],
): ProfitAndLoss {
  const g = (code: AccountCode) => sc(movements.get(code) ?? 0);
  const food = -g('4101');
  const drink = -g('4102');
  const karaoke = -g('4104');
  const discounts = g('4103');
  const netSales = food + drink + karaoke - discounts;
  const cogs = g('5101');
  const gross = netSales - cogs;
  const waste = g('5201');
  const internal = g('5202');
  const stockDiff = g('5203');
  const operating = g('5401');
  const payroll = g('5301');
  const cashDiff = g('5901') + g('4901'); // kurang (beban) dikurangi lebih (pendapatan)
  const cancel = -g('4201');
  const net = gross - waste - internal - stockDiff - operating - payroll - cashDiff + cancel;
  return {
    foodSales: str(food),
    drinkSales: str(drink),
    discounts: str(discounts),
    karaokeSales: str(karaoke),
    netSales: str(netSales),
    cogs: str(cogs),
    grossProfit: str(gross),
    waste: str(waste),
    internalUse: str(internal),
    stockDifference: str(stockDiff),
    operating: str(operating),
    operatingByCategory: operatingByCategory
      .map((c) => ({ category: c.category ?? 'LAINNYA', amount: str(sc(c.amount)) }))
      .filter((c) => sc(c.amount) !== 0n),
    payroll: str(payroll),
    cashDifference: str(cashDiff),
    bookingCancellation: str(cancel),
    netProfit: str(net),
  };
}

// ---------------------------------------------------------------------------------------------
// Validasi input
// ---------------------------------------------------------------------------------------------

const idSchema = z.uuid();
const optionalId = z.uuid().optional().nullable().transform((v) => v ?? null);
const positiveRupiah = rupiahSchema.refine((n) => n > 0, 'Harus lebih dari 0.');
const note = optionalTextSchema(300);
const expenseCategory = z.enum(EXPENSE_CODES, { error: 'Pilih kategori.' });

/** Owner memulai buku kas: hitung uang di laci sekarang. */
export const cashStartSchema = z.object({ openingBalance: rupiahSchema, note });
export type CashStartInput = z.input<typeof cashStartSchema>;

/** Tambah uang ke laci / pindahkan uang dari laci / penarikan Owner. */
export const cashMovementCreateSchema = z
  .object({
    clientId: idSchema,
    kind: z.enum(['CASH_ADD', 'CASH_OUT', 'OWNER_WITHDRAWAL'], { error: 'Pilih jenis.' }),
    amount: positiveRupiah,
    counterpart: z.enum(COUNTERPART_VALUES).optional().nullable().transform((v) => v ?? null),
    note,
  })
  .superRefine((v, ctx) => {
    if (v.kind !== 'OWNER_WITHDRAWAL' && !v.counterpart) ctx.addIssue({ code: 'custom', path: ['counterpart'], message: 'Pilih asal/tujuan uang.' });
    if (v.kind === 'CASH_OUT' && v.counterpart === 'OWNER') {
      ctx.addIssue({ code: 'custom', path: ['counterpart'], message: 'Uang untuk pribadi Owner dicatat sebagai "Penarikan Owner".' });
    }
  });
export type CashMovementCreateInput = z.input<typeof cashMovementCreateSchema>;

/** Kas kecil: ambil uang dari laci. `spent` diisi langsung bila jumlahnya sudah pasti (bayar langsung). */
export const pettyCreateSchema = z
  .object({
    clientId: idSchema,
    takenByUserId: idSchema,
    amountTaken: positiveRupiah,
    purpose: z.enum(['OPERASIONAL', 'INVENTARIS'], { error: 'Pilih keperluan.' }),
    category: expenseCategory.optional().nullable().transform((v) => v ?? null),
    reason: textSchema(3, 200, 'Tulis untuk apa uangnya (minimal 3 karakter).'),
    /** Bila diisi: langsung dipertanggungjawabkan (jumlah pasti). */
    amountSpent: rupiahSchema.optional().nullable().transform((v) => v ?? null),
    receiptFileId: optionalId,
  })
  .superRefine((v, ctx) => {
    if (v.purpose === 'OPERASIONAL' && !v.category) ctx.addIssue({ code: 'custom', path: ['category'], message: 'Pilih kategori.' });
  });
export type PettyCreateInput = z.input<typeof pettyCreateSchema>;

/** Kas kecil dipertanggungjawabkan: jumlah dibelanjakan. Sisa = diambil − dibelanjakan (minus = kurang, dibayar dari laci). */
export const pettySettleSchema = z
  .object({
    amountSpent: rupiahSchema,
    category: expenseCategory.optional().nullable().transform((v) => v ?? null),
    receiptFileId: optionalId,
    note,
  });
export type PettySettleInput = z.input<typeof pettySettleSchema>;

export const closingSchema = z
  .object({
    countedAmount: rupiahSchema,
    /** Kas ekspektasi yang dilihat kasir saat menghitung; bila berubah sebelum disimpan, server meminta cek ulang. */
    expectedSeen: z.number().int(),
    reason: note,
  });
export type ClosingInput = z.input<typeof closingSchema>;

export const closingReviewSchema = z.object({ note: textSchema(3, 300, 'Tulis catatan review (minimal 3 karakter).') });
export type ClosingReviewInput = z.input<typeof closingReviewSchema>;

export const reimbursementCreateSchema = z
  .object({
    clientId: idSchema,
    purpose: textSchema(3, 200, 'Tulis untuk apa (minimal 3 karakter).'),
    category: expenseCategory.optional().nullable().transform((v) => v ?? null),
    amount: positiveRupiah,
    proofFileId: optionalId,
    goodsReceiptId: optionalId,
  })
  .superRefine((v, ctx) => {
    if (!v.goodsReceiptId && !v.category) ctx.addIssue({ code: 'custom', path: ['category'], message: 'Pilih kategori.' });
  });
export type ReimbursementCreateInput = z.input<typeof reimbursementCreateSchema>;

export const reimbursementDecisionSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT'], { error: 'Pilih setujui atau tolak.' }),
    /** Nominal yang disetujui; bila beda dari pengajuan, alasan wajib (nominal awal tetap tersimpan). */
    amount: rupiahSchema.optional().nullable().transform((v) => v ?? null),
    category: expenseCategory.optional().nullable().transform((v) => v ?? null),
    note,
  })
  .superRefine((v, ctx) => {
    if (v.decision === 'REJECT' && (!v.note || v.note.length < 3)) {
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'Tulis alasan penolakan (minimal 3 karakter).' });
    }
    if (v.decision === 'APPROVE' && v.amount === 0) ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Harus lebih dari 0.' });
  });
export type ReimbursementDecisionInput = z.input<typeof reimbursementDecisionSchema>;

export const reimbursementPaySchema = z.object({
  method: z.enum(['CASH_DRAWER', 'BANK', 'OWNER'], { error: 'Pilih cara bayar.' }),
  paidOn: z.iso.date({ error: 'Isi tanggal bayar.' }),
  proofFileId: optionalId,
  note,
});
export type ReimbursementPayInput = z.input<typeof reimbursementPaySchema>;

export const financeRangeSchema = z
  .object({ from: z.iso.date({ error: 'Tanggal tidak valid.' }), to: z.iso.date({ error: 'Tanggal tidak valid.' }) })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'Tanggal akhir harus setelah tanggal awal.' });
