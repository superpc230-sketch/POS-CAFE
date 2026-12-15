import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify, { LogController, type FastifyContextConfig, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { stripNul } from '@pos/shared';
import type { AppConfig } from './config';
import type { Db } from './db/client';
import { AppError, forbidden, unauthorized } from './lib/errors';
import { pgError } from './lib/pos';
import { loadAuthContext, SESSION_COOKIE } from './auth/sessions';
import { DEVICE_COOKIE, loadDevice } from './auth/devices';
import { healthRoutes } from './routes/health';
import { setupRoutes } from './routes/setup';
import { authRoutes } from './routes/auth';
import { sessionRoutes } from './routes/sessions';
import { employeeRoutes } from './routes/employees';
import { userRoutes } from './routes/users';
import { roleRoutes } from './routes/roles';
import { approvalRoutes } from './routes/approvals';
import { auditRoutes } from './routes/audit';
import { settingsRoutes } from './routes/settings';
import { posMasterRoutes } from './routes/pos-master';
import { posOrderRoutes } from './routes/pos-orders';
import { posReportRoutes } from './routes/pos-reports';
import { deviceRoutes } from './routes/devices';
import { posSyncRoutes } from './routes/pos-sync';
import { fileRoutes } from './routes/files';
import { inventoryRoutes } from './routes/inventory';
import { inventoryReceiptRoutes } from './routes/inventory-receipts';
import { inventoryWasteRoutes } from './routes/inventory-waste';
import { recipeRoutes } from './routes/recipes';
import { purchasingRoutes } from './routes/purchasing';
import { opnameRoutes } from './routes/opname';
import { cashRoutes } from './routes/cash';
import { reimbursementRoutes } from './routes/reimbursements';
import { financeReportRoutes } from './routes/finance-reports';
import { bookingRoutes } from './routes/bookings';
import { karaokeRoutes } from './routes/karaoke';
import { assetRoutes } from './routes/assets';
import { hrRoutes } from './routes/hr';
import { payrollRoutes } from './routes/payroll';
import { dataCheckRoutes } from './routes/data-check';

export type Access = 'public' | 'user' | 'owner';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Siapa yang boleh memanggil endpoint ini. Bawaan: 'user' (wajib login). */
    access?: Access;
    /** Izin yang wajib dimiliki (Owner selalu lolos). */
    permission?: string;
    /** Cukup salah satu dari izin ini (Owner selalu lolos). */
    anyPermission?: readonly string[];
    /** Boleh dipanggil walau pengguna masih wajib ganti password. */
    allowMustChange?: boolean;
  }
  interface FastifyInstance {
    /** Daftar semua endpoint API beserta aturan aksesnya (dipakai uji keamanan & dokumentasi). */
    routeInventory: RouteInfo[];
  }
}

export interface RouteInfo {
  method: string;
  url: string;
  access: Access;
  permission: string | null;
  anyPermission: readonly string[] | null;
  allowMustChange: boolean;
}

export interface Deps {
  db: Db;
  config: AppConfig;
  /** Kode setup yang berlaku (dari env atau dibuat acak saat start). */
  setupToken: string;
}

/** Permintaan GET yang lebih lambat dari ini tetap dicatat di log. */
const SLOW_REQUEST_MS = 1000;

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

export async function buildApp(deps: Deps, opts: { logger?: FastifyServerOptions['logger'] } = {}): Promise<FastifyInstance> {
  const { config } = deps;
  const app = Fastify({
    logger: opts.logger ?? {
      level: config.logLevel,
      redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
    },
    trustProxy: config.trustProxy,
    bodyLimit: 1024 * 1024,
    // Catatan per permintaan diatur sendiri di bawah (tanpa ribuan baris polling layar).
    logController: new LogController({ disableRequestLogging: true }),
  });

  // Log hanya yang berguna untuk menyelidiki masalah/keamanan: perubahan data, permintaan yang ditolak/gagal,
  // dan yang lambat. Polling layar (GET tiap 5 detik) yang berhasil tidak dicatat agar log kecil.
  app.addHook('onResponse', async (req, reply) => {
    const ms = reply.elapsedTime;
    if (req.method === 'GET' && reply.statusCode < 400 && ms < SLOW_REQUEST_MS) return;
    req.log.info({ method: req.method, url: req.url, ip: req.ip, status: reply.statusCode, ms: Math.round(ms) }, 'permintaan');
  });

  // Hanya JSON yang diterima untuk body (mencegah form lintas situs).
  app.removeContentTypeParser('text/plain');

  await app.register(cookie);
  const inventory: RouteInfo[] = [];
  app.decorate('routeInventory', inventory);
  app.addHook('onRoute', (r) => {
    if (!r.url.startsWith('/api/')) return;
    const cfg = (r.config ?? {}) as FastifyContextConfig;
    for (const method of [r.method].flat()) {
      if (method === 'HEAD' || method === 'OPTIONS') continue;
      inventory.push({
        method,
        url: r.url,
        access: cfg.access ?? 'user',
        permission: cfg.permission ?? null,
        anyPermission: cfg.anyPermission ?? null,
        allowMustChange: cfg.allowMustChange ?? false,
      });
    }
  });
  app.decorateRequest('auth', null);
  app.decorateRequest('device', null);

  app.addHook('onSend', async (_req, reply, payload) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) reply.header(k, v);
    return payload;
  });

  // Karakter NUL tidak bisa disimpan database dan tidak pernah bermakna: dibuang dari isian, query, dan alamat
  // sebelum divalidasi, supaya teks tempelan yang membawanya tidak membuat server error.
  app.addHook('preValidation', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    if (req.body !== undefined) req.body = stripNul(req.body);
    req.query = stripNul(req.query);
    req.params = stripNul(req.params);
  });

  app.addHook('preHandler', async (req) => {
    if (!req.url.startsWith('/api/')) return;

    // Perlindungan CSRF tambahan: permintaan yang mengubah data harus dari situs yang sama.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin) {
        let originHost: string | null = null;
        try {
          originHost = new URL(origin).host;
        } catch {
          originHost = null;
        }
        if (originHost !== req.host) throw forbidden('Permintaan dari situs lain ditolak.');
      }
    }

    const token = req.cookies[SESSION_COOKIE];
    req.auth = token ? await loadAuthContext(deps.db, token) : null;
    const deviceToken = req.cookies[DEVICE_COOKIE];
    req.device = deviceToken ? await loadDevice(deps.db, deviceToken) : null;

    const cfg = req.routeOptions.config;
    const access: Access = cfg.access ?? 'user';
    if (access === 'public') return;
    if (!req.auth) throw unauthorized();
    if (req.auth.mustChangeCredential && !cfg.allowMustChange) {
      throw new AppError(403, 'MUST_CHANGE_CREDENTIAL', 'Anda wajib mengganti password sementara terlebih dahulu.');
    }
    if (access === 'owner' && !req.auth.isOwner) throw forbidden('Hanya Owner yang dapat melakukan aksi ini.');
    if (cfg.permission && !req.auth.isOwner && !req.auth.permissions.has(cfg.permission)) throw forbidden();
    if (cfg.anyPermission && !req.auth.isOwner && !cfg.anyPermission.some((p) => req.auth!.permissions.has(p))) throw forbidden();
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message, fields: err.fields } });
    }
    const e = err as { statusCode?: number; code?: string; message: string };
    // Ditolak oleh penjaga database (trigger): transaksi tertutup / data tidak boleh dihapus.
    // ID/angka dengan format salah di alamat atau isian (mis. UUID rusak) → bukan kesalahan server.
    // Teks yang tidak bisa disimpan database (mis. karakter kontrol yang lolos) → isian ditolak, bukan error server.
    if (pgError(err)?.code === '22021' || pgError(err)?.code === '22P05') {
      return reply.status(400).send({ error: { code: 'BAD_REQUEST', message: 'Isian berisi karakter yang tidak didukung. Hapus lalu ketik ulang.' } });
    }
    if (pgError(err)?.code === '22P02') {
      return reply.status(400).send({ error: { code: 'BAD_REQUEST', message: 'Permintaan tidak valid.' } });
    }
    if (pgError(err)?.code === '42501') {
      req.log.warn({ err }, 'ditolak penjaga database');
      return reply.status(409).send({ error: { code: 'TRANSACTION_LOCKED', message: 'Transaksi ini sudah ditutup dan tidak bisa diubah.' } });
    }
    // Slot bentrok yang lolos pengecekan aplikasi (dua perangkat bersamaan) → ditolak constraint EXCLUDE.
    if (pgError(err)?.code === '23P01') {
      return reply.status(409).send({ error: { code: 'SLOT_TAKEN', message: 'Slot ini baru saja dipesan booking lain. Muat ulang lalu pilih jadwal lain.' } });
    }
    // Aturan bisnis dari penjaga database (trigger) dengan pesan bahasa Indonesia, mis. DP melebihi saldo.
    const pe = pgError(err);
    if (pe?.code === '23514' && !pe.constraint_name && !pe.constraint && pe.message) {
      req.log.warn({ err }, 'ditolak aturan database');
      return reply.status(409).send({ error: { code: 'RULE_VIOLATION', message: pe.message } });
    }
    if (e.statusCode === 415) {
      return reply.status(415).send({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Format data harus JSON.' } });
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.status(e.statusCode).send({ error: { code: e.code ?? 'BAD_REQUEST', message: 'Permintaan tidak valid.' } });
    }
    req.log.error({ err }, 'kesalahan tak terduga');
    return reply.status(500).send({ error: { code: 'INTERNAL', message: 'Terjadi kesalahan di server. Coba lagi.' } });
  });

  await app.register(
    async (api) => {
      await api.register(healthRoutes, deps);
      await api.register(setupRoutes, deps);
      await api.register(authRoutes, deps);
      await api.register(sessionRoutes, deps);
      await api.register(employeeRoutes, deps);
      await api.register(userRoutes, deps);
      await api.register(roleRoutes, deps);
      await api.register(approvalRoutes, deps);
      await api.register(auditRoutes, deps);
      await api.register(settingsRoutes, deps);
      await api.register(posMasterRoutes, deps);
      await api.register(posOrderRoutes, deps);
      await api.register(posReportRoutes, deps);
      await api.register(deviceRoutes, deps);
      await api.register(posSyncRoutes, deps);
      await api.register(fileRoutes, deps);
      await api.register(inventoryRoutes, deps);
      await api.register(inventoryReceiptRoutes, deps);
      await api.register(inventoryWasteRoutes, deps);
      await api.register(recipeRoutes, deps);
      await api.register(purchasingRoutes, deps);
      await api.register(opnameRoutes, deps);
      await api.register(cashRoutes, deps);
      await api.register(reimbursementRoutes, deps);
      await api.register(financeReportRoutes, deps);
      await api.register(bookingRoutes, deps);
      await api.register(karaokeRoutes, deps);
      await api.register(assetRoutes, deps);
      await api.register(hrRoutes, deps);
      await api.register(payrollRoutes, deps);
      await api.register(dataCheckRoutes, deps);
    },
    { prefix: '/api' },
  );

  const webDist = config.webDist ? resolve(config.webDist) : null;
  if (webDist && existsSync(resolve(webDist, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: webDist,
      wildcard: false,
      setHeaders(res, path) {
        if (path.includes('/assets/')) res.header('Cache-Control', 'public, max-age=31536000, immutable');
        else res.header('Cache-Control', 'no-cache');
      },
    });
    app.setNotFoundHandler((req, reply) => {
      // Halaman aplikasi tidak pernah memakai titik di alamatnya. Alamat berbentuk file (mis. /.env,
      // /assets/lama.js) dijawab 404 biasa: pemindai tidak salah mengira ada file bocor, dan file
      // aplikasi versi lama yang sudah tidak ada tidak dibalas halaman HTML.
      const path = req.url.split('?')[0] ?? '';
      if (req.url.startsWith('/api/') || req.method !== 'GET' || path.includes('.')) {
        return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Alamat tidak ditemukan.' } });
      }
      reply.header('Cache-Control', 'no-cache');
      return reply.sendFile('index.html');
    });
  } else {
    app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Alamat tidak ditemukan.' } }));
  }

  return app;
}
