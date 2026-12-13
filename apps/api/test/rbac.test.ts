import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Agent, createStaff, freshApp, setupOwner, type TestCtx } from './helpers';

describe('Hak akses (RBAC) dan wewenang approval', () => {
  let ctx: TestCtx;
  let owner: Agent;
  let kasir: Awaited<ReturnType<typeof createStaff>>;
  beforeAll(async () => {
    ctx = await freshApp();
    owner = await setupOwner(ctx.app);
    kasir = await createStaff(ctx.app, owner, { name: 'Dewi', username: 'dewi', roleCodes: ['KASIR'] });
  });
  afterAll(async () => ctx.close());

  it('akun biasa tidak bisa memakai endpoint khusus Owner (dicek di server, bukan hanya tampilan)', async () => {
    const k = kasir.agent;
    const checks: [string, () => Promise<{ status: number }>][] = [
      ['GET /employees', () => k.get('/api/employees')],
      ['POST /employees', () => k.post('/api/employees', { fullName: 'Palsu' })],
      ['GET /users', () => k.get('/api/users')],
      ['POST /users/owners', () => k.post('/api/users/owners', { displayName: 'Owner Palsu', username: 'palsu' })],
      ['GET /roles', () => k.get('/api/roles')],
      ['PUT /settings', () => k.put('/api/settings', {})],
      ['GET /approval-grants', () => k.get('/api/approval-grants')],
      ['POST /approval-grants', () => k.post('/api/approval-grants', { userId: kasir.userId, scope: 'purchase.approve' })],
      ['POST reset', () => k.post(`/api/users/${kasir.userId}/reset-credential`)],
    ];
    for (const [name, call] of checks) {
      expect((await call()).status, name).toBe(403);
    }
  });

  it('tanpa login semua endpoint (selain publik) menolak', async () => {
    const anon = new Agent(ctx.app);
    expect((await anon.get('/api/auth/me')).status).toBe(401);
    expect((await anon.get('/api/employees')).status).toBe(401);
    expect((await anon.get('/api/settings')).status).toBe(401);
  });

  it('kasir mendapat izin bawaan role KASIR, termasuk diskon dan verifikasi QRIS manual (keputusan Owner G4, G8)', async () => {
    const me = (await kasir.agent.get('/api/auth/me')).body;
    expect(me.permissions).toContain('pos.discount.give');
    expect(me.permissions).toContain('pos.qris.verify');
    expect(me.permissions).not.toContain('finance.reports.view');
    expect(me.approvalScopes).toEqual([]);
  });

  it('Owner dapat mengubah izin role; perubahan langsung berlaku', async () => {
    expect((await kasir.agent.get('/api/audit-logs')).status).toBe(403);
    const roles = (await owner.get('/api/roles')).body as { id: string; code: string; permissionCodes: string[] }[];
    const role = roles.find((r) => r.code === 'KASIR')!;
    const add = await owner.put(`/api/roles/${role.id}/permissions`, { permissionCodes: [...role.permissionCodes, 'audit.view'] });
    expect(add.status).toBe(200);
    expect((await kasir.agent.get('/api/audit-logs')).status).toBe(200);
    await owner.put(`/api/roles/${role.id}/permissions`, { permissionCodes: role.permissionCodes });
    expect((await kasir.agent.get('/api/audit-logs')).status).toBe(403);
    expect((await owner.put(`/api/roles/${role.id}/permissions`, { permissionCodes: ['kode.palsu'] })).status).toBe(400);
  });

  it('wewenang approval diberikan per orang dan bisa dicabut (role ≠ approval)', async () => {
    const grant = await owner.post('/api/approval-grants', { userId: kasir.userId, scope: 'purchase.approve', note: 'Saat Owner keluar kota' });
    expect(grant.status).toBe(201);
    expect((await kasir.agent.get('/api/auth/me')).body.approvalScopes).toEqual(['purchase.approve']);
    expect((await owner.post('/api/approval-grants', { userId: kasir.userId, scope: 'purchase.approve' })).status).toBe(409);
    expect((await owner.post('/api/approval-grants', { userId: kasir.userId, scope: 'wewenang.palsu' })).status).toBe(400);
    expect((await owner.post(`/api/approval-grants/${grant.body.id}/revoke`)).status).toBe(200);
    expect((await kasir.agent.get('/api/auth/me')).body.approvalScopes).toEqual([]);
  });

  it('Owner tambahan hanya bisa dibuat Owner; Owner tidak bisa menonaktifkan diri sendiri', async () => {
    const created = await owner.post('/api/users/owners', { displayName: 'Owner Kedua', username: 'owner2' });
    expect(created.status).toBe(201);
    expect(created.body.user.isOwner).toBe(true);
    expect(created.body.user.mustChangeCredential).toBe(true);
    const me = (await owner.get('/api/auth/me')).body;
    const self = await owner.post(`/api/users/${me.user.id}/disable`, {});
    expect(self.status).toBe(400);
  });

  it('karyawan nonaktif membuat akunnya ikut nonaktif', async () => {
    const s = await createStaff(ctx.app, owner, { name: 'Pindah Kota', username: 'pindah' });
    expect((await owner.patch(`/api/employees/${s.employeeId}`, { status: 'INACTIVE' })).status).toBe(200);
    expect((await s.agent.get('/api/auth/me')).status).toBe(401);
    const list = (await owner.get('/api/employees')).body as { id: string; account: { status: string } }[];
    expect(list.find((e) => e.id === s.employeeId)!.account.status).toBe('DISABLED');
    // Akun tidak bisa diaktifkan lagi selama karyawannya masih nonaktif.
    const enable = await owner.post(`/api/users/${s.userId}/enable`, {});
    expect(enable.status).toBe(400);
    expect(enable.body.error.code).toBe('EMPLOYEE_INACTIVE');
    expect((await owner.patch(`/api/employees/${s.employeeId}`, { status: 'ACTIVE' })).status).toBe(200);
    expect((await owner.post(`/api/users/${s.userId}/enable`, {})).status).toBe(200);
  });

  it('nama di akun login ikut berubah saat nama karyawan diubah', async () => {
    const s = await createStaff(ctx.app, owner, { name: 'Budi', username: 'budi' });
    expect((await owner.patch(`/api/employees/${s.employeeId}`, { fullName: 'Budi Santoso' })).status).toBe(200);
    expect((await s.agent.get('/api/auth/me')).body.user.displayName).toBe('Budi Santoso');
  });

  it('username unik dan satu karyawan hanya punya satu akun', async () => {
    const emp = await owner.post('/api/employees', { fullName: 'Kembar' });
    expect((await owner.post(`/api/employees/${emp.body.id}/account`, { username: 'dewi' })).status).toBe(409);
    expect((await owner.post(`/api/employees/${emp.body.id}/account`, { username: 'kembar' })).status).toBe(201);
    expect((await owner.post(`/api/employees/${emp.body.id}/account`, { username: 'kembar2' })).status).toBe(409);
  });
});
