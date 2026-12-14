/**
 * Uji kecepatan API dengan data seukuran SATU TAHUN operasional cafe (Fase 7, performa).
 * Hanya untuk database uji (TEST_DATABASE_URL, nama berakhiran _test/_e2e): isinya DIKOSONGKAN.
 * Pemakaian: cd apps/api && npx tsx --env-file=.env scripts/perf-volume.ts [hari=365] [tagihanPerHari=150]
 *
 * Data dibuat langsung lewat SQL (mengikuti aturan aplikasi: tagihan dibuka → item → bayar → lunas) supaya cepat,
 * lalu jurnal dibukukan dengan kode aplikasi dan setiap halaman/endpoint penting diukur lewat API sungguhan.
 * Angka/harga di sini hanya data uji, bukan harga cafe.
 */
import { sql } from 'drizzle-orm';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';
import { ensureSystemData, runMigrations } from '../src/db/migrate';
import { postJournals } from '../src/lib/finance';
// @ts-expect-error modul JavaScript tanpa deklarasi tipe
import { assertThrowawayDatabase } from './throwaway-db.mjs';

const DAYS = Number(process.argv[2] ?? 365);
const PER_DAY = Number(process.argv[3] ?? 150);
const url: string = assertThrowawayDatabase(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL');
const { db, close } = createDb(url, { max: 10 });
const ms = (t: number) => `${Math.round(performance.now() - t)} ms`;

await db.execute(sql`drop schema if exists public cascade`);
await db.execute(sql`drop schema if exists drizzle cascade`);
await db.execute(sql`create schema public`);
await runMigrations(db);
await ensureSystemData(db);
const config = loadConfig({ DATABASE_URL: url, NODE_ENV: 'test', COOKIE_SECURE: 'false' } as NodeJS.ProcessEnv);
const app = await buildApp({ db, config, setupToken: 'perf' }, { logger: false });
await app.ready();

// Cookie sesi (pos_sid) dan cookie Tablet POS (pos_dev), seperti browser tablet kasir.
const jar = new Map<string, string>();
async function call<T = any>(method: 'GET' | 'POST', url: string, payload?: unknown): Promise<{ status: number; body: T; t: number }> {
  const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const t0 = performance.now();
  const r = await app.inject({ method, url, payload: payload as object, headers: cookie ? { cookie } : {} });
  const t = performance.now() - t0;
  for (const c of [r.headers['set-cookie'] ?? []].flat()) {
    const pair = c.split(';')[0]!;
    jar.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
  }
  return { status: r.statusCode, body: r.json() as T, t };
}

// ---- Data dasar lewat API (sama seperti Owner mengisi di aplikasi)
const PW = 'Perf-Volume-Setahun-2026';
await call('POST', '/api/setup/owner', { setupToken: 'perf', cafeName: 'Cafe Volume', timezone: 'Asia/Jakarta', displayName: 'Owner', username: 'owner', password: PW, passwordConfirm: PW });
// Browser ini didaftarkan sebagai Tablet POS (tablet pertama otomatis menjadi Tablet POS offline).
if ((await call('POST', '/api/devices/this', { name: 'Tablet Kasir' })).status !== 201) throw new Error('Gagal mendaftarkan tablet.');
const floor = (await call('POST', '/api/pos/floors', { name: 'Lantai 1' })).body.id as string;
const tables: string[] = [];
for (let i = 1; i <= 30; i++) tables.push((await call('POST', '/api/pos/tables', { floorId: floor, code: String(i).padStart(2, '0') })).body.id);
const items: { id: string; name: string; price: number; station: string }[] = [];
for (let c = 0; c < 6; c++) {
  const station = c < 3 ? 'FOOD' : 'DRINK';
  const cat = (await call('POST', '/api/pos/menu/categories', { name: `Kategori ${c + 1}`, station })).body.id;
  for (let k = 0; k < 14 && items.length < 80; k++) {
    const price = 10_000 + 1_000 * k;
    const r = await call('POST', '/api/pos/menu/items', { categoryId: cat, name: `Menu ${c + 1}-${k + 1}`, price });
    items.push({ id: r.body.id, name: `Menu ${c + 1}-${k + 1}`, price, station });
  }
}

// ---- Riwayat setahun lewat SQL: buka (OPEN) → item → bayar → LUNAS. Penjaga database tetap aktif.
const [{ outlet_id: outletId, id: ownerId }] = [...(await db.execute<{ outlet_id: string; id: string }>(sql`select outlet_id, id from users where is_owner limit 1`))] as [{ outlet_id: string; id: string }];
const menuJson = JSON.stringify(items);
let t0 = performance.now();
await db.execute(sql`create temp table perf_menu as select * from json_to_recordset(${menuJson}::json) as x(id uuid, name text, price int, station text)`);
await db.execute(sql`create temp table perf_menu_n as select row_number() over (order by id) - 1 as n, * from perf_menu`);
// Tagihan: hari ke-d (mundur dari kemarin), nomor urut per hari; jam buka 10:00–22:00 WIB.
await db.execute(sql`
  create temp table perf_bills as
  select gen_random_uuid() as id, d, n,
    to_char((current_date - d), 'YYMMDD') || '-' || lpad(n::text, 3, '0') as bill_no,
    ((current_date - d)::timestamp + time '03:00' + (n * (720.0 / ${PER_DAY})) * interval '1 minute') at time zone 'UTC' as opened_at,
    case when n % 3 = 0 then 'CASH' else 'QRIS' end as method
  from generate_series(1, ${DAYS}) d, generate_series(1, ${PER_DAY}) n`);
await db.execute(sql`
  insert into table_sessions (id, outlet_id, bill_no, kind, customer_name, status, opened_by, opened_at, tax_enabled, tax_name, tax_basis_points, tax_base, subtotal, discount_total, tax_amount, total, charge_total)
  select id, ${outletId}, bill_no, 'TAKEAWAY', null, 'OPEN', ${ownerId}, opened_at, false, 'Pajak', 0, 'AFTER_DISCOUNT', 0, 0, 0, 0, 0 from perf_bills`);
await db.execute(sql`
  insert into order_batches (id, session_id, batch_no, sent_by, sent_at)
  select gen_random_uuid(), id, 1, ${ownerId}, opened_at from perf_bills`);
await db.execute(sql`
  insert into order_items (id, outlet_id, session_id, batch_id, line_no, menu_item_id, name_snapshot, unit_price_snapshot, qty, cancelled_qty, station, created_at)
  select gen_random_uuid(), ${outletId}, b.id, ob.id, k, m.id, m.name, m.price, 1 + ((b.n + k) % 2), 0, m.station, b.opened_at
  from perf_bills b join order_batches ob on ob.session_id = b.id
  cross join generate_series(1, 4) k
  join perf_menu_n m on m.n = (b.n * 7 + k * 13 + b.d) % ${items.length}`);
await db.execute(sql`
  update table_sessions s set subtotal = x.t, total = x.t
  from (select session_id, sum(qty * unit_price_snapshot) as t from order_items group by session_id) x where x.session_id = s.id`);
await db.execute(sql`
  insert into payments (id, outlet_id, session_id, method, amount, cash_received, change_given, status, reference, recorded_by, created_at, verified_by, verified_at)
  select gen_random_uuid(), ${outletId}, b.id, b.method, s.total,
    case when b.method = 'CASH' then s.total end, case when b.method = 'CASH' then 0 end,
    'VERIFIED', case when b.method = 'QRIS' then 'QR-' || b.bill_no end, ${ownerId}, b.opened_at + interval '40 minutes', ${ownerId}, b.opened_at + interval '40 minutes'
  from perf_bills b join table_sessions s on s.id = b.id`);
await db.execute(sql`update table_sessions set status = 'PAID', closed_by = ${ownerId}, closed_at = opened_at + interval '41 minutes' where id in (select id from perf_bills)`);
await db.execute(sql`analyze`);
const [counts] = [...(await db.execute<{ s: string; i: string; p: string }>(sql`select (select count(*) from table_sessions) s, (select count(*) from order_items) i, (select count(*) from payments) p`))];
console.log(`Data dibuat dalam ${ms(t0)}: ${counts!.s} tagihan, ${counts!.i} item pesanan, ${counts!.p} pembayaran (${DAYS} hari × ${PER_DAY} tagihan).`);

t0 = performance.now();
const posted = await db.transaction((tx) => postJournals(tx, outletId));
console.log(`Pembukuan jurnal pertama kali (mengejar ${DAYS} hari sekaligus): ${posted.posted} jurnal dalam ${ms(t0)}; masalah ${posted.problems}.`);
t0 = performance.now();
const again = await db.transaction((tx) => postJournals(tx, outletId));
console.log(`Pembukuan berikutnya (tidak ada yang baru): ${again.posted} jurnal dalam ${ms(t0)}.`);

// Buku kas dimulai hari ini, SETELAH riwayat (seperti hari pertama go-live): Owner menghitung laci sekarang,
// aplikasi menyamakan Kas laci di jurnal dengan hitungan itu, jadi penjualan tunai lama tidak dianggap masih di laci.
if ((await call('POST', '/api/cash/start', { openingBalance: 500_000 })).status !== 201) throw new Error('Gagal memulai buku kas.');

// ---- Hari ini: 12 tagihan terbuka lewat API (layar kasir sibuk)
for (let t = 0; t < 12; t++) {
  const id = crypto.randomUUID();
  await call('POST', '/api/pos/sessions', { id, kind: 'DINE_IN', tableId: tables[t], guestCount: 2 });
  await call('POST', `/api/pos/sessions/${id}/batches`, { id: crypto.randomUUID(), items: [0, 1, 2].map((j) => ({ menuItemId: items[(t + j * 5) % items.length]!.id, qty: 1 })) });
}

// ---- Ukur endpoint (median 5x, setelah 1x pemanasan)
const day = (d: number) => new Date(Date.now() - d * 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10);
const today = day(0);
const monthStart = `${today.slice(0, 8)}01`;
const yearAgo = day(DAYS);
const checks: [string, string][] = [
  ['Layar kasir: papan meja', '/api/pos/board'],
  ['Tablet: snapshot offline', '/api/pos/sync/snapshot'],
  ['Beranda: ringkasan kas', '/api/cash/summary'],
  ['Riwayat transaksi 1 hari', `/api/pos/history?date=${day(1)}`],
  ['Laporan penjualan 1 hari', `/api/pos/dashboard?date=${day(1)}`],
  ['Laporan pembatalan 3 bulan', `/api/pos/reports/cancellations?from=${day(89)}&to=${today}`],
  ['Laporan keuangan bulan ini', `/api/finance/report?from=${monthStart}&to=${today}`],
  ['Laporan keuangan 1 tahun', `/api/finance/report?from=${yearAgo}&to=${today}`],
  ['Jurnal 1 bulan', `/api/finance/journal?from=${monthStart}&to=${today}`],
  ['Cek Data (semua riwayat)', '/api/data-check'],
];
const rows: string[] = [];
for (const [label, url] of checks) {
  const first = await call('GET', url);
  if (first.status !== 200) throw new Error(`${url} → ${first.status} ${JSON.stringify(first.body).slice(0, 200)}`);
  const times: number[] = [];
  for (let i = 0; i < 5; i++) times.push((await call('GET', url)).t);
  times.sort((a, b) => a - b);
  rows.push(`${label.padEnd(30)} ${String(Math.round(times[2]!)).padStart(6)} ms   (maks ${Math.round(times[4]!)} ms, ${(JSON.stringify(first.body).length / 1024).toFixed(0)} KB)`);
}
const dc = (await call('GET', '/api/data-check')).body as { status: string; results: { id: string; status: string; summary: string }[] };
console.log('\nEndpoint (median dari 5 kali, server di mesin uji yang sama):');
for (const r of rows) console.log('  ' + r);
console.log(`\nCek Data: ${dc.status}; ${dc.results.filter((r) => r.status !== 'OK').map((r) => `${r.id}: ${r.summary}`).join(' | ') || 'semua cocok'}`);
const [size] = [...(await db.execute<{ s: string }>(sql`select pg_size_pretty(pg_database_size(current_database())) s`))];
console.log(`Ukuran database: ${size!.s}`);
await app.close();
await close();
