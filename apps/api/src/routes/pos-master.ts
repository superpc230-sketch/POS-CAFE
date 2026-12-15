/**
 * Master meja/lantai (G6) dan menu/harga (G7). Hanya Owner yang mengubah (doc 05: "Ubah menu & harga").
 * Semua perubahan tercatat di audit; perubahan harga juga di menu_price_history.
 */
import type { FastifyPluginAsync } from 'fastify';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import {
  floorCreateSchema,
  floorUpdateSchema,
  menuCategoryCreateSchema,
  menuCategoryUpdateSchema,
  menuItemCreateSchema,
  menuItemUpdateSchema,
  tableCleaningSchema,
  tableCreateSchema,
  tableUpdateSchema,
  type FloorRow,
  type MenuResponse,
  type PriceHistoryRow,
} from '@pos/shared';
import type { Deps } from '../app';
import type { DbOrTx } from '../db/client';
import { diningTables, floors, menuCategories, menuItems, menuPriceHistory, tableSessions } from '../db/schema';
import { badRequest, conflict, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { actorFromRequest } from '../lib/actor';
import { setTableCleaning } from '../lib/pos-ops';
import { isUniqueViolation, userNames } from '../lib/pos';
import { tableReservations } from '../lib/booking';

type IdParams = { Params: { id: string } };
const OWNER = { config: { access: 'owner' as const } };
/** Siapa saja yang bekerja di POS boleh melihat meja & menu. */
export const POS_ANY = ['pos.order.manage', 'pos.queue.check', 'pos.payment.take', 'pos.history.view', 'pos.reports.view'] as const;

async function uniqueOr<T>(fn: () => Promise<T>, field: string, message: string): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isUniqueViolation(err)) throw badRequest('DUPLICATE', message, { [field]: message });
    throw err;
  }
}

/** Menu untuk kasir (hanya yang aktif) atau untuk halaman pengaturan Owner (`all`). */
export async function loadMenu(db: DbOrTx, outletId: string, all: boolean): Promise<MenuResponse> {
  const cats = await db
    .select()
    .from(menuCategories)
    .where(and(eq(menuCategories.outletId, outletId), all ? sql`true` : eq(menuCategories.isActive, true)))
    .orderBy(asc(menuCategories.sortOrder), asc(menuCategories.name));
  const activeCats = new Set(cats.map((c) => c.id));
  const items = await db
    .select()
    .from(menuItems)
    .where(and(eq(menuItems.outletId, outletId), all ? sql`true` : eq(menuItems.isActive, true)))
    .orderBy(asc(menuItems.sortOrder), asc(menuItems.name));
  return {
    categories: cats.map((c) => ({ id: c.id, name: c.name, station: c.station, sortOrder: c.sortOrder, isActive: c.isActive })),
    items: items
      .filter((i) => all || activeCats.has(i.categoryId))
      .map((i) => ({ id: i.id, categoryId: i.categoryId, name: i.name, station: i.station, price: i.price, sortOrder: i.sortOrder, isActive: i.isActive })),
  };
}

/** Lantai + meja beserta sesi terbuka. `includeInactive` untuk halaman pengaturan Owner. */
export async function loadFloors(db: DbOrTx, outletId: string, includeInactive: boolean): Promise<FloorRow[]> {
  const fl = await db
    .select()
    .from(floors)
    .where(and(eq(floors.outletId, outletId), includeInactive ? sql`true` : eq(floors.isActive, true)))
    .orderBy(asc(floors.sortOrder), asc(floors.name));
  const tb = await db
    .select()
    .from(diningTables)
    .where(and(eq(diningTables.outletId, outletId), includeInactive ? sql`true` : eq(diningTables.isActive, true)))
    .orderBy(asc(diningTables.sortOrder), asc(diningTables.code));
  const open = await db
    .select({
      id: tableSessions.id,
      billNo: tableSessions.billNo,
      kind: tableSessions.kind,
      tableId: tableSessions.tableId,
      customerName: tableSessions.customerName,
      guestCount: tableSessions.guestCount,
      openedAt: tableSessions.openedAt,
      total: tableSessions.total,
      itemCount: sql<number>`(select coalesce(sum(oi.qty - oi.cancelled_qty), 0)::int from order_items oi where oi.session_id = table_sessions.id)`,
      pendingQris: sql<number>`(select count(*)::int from payments p where p.session_id = table_sessions.id and p.status = 'PENDING_VERIFICATION')`,
    })
    .from(tableSessions)
    .where(and(eq(tableSessions.outletId, outletId), eq(tableSessions.status, 'OPEN'), eq(tableSessions.kind, 'DINE_IN')));
  const byTable = new Map(open.map((o) => [o.tableId!, o]));
  const reservations = await tableReservations(db, outletId);
  return fl.map((f) => ({
    id: f.id,
    name: f.name,
    sortOrder: f.sortOrder,
    isActive: f.isActive,
    tables: tb
      .filter((t) => t.floorId === f.id)
      .map((t) => {
        const o = byTable.get(t.id);
        const r = reservations.get(t.id);
        return {
          id: t.id,
          floorId: t.floorId,
          code: t.code,
          sortOrder: t.sortOrder,
          isActive: t.isActive,
          needsCleaning: t.needsCleaning,
          status: o ? 'OCCUPIED' : r?.lockedNow ? 'RESERVED' : t.needsCleaning ? 'NEEDS_CLEANING' : 'AVAILABLE',
          booking: r
            ? { bookingId: r.bookingId, code: r.code, customerName: r.customerName, startAt: r.startAt.toISOString(), endAt: r.endAt.toISOString(), lockedNow: r.lockedNow }
            : null,
          openSession: o
            ? {
                id: o.id,
                billNo: o.billNo,
                kind: o.kind,
                tableId: t.id,
                tableCode: t.code,
                customerName: o.customerName,
                guestCount: o.guestCount,
                openedAt: o.openedAt.toISOString(),
                total: o.total,
                itemCount: o.itemCount,
                pendingQris: o.pendingQris,
              }
            : null,
        };
      }),
  }));
}

export const posMasterRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  // ---------------- Lantai & meja ----------------

  app.get<{ Querystring: { all?: string } }>('/pos/floors', { config: { anyPermission: POS_ANY } }, async (req) => {
    const all = req.query.all === '1' && req.auth!.isOwner;
    return loadFloors(db, req.auth!.outletId, all);
  });

  app.post('/pos/floors', OWNER, async (req, reply) => {
    const input = parse(floorCreateSchema, req.body);
    const outletId = req.auth!.outletId;
    const id = newId();
    await uniqueOr(
      () =>
        db.transaction(async (tx) => {
          const [{ next }] = (await tx.execute<{ next: number }>(sql`select coalesce(max(sort_order), 0) + 1 as next from floors where outlet_id = ${outletId}`)) as unknown as [{ next: number }];
          const row = { id, outletId, name: input.name, sortOrder: input.sortOrder ?? Number(next), createdBy: req.auth!.userId };
          await tx.insert(floors).values(row);
          await writeAudit(tx, req, { action: 'pos.floor.created', entityType: 'floor', entityId: id, after: row });
        }),
      'name',
      'Nama lantai sudah dipakai.',
    );
    reply.status(201);
    return { id };
  });

  app.patch<IdParams>('/pos/floors/:id', OWNER, async (req) => {
    const input = parse(floorUpdateSchema, req.body);
    const outletId = req.auth!.outletId;
    await uniqueOr(
      () =>
        db.transaction(async (tx) => {
          const [before] = await tx.select().from(floors).where(and(eq(floors.id, req.params.id), eq(floors.outletId, outletId))).for('update');
          if (!before) throw notFound('Lantai tidak ditemukan.');
          if (input.isActive === false && before.isActive) {
            const [busy] = await tx
              .select({ n: sql<number>`count(*)::int` })
              .from(tableSessions)
              .innerJoin(diningTables, eq(diningTables.id, tableSessions.tableId))
              .where(and(eq(diningTables.floorId, before.id), eq(tableSessions.status, 'OPEN')));
            if ((busy?.n ?? 0) > 0) throw conflict('FLOOR_BUSY', 'Masih ada meja terisi di lantai ini. Selesaikan tagihannya dulu.');
          }
          await tx.update(floors).set({ ...input, updatedAt: new Date() }).where(eq(floors.id, before.id));
          await writeAudit(tx, req, { action: 'pos.floor.updated', entityType: 'floor', entityId: before.id, before, after: input });
        }),
      'name',
      'Nama lantai sudah dipakai.',
    );
    return { ok: true };
  });

  app.post('/pos/tables', OWNER, async (req, reply) => {
    const input = parse(tableCreateSchema, req.body);
    const outletId = req.auth!.outletId;
    const id = newId();
    await uniqueOr(
      () =>
        db.transaction(async (tx) => {
          const [floor] = await tx.select().from(floors).where(and(eq(floors.id, input.floorId), eq(floors.outletId, outletId)));
          if (!floor) throw badRequest('VALIDATION_ERROR', 'Lantai tidak ditemukan.', { floorId: 'Lantai tidak ditemukan.' });
          const [{ next }] = (await tx.execute<{ next: number }>(sql`select coalesce(max(sort_order), 0) + 1 as next from dining_tables where floor_id = ${floor.id}`)) as unknown as [{ next: number }];
          const row = { id, outletId, floorId: floor.id, code: input.code, sortOrder: input.sortOrder ?? Number(next), createdBy: req.auth!.userId };
          await tx.insert(diningTables).values(row);
          await writeAudit(tx, req, { action: 'pos.table.created', entityType: 'dining_table', entityId: id, after: { ...row, floorName: floor.name } });
        }),
      'code',
      'Kode meja sudah dipakai (mungkin di meja nonaktif — aktifkan kembali meja itu).',
    );
    reply.status(201);
    return { id };
  });

  app.patch<IdParams>('/pos/tables/:id', OWNER, async (req) => {
    const input = parse(tableUpdateSchema, req.body);
    const outletId = req.auth!.outletId;
    await uniqueOr(
      () =>
        db.transaction(async (tx) => {
          const [before] = await tx
            .select()
            .from(diningTables)
            .where(and(eq(diningTables.id, req.params.id), eq(diningTables.outletId, outletId)))
            .for('update');
          if (!before) throw notFound('Meja tidak ditemukan.');
          if (input.floorId) {
            const [floor] = await tx.select().from(floors).where(and(eq(floors.id, input.floorId), eq(floors.outletId, outletId)));
            if (!floor) throw badRequest('VALIDATION_ERROR', 'Lantai tidak ditemukan.', { floorId: 'Lantai tidak ditemukan.' });
          }
          if (input.isActive === false && before.isActive) {
            const [open] = await tx
              .select({ id: tableSessions.id })
              .from(tableSessions)
              .where(and(eq(tableSessions.tableId, before.id), eq(tableSessions.status, 'OPEN')));
            if (open) throw conflict('TABLE_BUSY', 'Meja ini masih terisi. Selesaikan atau pindahkan tagihannya dulu.');
          }
          await tx.update(diningTables).set({ ...input, updatedAt: new Date() }).where(eq(diningTables.id, before.id));
          await writeAudit(tx, req, { action: 'pos.table.updated', entityType: 'dining_table', entityId: before.id, before, after: input });
        }),
      'code',
      'Kode meja sudah dipakai.',
    );
    return { ok: true };
  });

  /** Tandai meja perlu dibersihkan / sudah bersih (manual, Blueprint §4.1). */
  app.post<IdParams>('/pos/tables/:id/cleaning', { config: { permission: 'pos.order.manage' } }, async (req) => {
    const input = parse(tableCleaningSchema, req.body);
    const a = actorFromRequest(req);
    await db.transaction((tx) => setTableCleaning(tx, a, req.params.id, input.needsCleaning));
    return { ok: true };
  });

  // ---------------- Menu ----------------

  app.get<{ Querystring: { all?: string } }>('/pos/menu', { config: { anyPermission: POS_ANY } }, async (req): Promise<MenuResponse> =>
    loadMenu(db, req.auth!.outletId, req.query.all === '1' && req.auth!.isOwner),
  );

  app.post('/pos/menu/categories', OWNER, async (req, reply) => {
    const input = parse(menuCategoryCreateSchema, req.body);
    const outletId = req.auth!.outletId;
    const id = newId();
    await uniqueOr(
      () =>
        db.transaction(async (tx) => {
          const [{ next }] = (await tx.execute<{ next: number }>(sql`select coalesce(max(sort_order), 0) + 1 as next from menu_categories where outlet_id = ${outletId}`)) as unknown as [{ next: number }];
          const row = { id, outletId, name: input.name, station: input.station, sortOrder: input.sortOrder ?? Number(next), createdBy: req.auth!.userId };
          await tx.insert(menuCategories).values(row);
          await writeAudit(tx, req, { action: 'menu.category.created', entityType: 'menu_category', entityId: id, after: row });
        }),
      'name',
      'Nama kategori sudah dipakai.',
    );
    reply.status(201);
    return { id };
  });

  app.patch<IdParams>('/pos/menu/categories/:id', OWNER, async (req) => {
    const input = parse(menuCategoryUpdateSchema, req.body);
    await uniqueOr(
      () =>
        db.transaction(async (tx) => {
          const [before] = await tx
            .select()
            .from(menuCategories)
            .where(and(eq(menuCategories.id, req.params.id), eq(menuCategories.outletId, req.auth!.outletId)))
            .for('update');
          if (!before) throw notFound('Kategori tidak ditemukan.');
          await tx.update(menuCategories).set({ ...input, updatedAt: new Date() }).where(eq(menuCategories.id, before.id));
          await writeAudit(tx, req, { action: 'menu.category.updated', entityType: 'menu_category', entityId: before.id, before, after: input });
        }),
      'name',
      'Nama kategori sudah dipakai.',
    );
    return { ok: true };
  });

  app.post('/pos/menu/items', OWNER, async (req, reply) => {
    const input = parse(menuItemCreateSchema, req.body);
    const outletId = req.auth!.outletId;
    const id = newId();
    await uniqueOr(
      () =>
        db.transaction(async (tx) => {
          const [cat] = await tx.select().from(menuCategories).where(and(eq(menuCategories.id, input.categoryId), eq(menuCategories.outletId, outletId)));
          if (!cat) throw badRequest('VALIDATION_ERROR', 'Kategori tidak ditemukan.', { categoryId: 'Kategori tidak ditemukan.' });
          const [{ next }] = (await tx.execute<{ next: number }>(sql`select coalesce(max(sort_order), 0) + 1 as next from menu_items where category_id = ${cat.id}`)) as unknown as [{ next: number }];
          const row = {
            id,
            outletId,
            categoryId: cat.id,
            name: input.name,
            station: input.station ?? cat.station,
            price: input.price,
            sortOrder: input.sortOrder ?? Number(next),
            createdBy: req.auth!.userId,
          };
          await tx.insert(menuItems).values(row);
          await tx.insert(menuPriceHistory).values({ id: newId(), menuItemId: id, price: input.price, changedBy: req.auth!.userId });
          await writeAudit(tx, req, { action: 'menu.item.created', entityType: 'menu_item', entityId: id, after: { ...row, categoryName: cat.name } });
        }),
      'name',
      'Nama menu sudah dipakai.',
    );
    reply.status(201);
    return { id };
  });

  app.patch<IdParams>('/pos/menu/items/:id', OWNER, async (req) => {
    const input = parse(menuItemUpdateSchema, req.body);
    const outletId = req.auth!.outletId;
    await uniqueOr(
      () =>
        db.transaction(async (tx) => {
          const [before] = await tx.select().from(menuItems).where(and(eq(menuItems.id, req.params.id), eq(menuItems.outletId, outletId))).for('update');
          if (!before) throw notFound('Menu tidak ditemukan.');
          if (input.categoryId) {
            const [cat] = await tx.select().from(menuCategories).where(and(eq(menuCategories.id, input.categoryId), eq(menuCategories.outletId, outletId)));
            if (!cat) throw badRequest('VALIDATION_ERROR', 'Kategori tidak ditemukan.', { categoryId: 'Kategori tidak ditemukan.' });
          }
          await tx.update(menuItems).set({ ...input, updatedAt: new Date() }).where(eq(menuItems.id, before.id));
          const priceChanged = input.price !== undefined && input.price !== before.price;
          if (priceChanged) {
            await tx.insert(menuPriceHistory).values({ id: newId(), menuItemId: before.id, price: input.price!, changedBy: req.auth!.userId });
          }
          await writeAudit(tx, req, {
            action: priceChanged ? 'menu.item.price_changed' : 'menu.item.updated',
            entityType: 'menu_item',
            entityId: before.id,
            before,
            after: input,
          });
        }),
      'name',
      'Nama menu sudah dipakai.',
    );
    return { ok: true };
  });

  app.get<IdParams>('/pos/menu/items/:id/prices', OWNER, async (req): Promise<PriceHistoryRow[]> => {
    const [item] = await db.select({ id: menuItems.id }).from(menuItems).where(and(eq(menuItems.id, req.params.id), eq(menuItems.outletId, req.auth!.outletId)));
    if (!item) throw notFound('Menu tidak ditemukan.');
    const rows = await db.select().from(menuPriceHistory).where(eq(menuPriceHistory.menuItemId, item.id)).orderBy(desc(menuPriceHistory.effectiveFrom));
    const names = await userNames(db, rows.map((r) => r.changedBy));
    return rows.map((r) => ({ id: r.id, price: r.price, effectiveFrom: r.effectiveFrom.toISOString(), changedByName: r.changedBy ? (names.get(r.changedBy) ?? null) : null }));
  });
};
