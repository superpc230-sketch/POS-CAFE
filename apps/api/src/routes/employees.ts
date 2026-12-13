import type { FastifyPluginAsync } from 'fastify';
import { asc, eq } from 'drizzle-orm';
import { createAccountSchema, employeeCreateSchema, employeeUpdateSchema, type EmployeeRow, type TemporaryCredentialResponse } from '@pos/shared';
import type { Deps } from '../app';
import { employees, users } from '../db/schema';
import { badRequest, conflict, notFound } from '../lib/errors';
import { parse } from '../lib/validate';
import { newId } from '../lib/ids';
import { writeAudit } from '../lib/audit';
import { generateTemporaryPassword, hashPassword } from '../lib/passwords';
import { assertRolesExist, isUniqueViolation, roleIdsByUser, setUserRoles, toAccountSummary } from '../lib/accounts';
import { revokeUserSessions } from '../auth/sessions';

const OWNER = { config: { access: 'owner' as const } };

/**
 * Manajemen Karyawan (Blueprint §2.2). Hanya Owner.
 * Data gaji belum ada di Fase 0; ketika ditambahkan (Fase 6) wajib endpoint terpisah dengan izin khusus.
 */
export const employeeRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.get('/employees', OWNER, async (req): Promise<EmployeeRow[]> => {
    const rows = await db
      .select({ e: employees, u: users })
      .from(employees)
      .leftJoin(users, eq(users.employeeId, employees.id))
      .where(eq(employees.outletId, req.auth!.outletId))
      .orderBy(asc(employees.fullName));
    const roleMap = await roleIdsByUser(db, rows.flatMap((r) => (r.u ? [r.u.id] : [])));
    return rows.map(({ e, u }) => ({
      id: e.id,
      fullName: e.fullName,
      position: e.position,
      phone: e.phone,
      startDate: e.startDate,
      status: e.status,
      createdAt: e.createdAt.toISOString(),
      account: u ? toAccountSummary(u, roleMap.get(u.id) ?? []) : null,
    }));
  });

  app.post('/employees', OWNER, async (req, reply) => {
    const input = parse(employeeCreateSchema, req.body);
    const id = newId();
    await db.transaction(async (tx) => {
      await tx.insert(employees).values({ id, outletId: req.auth!.outletId, ...input, createdBy: req.auth!.userId });
      await writeAudit(tx, req, { action: 'employee.created', entityType: 'employee', entityId: id, after: input });
    });
    return reply.status(201).send({ id });
  });

  app.patch<{ Params: { id: string } }>('/employees/:id', OWNER, async (req) => {
    const input = parse(employeeUpdateSchema, req.body);
    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(employees).where(eq(employees.id, req.params.id));
      if (!before) throw notFound('Karyawan tidak ditemukan.');
      const patch = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
      await tx.update(employees).set({ ...patch, updatedAt: new Date() }).where(eq(employees.id, before.id));
      // Nama di akun login mengikuti nama karyawan.
      if (input.fullName && input.fullName !== before.fullName) {
        await tx.update(users).set({ displayName: input.fullName, updatedAt: new Date() }).where(eq(users.employeeId, before.id));
      }

      // Karyawan nonaktif: akunnya ikut dinonaktifkan dan semua sesinya dicabut.
      if (input.status === 'INACTIVE' && before.status !== 'INACTIVE') {
        const [acct] = await tx.select().from(users).where(eq(users.employeeId, before.id));
        if (acct && acct.status === 'ACTIVE') {
          await tx.update(users).set({ status: 'DISABLED', updatedAt: new Date() }).where(eq(users.id, acct.id));
          await revokeUserSessions(tx, acct.id, req.auth!.userId, 'EMPLOYEE_INACTIVE');
          await writeAudit(tx, req, { action: 'user.disabled', entityType: 'user', entityId: acct.id, reason: 'Karyawan dinonaktifkan' });
        }
      }
      await writeAudit(tx, req, { action: 'employee.updated', entityType: 'employee', entityId: before.id, before, after: patch });
    });
    return { ok: true };
  });

  /** Buat akun untuk karyawan. Password sementara ditampilkan sekali; karyawan wajib menggantinya saat login pertama. */
  app.post<{ Params: { id: string } }>('/employees/:id/account', OWNER, async (req, reply): Promise<TemporaryCredentialResponse> => {
    const input = parse(createAccountSchema, req.body);
    const auth = req.auth!;
    const [emp] = await db.select().from(employees).where(eq(employees.id, req.params.id));
    if (!emp) throw notFound('Karyawan tidak ditemukan.');
    if (emp.status !== 'ACTIVE') throw badRequest('EMPLOYEE_INACTIVE', 'Karyawan berstatus nonaktif.');
    await assertRolesExist(db, input.roleIds);

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const userId = newId();
    try {
      await db.transaction(async (tx) => {
        const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.employeeId, emp.id));
        if (existing) throw conflict('ACCOUNT_EXISTS', 'Karyawan ini sudah punya akun.');
        await tx.insert(users).values({
          id: userId,
          outletId: auth.outletId,
          username: input.username,
          displayName: emp.fullName,
          passwordHash,
          employeeId: emp.id,
          mustChangeCredential: true,
          createdBy: auth.userId,
        });
        await setUserRoles(tx, userId, auth.outletId, input.roleIds);
        await writeAudit(tx, req, {
          action: 'user.created',
          entityType: 'user',
          entityId: userId,
          after: { username: input.username, employeeId: emp.id, roleIds: input.roleIds },
        });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'users_username_uq')) {
        throw conflict('USERNAME_TAKEN', 'Username sudah dipakai. Pilih username lain.');
      }
      throw err;
    }
    const [created] = await db.select().from(users).where(eq(users.id, userId));
    reply.status(201);
    return { user: toAccountSummary(created!, input.roleIds), temporaryPassword };
  });
};
