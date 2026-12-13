/**
 * Riwayat transaksi (read-only), dashboard dasar, dan laporan pembatalan (pengecualian Owner).
 * Tanggal memakai hari lokal cafe (zona waktu outlet).
 */
import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  localDateSchema,
  type CancellationReportRow,
  type DashboardResponse,
  type HistoryRow,
  type PaymentMethod,
  type Station,
} from '@pos/shared';
import type { Deps } from '../app';
import { devices, diningTables, itemCancellations, orderItems, payments, tableSessions } from '../db/schema';
import { badRequest } from '../lib/errors';
import { outletTimezone, placeLabel, userNames } from '../lib/pos';
import { openIssueCounts } from '../lib/pos-sync';

export function localToday(tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function parseDate(v: string | undefined, tz: string, field = 'date'): string {
  if (!v) return localToday(tz);
  const r = localDateSchema.safeParse(v);
  if (!r.success || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) throw badRequest('VALIDATION_ERROR', 'Tanggal tidak valid.', { [field]: 'Format YYYY-MM-DD.' });
  return v;
}

/** col berada di hari lokal [from, to] (inklusif). */
export function inLocalDays(col: AnyPgColumn, from: string, to: string, tz: string): SQL {
  return sql`${col} >= (${from}::date::timestamp at time zone ${tz}) and ${col} < ((${to}::date + 1)::timestamp at time zone ${tz})`;
}

export const posReportRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.get<{ Querystring: { date?: string; status?: string } }>('/pos/history', { config: { permission: 'pos.history.view' } }, async (req): Promise<HistoryRow[]> => {
    const outletId = req.auth!.outletId;
    const tz = await outletTimezone(db, outletId);
    const date = parseDate(req.query.date, tz);
    const statuses = req.query.status === 'PAID' || req.query.status === 'CANCELLED' ? [req.query.status] : ['PAID', 'CANCELLED'];
    const rows = await db
      .select({
        id: tableSessions.id,
        billNo: tableSessions.billNo,
        kind: tableSessions.kind,
        status: tableSessions.status,
        customerName: tableSessions.customerName,
        tableCode: diningTables.code,
        openedAt: tableSessions.openedAt,
        closedAt: tableSessions.closedAt,
        closedBy: tableSessions.closedBy,
        total: tableSessions.total,
      })
      .from(tableSessions)
      .leftJoin(diningTables, eq(diningTables.id, tableSessions.tableId))
      .where(and(eq(tableSessions.outletId, outletId), inArray(tableSessions.status, statuses as ('PAID' | 'CANCELLED')[]), inLocalDays(tableSessions.closedAt, date, date, tz)))
      .orderBy(desc(tableSessions.closedAt));
    const ids = rows.map((r) => r.id);
    const pays = ids.length
      ? await db
          .selectDistinct({ sessionId: payments.sessionId, method: payments.method })
          .from(payments)
          .where(and(inArray(payments.sessionId, ids), eq(payments.status, 'VERIFIED')))
      : [];
    const names = await userNames(db, rows.map((r) => r.closedBy));
    return rows.map((r) => ({
      id: r.id,
      billNo: r.billNo,
      kind: r.kind,
      status: r.status,
      place: placeLabel(r.kind, r.tableCode, r.customerName),
      openedAt: r.openedAt.toISOString(),
      closedAt: r.closedAt?.toISOString() ?? null,
      total: r.total,
      methods: pays.filter((p) => p.sessionId === r.id).map((p) => p.method as PaymentMethod),
      closedByName: r.closedBy ? (names.get(r.closedBy) ?? null) : null,
    }));
  });

  app.get<{ Querystring: { date?: string } }>('/pos/dashboard', { config: { permission: 'pos.reports.view' } }, async (req): Promise<DashboardResponse> => {
    const outletId = req.auth!.outletId;
    const tz = await outletTimezone(db, outletId);
    const date = parseDate(req.query.date, tz);
    const paidToday = and(eq(tableSessions.outletId, outletId), eq(tableSessions.status, 'PAID'), inLocalDays(tableSessions.closedAt, date, date, tz));

    const [sales] = await db
      .select({
        total: sql<number>`coalesce(sum(${tableSessions.total}), 0)::bigint`,
        transactions: sql<number>`count(*)::int`,
        subtotal: sql<number>`coalesce(sum(${tableSessions.subtotal}), 0)::bigint`,
        discountTotal: sql<number>`coalesce(sum(${tableSessions.discountTotal}), 0)::bigint`,
        taxAmount: sql<number>`coalesce(sum(${tableSessions.taxAmount}), 0)::bigint`,
      })
      .from(tableSessions)
      .where(paidToday);
    const [open] = await db
      .select({ count: sql<number>`count(*)::int`, total: sql<number>`coalesce(sum(${tableSessions.total}), 0)::bigint` })
      .from(tableSessions)
      .where(and(eq(tableSessions.outletId, outletId), eq(tableSessions.status, 'OPEN')));
    const methods = await db
      .select({ method: payments.method, amount: sql<number>`sum(${payments.amount})::bigint`, count: sql<number>`count(*)::int` })
      .from(payments)
      .innerJoin(tableSessions, eq(tableSessions.id, payments.sessionId))
      .where(and(paidToday, eq(payments.status, 'VERIFIED')))
      .groupBy(payments.method);
    const activeQty = sql<number>`sum(${orderItems.qty} - ${orderItems.cancelledQty})::int`;
    const grossAmount = sql<number>`sum((${orderItems.qty} - ${orderItems.cancelledQty}) * ${orderItems.unitPriceSnapshot})::bigint`;
    const stations = await db
      .select({ station: orderItems.station, qty: activeQty, amount: grossAmount })
      .from(orderItems)
      .innerJoin(tableSessions, eq(tableSessions.id, orderItems.sessionId))
      .where(paidToday)
      .groupBy(orderItems.station);
    const top = await db
      .select({ name: orderItems.nameSnapshot, qty: activeQty, amount: grossAmount })
      .from(orderItems)
      .innerJoin(tableSessions, eq(tableSessions.id, orderItems.sessionId))
      .where(and(paidToday, sql`${orderItems.qty} > ${orderItems.cancelledQty}`))
      .groupBy(orderItems.nameSnapshot)
      .orderBy(sql`2 desc`, sql`3 desc`)
      .limit(10);
    const [cx] = await db
      .select({
        count: sql<number>`count(*)::int`,
        value: sql<number>`coalesce(sum(${itemCancellations.valueSnapshot}), 0)::bigint`,
        afterDone: sql<number>`count(*) filter (where ${itemCancellations.wasDone})::int`,
      })
      .from(itemCancellations)
      .innerJoin(tableSessions, eq(tableSessions.id, itemCancellations.sessionId))
      .where(and(eq(tableSessions.outletId, outletId), inLocalDays(itemCancellations.at, date, date, tz)));

    const tabletRows = await db
      .select({ id: devices.id, name: devices.name, isOfflinePos: devices.isOfflinePos, lastSyncAt: devices.lastSyncAt, pendingCount: devices.pendingCount, lastError: devices.lastSyncError })
      .from(devices)
      .where(and(eq(devices.outletId, outletId), isNull(devices.revokedAt)))
      .orderBy(desc(devices.isOfflinePos), devices.createdAt);
    const issues = await openIssueCounts(db, outletId);

    const n = (v: unknown) => Number(v ?? 0);
    return {
      date,
      sales: { total: n(sales?.total), transactions: n(sales?.transactions), subtotal: n(sales?.subtotal), discountTotal: n(sales?.discountTotal), taxAmount: n(sales?.taxAmount) },
      open: { count: n(open?.count), total: n(open?.total) },
      methods: methods.map((m) => ({ method: m.method as PaymentMethod, amount: n(m.amount), count: n(m.count) })),
      stations: stations.map((s) => ({ station: s.station as Station, qty: n(s.qty), amount: n(s.amount) })),
      topItems: top.map((t) => ({ name: t.name, qty: n(t.qty), amount: n(t.amount) })),
      cancellations: { count: n(cx?.count), value: n(cx?.value), afterDone: n(cx?.afterDone) },
      tablets: tabletRows.map((t) => ({
        id: t.id,
        name: t.name,
        isOfflinePos: t.isOfflinePos,
        lastSyncAt: t.lastSyncAt?.toISOString() ?? null,
        pendingCount: t.pendingCount,
        openIssues: issues.get(t.id) ?? 0,
        lastError: t.lastError,
      })),
    };
  });

  /** Laporan pengecualian: semua pembatalan item, termasuk yang sudah dicentang selesai (§4.3). */
  app.get<{ Querystring: { from?: string; to?: string } }>(
    '/pos/reports/cancellations',
    { config: { permission: 'pos.reports.view' } },
    async (req): Promise<CancellationReportRow[]> => {
      const outletId = req.auth!.outletId;
      const tz = await outletTimezone(db, outletId);
      const from = parseDate(req.query.from, tz, 'from');
      const to = parseDate(req.query.to ?? req.query.from, tz, 'to');
      const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
      if (days < 0) throw badRequest('VALIDATION_ERROR', 'Tanggal akhir sebelum tanggal awal.', { to: 'Sebelum tanggal awal.' });
      if (days > 92) throw badRequest('VALIDATION_ERROR', 'Rentang maksimal 3 bulan.', { to: 'Maksimal 3 bulan.' });
      const rows = await db
        .select({
          c: itemCancellations,
          itemName: orderItems.nameSnapshot,
          billNo: tableSessions.billNo,
          kind: tableSessions.kind,
          customerName: tableSessions.customerName,
          tableCode: diningTables.code,
        })
        .from(itemCancellations)
        .innerJoin(orderItems, eq(orderItems.id, itemCancellations.orderItemId))
        .innerJoin(tableSessions, eq(tableSessions.id, itemCancellations.sessionId))
        .leftJoin(diningTables, eq(diningTables.id, tableSessions.tableId))
        .where(and(eq(tableSessions.outletId, outletId), inLocalDays(itemCancellations.at, from, to, tz)))
        .orderBy(desc(itemCancellations.at))
        .limit(1000);
      const names = await userNames(db, rows.map((r) => r.c.cancelledBy));
      return rows.map((r) => ({
        id: r.c.id,
        orderItemId: r.c.orderItemId,
        itemName: r.itemName,
        qty: r.c.qty,
        reasonCode: r.c.reasonCode as CancellationReportRow['reasonCode'],
        note: r.c.note,
        wasDone: r.c.wasDone,
        value: r.c.valueSnapshot,
        byName: r.c.cancelledBy ? (names.get(r.c.cancelledBy) ?? null) : null,
        at: r.c.at.toISOString(),
        sessionId: r.c.sessionId,
        billNo: r.billNo,
        place: placeLabel(r.kind, r.tableCode, r.customerName),
      }));
    },
  );
};
