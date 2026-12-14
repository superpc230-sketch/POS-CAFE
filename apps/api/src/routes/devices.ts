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
import { and, asc, eq, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { deviceRegisterSchema, pinSetSchema, quickSwitchLoginSchema, resumeSchema, type DeviceRow, type QuickSwitchStatus } from '@pos/shared';
import type { Deps } from '../app';
import { authSessions, deviceUserKeys, deviceUserPins, devices, users } from '../db/schema';
import { AppError, badRequest, conflict, forbidden, notFound, unauthorized } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { hashPassword, verifyPassword } from '../lib/passwords';
import { passwordAttemptSucceeded, reservePasswordAttempt } from '../auth/attempts';
import { hashToken, newSessionToken } from '../lib/tokens';
import { userNames } from '../lib/pos';
import { clearDeviceCookie, setDeviceCookie } from '../auth/devices';
import { createSession } from '../auth/sessions';
import { challengeValid, ensureDeviceKey, findDeviceKey, newChallenge, verifyResume } from '../lib/device-keys';
import { openIssueCounts } from '../lib/pos-sync';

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
    const issues = await openIssueCounts(db, req.auth!.outletId);
    return rows.map(({ d, pinUserCount }) => ({
      id: d.id,
      name: d.name,
      createdAt: d.createdAt.toISOString(),
      registeredByName: d.registeredBy ? (names.get(d.registeredBy) ?? null) : null,
      revokedAt: d.revokedAt?.toISOString() ?? null,
      current: req.device?.id === d.id,
      pinUserCount,
      billPrefix: d.billPrefix,
      isOfflinePos: d.isOfflinePos && !d.revokedAt,
      lastSyncAt: d.lastSyncAt?.toISOString() ?? null,
      pendingCount: d.pendingCount,
      openIssues: issues.get(d.id) ?? 0,
      appVersion: d.appVersion,
      lastSyncError: d.lastSyncError,
    }));
  });

  /** Jadikan browser ini Tablet POS bersama. */
  app.post('/devices/this', { config: { access: 'owner' } }, async (req, reply) => {
    const input = parse(deviceRegisterSchema, req.body);
    if (req.device) throw conflict('ALREADY_REGISTERED', `Perangkat ini sudah terdaftar sebagai "${req.device.name}".`);
    const token = newSessionToken();
    const id = newId();
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      // Huruf nomor tagihan berikutnya (A, B, …) dan peran Tablet POS offline bila belum ada (PROPOSED).
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`devices:${outletId}`}))`);
      const [{ n, hasOffline }] = (await tx.execute(
        sql`select count(*)::int + 1 as n, bool_or(is_offline_pos and revoked_at is null) as "hasOffline" from devices where outlet_id = ${outletId}`,
      )) as unknown as [{ n: number; hasOffline: boolean | null }];
      const [{ prefix }] = (await tx.execute(sql`select device_bill_prefix(${n}::int) as prefix`)) as unknown as [{ prefix: string }];
      await tx.insert(devices).values({
        id,
        outletId,
        name: input.name,
        deviceTokenHash: hashToken(token),
        registeredBy: req.auth!.userId,
        billPrefix: prefix,
        isOfflinePos: !hasOffline,
      });
      // Sesi Owner yang sedang dipakai sekarang ikut ditautkan ke perangkat ini.
      await tx.update(authSessions).set({ deviceId: id }).where(eq(authSessions.id, req.auth!.sessionId));
      await writeAudit(tx, req, { action: 'device.registered', entityType: 'device', entityId: id, after: { name: input.name, billPrefix: prefix, offlinePos: !hasOffline } });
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
      await tx.delete(deviceUserKeys).where(eq(deviceUserKeys.deviceId, d.id));
      await writeAudit(tx, req, { action: 'device.revoked', entityType: 'device', entityId: d.id, after: { name: d.name, sessionsRevoked: res.length } });
    });
    if (wasCurrent) clearDeviceCookie(reply, config.cookieSecure);
    return { ok: true };
  });

  /**
   * Pilih tablet yang boleh bekerja saat internet mati (hanya satu per outlet, PROPOSED).
   * Tablet lama tetap boleh mengirim sisa antreannya.
   */
  app.post<{ Params: { id: string } }>('/devices/:id/offline-pos', { config: { access: 'owner' } }, async (req) => {
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`devices:${outletId}`}))`);
      const rows = await tx.select().from(devices).where(eq(devices.outletId, outletId)).for('update');
      const target = rows.find((r) => r.id === req.params.id);
      if (!target) throw notFound('Perangkat tidak ditemukan.');
      if (target.revokedAt) throw badRequest('DEVICE_REVOKED', 'Perangkat ini sudah dicabut.');
      if (target.isOfflinePos) return;
      const previous = rows.find((r) => r.isOfflinePos && !r.revokedAt);
      if (previous) await tx.update(devices).set({ isOfflinePos: false }).where(eq(devices.id, previous.id));
      await tx.update(devices).set({ isOfflinePos: true }).where(eq(devices.id, target.id));
      await writeAudit(tx, req, {
        action: 'device.offline_pos.set',
        entityType: 'device',
        entityId: target.id,
        before: previous ? { offlinePos: previous.name, pendingCount: previous.pendingCount } : null,
        after: { offlinePos: target.name },
      });
    });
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
    return { device: device ? { id: device.id, name: device.name, isOfflinePos: device.isOfflinePos, billPrefix: device.billPrefix } : null, users: list, me };
  });

  /** Buat/ganti PIN pribadi untuk tablet ini. Wajib konfirmasi password. */
  app.put('/quick-switch/pin', async (req, reply) => {
    const input = parse(pinSetSchema, req.body);
    const auth = req.auth!;
    if (!req.device) throw badRequest('NOT_SHARED_DEVICE', 'PIN hanya bisa dibuat di Tablet POS bersama yang sudah didaftarkan Owner.');
    if (auth.isOwner) throw forbidden('Akun Owner selalu masuk dengan password, tidak memakai PIN.');
    const attemptId = await reservePasswordAttempt(db, reply, auth.username, req.ip);
    const [user] = await db.select().from(users).where(eq(users.id, auth.userId));
    if (!user || !(await verifyPassword(user.passwordHash, input.password))) {
      throw badRequest('VALIDATION_ERROR', 'Password salah.', { password: 'Password salah.' });
    }
    await passwordAttemptSucceeded(db, attemptId);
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

    // Ambil satu "jatah percobaan" secara atomik sebelum PIN diperiksa. Tebakan yang dikirim bersamaan
    // masing-masing mendapat nomor urut, jadi paling banyak 5 yang sampai ke pemeriksaan PIN.
    const pinWhere = and(eq(deviceUserPins.deviceId, device.id), eq(deviceUserPins.userId, row.user.id));
    const [slot] = await db
      .update(deviceUserPins)
      .set({ failedAttempts: sql`${deviceUserPins.failedAttempts} + 1`, updatedAt: new Date() })
      .where(
        and(
          pinWhere,
          lt(deviceUserPins.failedAttempts, PIN_MAX_FAILS),
          or(isNull(deviceUserPins.lockedUntil), lte(deviceUserPins.lockedUntil, sql`now()`)),
        ),
      )
      .returning({ failedAttempts: deviceUserPins.failedAttempts, lockLevel: deviceUserPins.lockLevel });
    if (!slot) {
      reply.header('Retry-After', '60');
      throw new AppError(429, 'PIN_LOCKED', 'PIN terkunci karena terlalu banyak salah. Coba lagi nanti, atau masuk dengan password.');
    }

    const ok = await verifyPassword(row.pin.pinHash, input.pin);
    if (!ok) {
      const fails = slot.failedAttempts;
      const lock = fails >= PIN_MAX_FAILS;
      const level = lock ? slot.lockLevel + 1 : slot.lockLevel;
      const lockedUntil = lock ? new Date(Date.now() + pinLockMinutes(level) * 60_000) : null;
      await db.transaction(async (tx) => {
        await tx
          .update(deviceUserPins)
          .set(lock ? { failedAttempts: 0, lockLevel: level, lockedUntil, updatedAt: new Date() } : { updatedAt: new Date() })
          .where(pinWhere);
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

  // ---------------- Kunci offline & lanjut sesi (Fase 2) ----------------

  /**
   * Kunci pribadi pengguna untuk Tablet POS offline. Tablet menyimpannya terkunci dengan PIN,
   * lalu memakainya untuk menandatangani aksi saat offline.
   */
  app.post('/quick-switch/key', async (req) => {
    const auth = req.auth!;
    const device = req.device;
    if (!device || !device.isOfflinePos) throw new AppError(403, 'NOT_OFFLINE_POS', 'Kunci offline hanya untuk Tablet POS offline yang dipilih Owner.');
    if (device.outletId !== auth.outletId) throw forbidden();
    const key = await db.transaction(async (tx) => {
      const k = await ensureDeviceKey(tx, device.id, auth.userId);
      if (k.created) await writeAudit(tx, req, { action: 'device.offline_key.issued', entityType: 'device', entityId: device.id, after: { device: device.name } });
      return k.secret;
    });
    return { deviceId: device.id, userId: auth.userId, deviceKey: key };
  });

  /** Tantangan sekali pakai (2 menit) untuk melanjutkan sesi server setelah masuk dengan PIN saat offline. */
  app.post('/quick-switch/challenge', { config: { access: 'public' } }, async (req) => {
    const device = req.device;
    if (!device || !device.isOfflinePos) throw new AppError(403, 'NOT_OFFLINE_POS', 'Hanya untuk Tablet POS offline.');
    return { challenge: newChallenge(device.id) };
  });

  /**
   * Pengguna yang masuk dengan PIN saat offline mendapat sesi server lagi begitu internet kembali,
   * dengan membuktikan bahwa tablet memegang kuncinya (yang hanya terbuka dengan PIN-nya).
   */
  app.post('/quick-switch/resume', { config: { access: 'public' } }, async (req, reply) => {
    const input = parse(resumeSchema, req.body);
    const device = req.device;
    if (!device || !device.isOfflinePos) throw new AppError(403, 'NOT_OFFLINE_POS', 'Hanya untuk Tablet POS offline.');
    if (!challengeValid(device.id, input.challenge)) throw unauthorized('Tantangan kedaluwarsa. Coba lagi.');
    const [user] = await db.select().from(users).where(eq(users.id, input.userId));
    const key = user ? await findDeviceKey(db, device.id, user.id) : null;
    if (!user || !key || user.outletId !== device.outletId || !verifyResume(key, device.id, user.id, input.challenge, input.sig)) {
      throw unauthorized('Tidak bisa melanjutkan. Masuk dengan PIN atau password.');
    }
    if (user.status !== 'ACTIVE') throw new AppError(403, 'ACCOUNT_DISABLED', 'Akun ini dinonaktifkan. Hubungi Owner.');
    if (user.isOwner || user.mustChangeCredential) throw unauthorized('Akun ini harus masuk dengan password.');
    await db.transaction(async (tx) => {
      await tx
        .update(authSessions)
        .set({ revokedAt: sql`now()`, revokedBy: user.id, revokeReason: 'QUICK_SWITCH' })
        .where(and(eq(authSessions.deviceId, device.id), isNull(authSessions.revokedAt)));
      await createSession(tx, req, reply, user.id, config.sessionTtlDays, config.cookieSecure);
      await writeAudit(tx, req, {
        action: 'auth.offline.resume',
        entityType: 'user',
        entityId: user.id,
        actorUserId: user.id,
        outletId: device.outletId,
        after: { device: device.name },
      });
    });
    return { ok: true };
  });
};
