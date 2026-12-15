/**
 * Acceptance test Fase 1 — POS online (Blueprint §16 POS, docs/analisis/07 Fase 1).
 * Data menu/harga di sini hanya contoh untuk pengujian, bukan harga cafe.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { PAID_QUEUE_HOURS, type SessionDetail } from '@pos/shared';
import { newId } from '../src/lib/ids';
import { Agent, createStaff, dataCheckErrors, freshApp, OWNER_PASSWORD, setupOwner, type TestCtx } from './helpers';

let ctx: TestCtx;
let owner: Agent;
let kasir: Agent;
let kasirId: string;
let dapur: Agent; // role KARYAWAN tanpa izin POS
const ids: Record<string, string> = {};

async function openTable(a: Agent, tableId: string, extra: Record<string, unknown> = {}) {
  const r = await a.post<SessionDetail>('/api/pos/sessions', { id: newId(), kind: 'DINE_IN', tableId, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
async function sendOrder(a: Agent, sessionId: string, items: { menuItemId: string; qty: number; note?: string }[], batchId = newId()) {
  const r = await a.post<SessionDetail>(`/api/pos/sessions/${sessionId}/batches`, { id: batchId, items });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
async function pay(a: Agent, s: SessionDetail, body: Record<string, unknown>) {
  return a.post<SessionDetail>(`/api/pos/sessions/${s.id}/payments`, { id: newId(), expectedTotal: s.totals.total, ...body });
}
const itemOf = (s: SessionDetail, name: string) => s.items.find((i) => i.name === name)!;
/** Pastikan query ditolak database dengan pesan tertentu (Drizzle membungkus error asli di `cause`). */
async function expectDbReject(p: Promise<unknown>, re: RegExp) {
  const err = await p.then(
    () => null,
    (e: { message: string; cause?: { message: string } }) => e,
  );
  expect(err, 'query seharusnya ditolak').not.toBeNull();
  expect(err!.cause?.message ?? err!.message).toMatch(re);
}

beforeAll(async () => {
  ctx = await freshApp();
  owner = await setupOwner(ctx.app);
  const k = await createStaff(ctx.app, owner, { name: 'Dewi Kasir', username: 'dewi', roleCodes: ['KASIR'] });
  kasir = k.agent;
  kasirId = k.userId;
  dapur = (await createStaff(ctx.app, owner, { name: 'Sari Dapur', username: 'sari', roleCodes: ['KARYAWAN'] })).agent;
});
afterAll(async () => ctx?.close());

describe('Master meja & menu (G6, G7: diinput sendiri oleh Owner)', () => {
  it('Owner menambah lantai, meja, kategori, dan menu', async () => {
    const f1 = await owner.post('/api/pos/floors', { name: 'Lantai 1' });
    expect(f1.status).toBe(201);
    ids.floor1 = f1.body.id;
    ids.floor2 = (await owner.post('/api/pos/floors', { name: 'Lantai 2' })).body.id;
    for (const code of ['01', '02', '03']) {
      const t = await owner.post('/api/pos/tables', { floorId: ids.floor1, code });
      expect(t.status).toBe(201);
      ids[`t${code}`] = t.body.id;
    }
    ids.t21 = (await owner.post('/api/pos/tables', { floorId: ids.floor2, code: '21' })).body.id;

    ids.catFood = (await owner.post('/api/pos/menu/categories', { name: 'Makanan', station: 'FOOD' })).body.id;
    ids.catDrink = (await owner.post('/api/pos/menu/categories', { name: 'Minuman', station: 'DRINK' })).body.id;
    const add = async (key: string, categoryId: string, name: string, price: number) => {
      const r = await owner.post('/api/pos/menu/items', { categoryId, name, price });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      ids[key] = r.body.id;
    };
    await add('nasi', ids.catFood!, 'Nasi Goreng', 25_000);
    await add('kentang', ids.catFood!, 'Kentang Goreng', 20_000);
    await add('esteh', ids.catDrink!, 'Es Teh Manis', 8_000);
    await add('kopi', ids.catDrink!, 'Kopi Susu', 18_000);

    const menu = await kasir.get('/api/pos/menu');
    expect(menu.status).toBe(200);
    expect(menu.body.items.find((i: { id: string }) => i.id === ids.esteh)).toMatchObject({ station: 'DRINK', price: 8_000 });
  });

  it('kode meja & nama menu tidak boleh ganda; kasir tidak bisa mengubah menu/harga', async () => {
    const dupTable = await owner.post('/api/pos/tables', { floorId: ids.floor1, code: '01' });
    expect(dupTable.status).toBe(400);
    expect(dupTable.body.error.fields.code).toBeTruthy();
    expect((await owner.post('/api/pos/menu/items', { categoryId: ids.catFood, name: 'nasi goreng', price: 1 })).status).toBe(400);
    expect((await kasir.post('/api/pos/menu/items', { categoryId: ids.catFood, name: 'Mie', price: 1 })).status).toBe(403);
    expect((await kasir.patch(`/api/pos/menu/items/${ids.nasi}`, { price: 1 })).status).toBe(403);
    expect((await kasir.post('/api/pos/tables', { floorId: ids.floor1, code: '09' })).status).toBe(403);
  });

  it('harga tidak boleh pecahan/minus; karyawan tanpa izin POS tidak bisa membuka papan POS', async () => {
    expect((await owner.post('/api/pos/menu/items', { categoryId: ids.catFood, name: 'X', price: 1500.5 })).status).toBe(400);
    expect((await owner.post('/api/pos/menu/items', { categoryId: ids.catFood, name: 'Y', price: -1 })).status).toBe(400);
    expect((await dapur.get('/api/pos/board')).status).toBe(403);
  });
});

describe('Sesi meja dan pesanan (§4.1)', () => {
  let s: SessionDetail;

  it('membuka sesi meja memberi nomor tagihan harian; kiriman ulang tidak membuat tagihan ganda', async () => {
    const id = newId();
    const r = await kasir.post<SessionDetail>('/api/pos/sessions', { id, kind: 'DINE_IN', tableId: ids.t01, guestCount: 3 });
    expect(r.status).toBe(201);
    expect(r.body.billNo).toMatch(/^\d{6}-\d{3}$/);
    expect(r.body.status).toBe('OPEN');
    expect(r.body.openedByName).toBe('Dewi Kasir');
    const again = await kasir.post<SessionDetail>('/api/pos/sessions', { id, kind: 'DINE_IN', tableId: ids.t01 });
    expect(again.status).toBe(200);
    expect(again.body.billNo).toBe(r.body.billNo);
    s = r.body;
  });

  it('meja yang terisi tidak bisa dibuka dua kali', async () => {
    const r = await kasir.post('/api/pos/sessions', { id: newId(), kind: 'DINE_IN', tableId: ids.t01 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('TABLE_OCCUPIED');
  });

  it('pesanan tambahan masuk ke tagihan yang sama (tidak membuat tagihan baru)', async () => {
    const batchId = newId();
    await sendOrder(kasir, s.id, [{ menuItemId: ids.nasi!, qty: 2, note: 'pedas sedang' }, { menuItemId: ids.esteh!, qty: 3 }], batchId);
    // kiriman ulang batch yang sama tidak menggandakan item
    const resend = await kasir.post<SessionDetail>(`/api/pos/sessions/${s.id}/batches`, { id: batchId, items: [{ menuItemId: ids.nasi, qty: 2 }] });
    expect(resend.status).toBe(200);
    s = await sendOrder(kasir, s.id, [{ menuItemId: ids.kopi!, qty: 2 }, { menuItemId: ids.kentang!, qty: 1 }]);

    expect(s.batches.map((b) => b.batchNo)).toEqual([1, 2]);
    expect(s.items).toHaveLength(4);
    expect(s.totals.subtotal).toBe(2 * 25_000 + 3 * 8_000 + 2 * 18_000 + 20_000);
    expect(s.totals.total).toBe(130_000);
    const [{ n }] = (await ctx.db.execute(sql`select count(*)::int as n from table_sessions`)) as unknown as [{ n: number }];
    expect(n).toBe(1);

    const board = await kasir.get('/api/pos/board');
    const t01 = board.body.floors[0].tables.find((t: { id: string }) => t.id === ids.t01);
    expect(t01.status).toBe('OCCUPIED');
    // Jumlah item aktif di papan meja dihitung dari item tagihan ini (bukan 0).
    expect(t01.openSession).toMatchObject({ id: s.id, total: 130_000, itemCount: 8, pendingQris: 0 });
  });

  it('nama & harga disalin saat dipesan: perubahan harga menu tidak mengubah tagihan berjalan', async () => {
    const r = await owner.patch(`/api/pos/menu/items/${ids.nasi}`, { price: 27_000 });
    expect(r.status).toBe(200);
    const d = (await kasir.get<SessionDetail>(`/api/pos/sessions/${s.id}`)).body;
    expect(itemOf(d, 'Nasi Goreng').unitPrice).toBe(25_000);
    expect(d.totals.total).toBe(130_000);
    const hist = await owner.get(`/api/pos/menu/items/${ids.nasi}/prices`);
    expect(hist.body.map((h: { price: number }) => h.price)).toEqual([27_000, 25_000]);
  });

  it('pindah meja mempertahankan sesi dan riwayat', async () => {
    const r = await kasir.post<SessionDetail>(`/api/pos/sessions/${s.id}/move`, { toTableId: ids.t02 });
    expect(r.status).toBe(200);
    expect(r.body.id).toBe(s.id);
    expect(r.body.billNo).toBe(s.billNo);
    expect(r.body.table?.code).toBe('02');
    expect(r.body.items).toHaveLength(4);
    expect(r.body.moves).toEqual([expect.objectContaining({ fromTableCode: '01', toTableCode: '02', byName: 'Dewi Kasir' })]);
    const board = (await kasir.get('/api/pos/board')).body;
    const tables = board.floors[0].tables;
    expect(tables.find((t: { id: string }) => t.id === ids.t01).status).toBe('AVAILABLE');
    expect(tables.find((t: { id: string }) => t.id === ids.t02).openSession.id).toBe(s.id);
    s = r.body;
  });

  it('tidak bisa pindah ke meja yang terisi', async () => {
    const other = await openTable(kasir, ids.t03!);
    const r = await kasir.post(`/api/pos/sessions/${s.id}/move`, { toTableId: ids.t03 });
    expect(r.status).toBe(409);
    const cancel = await kasir.post(`/api/pos/sessions/${other.id}/cancel`, { reason: 'Salah buka meja' });
    expect(cancel.status).toBe(200);
    expect(cancel.body.status).toBe('CANCELLED');
  });

  it('antrean FIFO: makanan & minuman, item lama di atas, satu checklist per baris', async () => {
    const board = (await kasir.get('/api/pos/board')).body;
    const mine = board.queue.filter((q: { sessionId: string }) => q.sessionId === s.id);
    expect(mine.map((q: { name: string }) => q.name)).toEqual(['Nasi Goreng', 'Es Teh Manis', 'Kopi Susu', 'Kentang Goreng']);
    expect(mine.map((q: { station: string }) => q.station)).toEqual(['FOOD', 'DRINK', 'DRINK', 'FOOD']);
    expect(mine.every((q: { isDone: boolean }) => !q.isDone)).toBe(true);
    expect(mine[0]).toMatchObject({ place: 'Meja 02', qty: 2, note: 'pedas sedang', batchNo: 1 });
  });

  it('centang/uncheck tercatat pelaku dan waktunya; staf tanpa izin ditolak', async () => {
    const nasi = itemOf(s, 'Nasi Goreng');
    expect((await kasir.post(`/api/pos/items/${nasi.id}/check`, { checked: true })).status).toBe(200);
    expect((await kasir.post(`/api/pos/items/${nasi.id}/check`, { checked: false })).status).toBe(200);
    expect((await kasir.post(`/api/pos/items/${nasi.id}/check`, { checked: true })).status).toBe(200);
    expect((await dapur.post(`/api/pos/items/${nasi.id}/check`, { checked: false })).status).toBe(403);

    const d = (await kasir.get<SessionDetail>(`/api/pos/sessions/${s.id}`)).body;
    expect(itemOf(d, 'Nasi Goreng')).toMatchObject({ isDone: true, doneByName: 'Dewi Kasir' });
    expect(d.checks.map((c) => [c.checked, c.byName])).toEqual([
      [true, 'Dewi Kasir'],
      [false, 'Dewi Kasir'],
      [true, 'Dewi Kasir'],
    ]);
    const audit = await owner.get('/api/audit-logs?limit=50');
    const actions = audit.body.items.map((a: { action: string }) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['pos.queue.checked', 'pos.queue.unchecked']));
    s = d;
  });

  it('Owner bisa memberi izin centang ke role Karyawan (staf dapur/bar)', async () => {
    const roles = (await owner.get('/api/roles')).body as { id: string; code: string; permissionCodes: string[] }[];
    const karyawan = roles.find((r) => r.code === 'KARYAWAN')!;
    const r = await owner.put(`/api/roles/${karyawan.id}/permissions`, { permissionCodes: [...karyawan.permissionCodes, 'pos.queue.check'] });
    expect(r.status).toBe(200);
    const esteh = itemOf(s, 'Es Teh Manis');
    expect((await dapur.post(`/api/pos/items/${esteh.id}/check`, { checked: true })).status).toBe(200);
    expect((await dapur.get('/api/pos/board')).status).toBe(200);
    // tetap tidak bisa membatalkan atau menerima uang
    expect((await dapur.post(`/api/pos/items/${esteh.id}/cancel`, { qty: 1, reasonCode: 'SALAH_INPUT' })).status).toBe(403);
  });
});

describe('Pembatalan item (§4.3)', () => {
  let s: SessionDetail;
  beforeAll(async () => {
    s = await openTable(kasir, ids.t01!);
    s = await sendOrder(kasir, s.id, [
      { menuItemId: ids.esteh!, qty: 3 },
      { menuItemId: ids.kentang!, qty: 1 },
    ]);
  });

  it('alasan wajib; "Lainnya" wajib catatan; tidak bisa melebihi jumlah', async () => {
    const es = itemOf(s, 'Es Teh Manis');
    expect((await kasir.post(`/api/pos/items/${es.id}/cancel`, { qty: 1 })).status).toBe(400);
    const lain = await kasir.post(`/api/pos/items/${es.id}/cancel`, { qty: 1, reasonCode: 'LAINNYA' });
    expect(lain.status).toBe(400);
    expect(lain.body.error.fields.note).toBeTruthy();
    expect((await kasir.post(`/api/pos/items/${es.id}/cancel`, { qty: 4, reasonCode: 'SALAH_INPUT' })).status).toBe(400);
  });

  it('item batal tidak masuk total tetapi tetap terlihat dengan alasan', async () => {
    const es = itemOf(s, 'Es Teh Manis');
    const r = await kasir.post<SessionDetail & { warning: string | null }>(`/api/pos/items/${es.id}/cancel`, { qty: 1, reasonCode: 'STOK_HABIS' });
    expect(r.status).toBe(200);
    expect(r.body.warning).toBeNull();
    expect(itemOf(r.body, 'Es Teh Manis')).toMatchObject({ qty: 3, cancelledQty: 1, activeQty: 2 });
    expect(r.body.totals.total).toBe(2 * 8_000 + 20_000);
    expect(r.body.totals.cancelledValue).toBe(8_000);
    expect(r.body.cancellations).toEqual([expect.objectContaining({ itemName: 'Es Teh Manis', qty: 1, reasonCode: 'STOK_HABIS', value: 8_000, byName: 'Dewi Kasir', wasDone: false })]);
    const board = (await kasir.get('/api/pos/board')).body;
    expect(board.queue.find((q: { id: string }) => q.id === es.id)).toMatchObject({ qty: 3, cancelledQty: 1 });
    s = r.body;
  });

  it('membatalkan item yang sudah dicentang: boleh, diberi peringatan, masuk laporan pengecualian', async () => {
    const kentang = itemOf(s, 'Kentang Goreng');
    await kasir.post(`/api/pos/items/${kentang.id}/check`, { checked: true });
    const r = await kasir.post<SessionDetail & { warning: string | null }>(`/api/pos/items/${kentang.id}/cancel`, {
      qty: 1,
      reasonCode: 'LAINNYA',
      note: 'Jatuh saat diantar',
    });
    expect(r.status).toBe(200);
    expect(r.body.warning).toContain('laporan pengecualian');
    expect(r.body.totals.total).toBe(16_000);
    expect((await kasir.post(`/api/pos/items/${kentang.id}/check`, { checked: false })).status).toBe(409);

    expect((await kasir.get('/api/pos/reports/cancellations')).status).toBe(403);
    const rep = await owner.get('/api/pos/reports/cancellations');
    expect(rep.status).toBe(200);
    expect(rep.body.find((c: { itemName: string }) => c.itemName === 'Kentang Goreng')).toMatchObject({ wasDone: true, note: 'Jatuh saat diantar', place: 'Meja 01' });
    const audit = (await owner.get('/api/audit-logs?limit=100')).body.items.find((a: { action: string; reason: string }) => a.action === 'pos.item.cancelled' && a.reason?.includes('Jatuh'));
    expect(audit).toMatchObject({ actorName: 'Dewi Kasir', reason: 'Lainnya: Jatuh saat diantar' });
    expect(audit.after).toMatchObject({ item: 'Kentang Goreng', qty: 1, value: 20_000, wasDone: true });
    s = r.body;
  });
});

describe('Diskon (G8: kasir boleh; bentuk K9 belum final)', () => {
  let s: SessionDetail;
  beforeAll(async () => {
    s = await openTable(kasir, ids.t03!);
    s = await sendOrder(kasir, s.id, [
      { menuItemId: ids.kopi!, qty: 2 },
      { menuItemId: ids.esteh!, qty: 1 },
    ]);
  });

  it('diskon persen per tagihan dan nominal per item, wajib alasan', async () => {
    expect((await kasir.post(`/api/pos/sessions/${s.id}/discounts`, { kind: 'PERCENT', value: 10 })).status).toBe(400);
    let r = await kasir.post<SessionDetail>(`/api/pos/sessions/${s.id}/discounts`, { kind: 'AMOUNT', value: 3_000, orderItemId: itemOf(s, 'Kopi Susu').id, reason: 'Promo kopi' });
    expect(r.status).toBe(201);
    r = await kasir.post<SessionDetail>(`/api/pos/sessions/${s.id}/discounts`, { kind: 'PERCENT', value: 10, reason: 'Pelanggan tetap' });
    expect(r.status).toBe(201);
    // 36.000 + 8.000 = 44.000; −3.000 = 41.000; −10% (4.100) = 36.900
    expect(r.body.totals).toMatchObject({ subtotal: 44_000, itemDiscount: 3_000, billDiscount: 4_100, total: 36_900 });
    const dup = await kasir.post(`/api/pos/sessions/${s.id}/discounts`, { kind: 'AMOUNT', value: 1_000, reason: 'dobel' });
    expect(dup.status).toBe(409);
    s = r.body;
  });

  it('diskon bisa dihapus dengan alasan; riwayatnya tetap ada', async () => {
    const billDisc = s.discounts.find((d) => d.orderItemId === null && d.status === 'ACTIVE')!;
    expect((await kasir.post(`/api/pos/discounts/${billDisc.id}/remove`, {})).status).toBe(400);
    const r = await kasir.post<SessionDetail>(`/api/pos/discounts/${billDisc.id}/remove`, { reason: 'Salah pilih' });
    expect(r.status).toBe(200);
    expect(r.body.totals.total).toBe(41_000);
    expect(r.body.discounts.find((d) => d.id === billDisc.id)).toMatchObject({ status: 'REMOVED', removeReason: 'Salah pilih', amount: 0 });
    s = r.body;
  });

  it('role tanpa izin diskon ditolak', async () => {
    const roles = (await owner.get('/api/roles')).body as { id: string; code: string; permissionCodes: string[] }[];
    const kasirRole = roles.find((r) => r.code === 'KASIR')!;
    await owner.put(`/api/roles/${kasirRole.id}/permissions`, { permissionCodes: kasirRole.permissionCodes.filter((c) => c !== 'pos.discount.give') });
    expect((await kasir.post(`/api/pos/sessions/${s.id}/discounts`, { kind: 'AMOUNT', value: 1_000, reason: 'coba' })).status).toBe(403);
    await owner.put(`/api/roles/${kasirRole.id}/permissions`, { permissionCodes: kasirRole.permissionCodes });
  });

  it('pembayaran tunai: kembalian benar tanpa pembulatan, lalu LUNAS', async () => {
    const r = await pay(kasir, s, { method: 'CASH', amount: 41_000, cashReceived: 50_000 });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('PAID');
    expect(r.body.payments[0]).toMatchObject({ method: 'CASH', amount: 41_000, cashReceived: 50_000, change: 9_000, status: 'VERIFIED' });
    expect(r.body.payment.changeGiven).toBe(9_000);
    expect(r.body.closedByName).toBe('Dewi Kasir');
  });
});

describe('Pembayaran (§4.4): split, QRIS manual, tunai', () => {
  let s: SessionDetail;
  beforeAll(async () => {
    s = await openTable(kasir, ids.t21!);
    s = await sendOrder(kasir, s.id, [
      { menuItemId: ids.nasi!, qty: 1 }, // 27.000 (harga baru)
      { menuItemId: ids.esteh!, qty: 2 }, // 16.000
    ]);
    expect(s.totals.total).toBe(43_000);
  });

  it('menolak bila total di layar kasir berbeda dari hitungan server', async () => {
    const r = await kasir.post(`/api/pos/sessions/${s.id}/payments`, { id: newId(), method: 'CASH', amount: 40_000, cashReceived: 50_000, expectedTotal: 40_000 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('TOTAL_CHANGED');
  });

  it('QRIS yang belum terverifikasi tidak membuat transaksi lunas', async () => {
    const r = await pay(kasir, s, { method: 'QRIS', amount: 43_000 });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('OPEN');
    expect(r.body.payments[0]).toMatchObject({ method: 'QRIS', status: 'PENDING_VERIFICATION' });
    expect(r.body.payment).toMatchObject({ verified: 0, pending: 43_000, remaining: 0, unpaid: 43_000 });
    // QRIS tidak masuk → dibatalkan dengan alasan
    const c = await kasir.post<SessionDetail>(`/api/pos/payments/${r.body.payments[0]!.id}/cancel`, { reason: 'Tidak masuk di aplikasi merchant' });
    expect(c.status).toBe(200);
    expect(c.body.payment.remaining).toBe(43_000);
    s = c.body;
  });

  it('split hanya lunas jika seluruh nominal terpenuhi; tidak boleh melebihi sisa', async () => {
    let r = await pay(kasir, s, { method: 'CASH', amount: 20_000, cashReceived: 50_000 });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('OPEN');
    expect(r.body.payments.at(-1)).toMatchObject({ change: 30_000 });
    expect(r.body.payment.remaining).toBe(23_000);
    const over = await pay(kasir, r.body, { method: 'QRIS', amount: 23_001 });
    expect(over.status).toBe(400);

    r = await pay(kasir, r.body, { method: 'QRIS', amount: 23_000, reference: 'REF-778' });
    expect(r.body.status).toBe('OPEN');
    const qris = r.body.payments.find((p) => p.method === 'QRIS' && p.status === 'PENDING_VERIFICATION')!;
    // Papan meja menandai QRIS yang menunggu verifikasi.
    const board = (await kasir.get('/api/pos/board')).body;
    const t21 = board.floors.flatMap((f: { tables: unknown[] }) => f.tables).find((t: { id: string }) => t.id === ids.t21);
    expect(t21.openSession).toMatchObject({ id: s.id, itemCount: 3, pendingQris: 1 });

    // role tanpa izin verifikasi QRIS ditolak
    const roles = (await owner.get('/api/roles')).body as { id: string; code: string; permissionCodes: string[] }[];
    const kasirRole = roles.find((x) => x.code === 'KASIR')!;
    await owner.put(`/api/roles/${kasirRole.id}/permissions`, { permissionCodes: kasirRole.permissionCodes.filter((c) => c !== 'pos.qris.verify') });
    expect((await kasir.post(`/api/pos/payments/${qris.id}/verify`, {})).status).toBe(403);
    await owner.put(`/api/roles/${kasirRole.id}/permissions`, { permissionCodes: kasirRole.permissionCodes });

    const v = await kasir.post<SessionDetail>(`/api/pos/payments/${qris.id}/verify`, {});
    expect(v.status).toBe(200);
    expect(v.body.status).toBe('PAID');
    expect(v.body.payment).toMatchObject({ verified: 43_000, pending: 0, unpaid: 0, changeGiven: 30_000 });
    s = v.body;
  });

  it('riwayat tidak bisa diubah: semua perubahan pada transaksi lunas ditolak', async () => {
    const item = itemOf(s, 'Nasi Goreng');
    const attempts = [
      kasir.post(`/api/pos/sessions/${s.id}/batches`, { id: newId(), items: [{ menuItemId: ids.kopi, qty: 1 }] }),
      kasir.post(`/api/pos/items/${item.id}/cancel`, { qty: 1, reasonCode: 'SALAH_INPUT' }),
      kasir.post(`/api/pos/sessions/${s.id}/discounts`, { kind: 'AMOUNT', value: 1_000, reason: 'telat' }),
      kasir.post(`/api/pos/sessions/${s.id}/payments`, { id: newId(), method: 'CASH', amount: 1, cashReceived: 1, expectedTotal: 43_000 }),
      kasir.post(`/api/pos/payments/${s.payments[0]!.id}/cancel`, { reason: 'ubah' }),
      kasir.post(`/api/pos/sessions/${s.id}/move`, { toTableId: ids.t01 }),
      kasir.patch(`/api/pos/sessions/${s.id}`, { guestCount: 9 }),
      kasir.post(`/api/pos/sessions/${s.id}/cancel`, { reason: 'hapus' }),
      owner.post(`/api/pos/sessions/${s.id}/discounts`, { kind: 'AMOUNT', value: 1_000, reason: 'owner pun tidak bisa' }),
    ];
    for (const r of await Promise.all(attempts)) {
      expect(r.status, JSON.stringify(r.body)).toBe(409);
    }
    const after = (await owner.get<SessionDetail>(`/api/pos/sessions/${s.id}`)).body;
    expect(after.totals.total).toBe(43_000);
    expect(after.status).toBe('PAID');
  });

  it('penjaga database menolak ubah/hapus langsung pada transaksi lunas', async () => {
    await expectDbReject(ctx.db.execute(sql`update table_sessions set total = 1 where id = ${s.id}`), /sudah ditutup/);
    await expectDbReject(ctx.db.execute(sql`update order_items set qty = 9 where session_id = ${s.id}`), /ditutup/);
    await expectDbReject(ctx.db.execute(sql`update payments set amount = 1 where session_id = ${s.id}`), /ditutup/);
    await expectDbReject(ctx.db.execute(sql`delete from payments where session_id = ${s.id}`), /tidak boleh dihapus/);
    await expectDbReject(ctx.db.execute(sql`delete from table_sessions where id = ${s.id}`), /tidak boleh dihapus/);
    await expectDbReject(ctx.db.execute(sql`delete from audit_logs`), /append-only/);
    await expectDbReject(
      ctx.db.execute(sql`insert into payments (id, outlet_id, session_id, method, amount, status) select ${newId()}, outlet_id, id, 'QRIS', 1, 'PENDING_VERIFICATION' from table_sessions where id = ${s.id}`),
      /ditutup/,
    );
  });

  it('checklist antrean tetap boleh setelah lunas (takeaway bayar di depan)', async () => {
    const board = (await kasir.get('/api/pos/board')).body;
    const nasi = board.queue.find((q: { sessionId: string; name: string }) => q.sessionId === s.id && q.name === 'Nasi Goreng');
    expect(nasi).toMatchObject({ sessionStatus: 'PAID', isDone: false });
    expect((await kasir.post(`/api/pos/items/${nasi.id}/check`, { checked: true })).status).toBe(200);
  });

  it('item belum dicentang dari tagihan lunas hilang dari antrean & foto tablet setelah PAID_QUEUE_HOURS jam (PROPOSED Fase 7)', async () => {
    // Tablet POS (untuk foto data offline): Owner mendaftarkan browser ini.
    const tablet = new Agent(ctx.app);
    expect((await tablet.post('/api/auth/login', { username: 'owner', password: OWNER_PASSWORD })).status).toBe(200);
    expect((await tablet.post('/api/devices/this', { name: 'Tablet Antrean' })).status).toBe(201);
    const r = await kasir.post<SessionDetail>('/api/pos/sessions', { id: newId(), kind: 'TAKEAWAY', customerName: 'Lupa Centang' });
    const t = await sendOrder(kasir, r.body.id, [{ menuItemId: ids.nasi!, qty: 1 }]);
    expect((await pay(kasir, t, { method: 'CASH', amount: t.totals.total, cashReceived: t.totals.total })).status).toBe(201);
    const inQueue = async () => ((await kasir.get('/api/pos/board')).body.queue as { sessionId: string }[]).some((q) => q.sessionId === t.id);
    const inSnapshot = async () => ((await tablet.get('/api/pos/sync/snapshot')).body.sessions as { id: string }[]).some((x) => x.id === t.id);
    expect(await inQueue()).toBe(true);
    expect(await inSnapshot()).toBe(true);
    // Mundurkan waktu tutup (hanya di tes; penjaga database dimatikan sesaat oleh pemilik tabel).
    await ctx.db.transaction(async (tx) => {
      await tx.execute(sql`alter table table_sessions disable trigger table_sessions_closed_immutable`);
      await tx.execute(sql`update table_sessions set closed_at = now() - make_interval(hours => ${PAID_QUEUE_HOURS + 1}) where id = ${t.id}`);
      await tx.execute(sql`alter table table_sessions enable trigger table_sessions_closed_immutable`);
    });
    expect(await inQueue()).toBe(false);
    expect(await inSnapshot()).toBe(false);
    // Tagihan tetap ada di riwayat.
    expect((await kasir.get<SessionDetail>(`/api/pos/sessions/${t.id}`)).body.status).toBe('PAID');
  });

  it('dua pembayaran bersamaan tidak bisa melebihi total (kunci baris)', async () => {
    const r = await kasir.post<SessionDetail>('/api/pos/sessions', { id: newId(), kind: 'TAKEAWAY', customerName: 'Budi' });
    expect(r.status).toBe(201);
    const t = await sendOrder(kasir, r.body.id, [{ menuItemId: ids.kopi!, qty: 1 }]);
    const board = (await kasir.get('/api/pos/board')).body;
    expect(board.takeaways.find((x: { id: string }) => x.id === t.id)).toMatchObject({ customerName: 'Budi', itemCount: 1, pendingQris: 0 });
    const both = await Promise.all([
      pay(kasir, t, { method: 'CASH', amount: 18_000, cashReceived: 20_000 }),
      pay(kasir, t, { method: 'CASH', amount: 18_000, cashReceived: 18_000 }),
    ]);
    const statuses = both.map((x) => x.status).sort();
    expect(statuses[0]).toBe(201);
    expect([200, 400, 409]).toContain(statuses[1]);
    const final = (await kasir.get<SessionDetail>(`/api/pos/sessions/${t.id}`)).body;
    expect(final.status).toBe('PAID');
    expect(final.payments.filter((p) => p.status === 'VERIFIED')).toHaveLength(1);
  });
});

describe('Tutup tanpa transaksi, tagihan Rp0, pajak, cetak', () => {
  it('sesi dengan item aktif tidak bisa ditutup tanpa transaksi; yang kosong bisa (dengan alasan)', async () => {
    const r = await kasir.post<SessionDetail>('/api/pos/sessions', { id: newId(), kind: 'TAKEAWAY' });
    const s = await sendOrder(kasir, r.body.id, [{ menuItemId: ids.esteh!, qty: 1 }]);
    expect((await kasir.post(`/api/pos/sessions/${s.id}/cancel`, { reason: 'batal' })).status).toBe(409);
    await kasir.post(`/api/pos/items/${s.items[0]!.id}/cancel`, { qty: 1, reasonCode: 'BERUBAH_PIKIRAN' });
    expect((await kasir.post(`/api/pos/sessions/${s.id}/cancel`, {})).status).toBe(400);
    const c = await kasir.post<SessionDetail>(`/api/pos/sessions/${s.id}/cancel`, { reason: 'Pelanggan pergi' });
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Pelanggan pergi' });
  });

  it('diskon 100% → tagihan Rp0 diselesaikan tanpa pembayaran', async () => {
    const r = await kasir.post<SessionDetail>('/api/pos/sessions', { id: newId(), kind: 'TAKEAWAY', customerName: 'Tamu Owner' });
    let s = await sendOrder(kasir, r.body.id, [{ menuItemId: ids.kopi!, qty: 1 }]);
    s = (await kasir.post<SessionDetail>(`/api/pos/sessions/${s.id}/discounts`, { kind: 'PERCENT', value: 100, reason: 'Jamuan Owner' })).body;
    expect(s.totals.total).toBe(0);
    expect((await pay(kasir, s, { method: 'CASH', amount: 1, cashReceived: 1 })).status).toBe(400);
    const done = await kasir.post<SessionDetail>(`/api/pos/sessions/${s.id}/settle`, {});
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('PAID');
  });

  it('pajak mengikuti pengaturan saat sesi dibuka (snapshot), dihitung setelah diskon', async () => {
    const settings = (await owner.get('/api/settings')).body;
    const put = await owner.put('/api/settings', { ...settings, tax: { enabled: true, name: 'PBJT', ratePercent: 10, base: 'AFTER_DISCOUNT' } });
    expect(put.status).toBe(200);
    const r = await kasir.post<SessionDetail>('/api/pos/sessions', { id: newId(), kind: 'TAKEAWAY' });
    expect(r.body.tax).toMatchObject({ enabled: true, ratePercent: 10, base: 'AFTER_DISCOUNT' });
    let s = await sendOrder(kasir, r.body.id, [{ menuItemId: ids.esteh!, qty: 3 }]); // 24.000
    s = (await kasir.post<SessionDetail>(`/api/pos/sessions/${s.id}/discounts`, { kind: 'AMOUNT', value: 4_000, reason: 'Promo' })).body;
    expect(s.totals).toMatchObject({ subtotal: 24_000, discountTotal: 4_000, taxAmount: 2_000, total: 22_000 });
    // ubah pengaturan pajak tidak mengubah tagihan yang sudah dibuka
    await owner.put('/api/settings', { ...settings, tax: { enabled: false, name: 'PBJT', ratePercent: 0, base: 'AFTER_DISCOUNT' } });
    const again = (await kasir.get<SessionDetail>(`/api/pos/sessions/${s.id}`)).body;
    expect(again.totals.total).toBe(22_000);
    const paid = await pay(kasir, again, { method: 'CASH', amount: 22_000, cashReceived: 22_000 });
    expect(paid.body.status).toBe('PAID');
  });

  it('cetak tagihan & struk hanya saat diminta; cetak ulang ditandai', async () => {
    const history = (await kasir.get('/api/pos/history')).body as { id: string; status: string }[];
    const paid = history.find((h) => h.status === 'PAID')!;
    const first = await kasir.post(`/api/pos/sessions/${paid.id}/prints`, { kind: 'RECEIPT' });
    expect(first.status).toBe(200);
    expect(first.body.isReprint).toBe(false);
    const second = await kasir.post(`/api/pos/sessions/${paid.id}/prints`, { kind: 'RECEIPT' });
    expect(second.body.isReprint).toBe(true);
    expect(second.body.detail.prints).toHaveLength(2);
    expect((await kasir.post(`/api/pos/sessions/${paid.id}/prints`, { kind: 'BILL' })).status).toBe(409);
  });
});

describe('Riwayat dan dashboard', () => {
  it('riwayat hari ini berisi transaksi lunas & dibatalkan; tanggal salah ditolak', async () => {
    const r = await kasir.get('/api/pos/history');
    expect(r.status).toBe(200);
    expect(r.body.some((h: { status: string }) => h.status === 'CANCELLED')).toBe(true);
    const paid = r.body.filter((h: { status: string }) => h.status === 'PAID');
    expect(paid.length).toBeGreaterThanOrEqual(4);
    expect(paid.find((h: { place: string }) => h.place === 'Meja 21')).toMatchObject({ total: 43_000, methods: expect.arrayContaining(['CASH', 'QRIS']) });
    expect((await kasir.get('/api/pos/history?date=2026-13-45')).status).toBe(400);
    expect((await dapur.get('/api/pos/history')).status).toBe(403);
  });

  it('dashboard hanya untuk Owner/izin laporan, dan angkanya cocok', async () => {
    expect((await kasir.get('/api/pos/dashboard')).status).toBe(403);
    const d = (await owner.get('/api/pos/dashboard')).body;
    const history = (await owner.get('/api/pos/history?status=PAID')).body as { total: number }[];
    expect(d.sales.transactions).toBe(history.length);
    expect(d.sales.total).toBe(history.reduce((n, h) => n + h.total, 0));
    expect(d.methods.reduce((n: number, m: { amount: number }) => n + m.amount, 0)).toBe(d.sales.total);
    expect(d.open.count).toBeGreaterThanOrEqual(2); // meja 01 & 02 masih terbuka
    expect(d.cancellations).toMatchObject({ afterDone: 1 });
    expect(d.topItems[0]).toHaveProperty('name');
  });

  it('semua aksi POS tercatat di audit dengan nama pelaku', async () => {
    const audit = (await owner.get('/api/audit-logs?limit=200')).body.items as { action: string; actorUserId: string }[];
    const actions = new Set(audit.map((a) => a.action));
    for (const a of [
      'pos.session.opened',
      'pos.order.sent',
      'pos.session.moved',
      'pos.item.cancelled',
      'pos.discount.added',
      'pos.discount.removed',
      'pos.payment.recorded',
      'pos.payment.verified',
      'pos.payment.cancelled',
      'pos.session.paid',
      'pos.session.cancelled',
      'pos.receipt.printed',
      'pos.receipt.reprinted',
      'menu.item.price_changed',
    ]) {
      expect(actions, a).toContain(a);
    }
    expect(audit.filter((a) => a.action === 'pos.session.paid').every((a) => a.actorUserId === kasirId)).toBe(true);
  });
});

describe('Cek data (Fase 7) setelah semua skenario di atas', () => {
  it('semua rekonsiliasi cocok (tidak ada yang "tidak cocok")', async () => {
    expect(await dataCheckErrors(ctx.db)).toEqual([]);
  });
});
