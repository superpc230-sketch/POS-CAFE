import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { SessionRow } from '@pos/shared';
import type { Deps } from '../app';
import { authSessions, users } from '../db/schema';
import { forbidden, notFound } from '../lib/errors';
import { writeAudit } from '../lib/audit';

export const sessionRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  /** Owner melihat semua sesi aktif; pengguna lain hanya sesi miliknya. */
  app.get('/sessions', async (req): Promise<SessionRow[]> => {
    const auth = req.auth!;
    const mineOnly = !auth.isOwner || (req.query as { scope?: string }).scope === 'mine';
    const conditions = [isNull(authSessions.revokedAt), gt(authSessions.expiresAt, sql`now()`)];
    if (mineOnly) conditions.push(eq(authSessions.userId, auth.userId));
    const rows = await db
      .select({ s: authSessions, username: users.username, displayName: users.displayName })
      .from(authSessions)
      .innerJoin(users, eq(users.id, authSessions.userId))
      .where(and(...conditions))
      .orderBy(desc(authSessions.lastSeenAt))
      .limit(500);
    return rows.map(({ s, username, displayName }) => ({
      id: s.id,
      userId: s.userId,
      username,
      displayName,
      ip: s.ip,
      userAgent: s.userAgent,
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      current: s.id === auth.sessionId,
    }));
  });

  app.post<{ Params: { id: string } }>('/sessions/:id/revoke', async (req) => {
    const auth = req.auth!;
    const [s] = await db.select().from(authSessions).where(eq(authSessions.id, req.params.id));
    if (!s || s.revokedAt) throw notFound('Sesi tidak ditemukan atau sudah berakhir.');
    if (!auth.isOwner && s.userId !== auth.userId) throw forbidden();
    await db.transaction(async (tx) => {
      await tx.update(authSessions).set({ revokedAt: new Date(), revokedBy: auth.userId, revokeReason: 'REVOKED' }).where(eq(authSessions.id, s.id));
      await writeAudit(tx, req, { action: 'auth.session.revoked', entityType: 'session', entityId: s.id, before: { userId: s.userId, ip: s.ip } });
    });
    return { ok: true };
  });
};
