/**
 * Tablet POS bersama + Quick Switch PIN (Blueprint §2.3, doc 05).
 * "Bukan akun bersama": setiap aksi tetap atas nama orangnya; ada batas percobaan dan audit.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { newId } from '../src/lib/ids';
import { Agent, createStaff, freshApp, OWNER_PASSWORD, setupOwner, type TestCtx } from './helpers';

let ctx: TestCtx;
let owner: Agent;
let tablet: Agent; // browser tablet bersama
const staff: Record<string, { userId: string; password: string }> = {};

async function passwordLogin(a: Agent, username: string, password: string) {
  const r = await a.post('/api/auth/login', { username, password });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}

beforeAll(async () => {
  ctx = await freshApp();
  owner = await setupOwner(ctx.app);
  for (const [username, name] of [
    ['dewi', 'Dewi Kasir'],
    ['raka', 'Raka Barista'],
  ] as const) {
    const s = await createStaff(ctx.app, owner, { name, username, roleCodes: ['KASIR'] });
    staff[username] = { userId: s.userId, password: s.password };
  }
});
afterAll(async () => ctx?.close());

describe('Pendaftaran Tablet POS bersama', () => {
  it('hanya Owner yang bisa mendaftarkan perangkat', async () => {
    const dewi = new Agent(ctx.app);
    await passwordLogin(dewi, 'dewi', staff.dewi!.password);
    expect((await dewi.post('/api/devices/this', { name: 'Tablet Kasir' })).status).toBe(403);
  });

  it('Owner mendaftarkan browser tablet; cookie perangkat HttpOnly', async () => {
    tablet = new Agent(ctx.app);
    await passwordLogin(tablet, 'owner', OWNER_PASSWORD);
    const r = await tablet.post('/api/devices/this', { name: 'Tablet Kasir' });
    expect(r.status).toBe(201);
    const setCookie = String(r.headers['set-cookie']);
    expect(setCookie).toMatch(/pos_dev=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);
    expect((await tablet.post('/api/devices/this', { name: 'Lagi' })).status).toBe(409);

    const qs = await tablet.get('/api/quick-switch');
    expect(qs.body).toMatchObject({ device: { name: 'Tablet Kasir' }, users: [], me: { canUsePin: false, hasPin: false } });
    expect((await tablet.put('/api/quick-switch/pin', { password: OWNER_PASSWORD, pin: '482915', pinConfirm: '482915' })).status).toBe(403);
    await tablet.post('/api/auth/logout');
  });

  it('browser lain (tanpa cookie perangkat) tidak bisa masuk dengan PIN', async () => {
    const other = new Agent(ctx.app);
    const qs = await other.get('/api/quick-switch');
    expect(qs.body).toMatchObject({ device: null, users: [] });
    expect((await other.post('/api/quick-switch/login', { userId: staff.dewi!.userId, pin: '482915' })).status).toBe(403);
  });
});

describe('PIN pribadi dan ganti pengguna', () => {
  it('staf membuat PIN setelah login password di tablet; wajib konfirmasi password; PIN lemah ditolak', async () => {
    await passwordLogin(tablet, 'dewi', staff.dewi!.password);
    expect((await tablet.get('/api/quick-switch')).body.me).toEqual({ canUsePin: true, hasPin: false });
    const wrongPw = await tablet.put('/api/quick-switch/pin', { password: 'salah-salah-salah', pin: '482915', pinConfirm: '482915' });
    expect(wrongPw.status).toBe(400);
    expect(wrongPw.body.error.fields.password).toBeTruthy();
    for (const pin of ['123456', '111111', '12345', 'abcdef']) {
      expect((await tablet.put('/api/quick-switch/pin', { password: staff.dewi!.password, pin, pinConfirm: pin })).status, pin).toBe(400);
    }
    expect((await tablet.put('/api/quick-switch/pin', { password: staff.dewi!.password, pin: '482915', pinConfirm: '482916' })).status).toBe(400);
    expect((await tablet.put('/api/quick-switch/pin', { password: staff.dewi!.password, pin: '482915', pinConfirm: '482915' })).status).toBe(200);
    const [row] = (await ctx.db.execute(sql`select pin_hash from device_user_pins`)) as unknown as [{ pin_hash: string }];
    expect(row.pin_hash).toMatch(/^\$argon2id\$/);
    expect(row.pin_hash).not.toContain('482915');
    await tablet.post('/api/auth/logout');

    await passwordLogin(tablet, 'raka', staff.raka!.password);
    expect((await tablet.put('/api/quick-switch/pin', { password: staff.raka!.password, pin: '730264', pinConfirm: '730264' })).status).toBe(200);
    await tablet.post('/api/auth/logout');

    const qs = (await tablet.get('/api/quick-switch')).body;
    expect(qs.users.map((u: { displayName: string }) => u.displayName)).toEqual(['Dewi Kasir', 'Raka Barista']);
    expect(qs.me).toBeNull();
  });

  it('ganti pengguna dengan PIN: aksi tercatat atas nama orangnya, pengguna sebelumnya keluar', async () => {
    const r = await tablet.post('/api/quick-switch/login', { userId: staff.dewi!.userId, pin: '482915' });
    expect(r.status).toBe(200);
    expect((await tablet.get('/api/auth/me')).body.user.username).toBe('dewi');
    const dewiCookie = tablet.cookie;

    const s = await tablet.post('/api/pos/sessions', { id: newId(), kind: 'TAKEAWAY' });
    expect(s.status).toBe(201);
    expect(s.body.openedByName).toBe('Dewi Kasir');

    expect((await tablet.post('/api/quick-switch/login', { userId: staff.raka!.userId, pin: '730264' })).status).toBe(200);
    expect((await tablet.get('/api/auth/me')).body.user.username).toBe('raka');
    const stale = new Agent(ctx.app).shareDeviceWith(tablet);
    stale.cookie = dewiCookie;
    expect((await stale.get('/api/auth/me')).status).toBe(401);

    const audit = (await owner.get('/api/audit-logs?limit=100')).body.items as { action: string; actorName: string }[];
    expect(audit.filter((a) => a.action === 'auth.pin.login').map((a) => a.actorName)).toEqual(['Raka Barista', 'Dewi Kasir']);
  });

  it('5 kali salah → PIN dikunci; PIN benar pun ditolak selama terkunci; tercatat di audit', async () => {
    for (let i = 1; i <= 4; i++) {
      const r = await tablet.post('/api/quick-switch/login', { userId: staff.dewi!.userId, pin: '000001' });
      expect(r.status).toBe(401);
      expect(r.body.error.message).toContain(`Sisa percobaan: ${5 - i}`);
    }
    const locked = await tablet.post('/api/quick-switch/login', { userId: staff.dewi!.userId, pin: '000001' });
    expect(locked.status).toBe(429);
    expect(locked.body.error.message).toContain('5 menit');
    expect((await tablet.post('/api/quick-switch/login', { userId: staff.dewi!.userId, pin: '482915' })).status).toBe(429);
    expect((await tablet.get('/api/quick-switch')).body.users.find((u: { userId: string }) => u.userId === staff.dewi!.userId).lockedUntil).toBeTruthy();
    // percobaan gagal tidak ditempel ke pengguna yang sedang login (Raka)
    const audit = (await owner.get('/api/audit-logs?limit=100')).body.items as { action: string; actorUserId: string | null; entityId: string }[];
    const failed = audit.filter((a) => a.action === 'auth.pin.failed' || a.action === 'auth.pin.locked');
    expect(failed).toHaveLength(5);
    expect(failed.every((a) => a.actorUserId === null && a.entityId === staff.dewi!.userId)).toBe(true);
    // pengguna lain tidak ikut terkunci
    expect((await tablet.post('/api/quick-switch/login', { userId: staff.raka!.userId, pin: '730264' })).status).toBe(200);
  });

  it('kunci bertingkat bila berulang, kembali normal setelah berhasil', async () => {
    await ctx.db.execute(sql`update device_user_pins set locked_until = now() - interval '1 second' where user_id = ${staff.dewi!.userId}`);
    for (let i = 0; i < 4; i++) await tablet.post('/api/quick-switch/login', { userId: staff.dewi!.userId, pin: '000001' });
    const again = await tablet.post('/api/quick-switch/login', { userId: staff.dewi!.userId, pin: '000001' });
    expect(again.status).toBe(429);
    expect(again.body.error.message).toContain('10 menit');
    await ctx.db.execute(sql`update device_user_pins set locked_until = now() - interval '1 second' where user_id = ${staff.dewi!.userId}`);
    expect((await tablet.post('/api/quick-switch/login', { userId: staff.dewi!.userId, pin: '482915' })).status).toBe(200);
    const [row] = (await ctx.db.execute(sql`select lock_level, failed_attempts from device_user_pins where user_id = ${staff.dewi!.userId}`)) as unknown as [
      { lock_level: number; failed_attempts: number },
    ];
    expect(row).toEqual({ lock_level: 0, failed_attempts: 0 });
  });

  it('konfirmasi password saat membuat PIN tidak bisa dipakai untuk menebak password', async () => {
    const t = await createStaff(ctx.app, owner, { name: 'Tebak Lewat PIN', username: 'tebakpin', roleCodes: ['KASIR'] });
    const a = new Agent(ctx.app);
    for (const [k, v] of tablet.jar) if (k === 'pos_dev') a.jar.set(k, v);
    await passwordLogin(a, 'tebakpin', t.password);
    const burst = await Promise.all(
      Array.from({ length: 12 }, (_, i) => a.put('/api/quick-switch/pin', { password: `tebakan-${i}-xxxx`, pin: '593817', pinConfirm: '593817' })),
    );
    expect(burst.filter((r) => r.status === 400).length).toBeLessThanOrEqual(4);
    expect(burst.filter((r) => r.status !== 400).every((r) => r.status === 429)).toBe(true);
    await ctx.db.execute(sql`delete from login_attempts where username = 'tebakpin'`);
  });

  it('tebakan PIN yang dikirim bersamaan tetap dibatasi 5 kali', async () => {
    const before = (await owner.get('/api/audit-logs?limit=200')).body.items.filter((a: { action: string }) => a.action.startsWith('auth.pin.')).length;
    const burst = await Promise.all(
      Array.from({ length: 30 }, (_, i) => tablet.post('/api/quick-switch/login', { userId: staff.raka!.userId, pin: String(100000 + i) })),
    );
    expect(burst.filter((r) => r.status === 401).length).toBeLessThanOrEqual(4);
    expect(burst.filter((r) => r.status !== 401).every((r) => r.status === 429)).toBe(true);
    // PIN yang benar pun ditolak selama terkunci
    expect((await tablet.post('/api/quick-switch/login', { userId: staff.raka!.userId, pin: '730264' })).status).toBe(429);
    const pinAudit = (await owner.get('/api/audit-logs?limit=200')).body.items.filter((a: { action: string }) => a.action.startsWith('auth.pin.'));
    expect(pinAudit.length - before).toBeLessThanOrEqual(5);
    await ctx.db.execute(sql`update device_user_pins set locked_until = null, failed_attempts = 0, lock_level = 0 where user_id = ${staff.raka!.userId}`);
  });

  it('akun nonaktif tidak bisa masuk dengan PIN; reset password menghapus PIN', async () => {
    expect((await owner.post(`/api/users/${staff.raka!.userId}/disable`, { reason: 'Uji' })).status).toBe(200);
    expect((await tablet.post('/api/quick-switch/login', { userId: staff.raka!.userId, pin: '730264' })).status).toBe(403);
    expect((await tablet.get('/api/quick-switch')).body.users.map((u: { userId: string }) => u.userId)).not.toContain(staff.raka!.userId);
    await owner.post(`/api/users/${staff.raka!.userId}/enable`);

    expect((await owner.post(`/api/users/${staff.dewi!.userId}/reset-credential`)).status).toBe(200);
    expect((await tablet.post('/api/quick-switch/login', { userId: staff.dewi!.userId, pin: '482915' })).status).toBe(401);
  });
});

describe('Mencabut perangkat', () => {
  it('Owner mencabut tablet: PIN berhenti berlaku dan sesi di tablet keluar', async () => {
    expect((await tablet.post('/api/quick-switch/login', { userId: staff.raka!.userId, pin: '730264' })).status).toBe(200);
    const list = (await owner.get('/api/devices')).body as { id: string; name: string; pinUserCount: number; current: boolean }[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Tablet Kasir', pinUserCount: 1, current: false });
    expect((await owner.post(`/api/devices/${list[0]!.id}/revoke`)).status).toBe(200);

    expect((await tablet.get('/api/auth/me')).status).toBe(401);
    expect((await tablet.get('/api/quick-switch')).body.device).toBeNull();
    expect((await tablet.post('/api/quick-switch/login', { userId: staff.raka!.userId, pin: '730264' })).status).toBe(403);
    const audit = (await owner.get('/api/audit-logs?limit=20')).body.items as { action: string; after: { sessionsRevoked: number } }[];
    expect(audit.find((a) => a.action === 'device.revoked')!.after.sessionsRevoked).toBe(1);
  });
});
