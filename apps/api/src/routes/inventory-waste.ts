/**
 * Waste & pemakaian internal (Blueprint §7.4; keputusan Owner G16):
 * - Semua karyawan boleh melapor → PENDING_APPROVAL. Stok resmi belum berkurang.
 * - Pelapor boleh menandai barang "sementara tidak tersedia".
 * - Owner / pemegang wewenang `inventory.waste.approve` menyetujui → tepat SATU mutasi stok
 *   (WASTE untuk kerugian, INTERNAL_USE untuk pemakaian internal), dinilai dengan modal rata-rata.
 * - Owner melihat jumlah, nilai (HPP), barang & alasan terbanyak.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  addQty,
  costOf,
  sumValues,
  trimDecimal,
  wasteCategoryLabel,
  wasteClassificationOf,
  wasteDecisionSchema,
  wasteReportCreateSchema,
  type WasteCategory,
  type WasteListResponse,
  type WasteReportRow,
  type WasteSummaryResponse,
} from '@pos/shared';
import type { Deps } from '../app';
import type { DbOrTx } from '../db/client';
import { stockItems, stockMovements, users, wasteReports } from '../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { isUniqueViolation, outletTimezone } from '../lib/pos';
import { activeUnits, applyMovements, canSeeCost, hasScope, lockStockItems, resolveQty, whoFromRequest } from '../lib/inventory';
import { checkAttachablePhoto } from './files';
import { inLocalDays, localToday, parseDate } from './pos-reports';

type IdParams = { Params: { id: string } };
const SCOPE = 'inventory.waste.approve';

async function wasteRows(db: DbOrTx, req: FastifyRequest, where: ReturnType<typeof and>, limit = 100): Promise<WasteReportRow[]> {
  const seeCost = canSeeCost(req);
  const decider = alias(users, 'decider');
  const reporter = alias(users, 'reporter');
  const me = req.auth!.userId;
  const canDecide = hasScope(req, SCOPE);
  const rows = await db
    .select({ w: wasteReports, name: stockItems.name, baseUnit: stockItems.baseUnit, avg: stockItems.avgCost, reportedByName: reporter.displayName, decidedByName: decider.displayName })
    .from(wasteReports)
    .innerJoin(stockItems, eq(stockItems.id, wasteReports.stockItemId))
    .leftJoin(reporter, eq(reporter.id, wasteReports.reportedBy))
    .leftJoin(decider, eq(decider.id, wasteReports.decidedBy))
    .where(where)
    .orderBy(desc(wasteReports.reportedAt), desc(wasteReports.id))
    .limit(limit);
  const approvedIds = rows.filter((r) => r.w.status === 'APPROVED').map((r) => r.w.id);
  const values = new Map<string, string>();
  if (seeCost && approvedIds.length) {
    const ms = await db
      .select({ refId: stockMovements.refId, v: stockMovements.valueDelta })
      .from(stockMovements)
      .where(and(eq(stockMovements.refType, 'waste_report'), inArray(stockMovements.refId, approvedIds)));
    for (const m of ms) values.set(m.refId, m.v.startsWith('-') ? m.v.slice(1) : m.v);
  }
  return rows.map(({ w, name, baseUnit, avg, reportedByName, decidedByName }) => ({
    id: w.id,
    stockItemId: w.stockItemId,
    stockItemName: name,
    baseUnit,
    unitName: w.unitName,
    qty: trimDecimal(w.qty),
    qtyBase: trimDecimal(w.qtyBase),
    category: w.category as WasteCategory,
    classification: w.classification,
    note: w.note,
    hasPhoto: w.photoFileId !== null,
    ...(canDecide || w.reportedBy === me ? { photoFileId: w.photoFileId } : {}),
    markUnavailable: w.markUnavailable,
    status: w.status,
    reportedByName,
    reportedAt: w.reportedAt.toISOString(),
    decidedByName,
    decidedAt: w.decidedAt?.toISOString() ?? null,
    decisionNote: w.decisionNote,
    ...(seeCost ? { value: w.status === 'APPROVED' ? (values.get(w.id) ?? null) : w.status === 'PENDING_APPROVAL' ? costOf(w.qtyBase, avg) : null } : {}),
  }));
}

export const inventoryWasteRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  const one = async (req: FastifyRequest, id: string): Promise<WasteReportRow> => {
    const [row] = await wasteRows(db, req, and(eq(wasteReports.outletId, req.auth!.outletId), eq(wasteReports.id, id)), 1);
    if (!row) throw notFound('Laporan waste tidak ditemukan.');
    return row;
  };

  /** Pemegang wewenang melihat semua laporan; pelapor lain hanya laporannya sendiri. */
  app.get<{ Querystring: { state?: string } }>('/inventory/waste', async (req): Promise<WasteListResponse> => {
    const a = req.auth!;
    const canDecide = hasScope(req, SCOPE);
    if (!canDecide && !a.permissions.has('inventory.waste.report')) throw forbidden();
    const state = req.query.state === 'decided' ? 'decided' : 'pending';
    const reports = await wasteRows(
      db,
      req,
      and(
        eq(wasteReports.outletId, a.outletId),
        state === 'pending' ? eq(wasteReports.status, 'PENDING_APPROVAL') : or(eq(wasteReports.status, 'APPROVED'), eq(wasteReports.status, 'REJECTED')),
        canDecide ? undefined : eq(wasteReports.reportedBy, a.userId),
      ),
    );
    return { reports, canDecide };
  });

  app.post('/inventory/waste', { config: { permission: 'inventory.waste.report' } }, async (req, reply): Promise<WasteReportRow> => {
    const input = parse(wasteReportCreateSchema, req.body);
    const outletId = req.auth!.outletId;
    const [dup] = await db
      .select({ id: wasteReports.id })
      .from(wasteReports)
      .where(and(eq(wasteReports.outletId, outletId), eq(wasteReports.clientId, input.clientId)));
    if (dup) return one(req, dup.id);
    const id = newId();
    try {
      await db.transaction(async (tx) => {
        if (input.photoFileId) await checkAttachablePhoto(tx, req, input.photoFileId, 'WASTE_PHOTO');
        const items = await lockStockItems(tx, outletId, [input.stockItemId]);
        const item = items.get(input.stockItemId)!;
        const units = (await activeUnits(tx, [item.id])).get(item.id) ?? [];
        const q = resolveQty(item, units, input, '');
        await tx.insert(wasteReports).values({
          id,
          outletId,
          clientId: input.clientId,
          stockItemId: item.id,
          unitId: q.unitId,
          unitName: q.unitName,
          qty: q.qty,
          qtyBase: q.qtyBase,
          category: input.category,
          classification: wasteClassificationOf(input.category),
          note: input.note,
          photoFileId: input.photoFileId,
          markUnavailable: input.markUnavailable,
          reportedBy: req.auth!.userId,
        });
        if (input.markUnavailable && !item.temporarilyUnavailable) {
          await tx
            .update(stockItems)
            .set({
              temporarilyUnavailable: true,
              unavailableNote: `Dilaporkan waste: ${wasteCategoryLabel(input.category)}${input.note ? ` — ${input.note}` : ''}`.slice(0, 300),
              unavailableBy: req.auth!.userId,
              unavailableAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(stockItems.id, item.id));
        }
        await writeAudit(tx, req, {
          action: 'inventory.waste.reported',
          entityType: 'waste_report',
          entityId: id,
          after: { name: item.name, qty: q.qty, unit: q.unitName, qtyBase: q.qtyBase, category: input.category, note: input.note, markUnavailable: input.markUnavailable },
        });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'waste_reports_client_uq')) {
        const [r] = await db.select({ id: wasteReports.id }).from(wasteReports).where(and(eq(wasteReports.outletId, outletId), eq(wasteReports.clientId, input.clientId)));
        if (r) return one(req, r.id);
      }
      throw err;
    }
    reply.status(201);
    return one(req, id);
  });

  /** Setujui → stok berkurang sekali; tolak → stok tetap. Keputusan final. */
  app.post<IdParams>('/inventory/waste/:id/decision', async (req): Promise<WasteReportRow> => {
    if (!hasScope(req, SCOPE)) throw forbidden('Hanya Owner atau yang diberi wewenang yang bisa menyetujui waste.');
    const input = parse(wasteDecisionSchema, req.body);
    const outletId = req.auth!.outletId;
    const who = whoFromRequest(req);
    await db.transaction(async (tx) => {
      const [w] = await tx
        .select()
        .from(wasteReports)
        .where(and(eq(wasteReports.id, req.params.id), eq(wasteReports.outletId, outletId)))
        .for('update');
      if (!w) throw notFound('Laporan waste tidak ditemukan.');
      if (w.status !== 'PENDING_APPROVAL') throw conflict('ALREADY_DECIDED', 'Laporan ini sudah diputuskan sebelumnya.');
      if (input.classification && w.category !== 'LAINNYA' && input.classification !== w.classification) {
        throw badRequest('CLASSIFICATION_FIXED', 'Klasifikasi hanya bisa dipilih untuk kategori "Lainnya".', { classification: 'Tidak bisa diubah.' });
      }
      const classification = input.decision === 'APPROVE' ? (input.classification ?? w.classification) : w.classification;
      if (input.decision === 'APPROVE') {
        await applyMovements(tx, who, [
          {
            kind: classification === 'INTERNAL_USE' ? 'INTERNAL_USE' : 'WASTE',
            stockItemId: w.stockItemId,
            refType: 'waste_report',
            refId: w.id,
            qtyDelta: `-${w.qtyBase}`,
            reason: `${wasteCategoryLabel(w.category)}${w.note ? ` — ${w.note}` : ''}`.slice(0, 300),
          },
        ]);
      }
      await tx
        .update(wasteReports)
        .set({
          status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          classification,
          decidedBy: req.auth!.userId,
          decidedAt: who.at,
          decisionNote: input.note,
        })
        .where(eq(wasteReports.id, w.id));
      await writeAudit(tx, req, {
        action: input.decision === 'APPROVE' ? 'inventory.waste.approved' : 'inventory.waste.rejected',
        entityType: 'waste_report',
        entityId: w.id,
        before: { status: w.status },
        after: { status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', classification, qtyBase: w.qtyBase },
        reason: input.note,
      });
    });
    return one(req, req.params.id);
  });

  /** Ringkasan waste & pemakaian internal yang disetujui (nilai berdasarkan modal rata-rata saat disetujui). */
  app.get<{ Querystring: { from?: string; to?: string } }>('/inventory/waste/summary', async (req): Promise<WasteSummaryResponse> => {
    if (!canSeeCost(req)) throw forbidden('Nilai waste hanya untuk Owner atau yang berizin melihat biaya.');
    const outletId = req.auth!.outletId;
    const tz = await outletTimezone(db, outletId);
    const today = localToday(tz);
    const from = parseDate(req.query.from ?? `${today.slice(0, 8)}01`, tz, 'from');
    const to = parseDate(req.query.to ?? today, tz, 'to');
    if (from > to) throw badRequest('VALIDATION_ERROR', 'Tanggal awal setelah tanggal akhir.', { from: 'Periksa tanggal.' });
    const rows = await db
      .select({
        stockItemId: wasteReports.stockItemId,
        name: stockItems.name,
        baseUnit: stockItems.baseUnit,
        category: wasteReports.category,
        classification: wasteReports.classification,
        qtyBase: wasteReports.qtyBase,
        value: sql<string>`(-${stockMovements.valueDelta})::text`,
      })
      .from(wasteReports)
      .innerJoin(stockItems, eq(stockItems.id, wasteReports.stockItemId))
      .innerJoin(stockMovements, and(eq(stockMovements.refType, 'waste_report'), eq(stockMovements.refId, wasteReports.id)))
      .where(and(eq(wasteReports.outletId, outletId), eq(wasteReports.status, 'APPROVED'), inLocalDays(wasteReports.decidedAt, from, to, tz)));

    const totals = (['LOSS', 'INTERNAL_USE'] as const).map((c) => {
      const list = rows.filter((r) => r.classification === c);
      return { classification: c, count: list.length, value: sumValues(list.map((r) => r.value)) };
    });
    const byItem = new Map<string, { stockItemId: string; name: string; baseUnit: string; qty: string; values: string[]; count: number }>();
    const byCat = new Map<string, { values: string[]; count: number }>();
    for (const r of rows) {
      const it = byItem.get(r.stockItemId) ?? { stockItemId: r.stockItemId, name: r.name, baseUnit: r.baseUnit, qty: '0', values: [], count: 0 };
      it.qty = addQty(it.qty, r.qtyBase);
      it.values.push(r.value);
      it.count += 1;
      byItem.set(r.stockItemId, it);
      const c = byCat.get(r.category) ?? { values: [], count: 0 };
      c.values.push(r.value);
      c.count += 1;
      byCat.set(r.category, c);
    }
    const topItems = [...byItem.values()]
      .map((x) => ({ stockItemId: x.stockItemId, name: x.name, baseUnit: x.baseUnit, qtyBase: trimDecimal(x.qty), value: sumValues(x.values), count: x.count }))
      .sort((a, b) => Number(b.value) - Number(a.value) || b.count - a.count)
      .slice(0, 10);
    const topCategories = [...byCat.entries()]
      .map(([category, x]) => ({ category: category as WasteCategory, count: x.count, value: sumValues(x.values) }))
      .sort((a, b) => b.count - a.count || Number(b.value) - Number(a.value));
    return { from, to, totals, topItems, topCategories };
  });
};
