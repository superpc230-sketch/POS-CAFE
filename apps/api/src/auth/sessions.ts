import type { FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { APPROVAL_SCOPE_CODES, PERMISSION_CODES } from '@pos/shared';
import type { DbOrTx } from '../db/client';
import { approvalGrants, authSessions, rolePermissions, userRoles, users } from '../db/schema';
import { newId } from '../lib/ids';
import { hashToken, newSessionToken } from '../lib/tokens';

export const SESSION_COOKIE = 'pos_sid';

export interface AuthContext {
  userId: string;
  sessionId: string;
  outletId: string;
  employeeId: string | null;
  username: string;
  displayName: string;
  isOwner: boolean;
  mustChangeCredential: boolean;
  permissions: Set<string>;
  approvalScopes: Set<string>;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
  }
}

/** Izin peran dan wewenang approval seorang pengguna (Owner: semuanya). */
export async function loadUserGrants(db: DbOrTx, userId: string, isOwner: boolean): Promise<{ permissions: Set<string>; approvalScopes: Set<string> }> {
  if (isOwner) return { permissions: new Set(PERMISSION_CODES), approvalScopes: new Set(APPROVAL_SCOPE_CODES) };
  const [perms, grants] = await Promise.all([
    db
      .selectDistinct({ code: rolePermissions.permissionCode })
      .from(userRoles)
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
      .where(eq(userRoles.userId, userId)),
    db
      .select({ scope: approvalGrants.scope })
      .from(approvalGrants)
      .where(and(eq(approvalGrants.userId, userId), isNull(approvalGrants.revokedAt))),
  ]);
  return { permissions: new Set(perms.map((p) => p.code)), approvalScopes: new Set(grants.map((g) => g.scope)) };
}

export async function loadAuthContext(db: DbOrTx, token: string): Promise<AuthContext | null> {
  const rows = await db
    .select({
      sessionId: authSessions.id,
      lastSeenAt: authSessions.lastSeenAt,
      userId: users.id,
      outletId: users.outletId,
      employeeId: users.employeeId,
      username: users.username,
      displayName: users.displayName,
      isOwner: users.isOwner,
      mustChangeCredential: users.mustChangeCredential,
    })
    .from(authSessions)
    .innerJoin(users, eq(users.id, authSessions.userId))
    .where(
      and(
        eq(authSessions.tokenHash, hashToken(token)),
        isNull(authSessions.revokedAt),
        gt(authSessions.expiresAt, sql`now()`),
        eq(users.status, 'ACTIVE'),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;

  const { permissions, approvalScopes } = await loadUserGrants(db, row.userId, row.isOwner);

  // Perbarui "terakhir aktif" paling sering sekali per menit.
  if (Date.now() - row.lastSeenAt.getTime() > 60_000) {
    await db.update(authSessions).set({ lastSeenAt: sql`now()` }).where(eq(authSessions.id, row.sessionId));
  }

  return {
    userId: row.userId,
    sessionId: row.sessionId,
    outletId: row.outletId,
    employeeId: row.employeeId,
    username: row.username,
    displayName: row.displayName,
    isOwner: row.isOwner,
    mustChangeCredential: row.mustChangeCredential,
    permissions,
    approvalScopes,
  };
}

export async function createSession(
  db: DbOrTx,
  req: FastifyRequest,
  reply: FastifyReply,
  userId: string,
  ttlDays: number,
  cookieSecure: boolean,
): Promise<string> {
  const token = newSessionToken();
  const id = newId();
  const expiresAt = new Date(Date.now() + ttlDays * 86_400_000);
  await db.insert(authSessions).values({
    id,
    userId,
    // Sesi yang dibuat di Tablet POS bersama ditautkan ke perangkatnya (dicabut bila perangkat dicabut).
    deviceId: req.device?.id ?? null,
    tokenHash: hashToken(token),
    ip: req.ip,
    userAgent: req.headers['user-agent']?.slice(0, 300) ?? null,
    expiresAt,
  });
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: cookieSecure,
    sameSite: 'strict',
    path: '/',
    expires: expiresAt,
  });
  return id;
}

export function clearSessionCookie(reply: FastifyReply, cookieSecure: boolean): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/', httpOnly: true, secure: cookieSecure, sameSite: 'strict' });
}

/** Cabut semua sesi aktif milik seorang pengguna (opsional: kecuali satu sesi). */
export async function revokeUserSessions(
  db: DbOrTx,
  userId: string,
  revokedBy: string | null,
  reason: string,
  exceptSessionId?: string,
): Promise<number> {
  const conditions = [eq(authSessions.userId, userId), isNull(authSessions.revokedAt)];
  if (exceptSessionId) conditions.push(sql`${authSessions.id} <> ${exceptSessionId}`);
  const res = await db
    .update(authSessions)
    .set({ revokedAt: sql`now()`, revokedBy, revokeReason: reason })
    .where(and(...conditions))
    .returning({ id: authSessions.id });
  return res.length;
}
