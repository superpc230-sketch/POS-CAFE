/**
 * Aset & kerusakan (Blueprint §6). CONFIRMED: TV karaoke (tetap di lantai 2), speaker JBL portable,
 * 4 mikrofon. Semua karyawan boleh melaporkan kerusakan; Owner mencatat tindakan, spare part, biaya,
 * dan status. Tidak ada keputusan otomatis.
 *
 * PROPOSED: biaya perbaikan hanya riwayat (dibayar lewat kas kecil / reimbursement supaya tidak dobel);
 * bukti kerusakan berupa foto (video belum).
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  assetActiveSchema,
  assetSchema,
  assetStatusOf,
  assetUseSchema,
  DAMAGE_OPEN,
  damageReportSchema,
  INITIAL_ASSETS,
  repairEntrySchema,
  type AssetCategory,
  type AssetKind,
  type AssetsResponse,
  type DamageRow,
  type DamageStatus,
} from '@pos/shared';
import type { Deps } from '../app';
import type { DbOrTx } from '../db/client';
import { assetRepairs, assets, assetUsages, bookings, damageReports } from '../db/schema';
import { badRequest, conflict, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { isUniqueViolation, userNames } from '../lib/pos';
import { checkAttachablePhoto } from './files';

type IdParams = { Params: { id: string } };
const OWNER = { config: { access: 'owner' as const } };
const USE = { config: { anyPermission: ['booking.manage', 'karaoke.operate'] } };
const VIEW = ['asset.damage.report', 'booking.manage', 'karaoke.operate'] as const;

const ACTIVE_ORDER: Record<DamageStatus, number> = { OUT_OF_SERVICE: 0, IN_REPAIR: 1, REPORTED: 2, DONE: 3, NO_ACTION: 4 };

async function loadAssets(db: DbOrTx, req: FastifyRequest): Promise<AssetsResponse> {
  const a = req.auth!;
  const outletId = a.outletId;
  const owner = a.isOwner;
  const [list, usages, reports, upcoming] = await Promise.all([
    db.select().from(assets).where(eq(assets.outletId, outletId)).orderBy(asc(assets.category), asc(assets.name)),
    db
      .select({ u: assetUsages, code: bookings.code })
      .from(assetUsages)
      .leftJoin(bookings, eq(bookings.id, assetUsages.bookingId))
      .where(and(eq(assetUsages.outletId, outletId), sql`${assetUsages.endedAt} is null`)),
    db
      .select({ d: damageReports, assetName: assets.name, code: bookings.code })
      .from(damageReports)
      .innerJoin(assets, eq(assets.id, damageReports.assetId))
      .leftJoin(bookings, eq(bookings.id, damageReports.bookingId))
      .where(eq(damageReports.outletId, outletId))
      .orderBy(desc(damageReports.reportedAt))
      .limit(200),
    db.execute<{ asset_id: string; booking_id: string; code: string; f: Date | string; t: Date | string }>(sql`
      select substring(l.resource_key from 7)::uuid as asset_id, b.id as booking_id, b.code, lower(l.during) as f, upper(l.during) as t
      from booking_locks l join bookings b on b.id = l.booking_id
      where l.outlet_id = ${outletId} and l.active and l.resource_key like 'asset:%' and upper(l.during) > now()
      order by lower(l.during)`),
  ]);
  const reportIds = reports.map((r) => r.d.id);
  const repairs = reportIds.length ? await db.select().from(assetRepairs).where(inArray(assetRepairs.damageReportId, reportIds)).orderBy(asc(assetRepairs.recordedAt)) : [];
  const names = await userNames(db, [...usages.map((u) => u.u.startedBy), ...reports.map((r) => r.d.reportedBy), ...repairs.map((r) => r.recordedBy)]);
  const name = (id: string) => names.get(id) ?? '-';
  const usageBy = new Map(usages.map((u) => [u.u.assetId, u]));
  const openBy = new Map<string, (typeof reports)[number]>();
  for (const r of reports) {
    if (!DAMAGE_OPEN.includes(r.d.status as DamageStatus)) continue;
    const prev = openBy.get(r.d.assetId);
    if (!prev || ACTIVE_ORDER[r.d.status as DamageStatus] < ACTIVE_ORDER[prev.d.status as DamageStatus]) openBy.set(r.d.assetId, r);
  }
  const rows = list.map((x) => {
    const u = usageBy.get(x.id);
    const d = openBy.get(x.id);
    return {
      id: x.id,
      name: x.name,
      category: x.category as AssetCategory,
      kind: x.kind as AssetKind,
      normalLocation: x.normalLocation,
      note: x.note,
      isActive: x.isActive,
      status: assetStatusOf((d?.d.status as DamageStatus | undefined) ?? null, !!u),
      inUse: u ? { usageId: u.u.id, since: u.u.startedAt.toISOString(), byName: name(u.u.startedBy), bookingCode: u.code, note: u.u.note } : null,
      openDamage: d ? { id: d.d.id, status: d.d.status as DamageStatus, reportedAt: d.d.reportedAt.toISOString() } : null,
      upcoming: [...upcoming]
        .filter((l) => l.asset_id === x.id)
        .map((l) => ({ bookingId: l.booking_id, code: l.code, from: new Date(l.f).toISOString(), to: new Date(l.t).toISOString() })),
    };
  });
  const damages: DamageRow[] = reports.map((r) => {
    const mine = repairs.filter((x) => x.damageReportId === r.d.id);
    return {
      id: r.d.id,
      assetId: r.d.assetId,
      assetName: r.assetName,
      bookingId: r.d.bookingId,
      bookingCode: r.code,
      description: r.d.description,
      photoFileId: r.d.photoFileId,
      reportedByName: name(r.d.reportedBy),
      reportedAt: r.d.reportedAt.toISOString(),
      status: r.d.status as DamageStatus,
      repairs: mine.map((x) => ({ id: x.id, status: x.status as DamageStatus, action: x.action, spareParts: x.spareParts, cost: owner ? x.cost : null, byName: name(x.recordedBy), at: x.recordedAt.toISOString() })),
      totalCost: owner ? mine.reduce((n, x) => n + (x.cost ?? 0), 0) : null,
    };
  });
  const mics = rows.filter((r) => r.category === 'MIC' && r.isActive);
  return {
    assets: rows,
    damages,
    mics: { total: mics.length, available: mics.filter((m) => m.status === 'AVAILABLE').length },
    perms: {
      manage: owner,
      report: owner || a.permissions.has('asset.damage.report'),
      use: owner || a.permissions.has('booking.manage') || a.permissions.has('karaoke.operate'),
    },
  };
}

export const assetRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  const dupName = (err: unknown) => {
    if (isUniqueViolation(err, 'assets_name_uq')) throw badRequest('DUPLICATE', 'Nama aset sudah dipakai.', { name: 'Nama sudah dipakai.' });
    throw err;
  };

  app.get('/assets', { config: { anyPermission: VIEW } }, async (req): Promise<AssetsResponse> => loadAssets(db, req));

  app.post('/assets', OWNER, async (req, reply): Promise<AssetsResponse> => {
    const input = parse(assetSchema, req.body);
    const id = newId();
    await db
      .transaction(async (tx) => {
        await tx.insert(assets).values({ id, outletId: req.auth!.outletId, ...input, createdBy: req.auth!.userId });
        await writeAudit(tx, req, { action: 'asset.created', entityType: 'asset', entityId: id, after: input });
      })
      .catch(dupName);
    reply.status(201);
    return loadAssets(db, req);
  });

  /** Tambahkan aset awal dari blueprint (TV karaoke, speaker JBL, 4 mikrofon) yang belum ada. */
  app.post('/assets/seed', OWNER, async (req): Promise<AssetsResponse> => {
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const existing = new Set((await tx.select({ name: assets.name }).from(assets).where(eq(assets.outletId, outletId))).map((r) => r.name.toLowerCase()));
      const add = INITIAL_ASSETS.filter((x) => !existing.has(x.name.toLowerCase()));
      if (!add.length) return;
      await tx.insert(assets).values(add.map((x) => ({ id: newId(), outletId, ...x, createdBy: req.auth!.userId })));
      await writeAudit(tx, req, { action: 'asset.seeded', entityType: 'asset', after: add.map((x) => x.name) });
    });
    return loadAssets(db, req);
  });

  app.patch<IdParams>('/assets/:id', OWNER, async (req): Promise<AssetsResponse> => {
    const input = parse(assetSchema, req.body);
    await db
      .transaction(async (tx) => {
        const [x] = await tx.select().from(assets).where(and(eq(assets.id, req.params.id), eq(assets.outletId, req.auth!.outletId))).for('update');
        if (!x) throw notFound('Aset tidak ditemukan.');
        await tx.update(assets).set({ ...input, updatedAt: new Date() }).where(eq(assets.id, x.id));
        await writeAudit(tx, req, { action: 'asset.updated', entityType: 'asset', entityId: x.id, before: { name: x.name, category: x.category, kind: x.kind, normalLocation: x.normalLocation, note: x.note }, after: input });
      })
      .catch(dupName);
    return loadAssets(db, req);
  });

  app.post<IdParams>('/assets/:id/active', OWNER, async (req): Promise<AssetsResponse> => {
    const { isActive } = parse(assetActiveSchema, req.body);
    await db.transaction(async (tx) => {
      const [x] = await tx.select().from(assets).where(and(eq(assets.id, req.params.id), eq(assets.outletId, req.auth!.outletId))).for('update');
      if (!x) throw notFound('Aset tidak ditemukan.');
      if (x.isActive === isActive) return;
      await tx.update(assets).set({ isActive, updatedAt: new Date() }).where(eq(assets.id, x.id));
      await writeAudit(tx, req, { action: isActive ? 'asset.activated' : 'asset.deactivated', entityType: 'asset', entityId: x.id, after: { name: x.name } });
    });
    return loadAssets(db, req);
  });

  /** Aset portable dibawa/dipakai (mis. speaker JBL ke lantai 1). Satu aset hanya di satu tempat. */
  app.post<IdParams>('/assets/:id/use', USE, async (req, reply): Promise<AssetsResponse> => {
    const input = parse(assetUseSchema, req.body);
    const a = req.auth!;
    try {
      await db.transaction(async (tx) => {
        const [x] = await tx.select().from(assets).where(and(eq(assets.id, req.params.id), eq(assets.outletId, a.outletId))).for('update');
        if (!x) throw notFound('Aset tidak ditemukan.');
        if (!x.isActive) throw conflict('ASSET_INACTIVE', 'Aset ini nonaktif.');
        if (x.kind !== 'PORTABLE') throw conflict('ASSET_FIXED', 'Aset ini tetap di tempatnya; tidak perlu dicatat dipakai.');
        const [open] = await tx
          .select({ status: damageReports.status })
          .from(damageReports)
          .where(and(eq(damageReports.assetId, x.id), inArray(damageReports.status, ['OUT_OF_SERVICE', 'IN_REPAIR'])))
          .limit(1);
        if (open) throw conflict('ASSET_OUT_OF_SERVICE', `${x.name} sedang tidak bisa dipakai (rusak/diperbaiki).`);
        if (input.bookingId) {
          const [b] = await tx.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.id, input.bookingId), eq(bookings.outletId, a.outletId)));
          if (!b) throw badRequest('VALIDATION_ERROR', 'Booking tidak ditemukan.', { bookingId: 'Booking tidak ditemukan.' });
        }
        const id = newId();
        await tx.insert(assetUsages).values({ id, outletId: a.outletId, assetId: x.id, bookingId: input.bookingId, note: input.note, startedBy: a.userId });
        await writeAudit(tx, req, { action: 'asset.used', entityType: 'asset', entityId: x.id, after: { name: x.name, note: input.note } });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'asset_usages_one_open_uq')) throw conflict('ASSET_IN_USE', 'Aset ini sedang dipakai. Kembalikan dulu.');
      throw err;
    }
    reply.status(201);
    return loadAssets(db, req);
  });

  app.post<IdParams>('/assets/usages/:id/return', USE, async (req): Promise<AssetsResponse> => {
    await db.transaction(async (tx) => {
      const [u] = await tx.select().from(assetUsages).where(and(eq(assetUsages.id, req.params.id), eq(assetUsages.outletId, req.auth!.outletId))).for('update');
      if (!u) throw notFound('Catatan pemakaian tidak ditemukan.');
      if (u.endedAt) throw conflict('ALREADY_RETURNED', 'Aset ini sudah dikembalikan.');
      await tx.update(assetUsages).set({ endedAt: new Date(), endedBy: req.auth!.userId }).where(eq(assetUsages.id, u.id));
      await writeAudit(tx, req, { action: 'asset.returned', entityType: 'asset', entityId: u.assetId });
    });
    return loadAssets(db, req);
  });

  /** Semua karyawan boleh melaporkan kerusakan (§6). */
  app.post('/assets/damages', { config: { permission: 'asset.damage.report' } }, async (req, reply): Promise<AssetsResponse> => {
    const input = parse(damageReportSchema, req.body);
    const a = req.auth!;
    const [dup] = await db.select({ id: damageReports.id }).from(damageReports).where(and(eq(damageReports.outletId, a.outletId), eq(damageReports.clientId, input.clientId)));
    if (dup) return loadAssets(db, req);
    if (input.photoFileId) await checkAttachablePhoto(db, req, input.photoFileId, 'DAMAGE_PHOTO');
    await db.transaction(async (tx) => {
      const [x] = await tx.select().from(assets).where(and(eq(assets.id, input.assetId), eq(assets.outletId, a.outletId)));
      if (!x) throw badRequest('VALIDATION_ERROR', 'Aset tidak ditemukan.', { assetId: 'Aset tidak ditemukan.' });
      if (input.bookingId) {
        const [b] = await tx.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.id, input.bookingId), eq(bookings.outletId, a.outletId)));
        if (!b) throw badRequest('VALIDATION_ERROR', 'Booking tidak ditemukan.', { bookingId: 'Booking tidak ditemukan.' });
      }
      const id = newId();
      await tx.insert(damageReports).values({
        id,
        outletId: a.outletId,
        clientId: input.clientId,
        assetId: x.id,
        bookingId: input.bookingId,
        description: input.description,
        photoFileId: input.photoFileId,
        reportedBy: a.userId,
      });
      await writeAudit(tx, req, { action: 'asset.damage.reported', entityType: 'damage_report', entityId: id, after: { asset: x.name, description: input.description, hasPhoto: !!input.photoFileId } });
    });
    reply.status(201);
    return loadAssets(db, req);
  });

  /** Owner mencatat tindakan perbaikan & status (riwayat hanya bertambah). */
  app.post<IdParams>('/assets/damages/:id/repairs', OWNER, async (req, reply): Promise<AssetsResponse> => {
    const input = parse(repairEntrySchema, req.body);
    await db.transaction(async (tx) => {
      const [d] = await tx.select().from(damageReports).where(and(eq(damageReports.id, req.params.id), eq(damageReports.outletId, req.auth!.outletId))).for('update');
      if (!d) throw notFound('Laporan kerusakan tidak ditemukan.');
      if (!DAMAGE_OPEN.includes(d.status as DamageStatus)) throw conflict('DAMAGE_CLOSED', 'Laporan ini sudah ditutup.');
      const id = newId();
      await tx.insert(assetRepairs).values({ id, damageReportId: d.id, status: input.status, action: input.action, spareParts: input.spareParts, cost: input.cost, recordedBy: req.auth!.userId });
      await tx.update(damageReports).set({ status: input.status, updatedAt: new Date() }).where(eq(damageReports.id, d.id));
      await writeAudit(tx, req, { action: 'asset.repair.recorded', entityType: 'damage_report', entityId: d.id, before: { status: d.status }, after: input });
    });
    reply.status(201);
    return loadAssets(db, req);
  });
};
