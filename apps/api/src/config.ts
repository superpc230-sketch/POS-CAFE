/** Konfigurasi dari environment variable. Tidak ada secret di kode (Blueprint §1.4). */
export interface AppConfig {
  databaseUrl: string;
  host: string;
  port: number;
  isProduction: boolean;
  /** Kode yang wajib dimasukkan di halaman setup Owner pertama. Kosong = dibuat acak saat start. */
  setupToken: string | null;
  cookieSecure: boolean;
  trustProxy: boolean;
  sessionTtlDays: number;
  /** Folder hasil build tampilan web (apps/web/dist). Kosong = API saja. */
  webDist: string | null;
  logLevel: string;
}

function bool(v: string | undefined, fallback: boolean): boolean {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'ya'].includes(v.toLowerCase());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL wajib diisi.');
  const isProduction = env.NODE_ENV === 'production';
  return {
    databaseUrl,
    host: env.HOST ?? '0.0.0.0',
    port: Number(env.PORT ?? 3000),
    isProduction,
    setupToken: env.SETUP_TOKEN?.trim() || null,
    cookieSecure: bool(env.COOKIE_SECURE, isProduction),
    trustProxy: bool(env.TRUST_PROXY, isProduction),
    sessionTtlDays: Number(env.SESSION_TTL_DAYS ?? 30),
    webDist: env.WEB_DIST?.trim() || null,
    logLevel: env.LOG_LEVEL ?? (isProduction ? 'info' : 'debug'),
  };
}
