/** Bentuk data Booking, Karaoke & Aset yang dikirim API ke tampilan (Fase 5). */
import type {
  AssetCategory,
  AssetKind,
  AssetStatus,
  BookingChannel,
  BookingKind,
  BookingSettings,
  BookingStatus,
  DamageStatus,
  DepositMethod,
  DepositStatus,
  DepositSummary,
  KaraokeTimerState,
  PrepDisplay,
  PrepStatus,
  RefundMethod,
} from './booking';

export interface DepositRow {
  id: string;
  /** Nomor transaksi DP dari aplikasi, mis. DP-261214-01. */
  no: string;
  method: DepositMethod;
  amount: number;
  status: DepositStatus;
  reference: string | null;
  proofFileId: string | null;
  note: string | null;
  recordedByName: string;
  recordedAt: string;
  verifiedByName: string | null;
  verifiedAt: string | null;
  voidedByName: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  /** Pengguna yang sedang login boleh memverifikasi DP ini. */
  canVerify: boolean;
}

export interface SettlementRow {
  id: string;
  kind: 'REFUND' | 'FORFEIT';
  amount: number;
  method: RefundMethod | null;
  reason: string;
  byName: string;
  at: string;
}

export interface BookingEventRow {
  id: string;
  kind: string;
  label: string;
  note: string | null;
  byName: string | null;
  at: string;
}

export interface IncidentRow {
  id: string;
  bookingId: string;
  assetId: string | null;
  assetName: string | null;
  problem: string;
  solution: string;
  compensation: string | null;
  needsOwnerApproval: boolean;
  approvedByName: string | null;
  approvedAt: string | null;
  approvalNote: string | null;
  recordedByName: string;
  recordedAt: string;
}

export interface BookingRow {
  id: string;
  code: string;
  kind: BookingKind;
  karaoke: boolean;
  status: BookingStatus;
  prepStatus: PrepStatus;
  prep: PrepDisplay;
  floor: { id: string; name: string };
  table: { id: string; code: string } | null;
  /** "Meja 05" atau "Lantai 2 (semua meja)". */
  place: string;
  /** Tanggal & jam lokal cafe. */
  date: string;
  startTime: string;
  endTime: string;
  startAt: string;
  endAt: string;
  /** Mulai kunci slot (jam mulai − buffer persiapan). */
  lockFrom: string;
  prepBufferMinutes: number;
  customerName: string;
  customerPhone: string | null;
  channel: BookingChannel;
  guestEstimate: number | null;
  estimatedBill: number | null;
  /** DP standar dari estimasi (persen di Pengaturan). */
  suggestedDeposit: number | null;
  note: string | null;
  deposit: DepositSummary;
  deposits: DepositRow[];
  settlements: SettlementRow[];
  assets: { id: string; name: string }[];
  /** Slot sedang dikunci (Confirmed dan belum dilepas/selesai). */
  locked: boolean;
  /** Slot dilepas karena pelanggan terlambat/tidak datang. Menunggu keputusan Owner. */
  releasedAt: string | null;
  session: { id: string; billNo: string; status: 'OPEN' | 'PAID' | 'CANCELLED'; total: number } | null;
  arrivedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdByName: string;
  createdAt: string;
  events: BookingEventRow[];
  incidents: IncidentRow[];
}

export interface BookingPerms {
  manage: boolean;
  /** Verifikasi semua DP (Owner / wewenang booking.deposit.verify). */
  verifyAll: boolean;
  /** Verifikasi DP tunai yang diterima sendiri. */
  verifyOwnCash: boolean;
  karaoke: boolean;
  karaokeOverride: boolean;
  owner: boolean;
}

export interface BookingListResponse {
  rows: BookingRow[];
  perms: BookingPerms;
  settings: BookingSettings;
  /** Tanggal lokal cafe hari ini. */
  today: string;
  serverTime: string;
}

export interface BookingFormOptions {
  floors: { id: string; name: string; tables: { id: string; code: string }[] }[];
  assets: { id: string; name: string; category: AssetCategory; status: AssetStatus }[];
  settings: BookingSettings;
  today: string;
  /** Tagihan terbuka yang bisa ditautkan saat pelanggan datang. */
  openSessions: { id: string; billNo: string; place: string; floorId: string | null; tableId: string | null; total: number }[];
}

/** Slot yang terkunci pada satu tanggal (untuk melihat jadwal sebelum membuat/memindah booking). */
export interface SlotRow {
  bookingId: string;
  code: string;
  customerName: string;
  place: string;
  from: string;
  to: string;
  startAt: string;
}

export interface BookingSummary {
  today: number;
  todayNotReady: number;
  pendingDeposits: number;
  awaitingOwner: number;
  karaokeRunning: number;
  karaokeWarning: number;
  openDamages: number;
}

export interface ExtensionRow {
  id: string;
  seq: number;
  minutes: number;
  ratePerHour: number;
  amount: number;
  startsAt: string;
  endsAt: string;
  status: 'ACTIVE' | 'VOID';
  recordedByName: string;
  recordedAt: string;
  voidReason: string | null;
  voidedByName: string | null;
  /** Tagihan sudah lunas → biaya ekstensi sudah dibayar bersama tagihan. */
  paid: boolean;
  canVoid: boolean;
}

export interface KaraokeRow {
  id: string;
  sessionId: string;
  billNo: string;
  place: string;
  sessionStatus: 'OPEN' | 'PAID' | 'CANCELLED';
  bookingId: string | null;
  bookingCode: string | null;
  customerName: string | null;
  status: 'RUNNING' | 'ENDED';
  startedAt: string;
  startedByName: string;
  freeMinutes: number;
  endsAt: string;
  timer: { state: KaraokeTimerState; remainingSeconds: number } | null;
  orderValueAtStart: number;
  minOrder: number;
  minOrderMet: boolean;
  overrideByName: string | null;
  overrideNote: string | null;
  extensions: ExtensionRow[];
  extensionTotal: number;
  endedAt: string | null;
  endedByName: string | null;
}

export interface KaraokeCandidate {
  sessionId: string;
  billNo: string;
  place: string;
  orderValue: number;
  bookingId: string | null;
  bookingCode: string | null;
}

export interface KaraokeResponse {
  running: KaraokeRow[];
  recent: KaraokeRow[];
  candidates: KaraokeCandidate[];
  settings: BookingSettings;
  perms: { operate: boolean; override: boolean; owner: boolean };
  serverTime: string;
}

export interface RepairRow {
  id: string;
  status: DamageStatus;
  action: string;
  spareParts: string | null;
  /** Hanya untuk Owner. */
  cost: number | null;
  byName: string;
  at: string;
}

export interface DamageRow {
  id: string;
  assetId: string;
  assetName: string;
  bookingId: string | null;
  bookingCode: string | null;
  description: string;
  photoFileId: string | null;
  reportedByName: string;
  reportedAt: string;
  status: DamageStatus;
  repairs: RepairRow[];
  /** Hanya untuk Owner. */
  totalCost: number | null;
}

export interface AssetRow {
  id: string;
  name: string;
  category: AssetCategory;
  kind: AssetKind;
  normalLocation: string;
  note: string | null;
  isActive: boolean;
  status: AssetStatus;
  inUse: { usageId: string; since: string; byName: string; bookingCode: string | null; note: string | null } | null;
  openDamage: { id: string; status: DamageStatus; reportedAt: string } | null;
  /** Booking Confirmed yang memesan aset ini (mendatang). */
  upcoming: { bookingId: string; code: string; from: string; to: string }[];
}

export interface AssetsResponse {
  assets: AssetRow[];
  damages: DamageRow[];
  mics: { total: number; available: number };
  perms: { manage: boolean; report: boolean; use: boolean };
}
