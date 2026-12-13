/**
 * Tablet POS bersama dan Quick Switch PIN (Blueprint §2.3, doc 05).
 *
 * - Owner mendaftarkan browser tablet sebagai "Tablet POS bersama" (cookie perangkat HttpOnly).
 * - Staf login sekali dengan password di tablet itu, lalu membuat PIN pribadi 6 angka.
 * - Berikutnya staf berganti pengguna cukup dengan nama + PIN. Bukan akun bersama:
 *   setiap aksi tetap tercatat atas nama orangnya.
 * - Batas salah PIN (PROPOSED): 5 kali → dikunci 5 menit, berlipat bila berulang (maks. 60 menit).
 * - Owner tidak memakai PIN (akun Owner punya semua akses; selalu password) — PROPOSED.
 */
import type { FastifyPluginAsync } from 'fastify';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { deviceRegisterSchema, pinSetSchema, quickSwitchLoginSchema, type DeviceRow, type QuickSwitchStatus } from '@pos/shared';
import type { Deps } from '../app';
import { authSessions, deviceUserPins, devices, users } from '../db/schema';
import { AppError, badRequest, conflict, forbidden, notFound, unauthorized } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { hashPassword, verifyPassword } from '../lib/passwords';
import { hashToken, newSessionToken } from '../lib/tokens';
import { userNames } from '../lib/pos';
import { clearDeviceCookie, setDeviceCookie } from '../auth/devices';
import { createSession } from '../auth/sessions';

export const PIN_MAX_FAILS = 5;
export const PIN_LOCK_BASE_MINUTES = 5;
export const PIN_LOCK_MAX_MINUTES = 60;

export function pinLockMinutes(level: number): number {
  return Math.min(PIN_LOCK_BASE_MINUTES * 2 ** Math.max(level - 1, 0), PIN_LOCK_MAX_MINUTES);
}

const WRONG_PIN = 'PIN salah.';

export const deviceRoutes: FastifyPluginAsync<Deps> = async (app, { db, config }) => {
  // ---------------- Perangkat (Owner) ----------------

  app.get('/devices', { config: { access: 'owner' } }, async (req): Promise<DeviceRow[]> => {
    const rows = await db
      .select({
        d: devices,
        pinUserCount: sql<number>`(select count(*)::int from device_user_pins p where p.device_id = ${devices.id})`,
      })
      .from(devices)
      .where(eq(devices.outletId, req.auth!.outletId))
      .orderBy(asc(devices.createdAt));
    const names = await userNames(db, rows.map((r) => r.d.registeredBy));
    return rows.map(({ d, pinUserCount }) => ({
      id: d.id,
      name: d.name,
      createdAt: d.createdAt.toISOString(),
      registeredByName: d.registeredBy ? (names.get(d.registeredBy) ?? null) : null,
      revokedAt: d.revokedAt?.toISOString() ?? null,
      current: req.device?.id === d.id,
      pinUserCount,
    }));
  });

  /** Jadikan browser ini Tablet POS bersama. */
  app.post('/devices/this', { config: { access: 'owner' } }, async (req, reply) => {
    const input = parse(deviceRegisterSchema, req.body);
    if (req.device) throw conflict('ALREADY_REGISTERED', `Perangkat ini sudah terdaftar sebagai "${req.device.name}".`);
    const token = newSessionToken();
    const id = newId();
    await db.transaction(async (tx) => {
      await tx.insert(devices).values({ id, outletId: req.auth!.outletId, name: input.name, deviceTokenHash: hashToken(token), registeredBy: req.auth!.userId });
      // Sesi Owner yang sedang dipakai sekarang ikut ditautkan ke perangkat ini.
      await tx.update(authSessions).set({ deviceId: id }).where(eq(authSessions.id, req.auth!.sessionId));
      await writeAudit(tx, req, { action: 'device.registered', entityType: 'device', entityId: id, after: { name: input.name } });
    });
    setDeviceCookie(reply, token, config.cookieSecure);
    reply.status(201);
    return { id };
  });

  /** Cabut perangkat: Quick Switch di perangkat itu berhenti dan semua sesi di perangkat itu keluar. */
  app.post<{ Params: { id: string } }>('/devices/:id/revoke', { config: { access: 'owner' } }, async (req, reply) => {
    let wasCurrent = false;
    await db.transaction(async (tx) => {
      const [d] = await tx
        .select()
        .from(devices)
        .where(and(eq(devices.id, req.params.id), eq(devices.outletId, req.auth!.outletId)))
        .for('update');
      if (!d) throw notFound('Perangkat tidak ditemukan.');
      if (d.revokedAt) return;
      wasCurrent = req.device?.id === d.id;
      await tx.update(devices).set({ revokedAt: new Date() }).where(eq(devices.id, d.id));
      const res = await tx
        .update(authSessions)
        .set({ revokedAt: sql`now()`, revokedBy: req.auth!.userId, revokeReason: 'DEVICE_REVOKED' })
        .where(and(eq(authSessions.deviceId, d.id), isNull(authSessions.revokedAt), sql`${authSessions.id} <> ${req.auth!.sessionId}`))
        .returning({ id: authSessions.id });
      await tx.update(authSessions).set({ deviceId: null }).where(eq(authSessions.id, req.auth!.sessionId));
      await tx.delete(deviceUserPins).where(eq(deviceUserPins.deviceId, d.id));
      await writeAudit(tx, req, { action: 'device.revoked', entityType: 'device', entityId: d.id, after: { name: d.name, sessionsRevoked: res.length } });
    });
    if (wasCurrent) clearDeviceCookie(reply, config.cookieSecure);
    return { ok: true };
  });

  // ---------------- Quick Switch ----------------

  /** Status untuk layar masuk: apakah ini tablet bersama, dan siapa saja yang bisa masuk dengan PIN. */
  app.get('/quick-switch', { config: { access: 'public' } }, async (req): Promise<QuickSwitchStatus> => {
    const device = req.device;
    let list: QuickSwitchStatus['users'] = [];
    if (device) {
      const rows = await db
        .select({ userId: users.id, displayName: users.displayName, lockedUntil: deviceUserPins.lockedUntil })
        .from(deviceUserPins)
        .innerJoin(users, eq(users.id, deviceUserPins.userId))
        .where(and(eq(deviceUserPins.deviceId, device.id), eq(users.status, 'ACTIVE'), eq(users.isOwner, false), eq(users.mustChangeCredential, false)))
        .orderBy(asc(users.displayName));
      const now = Date.now();
      list = rows.map((r) => ({ userId: r.userId, displayName: r.displayName, lockedUntil: r.lockedUntil && r.lockedUntil.getTime() > now ? r.lockedUntil.toISOString() : null }));
    }
    let me: QuickSwitchStatus['me'] = null;
    if (req.auth) {
      const canUsePin = !!device && !req.auth.isOwner;
      const hasPin = canUsePin ? list.some((u) => u.userId === req.auth!.userId) : false;
      me = { hasPin, canUsePin };
    }
    return { device: device ? { id: device.id, name: device.name } : null, users: list, me };
  });

  /** Buat/ganti PIN pribadi untuk tablet ini. Wajib konfirmasi password. */
  app.put('/quick-switch/pin', async (req) => {
    const input = parse(pinSetSchema, req.body);
    const auth = req.auth!;
    if (!req.device) throw badRequest('NOT_SHARED_DEVICE', 'PIN hanya bisa dibuat di Tablet POS bersama yang sudah didaftarkan Owner.');
    if (auth.isOwner) throw forbidden('Akun Owner selalu masuk dengan password, tidak memakai PIN.');
    const [user] = await db.select().from(users).where(eq(users.id, auth.userId));
    if (!user || !(await verifyPassword(user.passwordHash, input.password))) {
      throw badRequest('VALIDATION_ERROR', 'Password salah.', { password: 'Password salah.' });
    }
    const pinHash = await hashPassword(input.pin);
    const deviceId = req.device.id;
    await db.transaction(async (tx) => {
      await tx
        .insert(deviceUserPins)
        .values({ deviceId, userId: auth.userId, pinHash })
        .onConflictDoUpdate({
          target: [deviceUserPins.deviceId, deviceUserPins.userId],
          set: { pinHash, failedAttempts: 0, lockLevel: 0, lockedUntil: null, updatedAt: new Date() },
        });
      await writeAudit(tx, req, { action: 'auth.pin.set', entityType: 'device', entityId: deviceId });
    });
    return { ok: true };
  });

  app.post('/quick-switch/pin/remove', async (req) => {
    if (!req.device) throw badRequest('NOT_SHARED_DEVICE', 'Perangkat ini bukan Tablet POS bersama.');
    const deviceId = req.device.id;
    await db.transaction(async (tx) => {
      await tx.delete(deviceUserPins).where(and(eq(deviceUserPins.deviceId, deviceId), eq(deviceUserPins.userId, req.auth!.userId)));
      await writeAudit(tx, req, { action: 'auth.pin.removed', entityType: 'device', entityId: deviceId });
    });
    return { ok: true };
  });

  /** Masuk dengan PIN di tablet bersama. Pengguna sebelumnya di tablet ini otomatis keluar. */
  app.post('/quick-switch/login', { config: { access: 'public' } }, async (req, reply) => {
    const input = parse(quickSwitchLoginSchema, req.body);
    const device = req.device;
    if (!device) throw forbidden('Masuk dengan PIN hanya bisa di Tablet POS bersama.');

    const [row] = await db
      .select({ pin: deviceUserPins, user: users })
      .from(deviceUserPins)
      .innerJoin(users, eq(users.id, deviceUserPins.userId))
      .where(and(eq(deviceUserPins.deviceId, device.id), eq(deviceUserPins.userId, input.userId)));
    if (!row || row.user.outletId !== device.outletId) throw unauthorized('Pengguna ini belum membuat PIN di tablet ini. Masuk dengan password dulu.');
    if (row.user.status !== 'ACTIVE') throw new AppError(403, 'ACCOUNT_DISABLED', 'Akun ini dinonaktifkan. Hubungi Owner.');
    if (row.user.isOwner || row.user.mustChangeCredential) throw unauthorized('Akun ini harus masuk dengan password.');
    if (row.pin.lockedUntil && row.pin.lockedUntil.getTime() > Date.now()) {
      const mins = Math.ceil((row.pin.lockedUntil.getTime() - Date.now()) / 60_000);
      reply.header('Retry-After', String(mins * 60));
      throw new AppError(429, 'PIN_LOCKED', `PIN terkunci karena terlalu banyak salah. Coba lagi dalam ${mins} menit, atau masuk dengan password.`);
    }

    const ok = await verifyPassword(row.pin.pinHash, input.pin);
    if (!ok) {
      const fails = row.pin.failedAttempts + 1;
      const lock = fails >= PIN_MAX_FAILS;
      const level = lock ? row.pin.lockLevel + 1 : row.pin.lockLevel;
      const lockedUntil = lock ? new Date(Date.now() + pinLockMinutes(level) * 60_000) : null;
      await db.transaction(async (tx) => {
        await tx
          .update(deviceUserPins)
          .set({ failedAttempts: lock ? 0 : fails, lockLevel: level, lockedUntil, updatedAt: new Date() })
          .where(and(eq(deviceUserPins.deviceId, device.id), eq(deviceUserPins.userId, row.user.id)));
        await writeAudit(tx, req, {
          action: lock ? 'auth.pin.locked' : 'auth.pin.failed',
          entityType: 'user',
          entityId: row.user.id,
          outletId: device.outletId,
          actorUserId: null,
          after: { device: device.name, attempt: fails, lockedMinutes: lock ? pinLockMinutes(level) : null },
        });
      });
      if (lock) throw new AppError(429, 'PIN_LOCKED', `PIN salah ${PIN_MAX_FAILS} kali. PIN dikunci ${pinLockMinutes(level)} menit.`);
      throw unauthorized(`${WRONG_PIN} Sisa percobaan: ${PIN_MAX_FAILS - fails}.`);
    }

    await db.transaction(async (tx) => {
      // Satu tablet = satu pengguna aktif. Pengguna sebelumnya keluar dari tablet ini.
      await tx
        .update(authSessions)
        .set({ revokedAt: sql`now()`, revokedBy: row.user.id, revokeReason: 'QUICK_SWITCH' })
        .where(and(eq(authSessions.deviceId, device.id), isNull(authSessions.revokedAt)));
      await createSession(tx, req, reply, row.user.id, config.sessionTtlDays, config.cookieSecure);
      await tx
        .update(deviceUserPins)
        .set({ failedAttempts: 0, lockLevel: 0, lockedUntil: null, lastUsedAt: new Date() })
        .where(and(eq(deviceUserPins.deviceId, device.id), eq(deviceUserPins.userId, row.user.id)));
      await tx.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, row.user.id));
      await writeAudit(tx, req, {
        action: 'auth.pin.login',
        entityType: 'user',
        entityId: row.user.id,
        actorUserId: row.user.id,
        outletId: device.outletId,
        after: { device: device.name },
      });
    });
    return { ok: true };
  });
};
