import { eq, inArray } from 'drizzle-orm';
import type { AccountSummary } from '@pos/shared';
import type { DbOrTx } from '../db/client';
import { roles, userRoles, users } from '../db/schema';
import { badRequest, notFound } from './errors';

type UserRow = typeof users.$inferSelect;

export function toAccountSummary(u: UserRow, roleIds: string[]): AccountSummary {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    isOwner: u.isOwner,
    status: u.status,
    mustChangeCredential: u.mustChangeCredential,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    roleIds,
  };
}

export async function roleIdsByUser(db: DbOrTx, userIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (userIds.length === 0) return map;
  const rows = await db.select().from(userRoles).where(inArray(userRoles.userId, userIds));
  for (const r of rows) map.set(r.userId, [...(map.get(r.userId) ?? []), r.roleId]);
  return map;
}

export async function getUserOr404(db: DbOrTx, id: string): Promise<UserRow> {
  const [u] = await db.select().from(users).where(eq(users.id, id));
  if (!u) throw notFound('Akun tidak ditemukan.');
  return u;
}

export async function assertRolesExist(db: DbOrTx, roleIds: string[]): Promise<void> {
  if (roleIds.length === 0) return;
  const found = await db.select({ id: roles.id }).from(roles).where(inArray(roles.id, roleIds));
  if (found.length !== new Set(roleIds).size) throw badRequest('VALIDATION_ERROR', 'Ada role yang tidak dikenal.', { roleIds: 'Role tidak dikenal.' });
}

export async function setUserRoles(db: DbOrTx, userId: string, outletId: string, roleIds: string[]): Promise<void> {
  await db.delete(userRoles).where(eq(userRoles.userId, userId));
  const unique = [...new Set(roleIds)];
  if (unique.length > 0) await db.insert(userRoles).values(unique.map((roleId) => ({ userId, roleId, outletId })));
}

/** Kode error PostgreSQL untuk pelanggaran unik. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = err as { code?: string; constraint_name?: string; cause?: { code?: string; constraint_name?: string } };
  const code = e.code ?? e.cause?.code;
  const name = e.constraint_name ?? e.cause?.constraint_name;
  return code === '23505' && (!constraint || name === constraint);
}
