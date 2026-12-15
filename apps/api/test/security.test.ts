import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RouteInfo } from '../src/app';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { Agent, createStaff, freshApp, OWNER_PASSWORD, setupOwner, TEST_DB_URL, type TestCtx } from './helpers';

/**
 * Fase 7 — uji keamanan menyeluruh. Daftar endpoint diambil otomatis dari server (routeInventory),
 * jadi endpoint baru yang lupa diberi pengaman akan langsung ketahuan di sini.
 */

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Endpoint yang memang boleh dipanggil tanpa login. Menambah endpoint publik harus disengaja. */
const PUBLIC_ROUTES = [
  'GET /api/health',
  'GET /api/setup/status',
  'POST /api/setup/owner',
  'POST /api/auth/login',
  'GET /api/quick-switch',
  'POST /api/quick-switch/login',
  'POST /api/quick-switch/challenge',
  'POST /api/quick-switch/resume',
  'POST /api/pos/sync',
];

/**
 * Endpoint yang boleh menjawab sukses (2xx) untuk akun tanpa role/izin apa pun.
 * Semuanya hanya data milik sendiri atau data umum yang tidak privat (diperiksa di tes terpisah).
 */
const ALLOWED_FOR_NO_PERMISSION = [
  'POST /api/auth/logout',
  'GET /api/auth/me',
  'GET /api/sessions',
  'GET /api/settings',
  'GET /api/me/hr',
  // Ringkasan Beranda: hanya hitungan sesuai izin pemanggil; nilai privat dikirim null (diperiksa di bawah).
  'GET /api/bookings/settings',
  'GET /api/bookings/summary',
  'GET /api/cash/summary',
  'GET /api/hr/summary',
  'GET /api/inventory/summary',
];

const key = (r: { method: string; url: string }) => `${r.method} ${r.url}`;

function fillParams(url: string, mode: 'valid' | 'garbage'): string {
  return url.replace(/:([A-Za-z]+)/g, (_m, name: string) => {
    if (mode === 'garbage') return 'bukan-id%20%27--';
    if (name === 'period') return '2026-12';
    if (name === 'date') return '2026-12-14';
    return randomUUID();
  });
}

describe('Uji keamanan: semua endpoint API', () => {
  let ctx: TestCtx;
  let routes: RouteInfo[];
  let ownerCookie = '';
  let plain: Awaited<ReturnType<typeof createStaff>>;

  async function loginOwner(): Promise<string> {
    const a = new Agent(ctx.app);
    const r = await a.post('/api/auth/login', { username: 'owner', password: OWNER_PASSWORD });
    if (r.status !== 200) throw new Error(`login owner gagal: ${JSON.stringify(r.body)}`);
    return a.cookie!;
  }

  /** Permintaan mentah: cookie tetap, cookie balasan diabaikan (supaya satu aksi tidak mengubah konteks aksi lain). */
  async function raw(method: Method, url: string, cookie: string | null, body?: string) {
    const res = await ctx.app.inject({
      method,
      url,
      headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      payload: body,
    });
    let json: unknown = null;
    try {
      json = res.json();
    } catch {
      json = null;
    }
    return { status: res.statusCode, body: json, text: res.body, headers: res.headers };
  }

  beforeAll(async () => {
    ctx = await freshApp();
    const owner = await setupOwner(ctx.app);
    ownerCookie = owner.cookie!;
    plain = await createStaff(ctx.app, owner, { name: 'Tanpa Izin', username: 'tanpaizin' });
    routes = ctx.app.routeInventory;
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('semua endpoint terdaftar di inventaris dan punya aturan akses yang jelas', () => {
    expect(routes.length).toBeGreaterThan(150);
    for (const r of routes) {
      expect(r.url.startsWith('/api/'), key(r)).toBe(true);
      expect(['public', 'user', 'owner']).toContain(r.access);
    }
    // Tidak ada endpoint ganda (metode + alamat sama).
    expect(new Set(routes.map(key)).size).toBe(routes.length);
  });

  it('daftar endpoint publik persis seperti yang disengaja', () => {
    expect(routes.filter((r) => r.access === 'public').map(key).sort()).toEqual([...PUBLIC_ROUTES].sort());
  });

  it('tanpa login: semua endpoint non-publik menjawab 401', async () => {
    const wrong: string[] = [];
    for (const r of routes.filter((x) => x.access !== 'public')) {
      const res = await raw(r.method as Method, fillParams(r.url, 'valid'), null, r.method === 'GET' || r.method === 'DELETE' ? undefined : '{}');
      if (res.status !== 401) wrong.push(`${key(r)} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('cookie sesi palsu/kedaluwarsa diperlakukan seperti tidak login', async () => {
    for (const r of routes.filter((x) => x.access !== 'public' && x.method === 'GET').slice(0, 40)) {
      const res = await raw('GET', fillParams(r.url, 'valid'), `pos_sid=${'a'.repeat(43)}`);
      expect(res.status, key(r)).toBe(401);
    }
  });

  it('endpoint publik khusus tablet menolak bila bukan perangkat terdaftar', async () => {
    expect((await raw('POST', '/api/pos/sync', null, JSON.stringify({ events: [] }))).status).toBe(403);
    for (const url of ['/api/quick-switch/login', '/api/quick-switch/challenge', '/api/quick-switch/resume']) {
      const res = await raw('POST', url, null, JSON.stringify({ userId: randomUUID(), pin: '123456' }));
      expect([400, 401, 403], url).toContain(res.status);
    }
    // Daftar ganti pengguna tanpa tablet terdaftar: kosong (tidak membocorkan nama akun).
    const qs = await raw('GET', '/api/quick-switch', null);
    expect(qs.status).toBe(200);
    expect(qs.body).toEqual({ device: null, users: [], me: null });
    // Setup Owner hanya sekali.
    const setup = await raw('POST', '/api/setup/owner', null, JSON.stringify({ setupToken: 'x' }));
    expect([400, 403, 409]).toContain(setup.status);
  });

  it('akun tanpa izin: semua endpoint Owner dan ber-izin menjawab 403', async () => {
    const wrong: string[] = [];
    for (const r of routes.filter((x) => x.access === 'owner' || x.permission || x.anyPermission)) {
      const res = await raw(r.method as Method, fillParams(r.url, 'valid'), plain.agent.cookie, r.method === 'GET' || r.method === 'DELETE' ? undefined : '{}');
      if (res.status !== 403) wrong.push(`${key(r)} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('akun tanpa izin: endpoint lain hanya sukses untuk data miliknya sendiri (daftar yang disengaja)', async () => {
    const succeeded: string[] = [];
    const crashed: string[] = [];
    for (const r of routes.filter((x) => x.access === 'user' && !x.permission && !x.anyPermission)) {
      if (key(r) === 'POST /api/auth/logout') continue; // diuji terpisah di auth.test.ts
      const res = await raw(r.method as Method, fillParams(r.url, 'valid'), plain.agent.cookie, r.method === 'GET' || r.method === 'DELETE' ? undefined : '{}');
      if (res.status >= 500) crashed.push(`${key(r)} → ${res.status}`);
      else if (res.status < 300) succeeded.push(key(r));
    }
    expect(crashed).toEqual([]);
    expect(succeeded.sort()).toEqual(ALLOWED_FOR_NO_PERMISSION.filter((k) => k !== 'POST /api/auth/logout').sort());
  });

  it('akun tanpa izin tidak menerima nominal privat (gaji, kasbon, modal, kas) dari endpoint yang boleh dibukanya', async () => {
    for (const k of ALLOWED_FOR_NO_PERMISSION.filter((x) => x.startsWith('GET '))) {
      const res = await raw('GET', k.slice(4), plain.agent.cookie);
      expect(res.status, k).toBe(200);
      const text = res.text;
      for (const field of ['passwordHash', 'password_hash', 'tokenHash', 'pinHash', 'baseSalary', 'avgCost', 'costPerUnit', 'expectedCash', 'netPay']) {
        expect(text.includes(`"${field}"`), `${k} membocorkan ${field}`).toBe(false);
      }
    }
    const cash = (await raw('GET', '/api/cash/summary', plain.agent.cookie)).body as Record<string, unknown>;
    expect(cash.cashExpected).toBeNull();
    const hr = (await raw('GET', '/api/hr/summary', plain.agent.cookie)).body as Record<string, unknown>;
    expect(hr.approvedUnpaid).toBeNull();
    expect(hr.payday).toBeNull();
    const inv = (await raw('GET', '/api/inventory/summary', plain.agent.cookie)).body as Record<string, unknown>;
    expect(inv.pendingAmount).toBeNull();
    expect(inv.pendingWaste).toBeNull();
  });

  it('ID rusak, body kosong/aneh, dan query aneh tidak pernah membuat server error (500)', async () => {
    const bodies = ['{}', '[]', 'null', '"teks"', JSON.stringify({ id: 1, amount: 'abc', date: 5, items: 'x', period: '9999-99', note: 'a'.repeat(5000) })];
    const crashed: string[] = [];
    for (const r of routes) {
      if (key(r) === 'POST /api/auth/logout') continue;
      for (const mode of ['valid', 'garbage'] as const) {
        const url = fillParams(r.url, mode);
        const variants = r.method === 'GET' || r.method === 'DELETE' ? [undefined] : bodies;
        for (const body of variants) {
          let res = await raw(r.method as Method, url, ownerCookie, body);
          if (res.status === 401) {
            // Sesi Owner bisa tercabut oleh aksi sebelumnya; masuk ulang lalu ulangi.
            ownerCookie = await loginOwner();
            res = await raw(r.method as Method, url, ownerCookie, body);
          }
          if (res.status >= 500) crashed.push(`${r.method} ${url} body=${body?.slice(0, 40)} → ${res.status} ${res.text.slice(0, 200)}`);
        }
      }
      if (r.method === 'GET') {
        const q = '?date=kemarin&from=xx&to=2026-13-45&period=abc&limit=-5&offset=1e99&q=%27%3B--&status=ZZZ&page=0&search=a%00b&kind=%00';
        const res = await raw('GET', fillParams(r.url, 'valid') + q, ownerCookie);
        if (res.status >= 500) crashed.push(`GET ${r.url}${q} → ${res.status} ${res.text.slice(0, 200)}`);
      }
    }
    expect(crashed).toEqual([]);
  });

  it('teks berisi karakter NUL (tak terlihat) disimpan tanpa karakter itu, bukan error server', async () => {
    const nul = (t: string) => `${t.slice(0, 2)}\u0000${t.slice(2)}`;
    const post = async (url: string, body: unknown) => raw('POST', url, ownerCookie, JSON.stringify(body));
    const emp = await post('/api/employees', { fullName: nul('Sari Nul') });
    expect(emp.status, emp.text).toBe(201);
    const list = (await raw('GET', '/api/employees', ownerCookie)).body as { id: string; fullName: string }[];
    expect(list.find((e) => e.id === (emp.body as { id: string }).id)?.fullName).toBe('Sari Nul');
    const cat = await post('/api/pos/menu/categories', { name: nul('Minuman'), station: 'DRINK' });
    expect(cat.status, cat.text).toBe(201);
    const menu = await post('/api/pos/menu/items', { categoryId: (cat.body as { id: string }).id, name: nul('Es Teh'), price: 5_000 });
    expect(menu.status, menu.text).toBe(201);
    const menuList = (await raw('GET', '/api/pos/menu', ownerCookie)).body as { items: { id: string; name: string }[] };
    expect(menuList.items.find((m) => m.id === (menu.body as { id: string }).id)?.name).toBe('Es Teh');
    const s = await post('/api/pos/sessions', { id: randomUUID(), kind: 'TAKEAWAY', customerName: nul('Budi') });
    expect(s.status, s.text).toBe(201);
    expect((s.body as { customerName: string }).customerName).toBe('Budi');
    // Query & alamat dengan NUL tidak membuat error server.
    for (const url of ['/api/employees?search=%00', '/api/pos/history?date=2026-12-14%00', `/api/pos/sessions/${randomUUID()}%00`]) {
      expect((await raw('GET', url, ownerCookie)).status, url).toBeLessThan(500);
    }
  });

  it('pesan error tidak membocorkan detail internal (stack, SQL)', async () => {
    const samples = [
      await raw('GET', '/api/employees/bukan-uuid', ownerCookie),
      await raw('POST', '/api/employees', ownerCookie, '{"fullName": 5}'),
      await raw('GET', '/api/tidak-ada', ownerCookie),
      await raw('POST', '/api/auth/login', null, '{bukan json'),
    ];
    for (const s of samples) {
      expect(s.status).toBeGreaterThanOrEqual(400);
      expect(s.status).toBeLessThan(500);
      expect(s.text).not.toMatch(/\bat [\w.<>]+ \(|node_modules|SELECT |INSERT |postgres|stack/i);
      expect((s.body as { error?: { code?: string; message?: string } }).error?.message).toBeTruthy();
    }
  });

  it('header keamanan ada di setiap respons API (sukses maupun error)', async () => {
    for (const res of [await raw('GET', '/api/health', null), await raw('GET', '/api/employees', null), await raw('GET', '/api/auth/me', ownerCookie)]) {
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['referrer-policy']).toBe('same-origin');
      const csp = String(res.headers['content-security-policy']);
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
      expect(csp).toContain("frame-ancestors 'none'");
    }
  });

  it('cookie sesi: HttpOnly, SameSite=Strict, dan Secure di produksi', async () => {
    const config = loadConfig({ DATABASE_URL: TEST_DB_URL, NODE_ENV: 'production' } as NodeJS.ProcessEnv);
    expect(config.cookieSecure).toBe(true);
    const app = await buildApp({ db: ctx.db, config, setupToken: 'tidak-dipakai' }, { logger: false });
    try {
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ username: 'owner', password: OWNER_PASSWORD }) });
      expect(res.statusCode).toBe(200);
      const c = String([res.headers['set-cookie']].flat().find((x) => String(x).startsWith('pos_sid=')));
      expect(c).toMatch(/HttpOnly/i);
      expect(c).toMatch(/SameSite=Strict/i);
      expect(c).toMatch(/Secure/i);
      expect(c).toMatch(/Path=\//i);
    } finally {
      await app.close();
    }
  });

  it('alamat berbentuk file (/.env, /.git/config) dijawab 404, bukan halaman aplikasi', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'web-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>The Five</title>');
    const config = loadConfig({ DATABASE_URL: TEST_DB_URL, NODE_ENV: 'test', COOKIE_SECURE: 'false', WEB_DIST: dir } as NodeJS.ProcessEnv);
    const app = await buildApp({ db: ctx.db, config, setupToken: 'tidak-dipakai' }, { logger: false });
    try {
      for (const url of ['/.env', '/.git/config', '/package.json', '/dist/main.js', '/assets/lama-123.js', '/kasir/../.env']) {
        const res = await app.inject({ method: 'GET', url });
        expect(res.statusCode, url).toBe(404);
        expect(res.body, url).not.toContain('<!doctype html>');
      }
      for (const url of ['/', '/kasir', '/stok/opname/abc', '/gaji/bulan/2026-12?x=1.5']) {
        const res = await app.inject({ method: 'GET', url });
        expect(res.statusCode, url).toBe(200);
        expect(res.body, url).toContain('<!doctype html>');
      }
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('password & PIN tersimpan sebagai hash Argon2id, tidak pernah teks asli', async () => {
    const rows = await ctx.db.execute<{ password_hash: string }>(sql`select password_hash from users`);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const r of rows) {
      expect(r.password_hash).toMatch(/^\$argon2id\$/);
      expect(r.password_hash).not.toContain(OWNER_PASSWORD);
      expect(r.password_hash).not.toContain(plain.password);
    }
  });
});
