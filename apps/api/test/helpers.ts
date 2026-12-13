import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { createDb, type Db } from '../src/db/client';
import { ensureSystemData, runMigrations } from '../src/db/migrate';

// @ts-expect-error modul JavaScript tanpa deklarasi tipe
import { assertThrowawayDatabase } from '../scripts/throwaway-db.mjs';

/** Database uji (dikosongkan setiap file tes). Diisi lewat TEST_DATABASE_URL di apps/api/.env. */
export const TEST_DB_URL: string = assertThrowawayDatabase(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL');
export const SETUP_TOKEN = 'kode-setup-uji';
export const OWNER_PASSWORD = 'KopiSusuGulaAren-2026';

export interface TestCtx {
  app: FastifyInstance;
  db: Db;
  close: () => Promise<void>;
}

/** Database uji dikosongkan total lalu dimigrasi ulang, supaya setiap file tes mulai dari nol. */
export async function freshApp(): Promise<TestCtx> {
  const { db, close } = createDb(TEST_DB_URL, { max: 10 });
  await db.execute(sql`drop schema if exists public cascade`);
  await db.execute(sql`drop schema if exists drizzle cascade`);
  await db.execute(sql`create schema public`);
  await runMigrations(db);
  await ensureSystemData(db);
  const config = loadConfig({ DATABASE_URL: TEST_DB_URL, NODE_ENV: 'test', COOKIE_SECURE: 'false' } as NodeJS.ProcessEnv);
  const app = await buildApp({ db, config, setupToken: SETUP_TOKEN }, { logger: false });
  await app.ready();
  return { app, db, close: async () => { await app.close(); await close(); } };
}

export interface Res<T = any> {
  status: number;
  body: T;
  headers: Record<string, unknown>;
}

/** Klien uji yang menyimpan cookie sesi seperti browser. */
export class Agent {
  cookie: string | null = null;
  constructor(private readonly app: FastifyInstance) {}

  async req<T = any>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res<T>> {
    const res = await this.app.inject({
      method,
      url,
      headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      payload: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers['set-cookie'];
    const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    if (first) {
      const pair = first.split(';')[0]!;
      this.cookie = pair.endsWith('=') ? null : pair;
    }
    let parsed: unknown = res.body;
    try {
      parsed = res.json();
    } catch {
      /* bukan JSON */
    }
    return { status: res.statusCode, body: parsed as T, headers: res.headers };
  }
  get<T = any>(url: string) {
    return this.req<T>('GET', url);
  }
  post<T = any>(url: string, body: unknown = {}) {
    return this.req<T>('POST', url, body);
  }
  put<T = any>(url: string, body: unknown = {}) {
    return this.req<T>('PUT', url, body);
  }
  patch<T = any>(url: string, body: unknown = {}) {
    return this.req<T>('PATCH', url, body);
  }
}

export const ownerSetupBody = (over: Record<string, unknown> = {}) => ({
  setupToken: SETUP_TOKEN,
  cafeName: 'Cafe Uji',
  timezone: 'Asia/Jakarta',
  displayName: 'Pemilik Cafe',
  username: 'owner',
  password: OWNER_PASSWORD,
  passwordConfirm: OWNER_PASSWORD,
  ...over,
});

export async function setupOwner(app: FastifyInstance): Promise<Agent> {
  const owner = new Agent(app);
  const r = await owner.post('/api/setup/owner', ownerSetupBody());
  if (r.status !== 201) throw new Error(`setup gagal: ${JSON.stringify(r.body)}`);
  return owner;
}

let passwordCounter = 0;

/** Buat karyawan + akun dengan role tertentu, lalu login dan ganti password sementara. */
export async function createStaff(
  app: FastifyInstance,
  owner: Agent,
  opts: { name: string; username: string; roleCodes?: string[]; changePassword?: boolean },
): Promise<{ agent: Agent; userId: string; employeeId: string; password: string }> {
  const roles = (await owner.get('/api/roles')).body as { id: string; code: string }[];
  const roleIds = (opts.roleCodes ?? []).map((c) => {
    const r = roles.find((x) => x.code === c);
    if (!r) throw new Error(`role ${c} tidak ada`);
    return r.id;
  });
  const emp = await owner.post('/api/employees', { fullName: opts.name });
  const acct = await owner.post(`/api/employees/${emp.body.id}/account`, { username: opts.username, roleIds });
  if (acct.status !== 201) throw new Error(`buat akun gagal: ${JSON.stringify(acct.body)}`);
  const agent = new Agent(app);
  const login = await agent.post('/api/auth/login', { username: opts.username, password: acct.body.temporaryPassword });
  if (login.status !== 200) throw new Error(`login gagal: ${JSON.stringify(login.body)}`);
  let password = acct.body.temporaryPassword as string;
  if (opts.changePassword !== false) {
    const newPassword = `Sandi-Rahasia-${++passwordCounter}-2026`;
    const ch = await agent.post('/api/auth/change-password', { currentPassword: password, newPassword, newPasswordConfirm: newPassword });
    if (ch.status !== 200) throw new Error(`ganti password gagal: ${JSON.stringify(ch.body)}`);
    password = newPassword;
  }
  return { agent, userId: acct.body.user.id, employeeId: emp.body.id, password };
}
