/**
 * Fase 7 — Cek data (rekonsiliasi). Skenario normal harus "cocok"; data yang sengaja dirusak langsung di
 * database (seperti salah edit manual atau bug) harus terdeteksi, termasuk lewat perintah server check-data.
 * Data menu/harga di sini hanya contoh untuk pengujian, bukan harga cafe.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sql } from 'drizzle-orm';
import { worstStatus, type DataCheckReport, type SessionDetail } from '@pos/shared';
import { newId } from '../src/lib/ids';
import { Agent, createStaff, freshApp, setupOwner, TEST_DB_URL, type TestCtx } from './helpers';

const run = promisify(execFile);

let ctx: TestCtx;
let owner: Agent;
let kasir: Agent;
const ids: Record<string, string> = {};

const statusOf = (r: DataCheckReport, id: string) => r.results.find((x) => x.id === id)?.status;
async function report(a: Agent = owner): Promise<DataCheckReport> {
  const r = await a.get<DataCheckReport>('/api/data-check');
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}
async function sale(items: { menuItemId: string; qty: number }[], pay: Record<string, unknown> | null) {
  const s = await kasir.post<SessionDetail>('/api/pos/sessions', { id: newId(), kind: 'TAKEAWAY' });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  const b = await kasir.post<SessionDetail>(`/api/pos/sessions/${s.body.id}/batches`, { id: newId(), items });
  expect(b.status, JSON.stringify(b.body)).toBe(201);
  if (!pay) return b.body;
  const p = await kasir.post<SessionDetail>(`/api/pos/sessions/${s.body.id}/payments`, { id: newId(), expectedTotal: b.body.totals.total, ...pay });
  expect(p.status, JSON.stringify(p.body)).toBe(201);
  return p.body;
}
/** Jalankan perintah server check-data (sama seperti di Docker) dan kembalikan kode keluar + keluarannya. */
async function cli(args: string[] = []): Promise<{ code: number; out: string }> {
  try {
    const r = await run('npx', ['tsx', 'src/cli/check-data.ts', ...args], { env: { ...process.env, DATABASE_URL: TEST_DB_URL }, timeout: 60_000 });
    return { code: 0, out: r.stdout };
  } catch (e) {
    const err = e as { code: number; stdout: string; stderr: string };
    return { code: err.code, out: `${err.stdout}${err.stderr}` };
  }
}

beforeAll(async () => {
  ctx = await freshApp();
  owner = await setupOwner(ctx.app);
  kasir = (await createStaff(ctx.app, owner, { name: 'Dewi Kasir', username: 'dewi', roleCodes: ['KASIR'] })).agent;
  const floor = (await owner.post('/api/pos/floors', { name: 'Lantai 1' })).body.id;
  ids.table = (await owner.post('/api/pos/tables', { floorId: floor, code: '01' })).body.id;
  const cat = (await owner.post('/api/pos/menu/categories', { name: 'Minuman', station: 'DRINK' })).body.id;
  ids.teh = (await owner.post('/api/pos/menu/items', { categoryId: cat, name: 'Es Teh', price: 8_000 })).body.id;
  ids.kopi = (await owner.post('/api/pos/menu/items', { categoryId: cat, name: 'Kopi', price: 18_000 })).body.id;
  expect((await owner.post('/api/cash/start', { openingBalance: 100_000 })).status).toBe(201);
});
afterAll(async () => ctx?.close());

describe('Cek data: hanya Owner', () => {
  it('kasir ditolak; Owner menerima laporan lengkap', async () => {
    expect((await kasir.get('/api/data-check')).status).toBe(403);
    const r = await report();
    expect(r.status).toBe('OK');
    expect(r.results.length).toBeGreaterThanOrEqual(20);
    expect(new Set(r.results.map((x) => x.group))).toEqual(new Set(['SALES', 'STOCK', 'FINANCE', 'BOOKING', 'PAYROLL', 'SYNC']));
  });
});

describe('Cek data: transaksi normal → semua cocok', () => {
  it('penjualan tunai, QRIS, dan tagihan terbuka dengan pembayaran sebagian tetap cocok', async () => {
    await sale([{ menuItemId: ids.teh!, qty: 2 }], { method: 'CASH', amount: 16_000, cashReceived: 20_000 });
    const q = await sale([{ menuItemId: ids.kopi!, qty: 1 }], { method: 'QRIS', amount: 18_000 });
    expect((await kasir.post(`/api/pos/payments/${q.payments[0]!.id}/verify`, { reference: 'QR-1' })).status).toBe(200);
    const open = await sale([{ menuItemId: ids.kopi!, qty: 2 }], { method: 'CASH', amount: 10_000, cashReceived: 10_000 });
    ids.openSession = open.id;
    const r = await report();
    expect(r.results.filter((x) => x.status !== 'OK')).toEqual([]);
    expect(r.journalsPosted).toBeGreaterThan(0);
    // Kas laci: 100.000 + 16.000 + 10.000 (pembayaran sebagian tetap masuk laci)
    expect(r.results.find((x) => x.id === 'ledger_cash_drawer')!.summary).toContain('126.000');
    expect(r.results.find((x) => x.id === 'ledger_open_bills')!.summary).toContain('10.000');
  });

  it('dijalankan ulang tidak membukukan apa pun lagi (aman diulang)', async () => {
    const r = await report();
    expect(r.journalsPosted).toBe(0);
    expect(r.status).toBe('OK');
  });

  it('perintah server check-data: kode keluar 0 bila cocok', async () => {
    const r = await cli();
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('Hasil: Cocok');
  });
});

describe('Cek data: data yang dirusak langsung di database terdeteksi', () => {
  it('total tagihan diubah tanpa lewat aplikasi → "tidak cocok"', async () => {
    await ctx.db.execute(sql`update table_sessions set total = total + 5000 where id = ${ids.openSession}`);
    const r = await report();
    expect(statusOf(r, 'bill_totals')).toBe('ERROR');
    const res = r.results.find((x) => x.id === 'bill_totals')!;
    expect(res.details[0]).toMatch(/tersimpan Rp41\.000, hitung ulang Rp36\.000/);
    expect(res.hint).toBeTruthy();
    expect(r.status).toBe('ERROR');
    await ctx.db.execute(sql`update table_sessions set total = total - 5000 where id = ${ids.openSession}`);
    expect(statusOf(await report(), 'bill_totals')).toBe('OK');
  });

  it('jumlah stok diubah tanpa mutasi → "tidak cocok", juga di saldo persediaan jurnal', async () => {
    const [u] = [...(await ctx.db.execute<{ id: string; outlet_id: string }>(sql`select id, outlet_id from users where is_owner limit 1`))];
    await ctx.db.execute(sql`insert into stock_items (id, outlet_id, name, category, base_unit, status, qty_on_hand, stock_value, avg_cost, created_by)
      values (${newId()}, ${u!.outlet_id}, 'Gula Siluman', 'Bahan', 'g', 'ACTIVE', 500, 7500, 15, ${u!.id})`);
    const r = await report();
    expect(statusOf(r, 'stock_balance')).toBe('ERROR');
    expect(r.results.find((x) => x.id === 'stock_balance')!.details[0]).toContain('Gula Siluman: stok 500 g, jumlah mutasi 0 g');
    expect(statusOf(r, 'ledger_inventory')).toBe('ERROR');
  });

  it('jurnal kas laci yang tidak berasal dari buku kas → saldo kas laci "tidak cocok"', async () => {
    const [o] = [...(await ctx.db.execute<{ id: string }>(sql`select id from outlets limit 1`))];
    await ctx.db.transaction(async (tx) => {
      const id = newId();
      await tx.execute(sql`insert into journal_entries (id, outlet_id, entry_date, occurred_at, source_type, source_id, kind, memo)
        values (${id}, ${o!.id}, current_date, now(), 'uji', ${newId()}, 'MANUAL', 'Jurnal siluman')`);
      await tx.execute(sql`insert into journal_lines (id, entry_id, line_no, account_code, debit, credit) values
        (${newId()}, ${id}, 1, '1101', 1000, 0), (${newId()}, ${id}, 2, '3101', 0, 1000)`);
    });
    const r = await report();
    expect(statusOf(r, 'ledger_cash_drawer')).toBe('ERROR');
    expect(r.results.find((x) => x.id === 'ledger_cash_drawer')!.details[0]).toMatch(/Rp127\.000.*Rp126\.000.*selisih Rp1\.000/);
    expect(statusOf(r, 'journal_balanced')).toBe('OK');
  });

  it('tagihan tertinggal > 24 jam dan tablet dengan antrean lama → "perlu dicek" (bukan salah)', async () => {
    await ctx.db.execute(sql`update table_sessions set opened_at = now() - interval '2 days' where id = ${ids.openSession}`);
    const [u] = [...(await ctx.db.execute<{ id: string; outlet_id: string }>(sql`select id, outlet_id from users where is_owner limit 1`))];
    await ctx.db.execute(sql`insert into devices (id, outlet_id, name, is_offline_pos, device_token_hash, registered_by, bill_prefix, pending_count, last_sync_at)
      values (${newId()}, ${u!.outlet_id}, 'Tablet Kasir Lama', true, ${'x'.repeat(64)}, ${u!.id}, 'T9', 3, now() - interval '3 hours')`);
    const r = await report();
    expect(statusOf(r, 'open_bills_old')).toBe('WARNING');
    expect(statusOf(r, 'devices_pending')).toBe('WARNING');
    expect(r.results.find((x) => x.id === 'devices_pending')!.details[0]).toBe('Tablet Kasir Lama: 3 aksi belum terkirim.');
  });

  it('perintah server check-data: kode keluar 1 dan rincian dicetak; nama database bisa diganti (--db)', async () => {
    const r = await cli();
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('SALAH');
    expect(r.out).toContain('Gula Siluman');
    expect(r.out).toContain('Hasil: Tidak cocok');
    const bad = await cli(['--db', 'nama; drop']);
    expect(bad.code).toBe(2);
    const missing = await cli(['--db', 'pos_tidak_ada_db_ini']);
    expect(missing.code).toBe(2);
    expect(missing.out).toContain('gagal dijalankan');
  });

  it('worstStatus: ERROR > WARNING > OK', () => {
    expect(worstStatus([])).toBe('OK');
    expect(worstStatus([{ status: 'OK' }, { status: 'WARNING' }])).toBe('WARNING');
    expect(worstStatus([{ status: 'WARNING' }, { status: 'ERROR' }, { status: 'OK' }])).toBe('ERROR');
  });
});
