import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { Agent, createStaff, freshApp, setupOwner, type TestCtx } from './helpers';

describe('Catatan aktivitas (audit log)', () => {
  let ctx: TestCtx;
  let owner: Agent;
  beforeAll(async () => {
    ctx = await freshApp();
    owner = await setupOwner(ctx.app);
    await createStaff(ctx.app, owner, { name: 'Budi', username: 'budi', roleCodes: ['STOK'] });
  });
  afterAll(async () => ctx.close());

  it('mencatat aksi penting dengan pelaku dan waktu', async () => {
    const r = await owner.get('/api/audit-logs?limit=100');
    expect(r.status).toBe(200);
    const actions = (r.body.items as { action: string; actorName: string | null }[]).map((i) => i.action);
    for (const a of ['system.setup.completed', 'employee.created', 'user.created', 'auth.login', 'auth.password.changed']) {
      expect(actions, a).toContain(a);
    }
    const created = (r.body.items as { action: string; actorName: string | null }[]).find((i) => i.action === 'user.created')!;
    expect(created.actorName).toBe('Pemilik Cafe');
  });

  it('audit log tidak bisa diubah atau dihapus, bahkan langsung di database', async () => {
    await expect(ctx.db.execute(sql`update audit_logs set action = 'diubah'`)).rejects.toThrow();
    await expect(ctx.db.execute(sql`delete from audit_logs`)).rejects.toThrow();
    await expect(ctx.db.execute(sql`truncate audit_logs`)).rejects.toThrow();
  });
});

describe('Pengaturan umum: pajak opsional dan lebar kertas (keputusan Owner G3, G5)', () => {
  let ctx: TestCtx;
  let owner: Agent;
  beforeAll(async () => {
    ctx = await freshApp();
    owner = await setupOwner(ctx.app);
  });
  afterAll(async () => ctx.close());

  const body = (over: Record<string, unknown> = {}) => ({
    cafeName: 'Cafe Uji',
    timezone: 'Asia/Makassar',
    tax: { enabled: true, name: 'PB1', ratePercent: 10 },
    printer: { paperWidthMm: 80 },
    ...over,
  });

  it('bawaan: pajak nonaktif 0%, kertas 58 mm', async () => {
    const r = await owner.get('/api/settings');
    expect(r.body.tax).toEqual({ enabled: false, name: 'PBJT', ratePercent: 0, base: 'AFTER_DISCOUNT' });
    expect(r.body.printer.paperWidthMm).toBe(58);
  });

  it('Owner bisa mengaktifkan pajak, mengubah persen (termasuk 0% dan desimal), menonaktifkan lagi, dan mengganti kertas', async () => {
    let r = await owner.put('/api/settings', body());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ timezone: 'Asia/Makassar', tax: { enabled: true, name: 'PB1', ratePercent: 10 }, printer: { paperWidthMm: 80 } });
    r = await owner.put('/api/settings', body({ tax: { enabled: true, name: 'PB1', ratePercent: 11.25 } }));
    expect(r.body.tax.ratePercent).toBe(11.25);
    r = await owner.put('/api/settings', body({ tax: { enabled: true, name: 'PB1', ratePercent: 0 } }));
    expect(r.body.tax.ratePercent).toBe(0);
    r = await owner.put('/api/settings', body({ tax: { enabled: false, name: 'PB1', ratePercent: 10 }, printer: { paperWidthMm: 58 } }));
    expect(r.body.tax.enabled).toBe(false);
    expect(r.body.printer.paperWidthMm).toBe(58);
  });

  it('menolak nilai tidak valid', async () => {
    expect((await owner.put('/api/settings', body({ tax: { enabled: true, name: 'PB1', ratePercent: 10.555 } }))).status).toBe(400);
    expect((await owner.put('/api/settings', body({ tax: { enabled: true, name: 'PB1', ratePercent: 101 } }))).status).toBe(400);
    expect((await owner.put('/api/settings', body({ printer: { paperWidthMm: 70 } }))).status).toBe(400);
    expect((await owner.put('/api/settings', body({ timezone: 'Europe/London' }))).status).toBe(400);
  });

  it('karyawan bisa membaca pengaturan (dibutuhkan POS) tetapi tidak bisa mengubah', async () => {
    const s = await createStaff(ctx.app, owner, { name: 'Kasir', username: 'kasir', roleCodes: ['KASIR'] });
    expect((await s.agent.get('/api/settings')).status).toBe(200);
    expect((await s.agent.put('/api/settings', body())).status).toBe(403);
  });
});
