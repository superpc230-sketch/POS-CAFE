/** Bentuk data POS yang dikirim API ke tampilan (Fase 1). */
import type { CancelReasonCode } from './pos';
import type { DiscountKind, PaymentStatus, Station, TaxBase } from './money';

export type TableStatus = 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'NEEDS_CLEANING';
export type SessionStatus = 'OPEN' | 'PAID' | 'CANCELLED';
export type SessionKind = 'DINE_IN' | 'TAKEAWAY';
export type PaymentMethod = 'CASH' | 'QRIS';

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

export interface PrintView {
  id: string;
  kind: 'BILL' | 'RECEIPT';
  isReprint: boolean;
  byName: string | null;
  at: string;
}

export interface SessionDetail {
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
  totals: {
    subtotal: number;
    itemDiscount: number;
    billDiscount: number;
    discountTotal: number;
    taxAmount: number;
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
}

export interface QuickSwitchStatus {
  /** Perangkat ini terdaftar sebagai Tablet POS bersama? */
  device: { id: string; name: string } | null;
  /** Pengguna yang sudah membuat PIN di perangkat ini. */
  users: { userId: string; displayName: string; lockedUntil: string | null }[];
  /** Untuk pengguna yang sedang login: sudah punya PIN di perangkat ini? */
  me: { hasPin: boolean; canUsePin: boolean } | null;
}
