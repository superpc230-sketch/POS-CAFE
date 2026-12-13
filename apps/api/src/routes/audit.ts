import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, lt, type SQL } from 'drizzle-orm';
import type { AuditLogRow } from '@pos/shared';
import type { Deps } from '../app';
import { auditLogs, users } from '../db/schema';

/** Jenis data privat: isi sebelum/sesudah hanya terlihat oleh Owner (Blueprint §2.5). */
const PRIVATE_ENTITY_TYPES = new Set(['payroll', 'payslip', 'cash_advance', 'employee_compensation']);

export const auditRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.get('/audit-logs', { config: { permission: 'audit.view' } }, async (req): Promise<{ items: AuditLogRow[]; nextBefore: string | null }> => {
    const q = req.query as { limit?: string; before?: string; action?: string; entityType?: string; entityId?: string; actorUserId?: string };
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const conds: SQL[] = [];
    if (q.before) conds.push(lt(auditLogs.id, q.before));
    if (q.action) conds.push(eq(auditLogs.action, q.action));
    if (q.entityType) conds.push(eq(auditLogs.entityType, q.entityType));
    if (q.entityId) conds.push(eq(auditLogs.entityId, q.entityId));
    if (q.actorUserId) conds.push(eq(auditLogs.actorUserId, q.actorUserId));
    const rows = await db
      .select({ a: auditLogs, actorName: users.displayName })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorUserId))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(auditLogs.id))
      .limit(limit + 1);
    const isOwner = req.auth!.isOwner;
    const items = rows.slice(0, limit).map(({ a, actorName }) => {
      const hide = !isOwner && a.entityType !== null && PRIVATE_ENTITY_TYPES.has(a.entityType);
      return {
        id: a.id,
        serverTime: a.serverTime.toISOString(),
        action: a.action,
        entityType: a.entityType,
        entityId: a.entityId,
        actorUserId: a.actorUserId,
        actorName,
        reason: a.reason,
        before: hide ? null : a.beforeData,
        after: hide ? null : a.afterData,
        source: a.source,
        ip: a.ip,
      };
    });
    return { items, nextBefore: rows.length > limit ? (items.at(-1)?.id ?? null) : null };
  });
};
