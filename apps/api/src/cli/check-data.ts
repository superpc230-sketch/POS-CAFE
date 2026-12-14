/**
 * Cek data (rekonsiliasi) dari server, tanpa membuka aplikasi. Dipakai juga untuk memeriksa hasil uji restore.
 * Pakai: npm run data:check [-- --db <nama_database>]
 * (di Docker: docker compose exec app node dist/check-data.js [--db <nama_database>])
 *
 * --db mengganti nama database di DATABASE_URL (mis. database hasil uji restore), server & user tetap.
 * Kode keluar: 0 = semua cocok / hanya "perlu dicek", 1 = ada yang tidak cocok, 2 = gagal dijalankan.
 * Nominal tidak dicetak untuk gaji/kasbon; rincian lain sama seperti di halaman Cek Data.
 */
import { sql } from 'drizzle-orm';
import { DATA_CHECK_GROUP_LABEL, DATA_CHECK_STATUS_LABEL } from '@pos/shared';
import { createDb } from '../db/client';
import { runDataChecks } from '../lib/integrity';

const args = process.argv.slice(2);
let url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL wajib diisi.');
  process.exit(2);
}
const dbIdx = args.indexOf('--db');
if (dbIdx >= 0) {
  const name = args[dbIdx + 1];
  if (!name || !/^[a-z_][a-z0-9_]*$/.test(name)) {
    console.error('Pakai: check-data [--db <nama_database>] (huruf kecil, angka, garis bawah).');
    process.exit(2);
  }
  const u = new URL(url);
  u.pathname = `/${name}`;
  url = u.toString();
}

const { db, close } = createDb(url, { max: 1 });
let code = 0;
try {
  const outlets = [...(await db.execute<{ id: string; name: string }>(sql`select id, name from outlets order by created_at`))];
  if (outlets.length === 0) {
    console.log('Belum ada outlet (setup Owner belum dijalankan). Tidak ada yang dicek.');
  }
  for (const o of outlets) {
    const report = await runDataChecks(db, o.id);
    console.log(`\n== Cek data: ${o.name} (${report.checkedAt}, ${report.durationMs} ms) ==`);
    if (report.journalsPosted > 0) console.log(`${report.journalsPosted} jurnal tertunda dibukukan dulu.`);
    let group = '';
    for (const r of report.results) {
      if (r.group !== group) {
        group = r.group;
        console.log(`\n[${DATA_CHECK_GROUP_LABEL[r.group]}]`);
      }
      const mark = r.status === 'OK' ? 'OK   ' : r.status === 'WARNING' ? 'CEK  ' : 'SALAH';
      console.log(`  ${mark} ${r.title}: ${r.summary}`);
      for (const d of r.details) console.log(`        - ${d}`);
      if (r.hint && r.status !== 'OK') console.log(`        Saran: ${r.hint}`);
    }
    console.log(`\nHasil: ${DATA_CHECK_STATUS_LABEL[report.status]}`);
    if (report.status === 'ERROR') code = 1;
  }
} catch (e) {
  console.error(`Cek data gagal dijalankan: ${(e as Error).message}`);
  code = 2;
} finally {
  await close();
}
process.exit(code);
