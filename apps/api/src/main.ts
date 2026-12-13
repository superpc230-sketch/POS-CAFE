import { randomBytes } from 'node:crypto';
import { loadConfig } from './config';
import { createDb } from './db/client';
import { ensureSystemData, runMigrations } from './db/migrate';
import { buildApp } from './app';
import { isSetupRequired } from './routes/setup';

const config = loadConfig();
const { db, close } = createDb(config.databaseUrl);

if (process.env.RUN_MIGRATIONS !== 'false') await runMigrations(db);
await ensureSystemData(db);

const generated = !config.setupToken;
const setupToken = config.setupToken ?? randomBytes(9).toString('base64url');
const app = await buildApp({ db, config, setupToken });

if (await isSetupRequired(db)) {
  app.log.warn(
    generated
      ? `Setup Owner pertama belum dilakukan. Kode setup sementara (berubah setiap server dinyalakan ulang): ${setupToken}`
      : 'Setup Owner pertama belum dilakukan. Gunakan nilai SETUP_TOKEN dari file .env server.',
  );
}

const shutdown = async (signal: string) => {
  app.log.info(`menerima ${signal}, menutup server`);
  await app.close();
  await close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.host, port: config.port });
