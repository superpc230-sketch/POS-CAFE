/** Bentuk data POS yang dikirim API ke tampilan (Fase 1). */
import type { CancelReasonCode } from './pos';
import type { DiscountKind, PaymentStatus, Station, TaxBase } from './money';
import type { SettingsResponse } from './api-types';
import type { StockWarning } from './inventory-types';

export type TableStatus = 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'NEEDS_CLEANING';
export type SessionStatus = 'OPEN' | 'PAID' | 'CANCELLED';
export type SessionKind = 'DINE_IN' | 'TAKEAWAY';
export type PaymentMethod = 'CASH' | 'QRIS' | 'DEPOSIT';
/** Cara bayar yang dipilih kasir di dialog bayar (DP booking dipakai dari tombol tersendiri). */
export type TenderMethod = 'CASH' | 'QRIS';

export interface OpenSessionSummary {
  id: string;
  billNo: string;
  kind: SessionKind;
  tableId: string | null;
  tableCode: string | null;
  customerName: string | null;
  guestCount: number | null;
  openedAt: string;
  total: number;
  itemCount: number;
  /** Jumlah pembayaran QRIS yang menunggu verifikasi. */
  pendingQris: number;
}

export interface TableRow {
  id: string;
  floorId: string;
  code: string;
  sortOrder: number;
  isActive: boolean;
  needsCleaning: boolean;
  status: TableStatus;
  openSession: OpenSessionSummary | null;
  /** Booking Confirmed yang mengunci meja ini sekarang atau nanti hari ini (Fase 5). Hanya dari server. */
  booking?: TableBookingInfo | null;
}

export interface TableBookingInfo {
  bookingId: string;
  code: string;
  customerName: string;
  startAt: string;
  endAt: string;
  /** true = kunci slot (termasuk waktu persiapan) sedang berlaku. */
  lockedNow: boolean;
}

export interface FloorRow {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  tables: TableRow[];
}

export interface MenuCategoryRow {
  id: string;
  name: string;
  station: Station;
  sortOrder: number;
  isActive: boolean;
}

export interface MenuItemRow {
  id: string;
  categoryId: string;
  name: string;
  station: Station;
  price: number;
  sortOrder: number;
  isActive: boolean;
}

export interface MenuResponse {
  categories: MenuCategoryRow[];
  items: MenuItemRow[];
}

export interface PriceHistoryRow {
  id: string;
  price: number;
  effectiveFrom: string;
  changedByName: string | null;
}

export interface OrderItemView {
  id: string;
  batchId: string;
  batchNo: number;
  menuItemId: string;
  name: string;
  unitPrice: number;
  qty: number;
  cancelledQty: number;
  activeQty: number;
  station: Station;
  note: string | null;
  isDone: boolean;
  doneAt: string | null;
  doneByName: string | null;
  sentAt: string;
  gross: number;
  discount: number;
  net: number;
}

export interface BatchView {
  id: string;
  batchNo: number;
  sentAt: string;
  sentByName: string | null;
}

export interface CancellationView {
  id: string;
  orderItemId: string;
  itemName: string;
  qty: number;
  reasonCode: CancelReasonCode;
  note: string | null;
  wasDone: boolean;
  value: number;
  byName: string | null;
  at: string;
}

export interface DiscountView {
  id: string;
  orderItemId: string | null;
  itemName: string | null;
  kind: DiscountKind;
  /** PERCENT: persen (mis. 10). AMOUNT: rupiah. */
  value: number;
  /** Rupiah yang benar-benar dipotong saat ini. */
  amount: number;
  reason: string;
  byName: string | null;
  at: string;
  status: 'ACTIVE' | 'REMOVED';
  removedByName: string | null;
  removedAt: string | null;
  removeReason: string | null;
}

export interface PaymentView {
  id: string;
  method: PaymentMethod;
  amount: number;
  cashReceived: number | null;
  change: number | null;
  status: PaymentStatus;
  reference: string | null;
  recordedByName: string | null;
  createdAt: string;
  verifiedByName: string | null;
  verifiedAt: string | null;
  cancelledByName: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
}

export interface MoveView {
  id: string;
  fromTableCode: string | null;
  toTableCode: string | null;
  byName: string | null;
  at: string;
}

export interface CheckView {
  id: string;
  orderItemId: string;
  itemName: string;
  checked: boolean;
  byName: string | null;
  at: string;
}

/** Biaya tambahan di tagihan (Fase 5: ekstensi karaoke). */
export interface ChargeView {
  id: string;
  kind: 'KARAOKE_EXTENSION';
  label: string;
  amount: number;
  byName: string | null;
  at: string;
}

/** Booking yang ditautkan ke tagihan ini (Fase 5). */
export interface SessionBookingInfo {
  id: string;
  code: string;
  customerName: string;
  /** DP terverifikasi yang belum dipakai/dikembalikan/hangus. */
  depositAvailable: number;
}

export interface PrintView {
  id: string;
  kind: 'BILL' | 'RECEIPT';
  isReprint: boolean;
  byName: string | null;
  at: string;
}

export interface SessionDetail {
  /** Hanya pada jawaban kirim pesanan: bahan yang stoknya menipis/minus/ditandai tidak tersedia (Fase 3). */
  stockWarnings?: StockWarning[];
  id: string;
  billNo: string;
  kind: SessionKind;
  status: SessionStatus;
  table: { id: string; code: string; floorName: string } | null;
  customerName: string | null;
  guestCount: number | null;
  openedAt: string;
  openedByName: string | null;
  closedAt: string | null;
  closedByName: string | null;
  cancelReason: string | null;
  tax: { enabled: boolean; name: string; ratePercent: number; base: TaxBase };
  batches: BatchView[];
  items: OrderItemView[];
  cancellations: CancellationView[];
  discounts: DiscountView[];
  payments: PaymentView[];
  moves: MoveView[];
  checks: CheckView[];
  prints: PrintView[];
  /** Biaya tambahan (ekstensi karaoke). Bisa tidak ada di salinan tablet lama → anggap kosong. */
  charges?: ChargeView[];
  booking?: SessionBookingInfo | null;
  totals: {
    subtotal: number;
    itemDiscount: number;
    billDiscount: number;
    discountTotal: number;
    taxAmount: number;
    chargeTotal: number;
    total: number;
    cancelledValue: number;
  };
  payment: {
    verified: number;
    pending: number;
    remaining: number;
    unpaid: number;
    /** Total kembalian tunai yang sudah diberikan. */
    changeGiven: number;
  };
}

export interface QueueItem {
  id: string;
  sessionId: string;
  billNo: string;
  /** "Meja 05" atau "Takeaway · Budi". */
  place: string;
  name: string;
  qty: number;
  cancelledQty: number;
  note: string | null;
  station: Station;
  batchNo: number;
  sentAt: string;
  isDone: boolean;
  doneAt: string | null;
  doneByName: string | null;
  sessionStatus: SessionStatus;
}

export interface PosBoardResponse {
  floors: FloorRow[];
  takeaways: OpenSessionSummary[];
  queue: QueueItem[];
  serverTime: string;
}

export interface HistoryRow {
  id: string;
  billNo: string;
  kind: SessionKind;
  status: SessionStatus;
  place: string;
  openedAt: string;
  closedAt: string | null;
  total: number;
  methods: PaymentMethod[];
  closedByName: string | null;
}

export interface DashboardResponse {
  date: string;
  sales: { total: number; transactions: number; subtotal: number; discountTotal: number; taxAmount: number };
  open: { count: number; total: number };
  methods: { method: PaymentMethod; amount: number; count: number }[];
  stations: { station: Station; qty: number; amount: number }[];
  topItems: { name: string; qty: number; amount: number }[];
  cancellations: { count: number; value: number; afterDone: number };
  /** Status sinkron tablet POS (Fase 2). */
  tablets: DeviceSyncStatus[];
}

export interface CancellationReportRow extends CancellationView {
  sessionId: string;
  billNo: string;
  place: string;
}

export interface DeviceRow {
  id: string;
  name: string;
  createdAt: string;
  registeredByName: string | null;
  revokedAt: string | null;
  current: boolean;
  pinUserCount: number;
  /** Huruf nomor tagihan dari tablet ini (mis. A → 261213-A007). */
  billPrefix: string;
  /** Tablet yang boleh bekerja saat internet mati (hanya satu per outlet). */
  isOfflinePos: boolean;
  lastSyncAt: string | null;
  /** Jumlah aksi yang masih menunggu dikirim (laporan tablet saat sinkron terakhir). */
  pendingCount: number | null;
  /** Event dari tablet ini yang menunggu keputusan Owner. */
  openIssues: number;
  appVersion: string | null;
  lastSyncError: string | null;
}

export interface QuickSwitchStatus {
  /** Perangkat ini terdaftar sebagai Tablet POS bersama? */
  device: { id: string; name: string; isOfflinePos: boolean; billPrefix: string } | null;
  /** Pengguna yang sudah membuat PIN di perangkat ini. */
  users: { userId: string; displayName: string; lockedUntil: string | null }[];
  /** Untuk pengguna yang sedang login: sudah punya PIN di perangkat ini? */
  me: { hasPin: boolean; canUsePin: boolean } | null;
}

// ---------------- Fase 2: Tablet POS offline & sinkronisasi ----------------

/** Hasil satu event di server. RETRY = gangguan sementara, event tetap di antrean tablet. */
export type SyncEventStatus = 'APPLIED' | 'CONFLICT' | 'HELD' | 'REJECTED' | 'DISCARDED' | 'RETRY';

export interface PosSyncResult {
  id: string;
  seq: number;
  status: SyncEventStatus;
  code: string | null;
  message: string | null;
  /** Catatan untuk Owner walau event diterima (mis. harga berubah selama offline). */
  warnings: string[];
}

export interface PosSyncResponse {
  results: PosSyncResult[];
  serverTime: string;
  /** Nomor urut tertinggi dari tablet ini yang sudah disimpan server. */
  lastSeq: number;
}

/** Pengguna yang boleh bekerja di tablet ini (untuk masuk dengan PIN saat offline). */
export interface OfflineUser {
  id: string;
  displayName: string;
  username: string;
  isOwner: boolean;
  /** Izin POS pengguna (Owner: semua). */
  permissions: string[];
  hasPin: boolean;
  /** Akun aktif & tidak wajib ganti password. */
  canWork: boolean;
}

export interface SyncIssueRow {
  id: string;
  seq: number;
  deviceId: string;
  deviceName: string;
  type: string;
  typeLabel: string;
  status: 'CONFLICT' | 'HELD' | 'REJECTED' | 'DISCARDED' | 'APPLIED';
  code: string | null;
  message: string | null;
  warnings: string[];
  actorName: string | null;
  /** Waktu aksi menurut tablet (sudah dikoreksi selisih jam). */
  at: string;
  receivedAt: string;
  offline: boolean;
  /** Ringkasan isi event dalam bahasa sehari-hari. */
  summary: string;
  sessionId: string | null;
  billNo: string | null;
  /** Event berikutnya yang tertahan karena event ini. */
  heldCount: number;
  resolvedAt: string | null;
  resolvedByName: string | null;
  resolution: string | null;
  resolutionNote: string | null;
  payload: unknown;
}

export interface PosSnapshot {
  etag: string;
  serverTime: string;
  device: { id: string; name: string; billPrefix: string; isOfflinePos: boolean };
  /** Nomor urut tertinggi dari tablet ini yang sudah disimpan server (termasuk yang bermasalah). */
  lastSeq: number;
  /** Nomor tagihan tablet terakhir per hari (YYMMDD → nomor), supaya nomor tidak dipakai dua kali. */
  billCounters: Record<string, number>;
  outlet: { id: string; name: string; timezone: string };
  settings: SettingsResponse;
  floors: { id: string; name: string; sortOrder: number; tables: { id: string; floorId: string; code: string; sortOrder: number; needsCleaning: boolean }[] }[];
  menu: MenuResponse;
  /** Tagihan terbuka, tagihan lunas yang antreannya belum selesai, dan yang baru ditutup (30 menit). */
  sessions: SessionDetail[];
  users: OfflineUser[];
  /** Event dari tablet ini yang perlu dicek Owner. */
  issues: SyncIssueRow[];
}

/** Jawaban snapshot bila data tidak berubah sejak `etag` yang dikirim tablet. */
export interface PosSnapshotUnchanged {
  unchanged: true;
  etag: string;
  serverTime: string;
  lastSeq: number;
}

export type PosSnapshotResponse = PosSnapshot | PosSnapshotUnchanged;

/** Hasil Owner menyelesaikan satu masalah sinkron (dan event yang tadinya tertahan). */
export interface SyncResolveResponse {
  result: PosSyncResult;
  followers: PosSyncResult[];
}

export interface DeviceSyncStatus {
  id: string;
  name: string;
  isOfflinePos: boolean;
  lastSyncAt: string | null;
  pendingCount: number | null;
  openIssues: number;
  lastError: string | null;
}
