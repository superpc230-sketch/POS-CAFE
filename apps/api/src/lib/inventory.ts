/**
 * Logika inti inventaris (Fase 3). Semua perubahan jumlah stok lewat `applyMovements`:
 * - baris stock_items dikunci (urut id, mencegah deadlock) selama transaksi,
 * - nilai dihitung dengan modal rata-rata bergerak (keputusan Owner G13, @pos/shared),
 * - setiap perubahan dicatat di buku stok (stock_movements, hanya-tambah),
 * - mutasi yang sama (ref_type, ref_id, item, jenis) tidak pernah tercatat dua kali.
 * Stok boleh minus: penjualan tidak diblokir (Blueprint §7.3), hanya diberi peringatan.
 */
import type { FastifyRequest } from 'fastify';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  compareQty,
  toBaseQty,
  trimDecimal,
  valueCostAdjustment,
  valueQtyChange,
  valueReceipt,
  type StockItemRow,
  type StockMovementKind,
  type StockValuation,
  type StockWarning,
  type ValuationStep,
} from '@pos/shared';
import type { DbOrTx, Tx } from '../db/client';
import { recipeLines, recipeVersions, shoppingListItems, stockItems, stockItemUnits, stockMovements, users } from '../db/schema';
import { badRequest, forbidden, notFound } from './errors';
import { newId } from './ids';

export type StockItemRecord = typeof stockItems.$inferSelect;
export type StockUnitRecord = typeof stockItemUnits.$inferSelect;

export interface StockWho {
  userId: string | null;
  outletId: string;
  at: Date;
}

export const whoFromRequest = (req: FastifyRequest): StockWho => ({ userId: req.auth!.userId, outletId: req.auth!.outletId, at: new Date() });

// ---------------------------------------------------------------------------------------------
// Hak lihat biaya
// ---------------------------------------------------------------------------------------------

/** Harga beli, modal rata-rata, nilai stok, HPP: hanya Owner/izin `inventory.cost.view`. */
export function canSeeCost(req: FastifyRequest): boolean {
  const a = req.auth!;
  return a.isOwner || a.permissions.has('inventory.cost.view');
}
/** Nominal nota (Opsi B): Owner, izin isi nominal, atau izin lihat biaya. */
export function canSeeReceiptAmount(req: FastifyRequest): boolean {
  const a = req.auth!;
  return a.isOwner || a.permissions.has('inventory.receipt.amount.enter') || a.permissions.has('inventory.cost.view');
}
export function canEnterAmount(req: FastifyRequest): boolean {
  const a = req.auth!;
  return a.isOwner || a.permissions.has('inventory.receipt.amount.enter');
}
export function hasScope(req: FastifyRequest, scope: string): boolean {
  const a = req.auth!;
  return a.isOwner || a.approvalScopes.has(scope);
}
export function requireScope(req: FastifyRequest, scope: string, message: string): void {
  if (!hasScope(req, scope)) throw forbidden(message);
}

// ---------------------------------------------------------------------------------------------
// Item & satuan
// ---------------------------------------------------------------------------------------------

/** Kunci baris item stok (urut id) sampai transaksi selesai. */
export async function lockStockItems(tx: Tx, outletId: string, ids: readonly string[]): Promise<Map<string, StockItemRecord>> {
  const unique = [...new Set(ids)].sort();
  if (unique.length === 0) return new Map();
  const rows = await tx
    .select()
    .from(stockItems)
    .where(and(eq(stockItems.outletId, outletId), inArray(stockItems.id, unique)))
    .orderBy(asc(stockItems.id))
    .for('update');
  const map = new Map(rows.map((r) => [r.id, r]));
  if (map.size !== unique.length) throw notFound('Barang stok tidak ditemukan. Muat ulang halaman.');
  return map;
}

export async function activeUnits(db: DbOrTx, stockItemIds: readonly string[]): Promise<Map<string, StockUnitRecord[]>> {
  const out = new Map<string, StockUnitRecord[]>();
  if (stockItemIds.length === 0) return out;
  const rows = await db
    .select()
    .from(stockItemUnits)
    .where(and(inArray(stockItemUnits.stockItemId, [...new Set(stockItemIds)]), eq(stockItemUnits.isActive, true)))
    .orderBy(asc(stockItemUnits.sortOrder), asc(stockItemUnits.name));
  for (const r of rows) {
    const list = out.get(r.stockItemId) ?? [];
    list.push(r);
    out.set(r.stockItemId, list);
  }
  return out;
}

export interface ResolvedQty {
  unitId: string | null;
  unitName: string;
  factorToBase: string;
  qty: string;
  qtyBase: string;
}

/**
 * Ubah isian (satuan + jumlah) ke satuan dasar. Satuan berat variabel wajib mengisi jumlah dasar aktual
 * (mis. 1 ekor ayam = 1.150 g hari ini). `path` dipakai untuk pesan kesalahan per kolom.
 */
export function resolveQty(
  item: StockItemRecord,
  units: readonly StockUnitRecord[],
  input: { unitId: string | null; qty: number; actualBaseQty?: number | null },
  path: string,
): ResolvedQty {
  const qty = String(input.qty);
  const f = (k: string) => (path ? `${path}.${k}` : k);
  if (!input.unitId) {
    return { unitId: null, unitName: item.baseUnit, factorToBase: '1', qty, qtyBase: toBaseQty(qty, 1) };
  }
  const u = units.find((x) => x.id === input.unitId);
  if (!u) throw badRequest('UNIT_INVALID', `Satuan untuk "${item.name}" tidak dikenal. Muat ulang halaman.`, { [f('unitId')]: 'Satuan tidak dikenal.' });
  if (u.variableWeight) {
    if (!input.actualBaseQty) {
      throw badRequest('ACTUAL_QTY_REQUIRED', `Isi jumlah aktual dalam ${item.baseUnit} untuk "${item.name}".`, {
        [f('actualBaseQty')]: `Isi jumlah aktual (${item.baseUnit}).`,
      });
    }
    return { unitId: u.id, unitName: u.name, factorToBase: u.factorToBase, qty, qtyBase: toBaseQty(input.actualBaseQty, 1) };
  }
  return { unitId: u.id, unitName: u.name, factorToBase: u.factorToBase, qty, qtyBase: toBaseQty(qty, u.factorToBase) };
}

// ---------------------------------------------------------------------------------------------
// Buku stok
// ---------------------------------------------------------------------------------------------

export type MovementInput =
  | { kind: 'RECEIPT'; stockItemId: string; refType: string; refId: string; qty: string; value: string | null; reason?: string | null }
  | {
      kind: 'SALE' | 'WASTE' | 'INTERNAL_USE' | 'ADJUSTMENT' | 'OPNAME';
      stockItemId: string;
      refType: string;
      refId: string;
      /** Bertanda: minus = keluar, plus = masuk. */
      qtyDelta: string;
      reason?: string | null;
    }
  | { kind: 'COST_ADJUSTMENT'; stockItemId: string; refType: string; refId: string; delta: string; receiptQty: string; reason?: string | null };

export interface AppliedMovement {
  id: string;
  stockItemId: string;
  kind: StockMovementKind;
  created: boolean;
  qtyDelta: string;
  valueDelta: string;
  variance: string;
  unitCost: string;
}

const valuationOf = (r: StockItemRecord): StockValuation => ({ qty: r.qtyOnHand, value: r.stockValue, avg: r.avgCost });

/**
 * Terapkan mutasi stok secara berurutan. Item harus sudah/akan dikunci di sini.
 * Mutasi yang sudah pernah tercatat (kunci ref sama) dilewati dan dikembalikan dengan created=false.
 */
export async function applyMovements(
  tx: Tx,
  who: StockWho,
  inputs: readonly MovementInput[],
  locked?: Map<string, StockItemRecord>,
): Promise<{ applied: AppliedMovement[]; items: Map<string, StockItemRecord> }> {
  const items = locked ?? new Map<string, StockItemRecord>();
  const missing = inputs.map((i) => i.stockItemId).filter((id) => !items.has(id));
  if (missing.length > 0) for (const [k, v] of await lockStockItems(tx, who.outletId, missing)) items.set(k, v);

  const applied: AppliedMovement[] = [];
  if (inputs.length === 0) return { applied, items };

  // Mutasi yang sudah ada (aksi diulang): jangan dobel.
  const refIds = [...new Set(inputs.map((i) => i.refId))];
  const existing = await tx
    .select()
    .from(stockMovements)
    .where(inArray(stockMovements.refId, refIds));
  const key = (refType: string, refId: string, itemId: string, kind: string) => `${refType}|${refId}|${itemId}|${kind}`;
  const seen = new Map(existing.map((m) => [key(m.refType, m.refId, m.stockItemId, m.kind), m]));
  const createdNow = new Set<string>();

  for (const input of inputs) {
    const k = key(input.refType, input.refId, input.stockItemId, input.kind);
    if (createdNow.has(k)) continue;
    const prev = seen.get(k);
    if (prev) {
      applied.push({
        id: prev.id,
        stockItemId: prev.stockItemId,
        kind: prev.kind,
        created: false,
        qtyDelta: prev.qtyDelta,
        valueDelta: prev.valueDelta,
        variance: prev.variance,
        unitCost: prev.unitCost,
      });
      continue;
    }
    const item = items.get(input.stockItemId)!;
    const state = valuationOf(item);
    let step: ValuationStep | null;
    if (input.kind === 'RECEIPT') step = valueReceipt(state, input.qty, input.value);
    else if (input.kind === 'COST_ADJUSTMENT') step = valueCostAdjustment(state, input.delta, input.receiptQty);
    else step = valueQtyChange(state, input.qtyDelta);
    if (!step) continue; // perubahan nol

    const [updated] = await tx
      .update(stockItems)
      .set({ qtyOnHand: step.next.qty, stockValue: step.next.value, avgCost: step.next.avg, updatedAt: who.at })
      .where(eq(stockItems.id, item.id))
      .returning();
    items.set(item.id, updated!);
    const id = newId();
    await tx.insert(stockMovements).values({
      id,
      outletId: who.outletId,
      stockItemId: item.id,
      kind: input.kind,
      qtyDelta: step.qtyDelta,
      qtyAfter: step.next.qty,
      valueDelta: step.valueDelta,
      valueAfter: step.next.value,
      variance: step.variance,
      unitCost: step.unitCost,
      avgAfter: step.next.avg,
      refType: input.refType,
      refId: input.refId,
      reason: input.reason ?? null,
      actorUserId: who.userId,
      at: who.at,
    });
    createdNow.add(k);
    applied.push({ id, stockItemId: item.id, kind: input.kind, created: true, qtyDelta: step.qtyDelta, valueDelta: step.valueDelta, variance: step.variance, unitCost: step.unitCost });
  }

  await addLowStockToShopping(tx, who, [...new Set(applied.filter((m) => m.created).map((m) => m.stockItemId))].map((id) => items.get(id)!));
  return { applied, items };
}

export function isLow(item: Pick<StockItemRecord, 'minStock' | 'qtyOnHand'>): boolean {
  return item.minStock !== null && compareQty(item.qtyOnHand, item.minStock) <= 0;
}

/**
 * Stok di bawah/sama dengan minimum → otomatis masuk Shopping List (Blueprint §7.5, §8).
 * Satu baris terbuka per barang (dijaga indeks unik). Jumlah beli tidak diisi otomatis (tidak dikarang).
 */
export async function addLowStockToShopping(tx: Tx, who: StockWho, list: readonly StockItemRecord[]): Promise<void> {
  for (const it of list) {
    if (it.status !== 'ACTIVE' || !isLow(it)) continue;
    await tx.execute(sql`
      insert into ${shoppingListItems} (id, outlet_id, stock_item_id, name, unit, source, status, added_at)
      values (${newId()}, ${who.outletId}, ${it.id}, ${it.name}, ${it.baseUnit}, 'AUTO_MIN_STOCK', 'OPEN', ${who.at.toISOString()}::timestamptz)
      on conflict (stock_item_id) where stock_item_id is not null and status in ('OPEN','REQUESTED') do nothing`);
  }
}

// ---------------------------------------------------------------------------------------------
// Resep & potong stok saat pesanan dikirim (Blueprint §7.3)
// ---------------------------------------------------------------------------------------------

export interface ApprovedRecipe {
  versionId: string;
  lines: Array<{ stockItemId: string; qtyBase: string }>;
}

export async function loadApprovedRecipes(db: DbOrTx, outletId: string, menuItemIds: readonly string[]): Promise<Map<string, ApprovedRecipe>> {
  const out = new Map<string, ApprovedRecipe>();
  if (menuItemIds.length === 0) return out;
  const rows = await db
    .select({ menuItemId: recipeVersions.menuItemId, versionId: recipeVersions.id, stockItemId: recipeLines.stockItemId, qtyBase: recipeLines.qtyBase })
    .from(recipeVersions)
    .innerJoin(recipeLines, eq(recipeLines.recipeVersionId, recipeVersions.id))
    .where(and(eq(recipeVersions.outletId, outletId), eq(recipeVersions.status, 'APPROVED'), inArray(recipeVersions.menuItemId, [...new Set(menuItemIds)])))
    .orderBy(asc(recipeLines.lineNo));
  for (const r of rows) {
    const rec = out.get(r.menuItemId) ?? { versionId: r.versionId, lines: [] };
    rec.lines.push({ stockItemId: r.stockItemId, qtyBase: r.qtyBase });
    out.set(r.menuItemId, rec);
  }
  return out;
}

/**
 * Potong stok untuk item pesanan yang baru dikirim, memakai resep yang sudah dicatat di item.
 * Mengembalikan peringatan stok (tidak memblokir pesanan).
 */
export async function deductForOrderItems(
  tx: Tx,
  who: StockWho,
  rows: ReadonlyArray<{ id: string; menuItemId: string; qty: number; recipeVersionId: string | null }>,
  recipes: Map<string, ApprovedRecipe>,
): Promise<StockWarning[]> {
  const inputs: MovementInput[] = [];
  for (const r of rows) {
    if (!r.recipeVersionId) continue;
    const rec = recipes.get(r.menuItemId);
    if (!rec || rec.versionId !== r.recipeVersionId) continue;
    for (const l of rec.lines) {
      inputs.push({ kind: 'SALE', stockItemId: l.stockItemId, refType: 'order_item', refId: r.id, qtyDelta: `-${toBaseQty(l.qtyBase, r.qty)}` });
    }
  }
  if (inputs.length === 0) return [];
  const { items } = await applyMovements(tx, who, inputs);
  return stockWarningsFor([...new Set(inputs.map((i) => i.stockItemId))].map((id) => items.get(id)!));
}

export function stockWarningsFor(list: readonly StockItemRecord[]): StockWarning[] {
  const out: StockWarning[] = [];
  for (const it of list) {
    const base = { stockItemId: it.id, name: it.name, qtyOnHand: trimDecimal(it.qtyOnHand), baseUnit: it.baseUnit };
    if (it.temporarilyUnavailable) out.push({ ...base, kind: 'UNAVAILABLE' });
    else if (compareQty(it.qtyOnHand, 0) < 0) out.push({ ...base, kind: 'NEGATIVE' });
    else if (isLow(it)) out.push({ ...base, kind: 'LOW' });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'id'));
}

// ---------------------------------------------------------------------------------------------
// Bentuk data untuk tampilan
// ---------------------------------------------------------------------------------------------

export async function stockItemRows(
  db: DbOrTx,
  outletId: string,
  opts: { seeCost: boolean; ids?: readonly string[] },
): Promise<StockItemRow[]> {
  const where = opts.ids
    ? and(eq(stockItems.outletId, outletId), inArray(stockItems.id, opts.ids.length ? [...opts.ids] : ['00000000-0000-0000-0000-000000000000']))
    : eq(stockItems.outletId, outletId);
  const rows = await db
    .select({ s: stockItems, createdByName: users.displayName })
    .from(stockItems)
    .leftJoin(users, eq(users.id, stockItems.createdBy))
    .where(where)
    .orderBy(asc(stockItems.category), asc(stockItems.name));
  const ids = rows.map((r) => r.s.id);
  const units = await activeUnits(db, ids);
  const usage = ids.length
    ? await db
        .select({ stockItemId: recipeLines.stockItemId, n: sql<number>`count(*)::int` })
        .from(recipeLines)
        .innerJoin(recipeVersions, eq(recipeVersions.id, recipeLines.recipeVersionId))
        .where(and(eq(recipeVersions.status, 'APPROVED'), inArray(recipeLines.stockItemId, ids)))
        .groupBy(recipeLines.stockItemId)
    : [];
  const used = new Map(usage.map((u) => [u.stockItemId, u.n]));
  return rows.map(({ s, createdByName }) => ({
    id: s.id,
    name: s.name,
    category: s.category,
    baseUnit: s.baseUnit,
    status: s.status,
    minStock: s.minStock === null ? null : trimDecimal(s.minStock),
    qtyOnHand: trimDecimal(s.qtyOnHand),
    low: s.status === 'ACTIVE' && isLow(s),
    temporarilyUnavailable: s.temporarilyUnavailable,
    unavailableNote: s.unavailableNote,
    units: (units.get(s.id) ?? []).map((u) => ({ id: u.id, name: u.name, factorToBase: trimDecimal(u.factorToBase), variableWeight: u.variableWeight })),
    createdByName,
    createdAt: s.createdAt.toISOString(),
    usedInRecipes: used.get(s.id) ?? 0,
    ...(opts.seeCost ? { avgCost: s.avgCost, stockValue: s.stockValue } : {}),
  }));
}
