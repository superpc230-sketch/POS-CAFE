import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => ({
  test: {
    include: ['test/**/*.test.ts'],
    // Baca apps/api/.env (tidak masuk git) agar TEST_DATABASE_URL tersedia.
    env: loadEnv(mode, process.cwd(), ''),
    // Semua file tes memakai satu database uji, jadi dijalankan berurutan.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
}));
