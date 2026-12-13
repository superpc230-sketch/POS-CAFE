import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { Agent, freshApp, OWNER_PASSWORD, ownerSetupBody, type TestCtx } from './helpers';
import { users } from '../src/db/schema';

describe('Initial Owner Setup (Blueprint §2.1)', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    ctx = await freshApp();
  });
  afterAll(async () => ctx.close());

  it('menandai setup dibutuhkan pada database baru', async () => {
    const r = await new Agent(ctx.app).get('/api/setup/status');
    expect(r.body).toEqual({ setupRequired: true });
  });

  it('menolak kode setup yang salah', async () => {
    const r = await new Agent(ctx.app).post('/api/setup/owner', ownerSetupBody({ setupToken: 'salah' }));
    expect(r.status).toBe(403);
  });

  it('menolak password lemah dan konfirmasi yang berbeda', async () => {
    const weak = await new Agent(ctx.app).post('/api/setup/owner', ownerSetupBody({ password: 'pendek', passwordConfirm: 'pendek' }));
    expect(weak.status).toBe(400);
    expect(weak.body.error.fields.password).toBeTruthy();
    const mismatch = await new Agent(ctx.app).post('/api/setup/owner', ownerSetupBody({ passwordConfirm: 'BerbedaSekali-2026' }));
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.error.fields.passwordConfirm).toBeTruthy();
  });

  it('hanya satu Owner yang tercipta walau 8 permintaan setup datang bersamaan', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => new Agent(ctx.app).post('/api/setup/owner', ownerSetupBody({ username: `owner${i}` }))),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(7);
    const [row] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(users).where(sql`${users.isOwner}`);
    expect(row!.n).toBe(1);
  });

  it('setelah setup, status tidak lagi meminta setup dan setup ulang ditolak', async () => {
    expect((await new Agent(ctx.app).get('/api/setup/status')).body).toEqual({ setupRequired: false });
    const again = await new Agent(ctx.app).post('/api/setup/owner', ownerSetupBody({ username: 'penyusup' }));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('SETUP_ALREADY_COMPLETED');
  });

  it('password disimpan sebagai hash Argon2id, tidak pernah plaintext', async () => {
    const rows = await ctx.db.select().from(users);
    for (const u of rows) {
      expect(u.passwordHash.startsWith('$argon2id$')).toBe(true);
      expect(u.passwordHash).not.toContain(OWNER_PASSWORD);
    }
    const dump = await ctx.db.execute(sql`select row_to_json(a)::text as j from audit_logs a`);
    for (const r of dump as unknown as { j: string }[]) {
      expect(r.j).not.toContain(OWNER_PASSWORD);
      expect(r.j).not.toContain('$argon2');
    }
  });
});
