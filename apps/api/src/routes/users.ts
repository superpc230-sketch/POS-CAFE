import type { FastifyPluginAsync } from 'fastify';
import { and, asc, count, eq, ne, sql } from 'drizzle-orm';
import { createOwnerSchema, reasonSchema, setUserRolesSchema, type AccountSummary, type TemporaryCredentialResponse } from '@pos/shared';
import type { Deps } from '../app';
import { employees, users, deviceUserPins } from '../db/schema';
import { badRequest, conflict } from '../lib/errors';
import { parse } from '../lib/validate';
import { newId } from '../lib/ids';
import { writeAudit } from '../lib/audit';
import { generateTemporaryPassword, hashPassword } from '../lib/passwords';
import { assertRolesExist, getUserOr404, isUniqueViolation, roleIdsByUser, setUserRoles, toAccountSummary } from '../lib/accounts';
import { revokeUserSessions } from '../auth/sessions';

const OWNER = { config: { access: 'owner' as const } };

export const userRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.get('/users', OWNER, async (req): Promise<AccountSummary[]> => {
    const rows = await db.select().from(users).where(eq(users.outletId, req.auth!.outletId)).orderBy(asc(users.displayName));
    const roleMap = await roleIdsByUser(db, rows.map((r) => r.id));
    return rows.map((u) => toAccountSummary(u, roleMap.get(u.id) ?? []));
  });

  /** Owner tambahan hanya bisa dibuat oleh Owner yang sudah login (Blueprint §2.1 no. 5). */
  app.post('/users/owners', OWNER, async (req, reply): Promise<TemporaryCredentialResponse> => {
    const input = parse(createOwnerSchema, req.body);
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const id = newId();
    try {
      await db.transaction(async (tx) => {
        await tx.insert(users).values({
          id,
          outletId: req.auth!.outletId,
          username: input.username,
          displayName: input.displayName,
          passwordHash,
          isOwner: true,
          mustChangeCredential: true,
          createdBy: req.auth!.userId,
        });
        await writeAudit(tx, req, { action: 'user.owner_created', entityType: 'user', entityId: id, after: input });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'users_username_uq')) throw conflict('USERNAME_TAKEN', 'Username sudah dipakai. Pilih username lain.');
      throw err;
    }
    reply.status(201);
    return { user: toAccountSummary((await getUserOr404(db, id)), []), temporaryPassword };
  });

  /** Reset credential: password lama tidak pernah ditampilkan; Owner memberi password sementara baru. */
  app.post<{ Params: { id: string } }>('/users/:id/reset-credential', OWNER, async (req): Promise<TemporaryCredentialResponse> => {
    const target = await getUserOr404(db, req.params.id);
    if (target.id === req.auth!.userId) throw badRequest('SELF_RESET', 'Untuk akun sendiri, gunakan menu Ganti Password.');
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    await db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash, mustChangeCredential: true, updatedAt: new Date() }).where(eq(users.id, target.id));
      const revoked = await revokeUserSessions(tx, target.id, req.auth!.userId, 'CREDENTIAL_RESET');
      // PIN Quick Switch ikut dihapus: setelah reset, orang itu harus login password lalu membuat PIN baru.
      const pins = await tx.delete(deviceUserPins).where(eq(deviceUserPins.userId, target.id)).returning({ deviceId: deviceUserPins.deviceId });
      await writeAudit(tx, req, { action: 'user.credential_reset', entityType: 'user', entityId: target.id, after: { sessionsRevoked: revoked, pinsRemoved: pins.length } });
    });
    const roleMap = await roleIdsByUser(db, [target.id]);
    return { user: toAccountSummary(await getUserOr404(db, target.id), roleMap.get(target.id) ?? []), temporaryPassword };
  });

  app.post<{ Params: { id: string } }>('/users/:id/disable', OWNER, async (req) => {
    const { reason } = parse(reasonSchema, req.body);
    const target = await getUserOr404(db, req.params.id);
    if (target.id === req.auth!.userId) throw badRequest('SELF_DISABLE', 'Anda tidak bisa menonaktifkan akun sendiri.');
    await db.transaction(async (tx) => {
      if (target.isOwner) {
        // Kunci agar dua Owner tidak saling menonaktifkan bersamaan hingga tidak ada Owner aktif.
        await tx.execute(sql`select pg_advisory_xact_lock(777001)`);
        const [others] = await tx
          .select({ n: count() })
          .from(users)
          .where(and(eq(users.isOwner, true), eq(users.status, 'ACTIVE'), ne(users.id, target.id)));
        if ((others?.n ?? 0) === 0) throw badRequest('LAST_OWNER', 'Harus selalu ada minimal satu Owner aktif.');
      }
      await tx.update(users).set({ status: 'DISABLED', updatedAt: new Date() }).where(eq(users.id, target.id));
      const revoked = await revokeUserSessions(tx, target.id, req.auth!.userId, 'ACCOUNT_DISABLED');
      await writeAudit(tx, req, { action: 'user.disabled', entityType: 'user', entityId: target.id, reason, after: { sessionsRevoked: revoked } });
    });
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/users/:id/enable', OWNER, async (req) => {
    const { reason } = parse(reasonSchema, req.body);
    const target = await getUserOr404(db, req.params.id);
    if (target.employeeId) {
      const [emp] = await db.select({ status: employees.status }).from(employees).where(eq(employees.id, target.employeeId));
      if (emp?.status === 'INACTIVE') throw badRequest('EMPLOYEE_INACTIVE', 'Karyawan ini berstatus nonaktif. Aktifkan karyawannya terlebih dahulu.');
    }
    await db.transaction(async (tx) => {
      await tx.update(users).set({ status: 'ACTIVE', updatedAt: new Date() }).where(eq(users.id, target.id));
      await writeAudit(tx, req, { action: 'user.enabled', entityType: 'user', entityId: target.id, reason });
    });
    return { ok: true };
  });

  app.put<{ Params: { id: string } }>('/users/:id/roles', OWNER, async (req) => {
    const input = parse(setUserRolesSchema, req.body);
    const target = await getUserOr404(db, req.params.id);
    if (target.isOwner) throw badRequest('OWNER_HAS_ALL', 'Owner sudah memiliki akses penuh; tidak perlu role.');
    await assertRolesExist(db, input.roleIds);
    await db.transaction(async (tx) => {
      const before = (await roleIdsByUser(tx, [target.id])).get(target.id) ?? [];
      await setUserRoles(tx, target.id, target.outletId, input.roleIds);
      await writeAudit(tx, req, { action: 'user.roles_changed', entityType: 'user', entityId: target.id, before: { roleIds: before }, after: { roleIds: input.roleIds } });
    });
    return { ok: true };
  });
};
