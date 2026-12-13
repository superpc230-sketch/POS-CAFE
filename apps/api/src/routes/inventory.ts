/**
 * Daftar stok, setup item oleh Owner, tanda "sementara tidak tersedia", penyesuaian stok,
 * dan ringkasan untuk beranda (Blueprint §7.1, §7.2, §7.5; keputusan Owner G13–G16).
 *
 * - Semua karyawan boleh membuat item baru → status NEEDS_OWNER_SETUP (belum bisa dipakai resep).
 * - Modal rata-rata & nilai stok hanya dikirim untuk Owner/izin `inventory.cost.view`.
 */
import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  STOCK_MOVEMENT_LABEL,
  stockAdjustmentSchema,
  stockItemCreateSchema,
  stockItemSetupSchema,
  stockUnavailableSchema,
  trimDecimal,
  wasteCategoryLabel,
  type InventorySummaryResponse,
  type StockItemDetailResponse,
  type StockItemRow,
  type StockListResponse,
  type StockMovementRow,
} from '@pos/shared';
import type { Deps } from '../app';
import {
  goodsReceiptLines,
  goodsReceipts,
  menuItems,
  orderItems,
  purchaseRequests,
  recipeLines,
  recipeVersions,
  shoppingListItems,
  stockItems,
  stockItemUnits,
  stockMovements,
  stockOpnames,
  tableSessions,
  users,
  wasteReports,
} from '../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { isUniqueViolation } from '../lib/pos';
import {
  activeUnits,
  addLowStockToShopping,
  applyMovements,
  canEnterAmount,
  canSeeCost,
  hasScope,
  lockStockItems,
  resolveQty,
  stockItemRows,
  whoFromRequest,
} from '../lib/inventory';

type IdParams = { Params: { id: string } };
const OWNER = { config: { access: 'owner' as const } };

/** Siapa saja yang bekerja dengan stok boleh melihat daftar stok (tanpa biaya). */
export const INVENTORY_ANY = [
  'inventory.item.create',
  'inventory.receive',
  'inventory.waste.report',
  'inventory.opname.count',
  'purchase.request',
  'inventory.cost.view',
  'inventory.receipt.amount.enter',
] as const;

export const inventoryRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  const itemRow = async (outletId: string, id: string, seeCost: boolean): Promise<StockItemRow> => {
    const [row] = await stockItemRows(db, outletId, { seeCost, ids: [id] });
    if (!row) throw notFound('Barang stok tidak ditemukan.');
    return row;
  };

  app.get('/inventory/items', { config: { anyPermission: INVENTORY_ANY } }, async (req): Promise<StockListResponse> => {
    const outletId = req.auth!.outletId;
    const seeCost = canSeeCost(req);
    const items = await stockItemRows(db, outletId, { seeCost });
    const categories = [...new Set(items.map((i) => i.category))].sort((a, b) => a.localeCompare(b, 'id'));
    return { items, categories, canSeeCost: seeCost };
  });

  /** Semua karyawan: tambah barang baru. Owner melengkapi setup sebelum bisa dipakai di resep. */
  app.post('/inventory/items', { config: { permission: 'inventory.item.create' } }, async (req, reply): Promise<StockItemRow> => {
    const input = parse(stockItemCreateSchema, req.body);
    const outletId = req.auth!.outletId;
    const id = newId();
    try {
      await db.transaction(async (tx) => {
        await tx.insert(stockItems).values({ id, outletId, name: input.name, category: input.category, baseUnit: input.baseUnit, createdBy: req.auth!.userId });
        await writeAudit(tx, req, { action: 'inventory.item.created', entityType: 'stock_item', entityId: id, after: { ...input, status: 'NEEDS_OWNER_SETUP' } });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'stock_items_name_uq')) {
        throw badRequest('DUPLICATE', 'Barang dengan nama ini sudah ada di daftar stok.', { name: 'Nama sudah dipakai.' });
      }
      throw err;
    }
    reply.status(201);
    return itemRow(outletId, id, canSeeCost(req));
  });

  app.get<IdParams>('/inventory/items/:id', { config: { anyPermission: INVENTORY_ANY } }, async (req): Promise<StockItemDetailResponse> => {
    const outletId = req.auth!.outletId;
    const seeCost = canSeeCost(req);
    const item = await itemRow(outletId, req.params.id, seeCost);
    const moves = await db
      .select({ m: stockMovements, actorName: users.displayName })
      .from(stockMovements)
      .leftJoin(users, eq(users.id, stockMovements.actorUserId))
      .where(eq(stockMovements.stockItemId, item.id))
      .orderBy(desc(stockMovements.at), desc(stockMovements.id))
      .limit(100);

    // Keterangan sumber mutasi (nomor tagihan, pemasok, kategori waste).
    const refIds = (type: string) => moves.filter((x) => x.m.refType === type).map((x) => x.m.refId);
    const labels = new Map<string, string>();
    const orderRefs = refIds('order_item');
    if (orderRefs.length) {
      const rows = await db
        .select({ id: orderItems.id, billNo: tableSessions.billNo, name: orderItems.nameSnapshot, qty: orderItems.qty })
        .from(orderItems)
        .innerJoin(tableSessions, eq(tableSessions.id, orderItems.sessionId))
        .where(inArray(orderItems.id, orderRefs));
      for (const r of rows) labels.set(r.id, `Tagihan ${r.billNo} · ${r.qty}× ${r.name}`);
    }
    const receiptRefs = refIds('goods_receipt_line');
    if (receiptRefs.length) {
      const rows = await db
        .select({ id: goodsReceiptLines.id, supplier: goodsReceipts.supplierName, qty: goodsReceiptLines.qty, unit: goodsReceiptLines.unitName })
        .from(goodsReceiptLines)
        .innerJoin(goodsReceipts, eq(goodsReceipts.id, goodsReceiptLines.goodsReceiptId))
        .where(inArray(goodsReceiptLines.id, receiptRefs));
      for (const r of rows) labels.set(r.id, `${trimDecimal(r.qty)} ${r.unit}${r.supplier ? ` · ${r.supplier}` : ''}`);
    }
    const wasteRefs = refIds('waste_report');
    if (wasteRefs.length) {
      const rows = await db
        .select({ id: wasteReports.id, category: wasteReports.category, by: users.displayName })
        .from(wasteReports)
        .leftJoin(users, eq(users.id, wasteReports.reportedBy))
        .where(inArray(wasteReports.id, wasteRefs));
      for (const r of rows) labels.set(r.id, `${wasteCategoryLabel(r.category)}${r.by ? ` · dilaporkan ${r.by}` : ''}`);
    }

    const movements: StockMovementRow[] = moves.map(({ m, actorName }) => ({
      id: m.id,
      kind: m.kind,
      qtyDelta: trimDecimal(m.qtyDelta),
      qtyAfter: trimDecimal(m.qtyAfter),
      refType: m.refType,
      refId: m.refId,
      refLabel: labels.get(m.refId) ?? (m.kind === 'COST_ADJUSTMENT' ? STOCK_MOVEMENT_LABEL.COST_ADJUSTMENT : null),
      reason: m.reason,
      actorName,
      at: m.at.toISOString(),
      ...(seeCost ? { valueDelta: m.valueDelta, variance: m.variance, unitCost: m.unitCost } : {}),
    }));

    const recipes = await db
      .select({ menuItemId: menuItems.id, menuName: menuItems.name, qtyBase: recipeLines.qtyBase })
      .from(recipeLines)
      .innerJoin(recipeVersions, eq(recipeVersions.id, recipeLines.recipeVersionId))
      .innerJoin(menuItems, eq(menuItems.id, recipeVersions.menuItemId))
      .where(and(eq(recipeLines.stockItemId, item.id), eq(recipeVersions.status, 'APPROVED')));

    return {
      item,
      movements,
      recipes: recipes.map((r) => ({ ...r, qtyBase: trimDecimal(r.qtyBase) })),
      baseUnitLocked: await baseUnitLocked(item.id),
      canSeeCost: seeCost,
    };
  });

  /** Satuan dasar hanya boleh diganti sebelum barang pernah dipakai (belum ada mutasi/resep/laporan). */
  async function baseUnitLocked(stockItemId: string): Promise<boolean> {
    const rows = await db.execute<{ used: boolean }>(sql`
      select exists (select 1 from ${stockMovements} where stock_item_id = ${stockItemId})
          or exists (select 1 from ${recipeLines} where stock_item_id = ${stockItemId})
          or exists (select 1 from ${goodsReceiptLines} where stock_item_id = ${stockItemId})
          or exists (select 1 from ${wasteReports} where stock_item_id = ${stockItemId}) as used`);
    return rows[0]?.used === true;
  }

  /** Owner: lengkapi setup (nama, kategori, satuan dasar & konversi, batas minimum, status). */
  app.patch<IdParams>('/inventory/items/:id', OWNER, async (req): Promise<StockItemRow> => {
    const input = parse(stockItemSetupSchema, req.body);
    const outletId = req.auth!.outletId;
    const who = whoFromRequest(req);
    await db.transaction(async (tx) => {
      const items = await lockStockItems(tx, outletId, [req.params.id]);
      const before = items.get(req.params.id)!;
      const beforeUnits = (await activeUnits(tx, [before.id])).get(before.id) ?? [];

      if (input.baseUnit && input.baseUnit !== before.baseUnit && (await baseUnitLocked(before.id))) {
        throw badRequest('BASE_UNIT_LOCKED', 'Satuan dasar tidak bisa diganti karena barang ini sudah punya riwayat stok atau dipakai di resep.', {
          baseUnit: 'Sudah dipakai — tidak bisa diganti.',
        });
      }
      if (input.status === 'INACTIVE' && before.status !== 'INACTIVE') {
        const [used] = await tx
          .select({ name: menuItems.name })
          .from(recipeLines)
          .innerJoin(recipeVersions, eq(recipeVersions.id, recipeLines.recipeVersionId))
          .innerJoin(menuItems, eq(menuItems.id, recipeVersions.menuItemId))
          .where(and(eq(recipeLines.stockItemId, before.id), eq(recipeVersions.status, 'APPROVED')))
          .limit(1);
        if (used) throw conflict('IN_USE', `Barang ini masih dipakai di resep "${used.name}". Ubah resepnya dulu.`);
      }
      const baseUnit = input.baseUnit ?? before.baseUnit;
      if (input.units?.some((u) => u.name.trim().toLowerCase() === baseUnit.trim().toLowerCase())) {
        throw badRequest('VALIDATION_ERROR', 'Nama satuan tambahan tidak boleh sama dengan satuan dasar.', { units: 'Sama dengan satuan dasar.' });
      }

      const patch: Partial<typeof stockItems.$inferInsert> = { updatedAt: who.at };
      if (input.name !== undefined) patch.name = input.name;
      if (input.category !== undefined) patch.category = input.category;
      if (input.baseUnit !== undefined) patch.baseUnit = input.baseUnit;
      if (input.minStock !== undefined) patch.minStock = input.minStock === null ? null : String(input.minStock);
      if (input.status !== undefined) patch.status = input.status;
      if (input.status === 'ACTIVE' && before.status !== 'ACTIVE') {
        patch.setupBy = who.userId;
        patch.setupAt = who.at;
      }
      let after;
      try {
        [after] = await tx.update(stockItems).set(patch).where(eq(stockItems.id, before.id)).returning();
      } catch (err) {
        if (isUniqueViolation(err, 'stock_items_name_uq')) throw badRequest('DUPLICATE', 'Barang dengan nama ini sudah ada.', { name: 'Nama sudah dipakai.' });
        throw err;
      }

      if (input.units) {
        const keep = new Map(beforeUnits.map((u) => [u.name.trim().toLowerCase(), u]));
        const wanted = new Set(input.units.map((u) => u.name.trim().toLowerCase()));
        for (const u of beforeUnits) {
          if (!wanted.has(u.name.trim().toLowerCase())) await tx.update(stockItemUnits).set({ isActive: false }).where(eq(stockItemUnits.id, u.id));
        }
        for (const [i, u] of input.units.entries()) {
          const ex = keep.get(u.name.trim().toLowerCase());
          if (ex) {
            await tx
              .update(stockItemUnits)
              .set({ name: u.name, factorToBase: String(u.factorToBase), variableWeight: u.variableWeight, sortOrder: i })
              .where(eq(stockItemUnits.id, ex.id));
          } else {
            await tx.insert(stockItemUnits).values({
              id: newId(),
              stockItemId: before.id,
              name: u.name,
              factorToBase: String(u.factorToBase),
              variableWeight: u.variableWeight,
              sortOrder: i,
            });
          }
        }
      }
      await addLowStockToShopping(tx, who, [after!]);
      await writeAudit(tx, req, {
        action: 'inventory.item.setup',
        entityType: 'stock_item',
        entityId: before.id,
        before: {
          name: before.name,
          category: before.category,
          baseUnit: before.baseUnit,
          minStock: before.minStock,
          status: before.status,
          units: beforeUnits.map((u) => ({ name: u.name, factorToBase: u.factorToBase, variableWeight: u.variableWeight })),
        },
        after: { ...input },
      });
    });
    return itemRow(outletId, req.params.id, true);
  });

  /**
   * Tandai barang sementara tidak tersedia (mis. rusak, menunggu pemeriksaan). Semua pelapor waste boleh menandai;
   * mencabut tanda hanya Owner atau pemegang wewenang waste/penyesuaian stok (PROPOSED).
   */
  app.post<IdParams>('/inventory/items/:id/availability', { config: { anyPermission: ['inventory.waste.report'] } }, async (req): Promise<StockItemRow> => {
    const input = parse(stockUnavailableSchema, req.body);
    const outletId = req.auth!.outletId;
    if (!input.unavailable && !hasScope(req, 'inventory.waste.approve') && !hasScope(req, 'inventory.adjustment')) {
      throw forbidden('Hanya Owner atau yang diberi wewenang yang bisa mencabut tanda "tidak tersedia".');
    }
    await db.transaction(async (tx) => {
      const items = await lockStockItems(tx, outletId, [req.params.id]);
      const before = items.get(req.params.id)!;
      if (before.temporarilyUnavailable === input.unavailable) return;
      await tx
        .update(stockItems)
        .set({
          temporarilyUnavailable: input.unavailable,
          unavailableNote: input.unavailable ? input.note : null,
          unavailableBy: input.unavailable ? req.auth!.userId : null,
          unavailableAt: input.unavailable ? new Date() : null,
          updatedAt: new Date(),
        })
        .where(eq(stockItems.id, before.id));
      await writeAudit(tx, req, {
        action: input.unavailable ? 'inventory.item.unavailable' : 'inventory.item.available',
        entityType: 'stock_item',
        entityId: before.id,
        after: { name: before.name, note: input.note },
      });
    });
    return itemRow(outletId, req.params.id, canSeeCost(req));
  });

  /** Penyesuaian stok manual dengan alasan (mis. bahan layak dikembalikan setelah item batal, Blueprint §7.3). */
  app.post('/inventory/adjustments', { config: { access: 'user' } }, async (req, reply): Promise<StockItemRow> => {
    if (!hasScope(req, 'inventory.adjustment')) throw forbidden('Hanya Owner atau yang diberi wewenang yang bisa menyesuaikan stok.');
    const input = parse(stockAdjustmentSchema, req.body);
    const outletId = req.auth!.outletId;
    const who = whoFromRequest(req);
    const created = await db.transaction(async (tx) => {
      const items = await lockStockItems(tx, outletId, [input.stockItemId]);
      const item = items.get(input.stockItemId)!;
      const units = (await activeUnits(tx, [item.id])).get(item.id) ?? [];
      const q = resolveQty(item, units, { unitId: input.unitId, qty: input.qty }, '');
      const delta = input.direction === 'OUT' ? `-${q.qtyBase}` : q.qtyBase;
      const { applied } = await applyMovements(
        tx,
        who,
        [{ kind: 'ADJUSTMENT', stockItemId: item.id, refType: 'adjustment', refId: input.clientId, qtyDelta: delta, reason: input.reason }],
        items,
      );
      const m = applied[0];
      if (m?.created) {
        await writeAudit(tx, req, {
          action: 'inventory.adjustment',
          entityType: 'stock_item',
          entityId: item.id,
          before: { qtyOnHand: item.qtyOnHand },
          after: { name: item.name, direction: input.direction, qty: q.qty, unit: q.unitName, qtyBase: q.qtyBase },
          reason: input.reason,
        });
      }
      return m?.created ?? false;
    });
    reply.status(created ? 201 : 200);
    return itemRow(outletId, input.stockItemId, canSeeCost(req));
  });

  /** Ringkasan untuk beranda: angka yang relevan dengan izin masing-masing. */
  app.get('/inventory/summary', async (req): Promise<InventorySummaryResponse> => {
    const outletId = req.auth!.outletId;
    const count = async (q: Promise<Array<{ n: number }>>) => (await q)[0]?.n ?? 0;
    const n = sql<number>`count(*)::int`;
    const [lowStock, needsSetup, unavailable, openShopping, approvedPurchase] = await Promise.all([
      count(
        db
          .select({ n })
          .from(stockItems)
          .where(and(eq(stockItems.outletId, outletId), eq(stockItems.status, 'ACTIVE'), sql`${stockItems.minStock} is not null and ${stockItems.qtyOnHand} <= ${stockItems.minStock}`)),
      ),
      count(db.select({ n }).from(stockItems).where(and(eq(stockItems.outletId, outletId), eq(stockItems.status, 'NEEDS_OWNER_SETUP')))),
      count(db.select({ n }).from(stockItems).where(and(eq(stockItems.outletId, outletId), eq(stockItems.temporarilyUnavailable, true)))),
      count(db.select({ n }).from(shoppingListItems).where(and(eq(shoppingListItems.outletId, outletId), eq(shoppingListItems.status, 'OPEN')))),
      count(db.select({ n }).from(purchaseRequests).where(and(eq(purchaseRequests.outletId, outletId), eq(purchaseRequests.status, 'APPROVED')))),
    ]);
    const pendingWaste = hasScope(req, 'inventory.waste.approve')
      ? await count(db.select({ n }).from(wasteReports).where(and(eq(wasteReports.outletId, outletId), eq(wasteReports.status, 'PENDING_APPROVAL'))))
      : null;
    const pendingPurchase = hasScope(req, 'purchase.approve')
      ? await count(db.select({ n }).from(purchaseRequests).where(and(eq(purchaseRequests.outletId, outletId), eq(purchaseRequests.status, 'PENDING'))))
      : null;
    const pendingOpname = hasScope(req, 'inventory.opname.approve')
      ? await count(db.select({ n }).from(stockOpnames).where(and(eq(stockOpnames.outletId, outletId), eq(stockOpnames.status, 'SUBMITTED'))))
      : null;
    const pendingAmount = canEnterAmount(req)
      ? await count(db.select({ n }).from(goodsReceipts).where(and(eq(goodsReceipts.outletId, outletId), eq(goodsReceipts.amountStatus, 'PENDING'))))
      : null;
    return { lowStock, needsSetup, unavailable, pendingWaste, pendingPurchase, approvedPurchase, pendingOpname, pendingAmount, openShopping };
  });
};
