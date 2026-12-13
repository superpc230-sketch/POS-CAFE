import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { approvalGrantSchema, type ApprovalGrantRow } from '@pos/shared';
import type { Deps } from '../app';
import { approvalGrants, users } from '../db/schema';
import { badRequest, conflict, notFound } from '../lib/errors';
import { parse } from '../lib/validate';
import { newId } from '../lib/ids';
import { writeAudit } from '../lib/audit';
import { getUserOr404, isUniqueViolation } from '../lib/accounts';

const OWNER = { config: { access: 'owner' as const } };

/** Wewenang approval khusus per orang (Blueprint §2.4: role ≠ approval). Hanya Owner yang memberi/mencabut. */
export const approvalRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.get('/approval-grants', OWNER, async (req): Promise<ApprovalGrantRow[]> => {
    const includeRevoked = (req.query as { includeRevoked?: string }).includeRevoked === '1';
    const grantor = alias(users, 'grantor');
    const rows = await db
      .select({ g: approvalGrants, username: users.username, displayName: users.displayName, grantedByName: grantor.displayName })
      .from(approvalGrants)
      .innerJoin(users, eq(users.id, approvalGrants.userId))
      .innerJoin(grantor, eq(grantor.id, approvalGrants.grantedBy))
      .where(includeRevoked ? undefined : isNull(approvalGrants.revokedAt))
      .orderBy(desc(approvalGrants.grantedAt));
    return rows.map(({ g, username, displayName, grantedByName }) => ({
      id: g.id,
      userId: g.userId,
      username,
      displayName,
      scope: g.scope,
      note: g.note,
      grantedAt: g.grantedAt.toISOString(),
      grantedByName,
      revokedAt: g.revokedAt?.toISOString() ?? null,
    }));
  });

  app.post('/approval-grants', OWNER, async (req, reply) => {
    const input = parse(approvalGrantSchema, req.body);
    const target = await getUserOr404(db, input.userId);
    if (target.isOwner) throw badRequest('OWNER_HAS_ALL', 'Owner sudah memiliki semua wewenang.');
    if (target.status !== 'ACTIVE') throw badRequest('USER_DISABLED', 'Akun ini nonaktif.');
    const id = newId();
    try {
      await db.transaction(async (tx) => {
        await tx.insert(approvalGrants).values({ id, userId: target.id, scope: input.scope, note: input.note, grantedBy: req.auth!.userId });
        await writeAudit(tx, req, { action: 'approval.granted', entityType: 'user', entityId: target.id, after: { scope: input.scope, note: input.note, grantId: id } });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'approval_grants_active_uq')) throw conflict('ALREADY_GRANTED', 'Wewenang ini sudah diberikan ke orang tersebut.');
      throw err;
    }
    return reply.status(201).send({ id });
  });

  app.post<{ Params: { id: string } }>('/approval-grants/:id/revoke', OWNER, async (req) => {
    await db.transaction(async (tx) => {
      const [g] = await tx.select().from(approvalGrants).where(and(eq(approvalGrants.id, req.params.id), isNull(approvalGrants.revokedAt)));
      if (!g) throw notFound('Wewenang tidak ditemukan atau sudah dicabut.');
      await tx.update(approvalGrants).set({ revokedAt: new Date(), revokedBy: req.auth!.userId }).where(eq(approvalGrants.id, g.id));
      await writeAudit(tx, req, { action: 'approval.revoked', entityType: 'user', entityId: g.userId, before: { scope: g.scope, grantId: g.id } });
    });
    return { ok: true };
  });
};
