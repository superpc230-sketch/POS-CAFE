/**
 * Resep (BOM) per menu — hanya Owner (Blueprint §7.3: "berdasarkan BOM yang disetujui Owner").
 * - Owner menyusun DRAFT, lalu menyetujuinya. Hanya satu versi DISETUJUI per menu; versi lama dipensiunkan.
 * - Barang yang masih NEEDS_OWNER_SETUP atau tidak dipakai tidak bisa masuk resep (acceptance §16).
 * - Pesanan mencatat versi resep yang dipakai; mengganti resep tidak mengubah pesanan lama.
 */
import type { FastifyPluginAsync } from 'fastify';
import { and, asc, desc, eq, inArray, max, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  costOf,
  recipeDraftSchema,
  requiredReasonSchema,
  sumValues,
  trimDecimal,
  type RecipeDetailResponse,
  type RecipeOverviewRow,
  type RecipeVersionRow,
} from '@pos/shared';
import type { Deps } from '../app';
import type { DbOrTx, Tx } from '../db/client';
import { menuCategories, menuItems, recipeLines, recipeVersions, stockItems, users } from '../db/schema';
import { badRequest, conflict, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { activeUnits, resolveQty } from '../lib/inventory';

type MenuParams = { Params: { menuItemId: string } };
const OWNER = { config: { access: 'owner' as const } };

async function versionRows(db: DbOrTx, versionIds: readonly string[]): Promise<RecipeVersionRow[]> {
  if (versionIds.length === 0) return [];
  const creator = alias(users, 'creator');
  const approver = alias(users, 'approver');
  const versions = await db
    .select({ v: recipeVersions, createdByName: creator.displayName, approvedByName: approver.displayName })
    .from(recipeVersions)
    .leftJoin(creator, eq(creator.id, recipeVersions.createdBy))
    .leftJoin(approver, eq(approver.id, recipeVersions.approvedBy))
    .where(inArray(recipeVersions.id, [...versionIds]))
    .orderBy(desc(recipeVersions.versionNo));
  const lines = await db
    .select({ l: recipeLines, name: stockItems.name, status: stockItems.status, baseUnit: stockItems.baseUnit, avg: stockItems.avgCost })
    .from(recipeLines)
    .innerJoin(stockItems, eq(stockItems.id, recipeLines.stockItemId))
    .where(inArray(recipeLines.recipeVersionId, [...versionIds]))
    .orderBy(asc(recipeLines.lineNo));
  return versions.map(({ v, createdByName, approvedByName }) => {
    const own = lines
      .filter((x) => x.l.recipeVersionId === v.id)
      .map(({ l, name, status, baseUnit, avg }) => ({
        stockItemId: l.stockItemId,
        stockItemName: name,
        stockItemStatus: status,
        baseUnit,
        unitId: l.unitId,
        unitName: l.unitName,
        qty: trimDecimal(l.qty),
        qtyBase: trimDecimal(l.qtyBase),
        cost: costOf(l.qtyBase, avg),
      }));
    return {
      id: v.id,
      versionNo: v.versionNo,
      status: v.status,
      note: v.note,
      lines: own,
      createdByName,
      createdAt: v.createdAt.toISOString(),
      approvedByName,
      approvedAt: v.approvedAt?.toISOString() ?? null,
      cost: sumValues(own.map((l) => l.cost)),
    };
  });
}

async function lockMenu(tx: Tx, outletId: string, menuItemId: string) {
  const [m] = await tx
    .select({ id: menuItems.id, name: menuItems.name })
    .from(menuItems)
    .where(and(eq(menuItems.id, menuItemId), eq(menuItems.outletId, outletId)))
    .for('update');
  if (!m) throw notFound('Menu tidak ditemukan.');
  return m;
}

/** Bahan resep harus sudah di-setup Owner dan aktif. */
async function checkUsable(tx: Tx, outletId: string, stockItemIds: readonly string[]) {
  const rows = await tx
    .select()
    .from(stockItems)
    .where(and(eq(stockItems.outletId, outletId), inArray(stockItems.id, [...new Set(stockItemIds)])));
  const map = new Map(rows.map((r) => [r.id, r]));
  stockItemIds.forEach((id, i) => {
    const it = map.get(id);
    if (!it) throw badRequest('ITEM_NOT_FOUND', 'Bahan tidak ditemukan. Muat ulang halaman.', { [`lines.${i}.stockItemId`]: 'Tidak ditemukan.' });
    if (it.status === 'NEEDS_OWNER_SETUP') {
      throw badRequest('ITEM_NEEDS_SETUP', `"${it.name}" belum di-setup Owner, jadi belum bisa dipakai di resep.`, { [`lines.${i}.stockItemId`]: 'Belum di-setup.' });
    }
    if (it.status !== 'ACTIVE') {
      throw badRequest('ITEM_INACTIVE', `"${it.name}" sudah tidak dipakai, jadi tidak bisa masuk resep.`, { [`lines.${i}.stockItemId`]: 'Tidak dipakai.' });
    }
  });
  return map;
}

export const recipeRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  const detail = async (outletId: string, menuItemId: string): Promise<RecipeDetailResponse> => {
    const [m] = await db
      .select({ id: menuItems.id, name: menuItems.name, price: menuItems.price, isActive: menuItems.isActive })
      .from(menuItems)
      .where(and(eq(menuItems.id, menuItemId), eq(menuItems.outletId, outletId)));
    if (!m) throw notFound('Menu tidak ditemukan.');
    const ids = await db.select({ id: recipeVersions.id }).from(recipeVersions).where(eq(recipeVersions.menuItemId, m.id)).orderBy(desc(recipeVersions.versionNo)).limit(20);
    const versions = await versionRows(db, ids.map((x) => x.id));
    return {
      menuItem: m,
      approved: versions.find((v) => v.status === 'APPROVED') ?? null,
      draft: versions.find((v) => v.status === 'DRAFT') ?? null,
      history: versions.filter((v) => v.status === 'RETIRED'),
    };
  };

  app.get('/inventory/recipes', OWNER, async (req): Promise<RecipeOverviewRow[]> => {
    const outletId = req.auth!.outletId;
    const menu = await db
      .select({ id: menuItems.id, name: menuItems.name, price: menuItems.price, isActive: menuItems.isActive, categoryName: menuCategories.name, catSort: menuCategories.sortOrder, sort: menuItems.sortOrder })
      .from(menuItems)
      .innerJoin(menuCategories, eq(menuCategories.id, menuItems.categoryId))
      .where(eq(menuItems.outletId, outletId))
      .orderBy(asc(menuCategories.sortOrder), asc(menuCategories.name), asc(menuItems.sortOrder), asc(menuItems.name));
    const versions = await db
      .select({ menuItemId: recipeVersions.menuItemId, id: recipeVersions.id, status: recipeVersions.status, versionNo: recipeVersions.versionNo })
      .from(recipeVersions)
      .where(and(eq(recipeVersions.outletId, outletId), inArray(recipeVersions.status, ['APPROVED', 'DRAFT'])));
    const approvedIds = versions.filter((v) => v.status === 'APPROVED').map((v) => v.id);
    const costs = approvedIds.length
      ? await db
          .select({ id: recipeLines.recipeVersionId, cost: sql<string>`coalesce(sum(round(${recipeLines.qtyBase} * ${stockItems.avgCost}, 2)), 0)::text` })
          .from(recipeLines)
          .innerJoin(stockItems, eq(stockItems.id, recipeLines.stockItemId))
          .where(inArray(recipeLines.recipeVersionId, approvedIds))
          .groupBy(recipeLines.recipeVersionId)
      : [];
    const costById = new Map(costs.map((c) => [c.id, c.cost]));
    return menu.map((m) => {
      const ap = versions.find((v) => v.menuItemId === m.id && v.status === 'APPROVED');
      return {
        menuItemId: m.id,
        menuName: m.name,
        categoryName: m.categoryName,
        price: m.price,
        isActive: m.isActive,
        approvedVersionNo: ap?.versionNo ?? null,
        hasDraft: versions.some((v) => v.menuItemId === m.id && v.status === 'DRAFT'),
        cost: ap ? (costById.get(ap.id) ?? '0') : null,
      };
    });
  });

  app.get<MenuParams>('/inventory/recipes/:menuItemId', OWNER, async (req) => detail(req.auth!.outletId, req.params.menuItemId));

  /** Simpan draft resep (menggantikan isi draft sebelumnya). */
  app.put<MenuParams>('/inventory/recipes/:menuItemId/draft', OWNER, async (req): Promise<RecipeDetailResponse> => {
    const input = parse(recipeDraftSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const menu = await lockMenu(tx, outletId, req.params.menuItemId);
      const items = await checkUsable(tx, outletId, input.lines.map((l) => l.stockItemId));
      const units = await activeUnits(tx, [...items.keys()]);
      const resolved = input.lines.map((l, i) => {
        const it = items.get(l.stockItemId)!;
        const unit = (units.get(it.id) ?? []).find((u) => u.id === l.unitId);
        if (unit?.variableWeight) {
          throw badRequest('UNIT_VARIABLE', `Satuan "${unit.name}" beratnya tidak tetap. Pakai satuan dasar (${it.baseUnit}) di resep.`, { [`lines.${i}.unitId`]: 'Pakai satuan tetap.' });
        }
        return { it, q: resolveQty(it, units.get(it.id) ?? [], { unitId: l.unitId, qty: l.qty }, `lines.${i}`) };
      });
      let [draft] = await tx
        .select()
        .from(recipeVersions)
        .where(and(eq(recipeVersions.menuItemId, menu.id), eq(recipeVersions.status, 'DRAFT')));
      if (draft) {
        await tx.delete(recipeLines).where(eq(recipeLines.recipeVersionId, draft.id));
        await tx.update(recipeVersions).set({ note: input.note }).where(eq(recipeVersions.id, draft.id));
      } else {
        const [{ last }] = (await tx.select({ last: max(recipeVersions.versionNo) }).from(recipeVersions).where(eq(recipeVersions.menuItemId, menu.id))) as [{ last: number | null }];
        [draft] = await tx
          .insert(recipeVersions)
          .values({ id: newId(), outletId, menuItemId: menu.id, versionNo: (last ?? 0) + 1, status: 'DRAFT', note: input.note, createdBy: req.auth!.userId })
          .returning();
      }
      await tx.insert(recipeLines).values(
        resolved.map(({ it, q }, i) => ({ id: newId(), recipeVersionId: draft!.id, lineNo: i + 1, stockItemId: it.id, unitId: q.unitId, unitName: q.unitName, qty: q.qty, qtyBase: q.qtyBase })),
      );
      await writeAudit(tx, req, {
        action: 'recipe.draft.saved',
        entityType: 'recipe_version',
        entityId: draft!.id,
        after: { menu: menu.name, versionNo: draft!.versionNo, lines: resolved.map(({ it, q }) => ({ name: it.name, qty: q.qty, unit: q.unitName, qtyBase: q.qtyBase })) },
      });
    });
    return detail(outletId, req.params.menuItemId);
  });

  /** Setujui draft → mulai dipakai memotong stok untuk pesanan berikutnya. */
  app.post<MenuParams>('/inventory/recipes/:menuItemId/approve', OWNER, async (req): Promise<RecipeDetailResponse> => {
    const outletId = req.auth!.outletId;
    const now = new Date();
    await db.transaction(async (tx) => {
      const menu = await lockMenu(tx, outletId, req.params.menuItemId);
      const [draft] = await tx.select().from(recipeVersions).where(and(eq(recipeVersions.menuItemId, menu.id), eq(recipeVersions.status, 'DRAFT')));
      if (!draft) throw conflict('NO_DRAFT', 'Belum ada draft resep untuk disetujui.');
      const lines = await tx.select().from(recipeLines).where(eq(recipeLines.recipeVersionId, draft.id));
      if (lines.length === 0) throw conflict('EMPTY_DRAFT', 'Draft resep masih kosong.');
      const items = await checkUsable(tx, outletId, lines.map((l) => l.stockItemId));
      const cost = sumValues(lines.map((l) => costOf(l.qtyBase, items.get(l.stockItemId)!.avgCost)));
      const [old] = await tx.select().from(recipeVersions).where(and(eq(recipeVersions.menuItemId, menu.id), eq(recipeVersions.status, 'APPROVED')));
      if (old) await tx.update(recipeVersions).set({ status: 'RETIRED', retiredAt: now }).where(eq(recipeVersions.id, old.id));
      await tx
        .update(recipeVersions)
        .set({ status: 'APPROVED', approvedBy: req.auth!.userId, approvedAt: now, costAtApproval: cost })
        .where(eq(recipeVersions.id, draft.id));
      await writeAudit(tx, req, {
        action: 'recipe.approved',
        entityType: 'recipe_version',
        entityId: draft.id,
        before: old ? { versionNo: old.versionNo } : null,
        after: { menu: menu.name, versionNo: draft.versionNo, lines: lines.map((l) => ({ name: items.get(l.stockItemId)!.name, qtyBase: l.qtyBase })) },
      });
    });
    return detail(outletId, req.params.menuItemId);
  });

  app.post<MenuParams>('/inventory/recipes/:menuItemId/discard-draft', OWNER, async (req): Promise<RecipeDetailResponse> => {
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const menu = await lockMenu(tx, outletId, req.params.menuItemId);
      const [draft] = await tx.select().from(recipeVersions).where(and(eq(recipeVersions.menuItemId, menu.id), eq(recipeVersions.status, 'DRAFT')));
      if (!draft) return;
      await tx.delete(recipeLines).where(eq(recipeLines.recipeVersionId, draft.id));
      await tx.delete(recipeVersions).where(eq(recipeVersions.id, draft.id));
      await writeAudit(tx, req, { action: 'recipe.draft.discarded', entityType: 'recipe_version', entityId: draft.id, before: { menu: menu.name, versionNo: draft.versionNo } });
    });
    return detail(outletId, req.params.menuItemId);
  });

  /** Hentikan resep (menu tidak lagi memotong stok) dengan alasan. */
  app.post<MenuParams>('/inventory/recipes/:menuItemId/retire', OWNER, async (req): Promise<RecipeDetailResponse> => {
    const { reason } = parse(requiredReasonSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const menu = await lockMenu(tx, outletId, req.params.menuItemId);
      const [ap] = await tx.select().from(recipeVersions).where(and(eq(recipeVersions.menuItemId, menu.id), eq(recipeVersions.status, 'APPROVED')));
      if (!ap) throw conflict('NO_RECIPE', 'Menu ini tidak punya resep yang disetujui.');
      await tx.update(recipeVersions).set({ status: 'RETIRED', retiredAt: new Date() }).where(eq(recipeVersions.id, ap.id));
      await writeAudit(tx, req, { action: 'recipe.retired', entityType: 'recipe_version', entityId: ap.id, before: { menu: menu.name, versionNo: ap.versionNo }, reason });
    });
    return detail(outletId, req.params.menuItemId);
  });
};
