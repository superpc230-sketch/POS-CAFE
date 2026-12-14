// Membuat bundel produksi API ke dist/ (paket workspace @pos/shared ikut dibundel).
import { build } from 'esbuild';
import { cpSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  packages: 'external',
  // @pos/shared adalah kode sumber TypeScript di workspace: harus ikut dibundel.
  alias: { '@pos/shared': '../../packages/shared/src/index.ts' },
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
};
await build({ ...common, entryPoints: { main: 'src/main.ts', migrate: 'src/cli/migrate.ts', 'reset-owner': 'src/cli/reset-owner.ts', 'check-data': 'src/cli/check-data.ts' }, outdir: 'dist' });
cpSync('drizzle', 'dist/drizzle', { recursive: true });
console.log('API build selesai → dist/');
