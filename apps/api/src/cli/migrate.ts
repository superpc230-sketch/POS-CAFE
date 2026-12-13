/** Menjalankan migrasi database + data sistem. Pakai: npm run db:migrate */
import { createDb } from '../db/client';
import { ensureSystemData, runMigrations } from '../db/migrate';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL wajib diisi.');
const { db, close } = createDb(url, { max: 1 });
await runMigrations(db);
await ensureSystemData(db);
await close();
console.log('Migrasi selesai.');
