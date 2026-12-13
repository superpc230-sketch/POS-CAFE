import { defineConfig, devices } from '@playwright/test';
import { loadEnv } from 'vite';

// E2E_DATABASE_URL dibaca dari apps/api/.env (tidak masuk git) atau dari environment CI.
const apiEnv = loadEnv('production', '../api', '');
const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? apiEnv.E2E_DATABASE_URL;
const PORT = 3100;

/**
 * Uji alur Fase 0 di browser terhadap server produksi (API + hasil build web) dengan database KOSONG.
 * Jalankan dari root: npm run build && npm run e2e (lihat README bagian "Menjalankan tes").
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: './e2e-results',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'off',
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
  },
  // Database e2e dikosongkan, lalu bundel produksi API (sudah di-build) menyajikan hasil build web.
  webServer: {
    command: 'node ../api/scripts/e2e-server.mjs',
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      NODE_ENV: 'production',
      DATABASE_URL: E2E_DATABASE_URL ?? '',
      HOST: '127.0.0.1',
      PORT: String(PORT),
      SETUP_TOKEN: 'kode-e2e-lokal',
      WEB_DIST: 'dist',
      TRUST_PROXY: 'false',
      LOG_LEVEL: 'warn',
    },
  },
  projects: [
    { name: 'tablet', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, hasTouch: true } },
  ],
});
