import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import type { Deps } from '../app';

export const healthRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.get('/health', { config: { access: 'public' } }, async () => {
    await db.execute(sql`select 1`);
    return { ok: true, time: new Date().toISOString() };
  });
};
