import type { FastifyPluginAsync } from 'fastify';
import { asc, count, eq } from 'drizzle-orm';
import { APPROVAL_SCOPES, MODULES, PERMISSIONS, roleCreateSchema, rolePermissionsSchema, type RoleSummary } from '@pos/shared';
import type { Deps } from '../app';
import { rolePermissions, roles, userRoles } from '../db/schema';
import { conflict, notFound } from '../lib/errors';
import { parse } from '../lib/validate';
import { newId } from '../lib/ids';
import { writeAudit } from '../lib/audit';

const OWNER = { config: { access: 'owner' as const } };

export const roleRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.get('/permissions', OWNER, async () => ({ modules: MODULES, permissions: PERMISSIONS, approvalScopes: APPROVAL_SCOPES }));

  app.get('/roles', OWNER, async (): Promise<RoleSummary[]> => {
    const rs = await db.select().from(roles).orderBy(asc(roles.createdAt));
    const perms = await db.select().from(rolePermissions);
    const counts = await db.select({ roleId: userRoles.roleId, n: count() }).from(userRoles).groupBy(userRoles.roleId);
    return rs.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      isSystem: r.isSystem,
      permissionCodes: perms.filter((p) => p.roleId === r.id).map((p) => p.permissionCode).sort(),
      userCount: counts.find((c) => c.roleId === r.id)?.n ?? 0,
    }));
  });

  app.post('/roles', OWNER, async (req, reply) => {
    const input = parse(roleCreateSchema, req.body);
    const slug = input.name
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '_')
      .slice(0, 40);
    const code = `CUSTOM_${slug || 'ROLE'}`;
    const id = newId();
    await db.transaction(async (tx) => {
      const [dupe] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.code, code));
      if (dupe) throw conflict('ROLE_EXISTS', 'Role dengan nama serupa sudah ada.');
      await tx.insert(roles).values({ id, code, name: input.name, description: input.description, isSystem: false });
      await writeAudit(tx, req, { action: 'role.created', entityType: 'role', entityId: id, after: { code, ...input } });
    });
    return reply.status(201).send({ id });
  });

  app.put<{ Params: { id: string } }>('/roles/:id/permissions', OWNER, async (req) => {
    const input = parse(rolePermissionsSchema, req.body);
    await db.transaction(async (tx) => {
      const [role] = await tx.select().from(roles).where(eq(roles.id, req.params.id));
      if (!role) throw notFound('Role tidak ditemukan.');
      const before = (await tx.select().from(rolePermissions).where(eq(rolePermissions.roleId, role.id))).map((p) => p.permissionCode).sort();
      const after = [...new Set(input.permissionCodes)].sort();
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, role.id));
      if (after.length > 0) await tx.insert(rolePermissions).values(after.map((permissionCode) => ({ roleId: role.id, permissionCode })));
      await writeAudit(tx, req, { action: 'role.permissions_changed', entityType: 'role', entityId: role.id, before: { permissionCodes: before }, after: { permissionCodes: after } });
    });
    return { ok: true };
  });
};
