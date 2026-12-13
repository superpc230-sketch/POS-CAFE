/**
 * Bentuk data inventaris & pembelian yang dikirim API ke tampilan (Fase 3).
 * Kolom biaya (avgCost, stockValue, amount, value, hpp) hanya terisi untuk Owner/akun dengan izin
 * `inventory.cost.view` (atau `inventory.receipt.amount.enter` untuk nominal nota). Untuk yang lain
 * kolom itu tidak dikirim sama sekali — bukan sekadar disembunyikan di tampilan.
 */
import type {
  FilePurpose,
  OpnameStatus,
  PaidFrom,
  PurchaseRequestStatus,
  ReceiptAmountStatus,
  RecipeStatus,
  ShoppingSource,
  ShoppingStatus,
  StockItemStatus,
  StockMovementKind,
  WasteCategory,
  WasteClassification,
  WasteStatus,
} from './inventory';

/** Jumlah desimal dikirim sebagai teks ("1250.5") agar tidak ada galat pembulatan. */
export type Decimal = string;

export interface StockUnitRow {
  id: string;
  name: string;
  factorToBase: Decimal;
  variableWeight: boolean;
}

export interface StockItemRow {
  id: string;
  name: string;
  category: string;
  baseUnit: string;
  status: StockItemStatus;
  minStock: Decimal | null;
  qtyOnHand: Decimal;
  /** qty ≤ batas minimum (dan batas sudah diisi). */
  low: boolean;
  temporarilyUnavailable: boolean;
  unavailableNote: string | null;
  units: StockUnitRow[];
  createdByName: string | null;
  createdAt: string;
  /** Jumlah resep disetujui yang memakai bahan ini. */
  usedInRecipes: number;
  /** Hanya untuk yang berizin lihat biaya. */
  avgCost?: Decimal;
  stockValue?: Decimal;
}

export interface StockListResponse {
  items: StockItemRow[];
  categories: string[];
  canSeeCost: boolean;
}

export interface StockMovementRow {
  id: string;
  kind: StockMovementKind;
  qtyDelta: Decimal;
  qtyAfter: Decimal;
  refType: string;
  refId: string;
  /** Penjelasan singkat sumber (mis. nomor tagihan, nama pelapor). */
  refLabel: string | null;
  reason: string | null;
  actorName: string | null;
  at: string;
  valueDelta?: Decimal;
  variance?: Decimal;
  unitCost?: Decimal;
}

export interface StockItemDetailResponse {
  item: StockItemRow;
  movements: StockMovementRow[];
  /** Menu yang resep disetujuinya memakai bahan ini. */
  recipes: Array<{ menuItemId: string; menuName: string; qtyBase: Decimal }>;
  /** Boleh diubah satuan dasarnya (belum ada mutasi & belum dipakai resep). */
  baseUnitLocked: boolean;
  canSeeCost: boolean;
}

export interface StockWarning {
  stockItemId: string;
  name: string;
  /** LOW = di bawah minimum, NEGATIVE = stok sistem minus, UNAVAILABLE = ditandai tidak tersedia. */
  kind: 'LOW' | 'NEGATIVE' | 'UNAVAILABLE';
  qtyOnHand: Decimal;
  baseUnit: string;
}

// ---------- Barang datang ----------

export interface GoodsReceiptLineRow {
  id: string;
  stockItemId: string;
  stockItemName: string;
  stockItemStatus: StockItemStatus;
  unitName: string;
  qty: Decimal;
  qtyBase: Decimal;
  baseUnit: string;
  amount?: number | null;
}

export interface GoodsReceiptRow {
  id: string;
  receivedAt: string;
  receivedByName: string | null;
  supplierName: string | null;
  note: string | null;
  purchaseRequestId: string | null;
  purchaseRequestNo: string | null;
  hasPhoto: boolean;
  /** Hanya bila boleh melihat foto nota. */
  photoFileId?: string | null;
  amountStatus: ReceiptAmountStatus;
  lines: GoodsReceiptLineRow[];
  totalAmount?: number | null;
  paidFrom?: PaidFrom | null;
  amountEnteredByName?: string | null;
  amountEnteredAt?: string | null;
}

export interface GoodsReceiptListResponse {
  receipts: GoodsReceiptRow[];
  canEnterAmount: boolean;
  pendingAmountCount: number;
}

// ---------- Waste ----------

export interface WasteReportRow {
  id: string;
  stockItemId: string;
  stockItemName: string;
  baseUnit: string;
  unitName: string;
  qty: Decimal;
  qtyBase: Decimal;
  category: WasteCategory;
  classification: WasteClassification;
  note: string | null;
  hasPhoto: boolean;
  photoFileId?: string | null;
  markUnavailable: boolean;
  status: WasteStatus;
  reportedByName: string | null;
  reportedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** Nilai berdasarkan modal rata-rata (perkiraan saat menunggu; tetap setelah disetujui). */
  value?: Decimal | null;
}

export interface WasteListResponse {
  reports: WasteReportRow[];
  canDecide: boolean;
}

export interface WasteSummaryResponse {
  from: string;
  to: string;
  totals: Array<{ classification: WasteClassification; count: number; value: Decimal }>;
  topItems: Array<{ stockItemId: string; name: string; baseUnit: string; qtyBase: Decimal; value: Decimal; count: number }>;
  topCategories: Array<{ category: WasteCategory; count: number; value: Decimal }>;
}

// ---------- Resep ----------

export interface RecipeLineRow {
  stockItemId: string;
  stockItemName: string;
  stockItemStatus: StockItemStatus;
  baseUnit: string;
  unitId: string | null;
  unitName: string;
  qty: Decimal;
  qtyBase: Decimal;
  cost?: Decimal;
}

export interface RecipeVersionRow {
  id: string;
  versionNo: number;
  status: RecipeStatus;
  note: string | null;
  lines: RecipeLineRow[];
  createdByName: string | null;
  createdAt: string;
  approvedByName: string | null;
  approvedAt: string | null;
  /** HPP resep berdasarkan modal rata-rata saat ini. */
  cost?: Decimal;
}

export interface RecipeDetailResponse {
  menuItem: { id: string; name: string; price: number; isActive: boolean };
  approved: RecipeVersionRow | null;
  draft: RecipeVersionRow | null;
  history: RecipeVersionRow[];
}

export interface RecipeOverviewRow {
  menuItemId: string;
  menuName: string;
  categoryName: string;
  price: number;
  isActive: boolean;
  approvedVersionNo: number | null;
  hasDraft: boolean;
  cost?: Decimal | null;
}

// ---------- Belanja & pembelian ----------

export interface ShoppingItemRow {
  id: string;
  stockItemId: string | null;
  name: string;
  qty: Decimal | null;
  unit: string | null;
  note: string | null;
  source: ShoppingSource;
  status: ShoppingStatus;
  addedByName: string | null;
  addedAt: string;
  /** Untuk barang dari daftar stok: jumlah & batas saat ini. */
  qtyOnHand: Decimal | null;
  minStock: Decimal | null;
  baseUnit: string | null;
  purchaseRequestId: string | null;
}

export interface PurchaseRequestLineRow {
  id: string;
  stockItemId: string | null;
  name: string;
  qty: Decimal | null;
  unit: string | null;
}

export interface PurchaseRequestRow {
  id: string;
  requestNo: string;
  status: PurchaseRequestStatus;
  note: string | null;
  /** Untuk menentukan siapa yang boleh membatalkan (pengaju sendiri atau penyetuju). */
  requestedById: string;
  requestedByName: string | null;
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  lines: PurchaseRequestLineRow[];
  receiptIds: string[];
}

export interface PurchasingResponse {
  shopping: ShoppingItemRow[];
  requests: PurchaseRequestRow[];
  canDecide: boolean;
}

// ---------- Stock opname ----------

export interface OpnameLineRow {
  id: string;
  stockItemId: string;
  stockItemName: string;
  category: string;
  baseUnit: string;
  /** Jumlah di sistem saat ini (boleh dilihat penghitung — keputusan Owner G15). */
  currentQty: Decimal;
  /** Jumlah di sistem pada saat dihitung. */
  systemQty: Decimal | null;
  countedQty: Decimal | null;
  diff: Decimal | null;
  reason: string | null;
  countedByName: string | null;
  countedAt: string | null;
  diffValue?: Decimal | null;
}

export interface OpnameRow {
  id: string;
  status: OpnameStatus;
  note: string | null;
  startedByName: string | null;
  startedAt: string;
  submittedByName: string | null;
  submittedAt: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  lineCount: number;
  countedCount: number;
  diffCount: number;
}

export interface OpnameDetailResponse {
  opname: OpnameRow;
  lines: OpnameLineRow[];
  canDecide: boolean;
  canCount: boolean;
}

// ---------- Ringkasan untuk beranda ----------

export interface InventorySummaryResponse {
  lowStock: number;
  needsSetup: number;
  unavailable: number;
  pendingWaste: number | null;
  pendingPurchase: number | null;
  approvedPurchase: number;
  pendingOpname: number | null;
  pendingAmount: number | null;
  openShopping: number;
}

export interface FileUploadResponse {
  id: string;
  purpose: FilePurpose;
  size: number;
}
