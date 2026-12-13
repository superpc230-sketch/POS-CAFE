import type { AccountType, CashMovementKind, CashParts, ClosingResult, PettyPurpose, ProfitAndLoss, ReimbursementPayMethod } from './finance';

/** Satu baris buku kas laci (selain penjualan tunai yang ditampilkan sebagai ringkasan). */
export interface CashEntryRow {
  id: string;
  at: string;
  kind: CashMovementKind;
  label: string;
  /** + masuk laci, − keluar laci. */
  amount: number;
  counterpart: string | null;
  note: string | null;
  recordedByName: string;
}

export interface CashPeriodView {
  id: string;
  seq: number;
  status: 'OPEN' | 'CLOSED';
  openedAt: string;
  openedByName: string | null;
  openingBalance: number;
  /** Rincian rumus §9.1 (kondisi sekarang). */
  parts: CashParts;
  cashSalesCount: number;
  /** Kas ekspektasi sekarang. */
  expected: number;
  entries: CashEntryRow[];
  closing: ClosingRow | null;
}

export interface CashBookResponse {
  started: boolean;
  /** Boleh melihat nominal kas laci (izin "Lihat estimasi kas laci"). */
  canSeeCash: boolean;
  canClose: boolean;
  canMoveCash: boolean;
  canRecordPetty: boolean;
  canStart: boolean;
  isOwner: boolean;
  period: CashPeriodView | null;
  openPetty: PettyRow[];
  /** Peringatan: tablet POS masih punya antrean/konflik → kas ekspektasi mungkin belum lengkap. */
  syncWarning: string | null;
  /** Closing terakhir (untuk informasi). */
  lastClosing: ClosingRow | null;
}

export interface PettyRow {
  id: string;
  takenById: string;
  takenByName: string;
  recordedByName: string;
  takenAt: string;
  amountTaken: number;
  purpose: PettyPurpose;
  category: string | null;
  reason: string;
  status: 'OPEN' | 'SETTLED';
  amountSpent: number | null;
  amountReturned: number | null;
  settledAt: string | null;
  settledByName: string | null;
  receiptFileId: string | null;
  settleNote: string | null;
}

export interface ClosingReviewRow {
  amount: number;
  note: string;
  reviewedByName: string;
  reviewedAt: string;
}

export interface ClosingRow {
  periodId: string;
  seq: number;
  openedAt: string;
  closedAt: string;
  closedByName: string | null;
  openingBalance: number;
  expectedAmount: number;
  countedAmount: number;
  difference: number;
  result: ClosingResult;
  reason: string | null;
  /** Perubahan penjualan tunai yang masuk setelah closing (mis. dari tablet offline). */
  lateChange: number;
  /** Selisih terkini = hitungan fisik − kas ekspektasi terkini. */
  effectiveDifference: number;
  reviewedAmount: number;
  reviewPending: boolean;
  reviews: ClosingReviewRow[];
}

export interface ClosingResponse {
  closing: ClosingRow;
  nextOpeningBalance: number;
}

export interface PersonOption {
  id: string;
  name: string;
}

export type ReimbursementStatus = 'PENDING' | 'APPROVED_UNPAID' | 'PAID' | 'REJECTED' | 'CANCELLED';

export interface ReimbursementRow {
  id: string;
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  purpose: string;
  category: string | null;
  amountRequested: number;
  amountApproved: number | null;
  status: ReimbursementStatus;
  proofFileId: string | null;
  goodsReceiptId: string | null;
  goodsReceiptLabel: string | null;
  /** Total nominal nota yang ditautkan (bila sudah final) dan sumber uangnya. */
  goodsReceiptTotal: number | null;
  goodsReceiptPaidFrom: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  paidMethod: ReimbursementPayMethod | null;
  paidOn: string | null;
  paidByName: string | null;
  paidProofFileId: string | null;
  payNote: string | null;
  changes: Array<{ fromAmount: number; toAmount: number; reason: string; changedByName: string; changedAt: string }>;
}

export interface ReimbursementListResponse {
  canApprove: boolean;
  rows: ReimbursementRow[];
}

export interface LinkableReceipt {
  id: string;
  label: string;
  receivedAt: string;
}

export interface AccountBalanceRow {
  code: string;
  name: string;
  type: AccountType;
  /** Saldo dengan tanda normal akun (aset/beban: debit − kredit; lainnya: kredit − debit). */
  balance: string;
}

export interface FinanceReportResponse {
  from: string;
  to: string;
  pl: ProfitAndLoss;
  balances: AccountBalanceRow[];
  notes: {
    pendingReceiptAmounts: number;
    openPetty: number;
    pendingClosingReviews: number;
    unpaidReimbursements: number;
    pendingReimbursements: number;
    /** Kejadian yang gagal dibukukan (seharusnya 0). */
    postingProblems: number;
  };
  /** Tanggal mulai buku kas (null bila belum dimulai). */
  cashBookStartedAt: string | null;
}

export interface JournalLineRow {
  account: string;
  accountName: string;
  debit: string;
  credit: string;
  category: string | null;
}

export interface JournalEntryRow {
  id: string;
  entryDate: string;
  occurredAt: string;
  sourceType: string;
  kind: string;
  memo: string;
  lines: JournalLineRow[];
}

/** Ringkasan untuk Beranda. */
export interface FinanceHomeSummary {
  cashStarted: boolean;
  cashExpected: number | null;
  openPetty: number;
  pendingClosingReviews: number;
  pendingReimbursements: number;
  unpaidReimbursements: number;
  myOpenReimbursements: number;
}
