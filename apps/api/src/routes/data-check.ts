import type { FastifyPluginAsync } from 'fastify';
import type { DataCheckReport } from '@pos/shared';
import type { Deps } from '../app';
import { runDataChecks } from '../lib/integrity';

/** Cek data (rekonsiliasi) untuk Owner. Hanya membaca, kecuali membukukan jurnal yang tertunda. */
export const dataCheckRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.get('/data-check', { config: { access: 'owner' } }, async (req): Promise<DataCheckReport> => runDataChecks(db, req.auth!.outletId));
};
