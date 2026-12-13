/**
 * Semua perubahan data POS (Blueprint §4). Dipakai oleh:
 * - endpoint online Fase 1 (routes/pos-orders.ts), dan
 * - event dari Tablet POS offline (lib/pos-sync.ts),
 * supaya keduanya memakai aturan yang sama persis.
 *
 * Prinsip:
 * - Setiap perubahan uang mengunci baris sesi (SELECT … FOR UPDATE) dan menghitung ulang total.
 * - Transaksi yang sudah lunas/dibatalkan tidak bisa diubah (G11), dijaga juga oleh trigger database.
 * - Waktu yang disimpan = actor.at (online: jam server; tablet: jam tablet terkoreksi).
 */
import { and, desc, eq, inArray, max, sql } from 'drizzle-orm';
import { cancelReasonLabel, formatRupiah, paymentMethodLabel, paymentSummary, percentToBasisPoints, type Station, type StockWarning } from '@pos/shared';
import type { Tx } from '../db/client';
import {
  billDiscounts,
  bookingEvents,
  diningTables,
  floors,
  itemCancellations,
  menuCategories,
  menuItems,
  menuPriceHistory,
  orderBatches,
  orderItemChecks,
  orderItems,
  payments,
  receiptPrints,
  tableSessionMoves,
  tableSessions,
} from '../db/schema';
import { AppError, badRequest, conflict, forbidden, notFound } from './errors';
import { newId } from './ids';
import { writeAudit } from './audit';
import { readSettings } from './settings';
import { actorCan, type Actor } from './actor';
import { deductForOrderItems, loadApprovedRecipes } from './inventory';
import { lockSession, nextBillNo, outletTimezone, refreshTotals, requireOpen, sessionTotals, trySettle, type SessionRow } from './pos';

/** Hasil satu aksi: apakah data baru dibuat (bukan kiriman ulang) dan catatan untuk Owner. */
export interface OpResult {
  created: boolean;
  sessionId: string;
  warnings: string[];
  /** Peringatan stok bahan setelah pesanan dikirim (Fase 3). Tidak memblokir pesanan. */
  stockWarnings?: StockWarning[];
}

/** Pemeriksaan yang boleh dilewati Owner saat menyelesaikan konflik ("Terapkan apa adanya"). */
export interface OpOptions {
  force?: boolean;
}

/** Konflik yang bisa diterapkan paksa oleh Owner (data di tablet memang sudah terjadi). */
export class SoftConflict extends AppError {
  constructor(code: string, message: string) {
    super(409, code, message);
  }
}

export async function lockItem(tx: Tx, itemId: string, outletId: string) {
  const [ref] = await tx
    .select({ sessionId: orderItems.sessionId })
    .from(orderItems)
    .where(and(eq(orderItems.id, itemId), eq(orderItems.outletId, outletId)));
  if (!ref) throw notFound('Item pesanan tidak ditemukan.');
  const session = await lockSession(tx, ref.sessionId, outletId);
  const [item] = await tx.select().from(orderItems).where(eq(orderItems.id, itemId)).for('update');
  return { session, item: item! };
}

async function lockPayment(tx: Tx, paymentId: string, outletId: string) {
  const [ref] = await tx
    .select({ sessionId: payments.sessionId })
    .from(payments)
    .where(and(eq(payments.id, paymentId), eq(payments.outletId, outletId)));
  if (!ref) throw notFound('Pembayaran tidak ditemukan.');
  const session = await lockSession(tx, ref.sessionId, outletId);
  const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update');
  return { session, payment: payment! };
}

async function lockActiveTable(tx: Tx, tableId: string, outletId: string) {
  const [t] = await tx
    .select({ id: diningTables.id, code: diningTables.code, isActive: diningTables.isActive, floorActive: floors.isActive })
    .from(diningTables)
    .innerJoin(floors, eq(floors.id, diningTables.floorId))
    .where(and(eq(diningTables.id, tableId), eq(diningTables.outletId, outletId)))
    .for('update', { of: diningTables });
  if (!t || !t.isActive || !t.floorActive) throw badRequest('VALIDATION_ERROR', 'Meja tidak ditemukan atau nonaktif.', { tableId: 'Meja tidak ditemukan.' });
  return t;
}

async function tableOccupied(tx: Tx, tableId: string): Promise<SessionRow | undefined> {
  const [s] = await tx.select().from(tableSessions).where(and(eq(tableSessions.tableId, tableId), eq(tableSessions.status, 'OPEN')));
  return s;
}

/** Pastikan item/diskon/pembayaran yang dirujuk event memang milik tagihan yang disebut event. */
function sameSession(expected: string | undefined, actual: string): void {
  if (expected && expected !== actual) throw conflict('ID_CONFLICT', 'Data yang dirujuk bukan milik tagihan ini.');
}

const fmtRp = (n: number) => `Rp${formatRupiah(n)}`;

// ---------------- Sesi / tagihan ----------------

export interface OpenSessionInput {
  id: string;
  kind: 'DINE_IN' | 'TAKEAWAY';
  tableId: string | null;
  customerName: string | null;
  guestCount: number | null;
  /** Nomor dari tablet (event). Kosong = server memberi nomor (online). */
  billNo?: string | null;
  /** Pajak yang dipakai tablet (event). Kosong = pengaturan server sekarang. */
  tax?: { enabled: boolean; name: string; basisPoints: number; base: 'AFTER_DISCOUNT' | 'BEFORE_DISCOUNT' } | null;
}

export async function openSession(tx: Tx, a: Actor, input: OpenSessionInput, opts: OpOptions = {}): Promise<OpResult> {
  const outletId = a.outletId;
  const [existing] = await tx.select({ id: tableSessions.id, outletId: tableSessions.outletId }).from(tableSessions).where(eq(tableSessions.id, input.id));
  if (existing) {
    if (existing.outletId !== outletId) throw conflict('ID_CONFLICT', 'ID tagihan bentrok. Muat ulang halaman.');
    return { created: false, sessionId: existing.id, warnings: [] };
  }
  const warnings: string[] = [];
  let tableCode: string | null = null;
  if (input.tableId) {
    const t = await lockActiveTable(tx, input.tableId, outletId);
    tableCode = t.code;
    const open = await tableOccupied(tx, t.id);
    if (open) throw conflict('TABLE_OCCUPIED', `Meja ${t.code} sudah terisi (tagihan ${open.billNo}). Pesanan tambahan masuk ke tagihan itu.`);
  }
  const settings = await readSettings(tx, outletId);
  const serverTax = { enabled: settings.tax.enabled, name: settings.tax.name, basisPoints: Math.round(settings.tax.ratePercent * 100), base: settings.tax.base };
  const tax = input.tax ?? serverTax;
  if (input.tax && (tax.enabled !== serverTax.enabled || (tax.enabled && (tax.basisPoints !== serverTax.basisPoints || tax.base !== serverTax.base)))) {
    warnings.push(`Pajak di tablet berbeda dengan pengaturan sekarang (tablet: ${tax.enabled ? `${tax.basisPoints / 100}%` : 'tidak aktif'}). Tagihan memakai pajak dari tablet.`);
  }
  let billNo = input.billNo ?? null;
  if (billNo) {
    const [taken] = await tx.select({ id: tableSessions.id }).from(tableSessions).where(and(eq(tableSessions.outletId, outletId), eq(tableSessions.billNo, billNo)));
    if (taken) {
      if (!opts.force) throw new SoftConflict('BILL_NO_TAKEN', `Nomor tagihan ${billNo} sudah dipakai tagihan lain.`);
      const old = billNo;
      billNo = await nextBillNo(tx, outletId, await outletTimezone(tx, outletId));
      warnings.push(`Nomor tagihan ${old} sudah dipakai; diganti ${billNo}.`);
    }
  } else {
    billNo = await nextBillNo(tx, outletId, await outletTimezone(tx, outletId));
  }
  const row = {
    id: input.id,
    outletId,
    billNo,
    kind: input.kind,
    tableId: input.tableId,
    customerName: input.customerName,
    guestCount: input.guestCount,
    openedBy: a.userId,
    openedAt: a.at,
    taxEnabled: tax.enabled,
    taxName: tax.name,
    taxBasisPoints: tax.basisPoints,
    taxBase: tax.base,
    deviceId: a.deviceId,
  };
  await tx.insert(tableSessions).values(row);
  // Meja dipakai tamu baru → tanda "perlu dibersihkan" dari tamu sebelumnya tidak berlaku lagi.
  if (input.tableId) await tx.update(diningTables).set({ needsCleaning: false }).where(eq(diningTables.id, input.tableId));
  await writeAudit(tx, a, {
    action: 'pos.session.opened',
    entityType: 'table_session',
    entityId: input.id,
    after: { billNo, kind: input.kind, table: tableCode, customerName: input.customerName, guestCount: input.guestCount, tax: { enabled: row.taxEnabled, basisPoints: row.taxBasisPoints, base: row.taxBase } },
  });
  return { created: true, sessionId: input.id, warnings };
}

export async function updateSession(tx: Tx, a: Actor, sessionId: string, patch: { customerName?: string | null; guestCount?: number | null }): Promise<OpResult> {
  const s = await lockSession(tx, sessionId, a.outletId);
  requireOpen(s);
  const set: Partial<SessionRow> = {};
  if (patch.customerName !== undefined) set.customerName = patch.customerName;
  if (patch.guestCount !== undefined) set.guestCount = patch.guestCount;
  await tx.update(tableSessions).set({ ...set, updatedAt: new Date() }).where(eq(tableSessions.id, s.id));
  await writeAudit(tx, a, {
    action: 'pos.session.updated',
    entityType: 'table_session',
    entityId: s.id,
    before: { customerName: s.customerName, guestCount: s.guestCount },
    after: set,
  });
  return { created: false, sessionId: s.id, warnings: [] };
}

export interface BatchLineInput {
  /** ID item dari tablet (event). Kosong = dibuat server. */
  id?: string;
  menuItemId: string;
  qty: number;
  note: string | null;
  /** Snapshot dari tablet (event): nama, harga, dan stasiun yang dilihat kasir. */
  snapshot?: { name: string; unitPrice: number; station: Station };
}

/** Kirim pesanan (Pesanan 1, 2, …). Pesanan tambahan masuk ke tagihan yang sama (§4.1). */
export async function sendBatch(tx: Tx, a: Actor, sessionId: string, input: { id: string; items: BatchLineInput[] }, opts: OpOptions = {}): Promise<OpResult> {
  const outletId = a.outletId;
  const s = await lockSession(tx, sessionId, outletId);
  const [dup] = await tx.select({ sessionId: orderBatches.sessionId }).from(orderBatches).where(eq(orderBatches.id, input.id));
  if (dup) {
    if (dup.sessionId !== s.id) throw conflict('ID_CONFLICT', 'ID pesanan bentrok. Muat ulang halaman.');
    return { created: false, sessionId: s.id, warnings: [] }; // kiriman ulang
  }
  requireOpen(s);

  const warnings: string[] = [];
  const ids = [...new Set(input.items.map((i) => i.menuItemId))];
  const menu = await tx
    .select({ id: menuItems.id, name: menuItems.name, price: menuItems.price, station: menuItems.station, isActive: menuItems.isActive, catActive: menuCategories.isActive })
    .from(menuItems)
    .innerJoin(menuCategories, eq(menuCategories.id, menuItems.categoryId))
    .where(and(eq(menuItems.outletId, outletId), inArray(menuItems.id, ids)));
  const byId = new Map(menu.map((m) => [m.id, m]));
  for (const [idx, it] of input.items.entries()) {
    const m = byId.get(it.menuItemId);
    if (!m) throw badRequest('MENU_UNAVAILABLE', 'Menu tidak dikenal. Muat ulang daftar menu.', { [`items.${idx}`]: 'Tidak tersedia.' });
    if (!m.isActive || !m.catActive) {
      // Online: tolak. Tablet offline: pesanan sudah terjadi dengan menu lama → terima, beri catatan.
      if (!it.snapshot) throw badRequest('MENU_UNAVAILABLE', `Menu "${m.name}" sudah tidak tersedia. Muat ulang daftar menu.`, { [`items.${idx}`]: 'Tidak tersedia.' });
      warnings.push(`Menu "${m.name}" sudah dinonaktifkan saat pesanan dari tablet diterima.`);
    }
    if (it.snapshot && it.snapshot.unitPrice !== m.price) {
      const [known] = await tx
        .select({ id: menuPriceHistory.id })
        .from(menuPriceHistory)
        .where(and(eq(menuPriceHistory.menuItemId, m.id), eq(menuPriceHistory.price, it.snapshot.unitPrice)))
        .orderBy(desc(menuPriceHistory.effectiveFrom))
        .limit(1);
      if (!known && !opts.force) {
        throw new SoftConflict('PRICE_INVALID', `Harga "${it.snapshot.name}" dari tablet ${fmtRp(it.snapshot.unitPrice)} tidak pernah tercatat sebagai harga menu (sekarang ${fmtRp(m.price)}).`);
      }
      warnings.push(`Harga "${it.snapshot.name}" di tablet ${fmtRp(it.snapshot.unitPrice)}, harga menu sekarang ${fmtRp(m.price)}. Tagihan memakai harga tablet.`);
    }
  }

  const [{ last }] = (await tx.select({ last: max(orderBatches.batchNo) }).from(orderBatches).where(eq(orderBatches.sessionId, s.id))) as [{ last: number | null }];
  const batchNo = (last ?? 0) + 1;
  await tx.insert(orderBatches).values({ id: input.id, sessionId: s.id, batchNo, sentBy: a.userId, sentAt: a.at });
  // Stok bahan dipotong saat pesanan dikirim, memakai resep yang disetujui Owner (Blueprint §7.3).
  const recipes = await loadApprovedRecipes(tx, outletId, ids);
  const rows = input.items.map((it, i) => {
    const m = byId.get(it.menuItemId)!;
    return {
      recipeVersionId: recipes.get(m.id)?.versionId ?? null,
      id: it.id ?? newId(),
      outletId,
      sessionId: s.id,
      batchId: input.id,
      lineNo: i + 1,
      menuItemId: m.id,
      nameSnapshot: it.snapshot?.name ?? m.name,
      unitPriceSnapshot: it.snapshot?.unitPrice ?? m.price,
      qty: it.qty,
      station: it.snapshot?.station ?? m.station,
      note: it.note,
      createdAt: a.at,
    };
  });
  await tx.insert(orderItems).values(rows);
  const stockWarnings = await deductForOrderItems(tx, { userId: a.userId, outletId, at: a.at }, rows, recipes);
  const totals = await refreshTotals(tx, s);
  await writeAudit(tx, a, {
    action: 'pos.order.sent',
    entityType: 'table_session',
    entityId: s.id,
    after: {
      billNo: s.billNo,
      batchNo,
      items: rows.map((r) => ({ name: r.nameSnapshot, qty: r.qty, unitPrice: r.unitPriceSnapshot, station: r.station, note: r.note })),
      total: totals.total,
    },
  });
  return { created: true, sessionId: s.id, warnings, stockWarnings };
}

/** Pindah meja: sesi, tagihan, dan riwayat ikut pindah (§4.1). */
export async function moveSession(tx: Tx, a: Actor, sessionId: string, input: { toTableId: string; moveId?: string }): Promise<OpResult> {
  const s = await lockSession(tx, sessionId, a.outletId);
  if (input.moveId) {
    const [dup] = await tx.select({ id: tableSessionMoves.id }).from(tableSessionMoves).where(eq(tableSessionMoves.id, input.moveId));
    if (dup) return { created: false, sessionId: s.id, warnings: [] };
  }
  requireOpen(s);
  if (s.kind !== 'DINE_IN' || !s.tableId) throw badRequest('NOT_DINE_IN', 'Takeaway tidak memakai meja.');
  if (s.tableId === input.toTableId) throw badRequest('SAME_TABLE', 'Pilih meja yang berbeda.', { toTableId: 'Meja sama.' });
  const to = await lockActiveTable(tx, input.toTableId, a.outletId);
  const open = await tableOccupied(tx, to.id);
  if (open) throw conflict('TABLE_OCCUPIED', `Meja ${to.code} sedang terisi.`);
  const [from] = await tx.select({ code: diningTables.code }).from(diningTables).where(eq(diningTables.id, s.tableId));
  await tx.update(tableSessions).set({ tableId: to.id, updatedAt: new Date() }).where(eq(tableSessions.id, s.id));
  await tx.update(diningTables).set({ needsCleaning: false }).where(eq(diningTables.id, to.id));
  await tx.insert(tableSessionMoves).values({ id: input.moveId ?? newId(), sessionId: s.id, fromTableId: s.tableId, toTableId: to.id, movedBy: a.userId, movedAt: a.at });
  await writeAudit(tx, a, {
    action: 'pos.session.moved',
    entityType: 'table_session',
    entityId: s.id,
    before: { table: from?.code ?? null },
    after: { billNo: s.billNo, table: to.code },
  });
  return { created: true, sessionId: s.id, warnings: [] };
}

/** Tutup sesi tanpa transaksi: hanya bila tidak ada item aktif dan tidak ada pembayaran. */
export async function cancelSession(tx: Tx, a: Actor, sessionId: string, reason: string): Promise<OpResult> {
  const s = await lockSession(tx, sessionId, a.outletId);
  requireOpen(s);
  const t = await sessionTotals(tx, s);
  if (t.lines.some((l) => l.activeQty > 0)) throw conflict('HAS_ACTIVE_ITEMS', 'Masih ada item aktif. Batalkan item satu per satu dengan alasan, atau selesaikan pembayaran.');
  const pays = await tx.select({ status: payments.status }).from(payments).where(eq(payments.sessionId, s.id));
  if (pays.some((p) => p.status !== 'CANCELLED')) throw conflict('HAS_PAYMENTS', 'Masih ada pembayaran tercatat. Batalkan pembayarannya dulu.');
  await tx
    .update(tableSessions)
    .set({ status: 'CANCELLED', cancelReason: reason, closedAt: a.at, closedBy: a.userId, updatedAt: new Date() })
    .where(eq(tableSessions.id, s.id));
  await writeAudit(tx, a, { action: 'pos.session.cancelled', entityType: 'table_session', entityId: s.id, reason, after: { billNo: s.billNo, cancelledValue: t.cancelledValue } });
  return { created: true, sessionId: s.id, warnings: [] };
}

/** Untuk tagihan Rp0 (mis. diskon 100%): tutup tanpa pembayaran. */
export async function settleZero(tx: Tx, a: Actor, sessionId: string): Promise<OpResult> {
  const s = await lockSession(tx, sessionId, a.outletId);
  requireOpen(s);
  const t = await refreshTotals(tx, s);
  if (t.total !== 0) throw conflict('NOT_ZERO', `Tagihan masih ${fmtRp(t.total)}. Catat pembayarannya.`);
  const settled = await trySettle(tx, a, s, { allowZero: true });
  if (!settled) throw conflict('NOTHING_TO_SETTLE', 'Tidak ada item aktif. Gunakan "Tutup tanpa transaksi".');
  return { created: true, sessionId: s.id, warnings: [] };
}

// ---------------- Item: centang antrean & pembatalan ----------------

/** Centang/uncheck antrean. Boleh juga setelah lunas (status dapur/bar, bukan uang). */
export async function checkItem(tx: Tx, a: Actor, itemId: string, checked: boolean, expectedSessionId?: string): Promise<OpResult> {
  const [ref] = await tx
    .select({ sessionId: orderItems.sessionId })
    .from(orderItems)
    .where(and(eq(orderItems.id, itemId), eq(orderItems.outletId, a.outletId)));
  if (!ref) throw notFound('Item pesanan tidak ditemukan.');
  sameSession(expectedSessionId, ref.sessionId);
  const [s] = await tx.select({ status: tableSessions.status, billNo: tableSessions.billNo }).from(tableSessions).where(eq(tableSessions.id, ref.sessionId));
  if (s!.status === 'CANCELLED') throw conflict('SESSION_CLOSED', 'Tagihan ini sudah dibatalkan.');
  const [item] = await tx.select().from(orderItems).where(eq(orderItems.id, itemId)).for('update');
  if (item!.cancelledQty >= item!.qty) throw conflict('ITEM_CANCELLED', 'Item ini sudah dibatalkan.');
  if (item!.isDone === checked) return { created: false, sessionId: ref.sessionId, warnings: [] };
  await tx
    .update(orderItems)
    .set(checked ? { isDone: true, doneAt: a.at, doneBy: a.userId } : { isDone: false, doneAt: null, doneBy: null })
    .where(eq(orderItems.id, item!.id));
  await tx.insert(orderItemChecks).values({ id: a.eventId ?? newId(), orderItemId: item!.id, checked, actorUserId: a.userId, at: a.at });
  await writeAudit(tx, a, {
    action: checked ? 'pos.queue.checked' : 'pos.queue.unchecked',
    entityType: 'order_item',
    entityId: item!.id,
    after: { billNo: s!.billNo, item: item!.nameSnapshot, qty: item!.qty },
  });
  return { created: true, sessionId: ref.sessionId, warnings: [] };
}

/** Batalkan item tanpa approval (§4.3). Item tidak dihapus; jumlah batal tercatat beserta alasan. */
export async function cancelItem(
  tx: Tx,
  a: Actor,
  itemId: string,
  input: { id?: string; qty: number; reasonCode: string; note: string | null },
  expectedSessionId?: string,
): Promise<OpResult & { warning: string | null }> {
  if (input.id) {
    const [dup] = await tx.select({ sessionId: itemCancellations.sessionId }).from(itemCancellations).where(eq(itemCancellations.id, input.id));
    if (dup) return { created: false, sessionId: dup.sessionId, warnings: [], warning: null };
  }
  const { session, item } = await lockItem(tx, itemId, a.outletId);
  sameSession(expectedSessionId, session.id);
  requireOpen(session);
  const remaining = item.qty - item.cancelledQty;
  if (remaining <= 0) throw conflict('ITEM_CANCELLED', 'Item ini sudah dibatalkan semua.');
  if (input.qty > remaining) throw badRequest('VALIDATION_ERROR', `Maksimal ${remaining}.`, { qty: `Maksimal ${remaining}.` });
  const value = input.qty * item.unitPriceSnapshot;
  await tx.insert(itemCancellations).values({
    id: input.id ?? newId(),
    orderItemId: item.id,
    sessionId: session.id,
    qty: input.qty,
    reasonCode: input.reasonCode,
    note: input.note,
    wasDone: item.isDone,
    valueSnapshot: value,
    cancelledBy: a.userId,
    at: a.at,
  });
  await tx.update(orderItems).set({ cancelledQty: item.cancelledQty + input.qty }).where(eq(orderItems.id, item.id));
  const totals = await refreshTotals(tx, session);
  await writeAudit(tx, a, {
    action: 'pos.item.cancelled',
    entityType: 'order_item',
    entityId: item.id,
    reason: `${cancelReasonLabel(input.reasonCode)}${input.note ? `: ${input.note}` : ''}`,
    after: { billNo: session.billNo, item: item.nameSnapshot, qty: input.qty, value, wasDone: item.isDone, newTotal: totals.total },
  });
  const warning = item.isDone ? 'Item ini sudah ditandai selesai. Pembatalan dicatat di laporan pengecualian Owner.' : null;
  return { created: true, sessionId: session.id, warnings: [], warning };
}

// ---------------- Diskon ----------------

export async function addDiscount(
  tx: Tx,
  a: Actor,
  sessionId: string,
  input: { id?: string; orderItemId: string | null; kind: 'PERCENT' | 'AMOUNT'; value: number; reason: string },
): Promise<OpResult> {
  const s = await lockSession(tx, sessionId, a.outletId);
  if (input.id) {
    const [dup] = await tx.select({ sessionId: billDiscounts.sessionId }).from(billDiscounts).where(eq(billDiscounts.id, input.id));
    if (dup) {
      sameSession(s.id, dup.sessionId);
      return { created: false, sessionId: s.id, warnings: [] };
    }
  }
  requireOpen(s);
  let itemName: string | null = null;
  if (input.orderItemId) {
    const [it] = await tx.select().from(orderItems).where(and(eq(orderItems.id, input.orderItemId), eq(orderItems.sessionId, s.id)));
    if (!it) throw badRequest('VALIDATION_ERROR', 'Item tidak ada di tagihan ini.', { orderItemId: 'Item tidak ditemukan.' });
    if (it.cancelledQty >= it.qty) throw conflict('ITEM_CANCELLED', 'Item ini sudah dibatalkan.');
    itemName = it.nameSnapshot;
  }
  const [existing] = await tx
    .select({ id: billDiscounts.id })
    .from(billDiscounts)
    .where(
      and(
        eq(billDiscounts.sessionId, s.id),
        eq(billDiscounts.status, 'ACTIVE'),
        input.orderItemId ? eq(billDiscounts.orderItemId, input.orderItemId) : sql`${billDiscounts.orderItemId} is null`,
      ),
    );
  if (existing) throw conflict('DISCOUNT_EXISTS', 'Sudah ada diskon untuk tagihan/item ini. Hapus dulu bila ingin mengganti.');
  const value = input.kind === 'PERCENT' ? percentToBasisPoints(input.value) : input.value;
  const id = input.id ?? newId();
  await tx.insert(billDiscounts).values({
    id,
    sessionId: s.id,
    orderItemId: input.orderItemId,
    kind: input.kind,
    value,
    reason: input.reason,
    createdBy: a.userId,
    createdAt: a.at,
  });
  const before = s.total;
  const totals = await refreshTotals(tx, s);
  const amount = totals.discounts.find((d) => d.id === id)?.amount ?? 0;
  await writeAudit(tx, a, {
    action: 'pos.discount.added',
    entityType: 'table_session',
    entityId: s.id,
    reason: input.reason,
    after: { billNo: s.billNo, target: itemName ?? 'Seluruh tagihan', kind: input.kind, value: input.value, amount, totalBefore: before, totalAfter: totals.total },
  });
  return { created: true, sessionId: s.id, warnings: [] };
}

export async function removeDiscount(tx: Tx, a: Actor, discountId: string, reason: string, expectedSessionId?: string): Promise<OpResult> {
  const [ref] = await tx.select({ sessionId: billDiscounts.sessionId }).from(billDiscounts).where(eq(billDiscounts.id, discountId));
  if (!ref) throw notFound('Diskon tidak ditemukan.');
  sameSession(expectedSessionId, ref.sessionId);
  const s = await lockSession(tx, ref.sessionId, a.outletId);
  requireOpen(s);
  const [d] = await tx.select().from(billDiscounts).where(eq(billDiscounts.id, discountId)).for('update');
  if (d!.status !== 'ACTIVE') throw conflict('ALREADY_REMOVED', 'Diskon ini sudah dihapus.');
  await tx.update(billDiscounts).set({ status: 'REMOVED', removedAt: a.at, removedBy: a.userId, removeReason: reason }).where(eq(billDiscounts.id, d!.id));
  const totals = await refreshTotals(tx, s);
  await writeAudit(tx, a, { action: 'pos.discount.removed', entityType: 'table_session', entityId: s.id, reason, after: { billNo: s.billNo, discountId: d!.id, totalAfter: totals.total } });
  return { created: true, sessionId: s.id, warnings: [] };
}

// ---------------- Pembayaran ----------------

export interface PaymentInput {
  id: string;
  method: 'CASH' | 'QRIS';
  amount: number;
  cashReceived: number | null;
  reference: string | null;
  expectedTotal: number;
}

/**
 * Catat satu porsi pembayaran (split = beberapa kali panggil).
 * Tunai langsung terverifikasi; QRIS menunggu verifikasi manual kasir (G4).
 * Sesi otomatis LUNAS saat pembayaran terverifikasi = total.
 */
export async function addPayment(tx: Tx, a: Actor, sessionId: string, input: PaymentInput, opts: OpOptions = {}): Promise<OpResult> {
  const s = await lockSession(tx, sessionId, a.outletId);
  const [dup] = await tx.select({ sessionId: payments.sessionId }).from(payments).where(eq(payments.id, input.id));
  if (dup) {
    if (dup.sessionId !== s.id) throw conflict('ID_CONFLICT', 'ID pembayaran bentrok. Muat ulang halaman.');
    return { created: false, sessionId: s.id, warnings: [] }; // kiriman ulang
  }
  requireOpen(s);
  const warnings: string[] = [];
  const t = await refreshTotals(tx, s);
  if (t.total !== input.expectedTotal) {
    const msg = `Total tagihan berubah menjadi ${fmtRp(t.total)} (mungkin ada perubahan dari perangkat lain). Periksa lagi sebelum menerima uang.`;
    if (!a.eventId) throw conflict('TOTAL_CHANGED', msg);
    if (!opts.force) throw new SoftConflict('TOTAL_CHANGED', `Total di tablet ${fmtRp(input.expectedTotal)}, di server ${fmtRp(t.total)}. ${msg}`);
    warnings.push(`Total di tablet ${fmtRp(input.expectedTotal)}, di server ${fmtRp(t.total)}. Pembayaran tetap dicatat.`);
  }
  if (t.lines.every((l) => l.activeQty === 0)) throw conflict('EMPTY_BILL', 'Tagihan belum berisi item aktif.');
  const pays = await tx.select().from(payments).where(eq(payments.sessionId, s.id));
  const sum = paymentSummary(t.total, pays);
  if (input.amount > sum.remaining) {
    const msg = sum.remaining === 0 ? 'Tagihan sudah tertutup oleh pembayaran yang ada.' : `Melebihi sisa tagihan ${fmtRp(sum.remaining)}.`;
    throw badRequest('VALIDATION_ERROR', msg, { amount: msg });
  }
  const isCash = input.method === 'CASH';
  const row = {
    id: input.id,
    outletId: a.outletId,
    sessionId: s.id,
    method: input.method,
    amount: input.amount,
    cashReceived: isCash ? input.cashReceived! : null,
    changeGiven: isCash ? input.cashReceived! - input.amount : null,
    status: isCash ? ('VERIFIED' as const) : ('PENDING_VERIFICATION' as const),
    reference: isCash ? null : input.reference,
    recordedBy: a.userId,
    createdAt: a.at,
    verifiedBy: isCash ? a.userId : null,
    verifiedAt: isCash ? a.at : null,
  };
  await tx.insert(payments).values(row);
  await writeAudit(tx, a, {
    action: 'pos.payment.recorded',
    entityType: 'payment',
    entityId: input.id,
    after: { billNo: s.billNo, method: input.method, amount: input.amount, cashReceived: row.cashReceived, change: row.changeGiven, status: row.status },
  });
  await trySettle(tx, a, s);
  return { created: true, sessionId: s.id, warnings };
}

/** Kasir menandai QRIS sudah masuk setelah mengecek aplikasi merchant (G4, C5). */
export async function verifyPayment(tx: Tx, a: Actor, paymentId: string, reference: string | null, expectedSessionId?: string): Promise<OpResult> {
  const { session, payment } = await lockPayment(tx, paymentId, a.outletId);
  sameSession(expectedSessionId, session.id);
  requireOpen(session);
  if (payment.status !== 'PENDING_VERIFICATION') throw conflict('NOT_PENDING', 'Pembayaran ini tidak sedang menunggu verifikasi.');
  await tx
    .update(payments)
    .set({ status: 'VERIFIED', verifiedAt: a.at, verifiedBy: a.userId, reference: reference ?? payment.reference })
    .where(eq(payments.id, payment.id));
  await writeAudit(tx, a, {
    action: 'pos.payment.verified',
    entityType: 'payment',
    entityId: payment.id,
    after: { billNo: session.billNo, method: payment.method, amount: payment.amount, reference: reference ?? payment.reference },
  });
  await trySettle(tx, a, session);
  return { created: true, sessionId: session.id, warnings: [] };
}

/** Batalkan pembayaran yang salah catat / QRIS yang tidak masuk. Hanya selama tagihan belum lunas. */
export async function cancelPayment(tx: Tx, a: Actor, paymentId: string, reason: string, expectedSessionId?: string): Promise<OpResult> {
  const { session, payment } = await lockPayment(tx, paymentId, a.outletId);
  sameSession(expectedSessionId, session.id);
  requireOpen(session);
  if (payment.status === 'CANCELLED') throw conflict('ALREADY_CANCELLED', 'Pembayaran ini sudah dibatalkan.');
  await tx.update(payments).set({ status: 'CANCELLED', cancelledAt: a.at, cancelledBy: a.userId, cancelReason: reason }).where(eq(payments.id, payment.id));
  if (payment.bookingId) {
    // DP booking yang dipakai di tagihan kembali menjadi sisa DP (Fase 5).
    await tx.insert(bookingEvents).values({ id: newId(), bookingId: payment.bookingId, kind: 'DEPOSIT_UNAPPLIED', note: `${fmtRp(payment.amount)} dari tagihan ${session.billNo} · ${reason}`, by: a.userId, at: a.at });
  }
  await writeAudit(tx, a, {
    action: 'pos.payment.cancelled',
    entityType: 'payment',
    entityId: payment.id,
    reason,
    after: { billNo: session.billNo, method: paymentMethodLabel(payment.method), amount: payment.amount, previousStatus: payment.status },
  });
  return { created: true, sessionId: session.id, warnings: [] };
}

// ---------------- Cetak & meja ----------------

/** Catat cetak tagihan/struk (hanya saat kasir menekan tombol, §4.4). Cetak ulang ditandai. */
export async function recordPrint(tx: Tx, a: Actor, sessionId: string, input: { id?: string; kind: 'BILL' | 'RECEIPT' }): Promise<OpResult & { isReprint: boolean }> {
  const s = await lockSession(tx, sessionId, a.outletId);
  if (input.id) {
    const [dup] = await tx.select({ isReprint: receiptPrints.isReprint }).from(receiptPrints).where(eq(receiptPrints.id, input.id));
    if (dup) return { created: false, sessionId: s.id, warnings: [], isReprint: dup.isReprint };
  }
  if (input.kind === 'BILL' && s.status !== 'OPEN') throw conflict('SESSION_CLOSED', 'Tagihan sementara hanya untuk transaksi yang belum lunas.');
  if (input.kind === 'RECEIPT' && s.status !== 'PAID') throw conflict('NOT_PAID', 'Struk lunas hanya untuk transaksi yang sudah lunas.');
  if (input.kind === 'RECEIPT' && !actorCan(a, ['pos.payment.take', 'pos.history.view'])) throw forbidden('Anda tidak punya izin mencetak struk.');
  const [prev] = await tx
    .select({ id: receiptPrints.id })
    .from(receiptPrints)
    .where(and(eq(receiptPrints.sessionId, s.id), eq(receiptPrints.kind, input.kind)))
    .limit(1);
  const isReprint = !!prev;
  await tx.insert(receiptPrints).values({ id: input.id ?? newId(), sessionId: s.id, kind: input.kind, isReprint, printedBy: a.userId, printedAt: a.at });
  await writeAudit(tx, a, {
    action: isReprint ? 'pos.receipt.reprinted' : 'pos.receipt.printed',
    entityType: 'table_session',
    entityId: s.id,
    after: { billNo: s.billNo, kind: input.kind },
  });
  return { created: true, sessionId: s.id, warnings: [], isReprint };
}

export async function setTableCleaning(tx: Tx, a: Actor, tableId: string, needsCleaning: boolean): Promise<void> {
  const [t] = await tx
    .select()
    .from(diningTables)
    .where(and(eq(diningTables.id, tableId), eq(diningTables.outletId, a.outletId)))
    .for('update');
  if (!t) throw notFound('Meja tidak ditemukan.');
  if (t.needsCleaning === needsCleaning) return;
  await tx.update(diningTables).set({ needsCleaning, updatedAt: new Date() }).where(eq(diningTables.id, t.id));
  await writeAudit(tx, a, {
    action: needsCleaning ? 'pos.table.needs_cleaning' : 'pos.table.cleaned',
    entityType: 'dining_table',
    entityId: t.id,
    after: { code: t.code },
  });
}
