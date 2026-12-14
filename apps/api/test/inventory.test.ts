/**
 * Acceptance test Fase 3 — inventaris & pembelian (Blueprint §7, §8, §16; keputusan Owner G13–G16).
 * Nama barang, jumlah, dan nominal di sini hanya contoh pengujian, bukan harga cafe.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { GoodsReceiptRow, OpnameDetailResponse, SessionDetail, StockItemDetailResponse, StockItemRow, StockListResponse, WasteReportRow } from '@pos/shared';
import { newId } from '../src/lib/ids';
import { Agent, createStaff, dataCheckErrors, freshApp, setupOwner, type TestCtx } from './helpers';

let ctx: TestCtx;
let owner: Agent;
let gudang: Agent; // role STOK
let kasir: Agent; // role KASIR
let karyawan: Agent; // role KARYAWAN
let karyawanId: string;
type IdKey = 'table1' | 'table2' | 'autoGula' | 'ayam' | 'ayamUtuh' | 'esteh' | 'gula' | 'orderItem' | 'pop' | 'receiptPhoto' | 'table' | 'teh';
const ids = {} as Record<IdKey, string>;

const item = async (a: Agent, id: string) => (await a.get<StockItemDetailResponse>(`/api/inventory/items/${id}`)).body.item;
const qtyOf = async (id: string) => (await item(owner, id)).qtyOnHand;
async function movementCount(refId: string): Promise<number> {
  const r = await ctx.db.execute<{ n: number }>(sql`select count(*)::int as n from stock_movements where ref_id = ${refId}`);
  return r[0]!.n;
}
async function expectDbReject(p: Promise<unknown>, re: RegExp) {
  const err = await p.then(
    () => null,
    (e: { message: string; cause?: { message: string } }) => e,
  );
  expect(err, 'query seharusnya ditolak').not.toBeNull();
  expect(err!.cause?.message ?? err!.message).toMatch(re);
}
async function sendOrder(a: Agent, sessionId: string, items: { menuItemId: string; qty: number }[]) {
  const r = await a.post<SessionDetail>(`/api/pos/sessions/${sessionId}/batches`, { id: newId(), items });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
/** JPEG terkecil yang dikenali dari tanda tangan bytes (cukup untuk uji unggah). */
const TINY_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]).toString('base64');

beforeAll(async () => {
  ctx = await freshApp();
  owner = await setupOwner(ctx.app);
  gudang = (await createStaff(ctx.app, owner, { name: 'Budi Gudang', username: 'budi', roleCodes: ['STOK'] })).agent;
  kasir = (await createStaff(ctx.app, owner, { name: 'Dewi Kasir', username: 'dewi', roleCodes: ['KASIR'] })).agent;
  const k = await createStaff(ctx.app, owner, { name: 'Sari Karyawan', username: 'sari', roleCodes: ['KARYAWAN'] });
  karyawan = k.agent;
  karyawanId = k.userId;

  const f = await owner.post('/api/pos/floors', { name: 'Lantai 1' });
  ids.table1 = (await owner.post('/api/pos/tables', { floorId: f.body.id, code: '01' })).body.id;
  ids.table2 = (await owner.post('/api/pos/tables', { floorId: f.body.id, code: '02' })).body.id;
  const cat = await owner.post('/api/pos/menu/categories', { name: 'Minuman', station: 'DRINK' });
  ids.esteh = (await owner.post('/api/pos/menu/items', { categoryId: cat.body.id, name: 'Es Teh Manis', price: 8_000 })).body.id;
  const food = await owner.post('/api/pos/menu/categories', { name: 'Makanan', station: 'FOOD' });
  ids.pop = (await owner.post('/api/pos/menu/items', { categoryId: food.body.id, name: 'Chicken Pop', price: 25_000 })).body.id;
});
afterAll(async () => ctx?.close());

describe('Item stok baru (Blueprint §7.1)', () => {
  it('izin isi nominal nota tidak lagi bawaan Supervisor (G14/G16: Owner saja dulu)', async () => {
    const roles = (await owner.get('/api/roles')).body as { code: string; permissionCodes: string[] }[];
    expect(roles.find((r) => r.code === 'SUPERVISOR')!.permissionCodes).not.toContain('inventory.receipt.amount.enter');
  });

  it('karyawan membuat item → status NEEDS_OWNER_SETUP', async () => {
    const add = async (name: string, category: string, baseUnit: string) => {
      const r = await karyawan.post<StockItemRow>('/api/inventory/items', { name, category, baseUnit });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.status).toBe('NEEDS_OWNER_SETUP');
      return r.body.id;
    };
    ids.gula = await add('Gula Pasir', 'Bahan kering', 'g');
    ids.teh = await add('Teh Celup', 'Bahan kering', 'pcs');
    ids.ayam = await add('Chicken Pop Beku', 'Frozen', 'g');
    ids.ayamUtuh = await add('Ayam Utuh', 'Frozen', 'g');
    const dup = await gudang.post('/api/inventory/items', { name: 'gula pasir', category: 'X', baseUnit: 'g' });
    expect(dup.status).toBe(400);
    expect(dup.body.error.code).toBe('DUPLICATE');
  });

  it('item NEEDS_OWNER_SETUP tidak bisa dipakai di resep (acceptance §16)', async () => {
    const r = await owner.put(`/api/inventory/recipes/${ids.esteh}/draft`, { lines: [{ stockItemId: ids.gula, qty: 18 }] });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('ITEM_NEEDS_SETUP');
  });

  it('hanya Owner yang melengkapi setup: satuan, konversi, minimum, aktif', async () => {
    expect((await gudang.patch(`/api/inventory/items/${ids.gula}`, { status: 'ACTIVE' })).status).toBe(403);
    const g = await owner.patch<StockItemRow>(`/api/inventory/items/${ids.gula}`, { status: 'ACTIVE', minStock: 1000, units: [{ name: 'kg', factorToBase: 1000 }] });
    expect(g.status, JSON.stringify(g.body)).toBe(200);
    expect(g.body).toMatchObject({ status: 'ACTIVE', minStock: '1000', units: [{ name: 'kg', factorToBase: '1000', variableWeight: false }] });
    await owner.patch(`/api/inventory/items/${ids.teh}`, { status: 'ACTIVE', units: [{ name: 'kotak', factorToBase: 25 }] });
    // Chicken Pop: 1 pack = 20 bungkus × 200 g = 4.000 g (contoh Blueprint §7.2)
    await owner.patch(`/api/inventory/items/${ids.ayam}`, {
      status: 'ACTIVE',
      minStock: 500,
      units: [
        { name: 'bungkus', factorToBase: 200 },
        { name: 'pack 20', factorToBase: 4000 },
      ],
    });
    await owner.patch(`/api/inventory/items/${ids.ayamUtuh}`, { status: 'ACTIVE', units: [{ name: 'ekor', factorToBase: 1000, variableWeight: true }] });
  });
});

describe('Barang datang — Opsi B (G14) dan modal rata-rata (G13)', () => {
  let receipt: GoodsReceiptRow;
  const clientId = newId();

  it('karyawan mencatat barang tanpa nominal; stok bertambah sesuai konversi', async () => {
    const units = (await item(gudang, ids.ayam)).units;
    const kg = (await item(gudang, ids.gula)).units[0]!.id;
    const photo = await gudang.post('/api/files', { purpose: 'RECEIPT_PHOTO', mime: 'image/jpeg', dataBase64: TINY_JPEG });
    expect(photo.status, JSON.stringify(photo.body)).toBe(201);
    ids.receiptPhoto = photo.body.id;
    const r = await gudang.post<GoodsReceiptRow>('/api/inventory/receipts', {
      clientId,
      supplierName: 'Toko Contoh',
      photoFileId: ids.receiptPhoto,
      lines: [
        { stockItemId: ids.gula, unitId: kg, qty: 5 },
        { stockItemId: ids.ayam, unitId: units.find((u) => u.name === 'pack 20')!.id, qty: 2 },
        { stockItemId: ids.teh, qty: 100 },
      ],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    receipt = r.body;
    expect(receipt.amountStatus).toBe('PENDING');
    expect(receipt.lines.map((l) => l.qtyBase)).toEqual(['5000', '8000', '100']);
    // Karyawan tanpa izin biaya: tidak ada kolom nominal sama sekali
    expect(JSON.stringify(receipt)).not.toMatch(/amount"|totalAmount|paidFrom/);
    expect(await qtyOf(ids.gula)).toBe('5000');
    expect(await qtyOf(ids.ayam)).toBe('8000');
  });

  it('kiriman ulang dengan clientId sama tidak menambah stok dua kali', async () => {
    const again = await gudang.post<GoodsReceiptRow>('/api/inventory/receipts', { clientId, lines: [{ stockItemId: ids.gula, qty: 1 }] });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(receipt.id);
    expect(await qtyOf(ids.gula)).toBe('5000');
  });

  it('satuan berat variabel wajib mengisi jumlah aktual', async () => {
    const ekor = (await item(gudang, ids.ayamUtuh)).units[0]!.id;
    const bad = await gudang.post('/api/inventory/receipts', { clientId: newId(), lines: [{ stockItemId: ids.ayamUtuh, unitId: ekor, qty: 2 }] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields['lines.0.actualBaseQty']).toBeTruthy();
    const ok = await gudang.post<GoodsReceiptRow>('/api/inventory/receipts', { clientId: newId(), lines: [{ stockItemId: ids.ayamUtuh, unitId: ekor, qty: 2, actualBaseQty: 2150 }] });
    expect(ok.status).toBe(201);
    expect(ok.body.lines[0]).toMatchObject({ unitName: 'ekor', qty: '2', qtyBase: '2150' });
  });

  it('karyawan tidak bisa mengisi nominal; Owner mengisi → modal rata-rata terbentuk', async () => {
    const body = {
      paidFrom: 'PETTY_CASH',
      lines: receipt.lines.map((l, i) => ({ lineId: l.id, amount: [75_000, 120_000, 50_000][i] })),
    };
    expect((await gudang.post(`/api/inventory/receipts/${receipt.id}/amount`, body)).status).toBe(403);
    const r = await owner.post<GoodsReceiptRow>(`/api/inventory/receipts/${receipt.id}/amount`, body);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ amountStatus: 'FINAL', totalAmount: 245_000, paidFrom: 'PETTY_CASH' });
    const g = await item(owner, ids.gula);
    expect(g).toMatchObject({ avgCost: '15.000000', stockValue: '75000.00' });
    expect((await item(owner, ids.ayam)).avgCost).toBe('15.000000');
    expect((await item(owner, ids.teh)).avgCost).toBe('500.000000');
  });

  it('koreksi nominal wajib alasan dan tercatat sebagai mutasi baru', async () => {
    const body = { paidFrom: 'PETTY_CASH', lines: receipt.lines.map((l, i) => ({ lineId: l.id, amount: [80_000, 120_000, 50_000][i] })) };
    const noReason = await owner.post(`/api/inventory/receipts/${receipt.id}/amount`, body);
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.code).toBe('REASON_REQUIRED');
    const r = await owner.post<GoodsReceiptRow>(`/api/inventory/receipts/${receipt.id}/amount`, { ...body, reason: 'Salah baca nota' });
    expect(r.status).toBe(200);
    expect((await item(owner, ids.gula)).avgCost).toBe('16.000000');
    const log = await ctx.db.execute<{ n: number }>(sql`select count(*)::int as n from goods_receipt_amount_log where goods_receipt_id = ${receipt.id}`);
    expect(log[0]!.n).toBe(4); // 3 baris awal + 1 koreksi
  });

  it('foto nota hanya bisa dibuka pengunggah, Owner, atau yang berizin', async () => {
    expect((await gudang.get(`/api/files/${ids.receiptPhoto}`)).status).toBe(200);
    const o = await owner.get(`/api/files/${ids.receiptPhoto}`);
    expect(o.status).toBe(200);
    expect(o.headers['content-type']).toBe('image/jpeg');
    expect((await kasir.get(`/api/files/${ids.receiptPhoto}`)).status).toBe(403);
    // Foto yang sama tidak bisa dipakai dua kali
    const reuse = await gudang.post('/api/inventory/receipts', { clientId: newId(), photoFileId: ids.receiptPhoto, lines: [{ stockItemId: ids.teh, qty: 1 }] });
    expect(reuse.status).toBe(400);
    // Bukan gambar → ditolak dari isi berkas
    const fake = await gudang.post('/api/files', { purpose: 'RECEIPT_PHOTO', mime: 'image/jpeg', dataBase64: Buffer.from('<svg onload=alert(1)>').toString('base64') });
    expect(fake.status).toBe(400);
  });
});

describe('Resep & potong stok saat pesanan dikirim (Blueprint §7.3)', () => {
  it('Owner menyusun dan menyetujui resep', async () => {
    expect((await gudang.put(`/api/inventory/recipes/${ids.esteh}/draft`, { lines: [] })).status).toBe(403);
    const d = await owner.put(`/api/inventory/recipes/${ids.esteh}/draft`, {
      lines: [
        { stockItemId: ids.gula, qty: 18 },
        { stockItemId: ids.teh, qty: 1 },
      ],
    });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body.draft.lines).toHaveLength(2);
    const a = await owner.post(`/api/inventory/recipes/${ids.esteh}/approve`);
    expect(a.status).toBe(200);
    expect(a.body.approved).toMatchObject({ versionNo: 1, status: 'APPROVED', cost: '788.00' }); // 18 × 16 + 1 × 500
    const bungkus = (await item(owner, ids.ayam)).units.find((u) => u.name === 'bungkus')!.id;
    await owner.put(`/api/inventory/recipes/${ids.pop}/draft`, { lines: [{ stockItemId: ids.ayam, unitId: bungkus, qty: 1 }] });
    expect((await owner.post(`/api/inventory/recipes/${ids.pop}/approve`)).status).toBe(200);
  });

  it('stok berkurang saat pesanan dikirim, bukan saat dibayar; batal tidak mengembalikan stok', async () => {
    const s = await kasir.post<SessionDetail>('/api/pos/sessions', { id: newId(), kind: 'DINE_IN', tableId: ids.table1 });
    const sent = await sendOrder(kasir, s.body.id, [
      { menuItemId: ids.esteh, qty: 3 },
      { menuItemId: ids.pop, qty: 2 },
    ]);
    expect(await qtyOf(ids.gula)).toBe('4946'); // 5000 − 3 × 18
    expect(await qtyOf(ids.teh)).toBe('97');
    expect(await qtyOf(ids.ayam)).toBe('7600');
    const orderItem = sent.items.find((i) => i.name === 'Es Teh Manis')!;
    expect(await movementCount(orderItem.id)).toBe(2); // gula + teh
    const rv = await ctx.db.execute<{ recipe_version_id: string | null }>(sql`select recipe_version_id from order_items where id = ${orderItem.id}`);
    expect(rv[0]!.recipe_version_id).toBeTruthy();
    ids.orderItem = orderItem.id;

    const c = await kasir.post(`/api/pos/items/${orderItem.id}/cancel`, { qty: 1, reasonCode: 'BERUBAH_PIKIRAN' });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(await qtyOf(ids.gula)).toBe('4946');
  });

  it('stok kurang → peringatan, pesanan tetap terkirim (tidak diblokir)', async () => {
    const s = await kasir.post<SessionDetail>('/api/pos/sessions', { id: newId(), kind: 'DINE_IN', tableId: ids.table2 });
    const sent = await sendOrder(kasir, s.body.id, [{ menuItemId: ids.esteh, qty: 98 }]);
    expect(sent.stockWarnings?.find((w) => w.name === 'Teh Celup')).toMatchObject({ kind: 'NEGATIVE', qtyOnHand: '-1' });
    expect(await qtyOf(ids.teh)).toBe('-1');
    // Kasir tidak mendapat data biaya di peringatan
    expect(JSON.stringify(sent.stockWarnings)).not.toMatch(/avg|value|cost/i);
  });

  it('stok di bawah minimum otomatis masuk daftar belanja (sekali saja)', async () => {
    const s = await kasir.post<SessionDetail>('/api/pos/sessions', { id: newId(), kind: 'TAKEAWAY' });
    await sendOrder(kasir, s.body.id, [{ menuItemId: ids.esteh, qty: 99 }, { menuItemId: ids.esteh, qty: 26 }]); // gula 3182 − 125 × 18 = 932 < 1000
    await sendOrder(kasir, s.body.id, [{ menuItemId: ids.esteh, qty: 1 }]);
    const p = await gudang.get('/api/purchasing');
    const auto = p.body.shopping.filter((x: { stockItemId: string; source: string }) => x.stockItemId === ids.gula && x.source === 'AUTO_MIN_STOCK');
    expect(auto).toHaveLength(1);
    expect(auto[0].qty).toBeNull(); // jumlah beli tidak dikarang
    ids.autoGula = auto[0].id;
  });

  it('resep baru tidak mengubah pesanan lama; resep pada item pesanan dikunci database', async () => {
    await owner.put(`/api/inventory/recipes/${ids.esteh}/draft`, { lines: [{ stockItemId: ids.gula, qty: 20 }] });
    const ap = await owner.post(`/api/inventory/recipes/${ids.esteh}/approve`);
    expect(ap.body.approved.versionNo).toBe(2);
    expect(ap.body.history.map((h: { versionNo: number }) => h.versionNo)).toEqual([1]);
    await expectDbReject(ctx.db.execute(sql`update order_items set recipe_version_id = null where id = ${ids.orderItem}`), /Resep pada item pesanan/);
    await expectDbReject(
      ctx.db.execute(sql`update recipe_lines set qty_base = 1 where recipe_version_id = (select id from recipe_versions where menu_item_id = ${ids.esteh} and status = 'APPROVED')`),
      /selama resep masih draft/,
    );
  });
});

describe('Waste & pemakaian internal (Blueprint §7.4)', () => {
  let report: WasteReportRow;

  it('karyawan melapor → menunggu persetujuan, stok belum berkurang, barang bisa ditandai tidak tersedia', async () => {
    const before = await qtyOf(ids.ayam);
    const r = await karyawan.post<WasteReportRow>('/api/inventory/waste', {
      clientId: newId(),
      stockItemId: ids.ayam,
      qty: 600,
      category: 'RUSAK',
      note: 'Freezer mati semalam',
      markUnavailable: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    report = r.body;
    expect(report).toMatchObject({ status: 'PENDING_APPROVAL', classification: 'LOSS' });
    expect(report).not.toHaveProperty('value');
    expect(await qtyOf(ids.ayam)).toBe(before);
    expect((await item(owner, ids.ayam)).temporarilyUnavailable).toBe(true);
    // Mencabut tanda butuh wewenang
    expect((await karyawan.post(`/api/inventory/items/${ids.ayam}/availability`, { unavailable: false })).status).toBe(403);
  });

  it('karyawan tidak bisa menyetujui; persetujuan Owner menghasilkan tepat satu mutasi', async () => {
    expect((await karyawan.post(`/api/inventory/waste/${report.id}/decision`, { decision: 'APPROVE' })).status).toBe(403);
    const before = Number(await qtyOf(ids.ayam));
    const [a, b] = await Promise.all([
      owner.post(`/api/inventory/waste/${report.id}/decision`, { decision: 'APPROVE' }),
      owner.post(`/api/inventory/waste/${report.id}/decision`, { decision: 'APPROVE' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await movementCount(report.id)).toBe(1);
    expect(Number(await qtyOf(ids.ayam))).toBe(before - 600);
    const again = await owner.post(`/api/inventory/waste/${report.id}/decision`, { decision: 'REJECT', note: 'Coba ubah' });
    expect(again.status).toBe(409);
  });

  it('makanan karyawan tercatat sebagai pemakaian internal; ditolak = stok tetap', async () => {
    const ie = await karyawan.post<WasteReportRow>('/api/inventory/waste', { clientId: newId(), stockItemId: ids.gula, qty: 50, category: 'MAKAN_KARYAWAN' });
    expect(ie.body.classification).toBe('INTERNAL_USE');
    expect((await owner.post(`/api/inventory/waste/${ie.body.id}/decision`, { decision: 'APPROVE' })).status).toBe(200);
    const kinds = (await owner.get<StockItemDetailResponse>(`/api/inventory/items/${ids.gula}`)).body.movements.map((m) => m.kind);
    expect(kinds).toContain('INTERNAL_USE');

    const rej = await karyawan.post<WasteReportRow>('/api/inventory/waste', { clientId: newId(), stockItemId: ids.teh, qty: 5, category: 'TUMPAH' });
    const before = await qtyOf(ids.teh);
    expect((await owner.post(`/api/inventory/waste/${rej.body.id}/decision`, { decision: 'REJECT' })).status).toBe(400); // alasan wajib
    expect((await owner.post(`/api/inventory/waste/${rej.body.id}/decision`, { decision: 'REJECT', note: 'Tidak sesuai foto' })).status).toBe(200);
    expect(await qtyOf(ids.teh)).toBe(before);
    expect(await movementCount(rej.body.id)).toBe(0);
  });

  it('karyawan hanya melihat laporannya sendiri; Owner melihat ringkasan nilai', async () => {
    const mine = await karyawan.get('/api/inventory/waste?state=decided');
    expect(mine.body.reports.every((r: { reportedByName: string }) => r.reportedByName === 'Sari Karyawan')).toBe(true);
    expect((await karyawan.get('/api/inventory/waste/summary')).status).toBe(403);
    const sum = await owner.get('/api/inventory/waste/summary');
    expect(sum.status).toBe(200);
    expect(sum.body.totals.find((t: { classification: string }) => t.classification === 'LOSS')).toMatchObject({ count: 1, value: '9000.00' }); // 600 g × 15
    expect(sum.body.totals.find((t: { classification: string }) => t.classification === 'INTERNAL_USE').count).toBe(1);
    expect(sum.body.topItems[0]).toMatchObject({ name: 'Chicken Pop Beku', qtyBase: '600' });
  });
});

describe('Data biaya tidak bocor ke karyawan tanpa izin (acceptance §16)', () => {
  it('daftar stok, detail, barang datang, dan waste tanpa harga/modal/nilai', async () => {
    const list = await gudang.get<StockListResponse>('/api/inventory/items');
    expect(list.body.canSeeCost).toBe(false);
    const det = await gudang.get(`/api/inventory/items/${ids.gula}`);
    const rec = await gudang.get('/api/inventory/receipts');
    const waste = await karyawan.get('/api/inventory/waste?state=decided');
    for (const body of [list.body, det.body, rec.body, waste.body]) {
      expect(JSON.stringify(body)).not.toMatch(/avgCost|stockValue|valueDelta|unitCost|"amount"|totalAmount|"value"|"cost"/);
    }
    expect((await gudang.get('/api/inventory/recipes')).status).toBe(403);
    const ownerList = await owner.get<StockListResponse>('/api/inventory/items');
    expect(ownerList.body.items.find((i) => i.id === ids.gula)).toHaveProperty('avgCost');
  });

  it('izin lihat biaya bisa diberikan Owner per role', async () => {
    const roles = (await owner.get('/api/roles')).body as { id: string; code: string; permissionCodes: string[] }[];
    const stok = roles.find((r) => r.code === 'STOK')!;
    await owner.put(`/api/roles/${stok.id}/permissions`, { permissionCodes: [...stok.permissionCodes, 'inventory.cost.view'] });
    const list = await gudang.get<StockListResponse>('/api/inventory/items');
    expect(list.body.canSeeCost).toBe(true);
    await owner.put(`/api/roles/${stok.id}/permissions`, { permissionCodes: stok.permissionCodes });
  });
});

describe('Belanja & pengajuan pembelian (Blueprint §8)', () => {
  it('tambah manual, tolak duplikat, ajukan, Owner setujui, barang datang menutup pengajuan', async () => {
    const add = await gudang.post('/api/purchasing/shopping', { name: 'Tisu meja', qty: 2, unit: 'pak' });
    expect(add.status).toBe(201);
    const dup = await gudang.post('/api/purchasing/shopping', { stockItemId: ids.gula });
    expect(dup.status).toBe(409);
    const tisu = add.body.find((x: { name: string }) => x.name === 'Tisu meja');

    const pr = await gudang.post('/api/purchasing/requests', { items: [{ shoppingItemId: ids.autoGula, qty: 10, unit: 'kg' }, { shoppingItemId: tisu.id }] });
    expect(pr.status, JSON.stringify(pr.body)).toBe(201);
    expect(pr.body).toMatchObject({ status: 'PENDING', requestNo: expect.stringMatching(/^PB-\d{6}-01$/) });
    expect(pr.body.lines.map((l: { qty: string | null }) => l.qty)).toEqual(['10', '2']);
    expect((await gudang.post(`/api/purchasing/requests/${pr.body.id}/decision`, { decision: 'APPROVE' })).status).toBe(403);
    const ok = await owner.post(`/api/purchasing/requests/${pr.body.id}/decision`, { decision: 'APPROVE', note: 'Beli di pasar' });
    expect(ok.body.status).toBe('APPROVED');

    const kg = (await item(gudang, ids.gula)).units[0]!.id;
    const rec = await gudang.post<GoodsReceiptRow>('/api/inventory/receipts', { clientId: newId(), purchaseRequestId: pr.body.id, lines: [{ stockItemId: ids.gula, unitId: kg, qty: 10 }] });
    expect(rec.status).toBe(201);
    expect(rec.body.purchaseRequestNo).toBe(pr.body.requestNo);
    const after = await gudang.get('/api/purchasing');
    expect(after.body.requests.find((r: { id: string }) => r.id === pr.body.id).status).toBe('RECEIVED');
    expect(after.body.shopping.find((s: { id: string }) => s.id === ids.autoGula)).toBeUndefined();
  });

  it('pengajuan ditolak → barang kembali ke daftar belanja', async () => {
    const add = await gudang.post('/api/purchasing/shopping', { name: 'Sabun cuci', qty: 1, unit: 'botol' });
    const sabun = add.body.find((x: { name: string }) => x.name === 'Sabun cuci');
    const pr = await gudang.post('/api/purchasing/requests', { items: [{ shoppingItemId: sabun.id }] });
    expect((await owner.post(`/api/purchasing/requests/${pr.body.id}/decision`, { decision: 'REJECT' })).status).toBe(400);
    const r = await owner.post(`/api/purchasing/requests/${pr.body.id}/decision`, { decision: 'REJECT', note: 'Masih ada stok' });
    expect(r.body.status).toBe('REJECTED');
    const list = await gudang.get('/api/purchasing');
    expect(list.body.shopping.find((s: { id: string }) => s.id === sabun.id)).toMatchObject({ status: 'OPEN', purchaseRequestId: null });
  });
});

describe('Stock opname (G15: penghitung boleh melihat jumlah sistem)', () => {
  it('hitung → kirim → Owner setujui: selisih jadi mutasi; penjualan setelah dihitung bukan selisih', async () => {
    expect((await kasir.post('/api/inventory/opnames', {})).status).toBe(403);
    const start = await gudang.post<OpnameDetailResponse>('/api/inventory/opnames', { stockItemIds: [ids.gula, ids.teh] });
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    expect((await gudang.post('/api/inventory/opnames', {})).status).toBe(409); // satu opname berjalan
    expect((await gudang.get('/api/inventory/opnames/bukan-uuid')).status).toBe(400);
    const gulaLine = start.body.lines.find((l) => l.stockItemId === ids.gula)!;
    const tehLine = start.body.lines.find((l) => l.stockItemId === ids.teh)!;
    expect(gulaLine.currentQty).toBe(await qtyOf(ids.gula)); // jumlah sistem terlihat

    const sysGula = Number(gulaLine.currentQty);
    const counted = await gudang.post<OpnameDetailResponse>(`/api/inventory/opnames/${start.body.opname.id}/counts`, {
      lines: [
        { lineId: gulaLine.id, countedQty: sysGula - 30, reason: 'Tercecer' },
        { lineId: tehLine.id, countedQty: 0, reason: 'Stok sistem minus, fisik habis' }, // sistem −1 → selisih +1
      ],
    });
    expect(counted.status, JSON.stringify(counted.body)).toBe(200);
    expect(counted.body.lines.find((l) => l.id === gulaLine.id)).toMatchObject({ diff: '-30', systemQty: String(sysGula) });
    expect(counted.body.lines[0]).not.toHaveProperty('diffValue');

    // Penjualan setelah dihitung
    const s = await kasir.post<SessionDetail>('/api/pos/sessions', { id: newId(), kind: 'TAKEAWAY' });
    await sendOrder(kasir, s.body.id, [{ menuItemId: ids.esteh, qty: 1 }]); // gula −20

    expect((await gudang.post(`/api/inventory/opnames/${start.body.opname.id}/submit`)).status).toBe(200);
    expect((await gudang.post(`/api/inventory/opnames/${start.body.opname.id}/decision`, { decision: 'APPROVE' })).status).toBe(403);
    const ap = await owner.post<OpnameDetailResponse>(`/api/inventory/opnames/${start.body.opname.id}/decision`, { decision: 'APPROVE' });
    expect(ap.status, JSON.stringify(ap.body)).toBe(200);
    expect(ap.body.opname).toMatchObject({ status: 'APPROVED', diffCount: 2 });
    expect(await qtyOf(ids.gula)).toBe(String(sysGula - 20 - 30));
    expect(await movementCount(gulaLine.id)).toBe(1);
    expect(await movementCount(tehLine.id)).toBe(1);
    expect(await qtyOf(ids.teh)).toBe('0');
  });
});

describe('Penyesuaian stok & penjaga database', () => {
  it('penyesuaian butuh wewenang dan alasan; kiriman ulang tidak dobel', async () => {
    const body = { clientId: newId(), stockItemId: ids.ayam, direction: 'IN', qty: 1, unitId: (await item(owner, ids.ayam)).units.find((u) => u.name === 'bungkus')!.id, reason: 'Bahan batal masih layak' };
    expect((await gudang.post('/api/inventory/adjustments', body)).status).toBe(403);
    const before = Number(await qtyOf(ids.ayam));
    expect((await owner.post('/api/inventory/adjustments', { ...body, reason: '' })).status).toBe(400);
    expect((await owner.post('/api/inventory/adjustments', body)).status).toBe(201);
    expect((await owner.post('/api/inventory/adjustments', body)).status).toBe(200);
    expect(Number(await qtyOf(ids.ayam))).toBe(before + 200);
    // Wewenang bisa diberikan per orang (G16)
    const me = (await gudang.get('/api/auth/me')).body;
    const g = await owner.post('/api/approval-grants', { userId: me.user?.id ?? me.id, scope: 'inventory.adjustment' });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    expect((await gudang.post('/api/inventory/adjustments', { ...body, clientId: newId(), direction: 'OUT' })).status).toBe(201);
    await owner.post(`/api/approval-grants/${g.body.id}/revoke`);
  });

  it('buku stok tidak bisa diubah/dihapus; dokumen tidak bisa dihapus', async () => {
    await expectDbReject(ctx.db.execute(sql`update stock_movements set qty_delta = 0`), /Buku stok tidak boleh diubah/);
    await expectDbReject(ctx.db.execute(sql`delete from stock_movements`), /tidak boleh dihapus/);
    await expectDbReject(ctx.db.execute(sql`delete from waste_reports`), /tidak boleh dihapus/);
    await expectDbReject(ctx.db.execute(sql`delete from goods_receipts`), /tidak boleh dihapus/);
    await expectDbReject(ctx.db.execute(sql`update goods_receipt_lines set qty = 999`), /tidak bisa diubah/);
    await expectDbReject(ctx.db.execute(sql`update waste_reports set qty = 1 where status = 'APPROVED'`), /sudah diputuskan/);
    await expectDbReject(ctx.db.execute(sql`truncate stock_movements`), /tidak boleh dihapus/);
  });

  it('jumlah & nilai stok selalu sama dengan jumlah semua mutasi (tidak ada dobel hitung)', async () => {
    const rows = await ctx.db.execute<{ name: string; qty: string; sum_qty: string; value: string; sum_value: string }>(sql`
      select s.name, s.qty_on_hand::text as qty, coalesce(sum(m.qty_delta), 0)::numeric(14,3)::text as sum_qty,
             s.stock_value::text as value, coalesce(sum(m.value_delta), 0)::numeric(18,2)::text as sum_value
      from stock_items s left join stock_movements m on m.stock_item_id = s.id
      group by s.id`);
    for (const r of rows) {
      expect(r.sum_qty, r.name).toBe(r.qty);
      expect(r.sum_value, r.name).toBe(r.value);
    }
    // Pembelian masuk persediaan sekali: total nilai barang datang + koreksi = total nominal nota
    const rec = await ctx.db.execute<{ booked: string; amount: string }>(sql`
      select coalesce(sum(m.value_delta + m.variance), 0)::numeric(18,2)::text as booked,
             (select coalesce(sum(amount_final), 0) from goods_receipt_lines where amount_final is not null)::numeric(18,2)::text as amount
      from stock_movements m
      where (m.kind = 'RECEIPT' and m.ref_id in (select id from goods_receipt_lines where amount_final is not null))
         or m.kind = 'COST_ADJUSTMENT'`);
    expect(rec[0]!.booked).toBe(rec[0]!.amount);
  });

  it('ringkasan beranda sesuai izin', async () => {
    const o = await owner.get('/api/inventory/summary');
    expect(o.body.pendingWaste).toBe(0);
    expect(typeof o.body.lowStock).toBe('number');
    const k = await karyawan.get('/api/inventory/summary');
    expect(k.body.pendingWaste).toBeNull();
    expect(k.body.pendingAmount).toBeNull();
    void karyawanId;
  });
});

describe('Cek data (Fase 7) setelah semua skenario di atas', () => {
  it('semua rekonsiliasi cocok (tidak ada yang "tidak cocok")', async () => {
    expect(await dataCheckErrors(ctx.db)).toEqual([]);
  });
});
