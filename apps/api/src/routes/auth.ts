import type { FastifyPluginAsync } from 'fastify';
import { eq } from 'drizzle-orm';
import { changePasswordSchema, loginSchema, passwordProblem, type MeResponse } from '@pos/shared';
import type { Deps } from '../app';
import { authSessions, outlets, users } from '../db/schema';
import { AppError, badRequest, unauthorized } from '../lib/errors';
import { parse } from '../lib/validate';
import { burnPasswordCheck, hashPassword, verifyPassword } from '../lib/passwords';
import { writeAudit } from '../lib/audit';
import { clearSessionCookie, createSession, revokeUserSessions } from '../auth/sessions';
import { passwordAttemptSucceeded, reservePasswordAttempt } from '../auth/attempts';

// Batas percobaan password ada di ../auth/attempts (dipakai juga oleh ganti password dan PIN).
export { LOGIN_WINDOW_MINUTES, MAX_FAILS_PER_IP, MAX_FAILS_PER_USERNAME } from '../auth/attempts';

const INVALID_LOGIN = 'Username atau password salah.';

export const authRoutes: FastifyPluginAsync<Deps> = async (app, { db, config }) => {
  app.post('/auth/login', { config: { access: 'public' } }, async (req, reply) => {
    const input = parse(loginSchema, req.body);
    const attemptId = await reservePasswordAttempt(db, reply, input.username, req.ip);
    const [user] = await db.select().from(users).where(eq(users.username, input.username)).limit(1);
    const ok = user ? await verifyPassword(user.passwordHash, input.password) : (await burnPasswordCheck(input.password), false);
    if (ok) await passwordAttemptSucceeded(db, attemptId);
    if (!user || !ok) throw unauthorized(INVALID_LOGIN);
    if (user.status !== 'ACTIVE') throw new AppError(403, 'ACCOUNT_DISABLED', 'Akun ini dinonaktifkan. Hubungi Owner.');

    await db.transaction(async (tx) => {
      await createSession(tx, req, reply, user.id, config.sessionTtlDays, config.cookieSecure);
      await tx.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
      await writeAudit(tx, req, { action: 'auth.login', entityType: 'user', entityId: user.id, actorUserId: user.id, outletId: user.outletId });
    });
    return { ok: true, mustChangeCredential: user.mustChangeCredential };
  });

  app.post('/auth/logout', { config: { allowMustChange: true } }, async (req, reply) => {
    const auth = req.auth!;
    await db.transaction(async (tx) => {
      await tx
        .update(authSessions)
        .set({ revokedAt: new Date(), revokedBy: auth.userId, revokeReason: 'LOGOUT' })
        .where(eq(authSessions.id, auth.sessionId));
      await writeAudit(tx, req, { action: 'auth.logout', entityType: 'session', entityId: auth.sessionId });
    });
    clearSessionCookie(reply, config.cookieSecure);
    return { ok: true };
  });

  app.get('/auth/me', { config: { allowMustChange: true } }, async (req): Promise<MeResponse> => {
    const auth = req.auth!;
    const [outlet] = await db.select().from(outlets).where(eq(outlets.id, auth.outletId));
    return {
      user: {
        id: auth.userId,
        username: auth.username,
        displayName: auth.displayName,
        isOwner: auth.isOwner,
        mustChangeCredential: auth.mustChangeCredential,
        employeeId: auth.employeeId,
      },
      permissions: [...auth.permissions].sort(),
      approvalScopes: [...auth.approvalScopes].sort(),
      outlet: { id: auth.outletId, name: outlet?.name ?? '', timezone: outlet?.timezone ?? 'Asia/Jakarta' },
    };
  });

  /** Ganti password sendiri. Sesi lain milik pengguna ini dicabut; sesi saat ini tetap. */
  app.post('/auth/change-password', { config: { allowMustChange: true } }, async (req, reply) => {
    const auth = req.auth!;
    const input = parse(changePasswordSchema, req.body);
    const attemptId = await reservePasswordAttempt(db, reply, auth.username, req.ip);
    const [user] = await db.select().from(users).where(eq(users.id, auth.userId));
    if (!user || !(await verifyPassword(user.passwordHash, input.currentPassword))) {
      throw badRequest('VALIDATION_ERROR', 'Password lama salah.', { currentPassword: 'Password lama salah.' });
    }
    await passwordAttemptSucceeded(db, attemptId);
    const problem = passwordProblem(input.newPassword, user.username);
    if (problem) throw badRequest('VALIDATION_ERROR', problem, { newPassword: problem });
    const passwordHash = await hashPassword(input.newPassword);
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash, mustChangeCredential: false, credentialChangedAt: new Date(), updatedAt: new Date() })
        .where(eq(users.id, user.id));
      const revoked = await revokeUserSessions(tx, user.id, user.id, 'PASSWORD_CHANGED', auth.sessionId);
      await writeAudit(tx, req, {
        action: 'auth.password.changed',
        entityType: 'user',
        entityId: user.id,
        after: { wasTemporary: user.mustChangeCredential, otherSessionsRevoked: revoked },
      });
    });
    return { ok: true };
  });
};
