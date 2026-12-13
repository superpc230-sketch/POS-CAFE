/**
 * Sinkron Tablet POS offline (Fase 2). Lihat lib/pos-sync.ts untuk aturannya.
 *
 * - GET  /pos/sync/snapshot          → foto data untuk Tablet POS offline (perlu login + tablet offline).
 * - POST /pos/sync                   → kirim antrean event. Cukup cookie perangkat: setiap event
 *                                      membawa tanda tangan pengguna yang membuatnya.
 * - GET  /pos/sync/issues            → daftar masalah sinkron (Owner / wewenang approval).
 * - POST /pos/sync/issues/:id/retry  → terapkan lagi (opsional paksa).
 * - POST /pos/sync/issues/:id/discard → buang dengan alasan.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { posSyncRequestSchema, syncDiscardSchema, syncRetrySchema, type PosSnapshotResponse, type PosSyncResponse, type SyncIssueRow, type SyncResolveResponse } from '@pos/shared';
import type { Deps } from '../app';
import { devices } from '../db/schema';
import { AppError, forbidden, notFound } from '../lib/errors';
import { parse } from '../lib/validate';
import { discardIssue, listIssues, receiveSyncBatch, retryIssue } from '../lib/pos-sync';
import { buildSnapshot } from '../lib/pos-snapshot';
import { POS_ANY } from './pos-master';

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

export const SYNC_RESOLVE_SCOPE = 'pos.sync_conflict.resolve';

/** Owner, atau pengguna yang diberi wewenang approval "Selesaikan konflik sinkronisasi tablet". */
export function requireSyncResolver(req: FastifyRequest): void {
  const a = req.auth!;
  if (!a.isOwner && !a.approvalScopes.has(SYNC_RESOLVE_SCOPE)) throw forbidden('Hanya Owner atau yang diberi wewenang yang bisa menyelesaikan masalah sinkron tablet.');
}

function requireOfflineTablet(req: FastifyRequest) {
  const d = req.device;
  if (!d) throw new AppError(403, 'DEVICE_REQUIRED', 'Perangkat ini bukan Tablet POS terdaftar.');
  if (!d.isOfflinePos) throw new AppError(403, 'NOT_OFFLINE_POS', 'Mode offline hanya untuk Tablet POS offline yang dipilih Owner.');
  if (req.auth && req.auth.outletId !== d.outletId) throw forbidden();
  return d;
}

export const posSyncRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.get<{ Querystring: { etag?: string } }>('/pos/sync/snapshot', { config: { anyPermission: POS_ANY } }, async (req): Promise<PosSnapshotResponse> => {
    const d = requireOfflineTablet(req);
    const etag = typeof req.query.etag === 'string' && req.query.etag.length <= 64 ? req.query.etag : null;
    return buildSnapshot(db, d.id, d.outletId, etag);
  });

  app.post('/pos/sync', { config: { access: 'public' } }, async (req): Promise<PosSyncResponse> => {
    const d = req.device;
    // Tablet yang perannya sudah dipindah tetap boleh mengirim sisa antreannya (tidak ada data yang hilang).
    if (!d) throw new AppError(403, 'DEVICE_REQUIRED', 'Perangkat ini bukan Tablet POS terdaftar atau sudah dicabut Owner.');
    const input = parse(posSyncRequestSchema, req.body);
    const results = await receiveSyncBatch(db, { id: d.id, outletId: d.outletId, name: d.name, billPrefix: d.billPrefix }, input.events, req.ip ?? null, req.log);
    const status = input.status;
    const [row] = await db
      .update(devices)
      .set({
        lastSyncAt: sql`now()`,
        ...(status ? { pendingCount: status.pending, appVersion: status.appVersion ?? null, lastSyncError: status.lastError ?? null } : {}),
      })
      .where(eq(devices.id, d.id))
      .returning({ lastSeq: devices.lastSeq });
    return { results, serverTime: new Date().toISOString(), lastSeq: row?.lastSeq ?? 0 };
  });

  app.get<{ Querystring: { state?: string; deviceId?: string } }>('/pos/sync/issues', async (req): Promise<SyncIssueRow[]> => {
    requireSyncResolver(req);
    const state = req.query.state === 'resolved' || req.query.state === 'notes' ? req.query.state : 'open';
    const deviceId = typeof req.query.deviceId === 'string' && isUuid(req.query.deviceId) ? req.query.deviceId : undefined;
    return listIssues(db, req.auth!.outletId, { state, deviceId });
  });

  app.post<{ Params: { id: string } }>('/pos/sync/issues/:id/retry', async (req): Promise<SyncResolveResponse> => {
    requireSyncResolver(req);
    if (!isUuid(req.params.id)) throw notFound('Event sinkron tidak ditemukan.');
    const input = parse(syncRetrySchema, req.body ?? {});
    const r = await retryIssue(db, req, req.params.id, { force: input.force, note: input.note ?? null });
    return { result: r.result, followers: r.followers };
  });

  app.post<{ Params: { id: string } }>('/pos/sync/issues/:id/discard', async (req): Promise<SyncResolveResponse & { alsoDiscarded: number }> => {
    requireSyncResolver(req);
    if (!isUuid(req.params.id)) throw notFound('Event sinkron tidak ditemukan.');
    const input = parse(syncDiscardSchema, req.body);
    return discardIssue(db, req, req.params.id, input);
  });
};
