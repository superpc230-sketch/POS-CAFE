import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Agent, createStaff, freshApp, OWNER_PASSWORD, setupOwner, type TestCtx } from './helpers';
import { MAX_FAILS_PER_USERNAME } from '../src/routes/auth';

describe('Login, sesi, dan ganti password', () => {
  let ctx: TestCtx;
  let owner: Agent;
  beforeAll(async () => {
    ctx = await freshApp();
    owner = await setupOwner(ctx.app);
  });
  afterAll(async () => ctx.close());

  it('login dengan password benar membuat sesi; password salah ditolak dengan pesan umum', async () => {
    const a = new Agent(ctx.app);
    const bad = await a.post('/api/auth/login', { username: 'owner', password: 'salah-sekali-123' });
    expect(bad.status).toBe(401);
    const noUser = await a.post('/api/auth/login', { username: 'tidakada', password: 'salah-sekali-123' });
    expect(noUser.status).toBe(401);
    expect(noUser.body.error.message).toBe(bad.body.error.message);
    const ok = await a.post('/api/auth/login', { username: 'OWNER', password: OWNER_PASSWORD });
    expect(ok.status).toBe(200);
    expect((await a.get('/api/auth/me')).body.user.username).toBe('owner');
  });

  it('membatasi percobaan login yang salah (rate limit), bahkan jika password berikutnya benar', async () => {
    const staff = await createStaff(ctx.app, owner, { name: 'Target Tebak', username: 'target' });
    const a = new Agent(ctx.app);
    for (let i = 0; i < MAX_FAILS_PER_USERNAME; i++) {
      expect((await a.post('/api/auth/login', { username: 'target', password: `tebakan-${i}-xxxx` })).status).toBe(401);
    }
    const blocked = await a.post('/api/auth/login', { username: 'target', password: staff.password });
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeTruthy();
  });

  it('logout mencabut sesi: cookie lama tidak bisa dipakai lagi', async () => {
    const a = new Agent(ctx.app);
    await a.post('/api/auth/login', { username: 'owner', password: OWNER_PASSWORD });
    const oldCookie = a.cookie!;
    expect((await a.post('/api/auth/logout')).status).toBe(200);
    const reuse = new Agent(ctx.app);
    reuse.cookie = oldCookie;
    expect((await reuse.get('/api/auth/me')).status).toBe(401);
  });

  it('Owner dapat melihat dan mencabut sesi karyawan; pencabutan langsung berlaku', async () => {
    const kasir = await createStaff(ctx.app, owner, { name: 'Kasir Satu', username: 'kasir1', roleCodes: ['KASIR'] });
    expect((await kasir.agent.get('/api/auth/me')).status).toBe(200);
    const sessions = (await owner.get('/api/sessions')).body as { id: string; username: string }[];
    const target = sessions.find((s) => s.username === 'kasir1');
    expect(target).toBeTruthy();
    expect((await owner.post(`/api/sessions/${target!.id}/revoke`)).status).toBe(200);
    expect((await kasir.agent.get('/api/auth/me')).status).toBe(401);
  });

  it('karyawan hanya melihat dan mencabut sesinya sendiri', async () => {
    const a = await createStaff(ctx.app, owner, { name: 'Staf A', username: 'stafa' });
    const ownerSessions = (await owner.get('/api/sessions')).body as { id: string; username: string }[];
    const ownerSession = ownerSessions.find((s) => s.username === 'owner')!;
    const mine = (await a.agent.get('/api/sessions')).body as { username: string }[];
    expect(mine.every((s) => s.username === 'stafa')).toBe(true);
    expect((await a.agent.post(`/api/sessions/${ownerSession.id}/revoke`)).status).toBe(403);
  });

  it('akun baru wajib mengganti password sementara sebelum bisa memakai fitur lain', async () => {
    const s = await createStaff(ctx.app, owner, { name: 'Baru Masuk', username: 'baru', changePassword: false });
    const me = await s.agent.get('/api/auth/me');
    expect(me.body.user.mustChangeCredential).toBe(true);
    const blocked = await s.agent.get('/api/settings');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('MUST_CHANGE_CREDENTIAL');
    const weak = await s.agent.post('/api/auth/change-password', { currentPassword: s.password, newPassword: 'baru12345678', newPasswordConfirm: 'baru12345678' });
    expect(weak.status).toBe(400);
    const ok = await s.agent.post('/api/auth/change-password', { currentPassword: s.password, newPassword: 'KopiHitam-Panas-9', newPasswordConfirm: 'KopiHitam-Panas-9' });
    expect(ok.status).toBe(200);
    expect((await s.agent.get('/api/settings')).status).toBe(200);
  });

  it('reset credential oleh Owner mencabut semua sesi dan mewajibkan ganti password', async () => {
    const s = await createStaff(ctx.app, owner, { name: 'Lupa Password', username: 'lupa' });
    const reset = await owner.post(`/api/users/${s.userId}/reset-credential`);
    expect(reset.status).toBe(200);
    expect(reset.body.temporaryPassword).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect((await s.agent.get('/api/auth/me')).status).toBe(401);
    const again = new Agent(ctx.app);
    const login = await again.post('/api/auth/login', { username: 'lupa', password: reset.body.temporaryPassword });
    expect(login.body.mustChangeCredential).toBe(true);
  });

  it('akun nonaktif tidak bisa login dan sesinya langsung dicabut', async () => {
    const s = await createStaff(ctx.app, owner, { name: 'Resign', username: 'resign' });
    expect((await owner.post(`/api/users/${s.userId}/disable`, { reason: 'Berhenti bekerja' })).status).toBe(200);
    expect((await s.agent.get('/api/auth/me')).status).toBe(401);
    const login = await new Agent(ctx.app).post('/api/auth/login', { username: 'resign', password: s.password });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe('ACCOUNT_DISABLED');
  });

  it('menolak permintaan pengubah data dari situs lain (Origin berbeda) dan body non-JSON', async () => {
    const cross = await owner.req('POST', '/api/employees', { fullName: 'X' }, { origin: 'https://situs-jahat.example' });
    expect(cross.status).toBe(403);
    const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'text/plain' }, payload: 'username=owner' });
    expect(res.statusCode).toBe(415);
  });
});
