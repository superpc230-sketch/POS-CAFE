/**
 * Acceptance test Fase 4 — kas & keuangan (Blueprint §9, §16).
 * Semua nominal di sini hanya contoh pengujian, bukan harga atau saldo cafe.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type {
  CashBookResponse,
  ClosingResponse,
  ClosingRow,
  FinanceHomeSummary,
  FinanceReportResponse,
  GoodsReceiptRow,
  JournalEntryRow,
  PettyRow,
  ReimbursementListResponse,
  ReimbursementRow,
  SessionDetail,
  StockItemRow,
} from '@pos/shared';
import { newId } from '../src/lib/ids';
import { Agent, createStaff, dataCheckErrors, freshApp, setupOwner, type TestCtx } from './helpers';

let ctx: TestCtx;
let owner: Agent;
let kasir: Agent; // KASIR: lihat kas, closing, kas kecil
let gudang: Agent; // STOK: kas kecil tanpa lihat kas laci
let karyawan: Agent; // KARYAWAN: hanya ajukan reimbursement
let gudangId: string;
const ids: Record<'teh' | 'nasi' | 'gula' | 'tehCelup' | 'p1' | 'r1' | 'r2' | 'reimb1' | 'reimb2' | 'period1', string> = {} as never;
const TINY_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]).toString('base64');

async function sale(a: Agent, items: { menuItemId: string; qty: number }[], pay: { method: 'CASH' | 'QRIS'; cashReceived?: number } | null) {
  const s = await a.post<SessionDetail>('/api/pos/sessions', { id: newId(), kind: 'TAKEAWAY' });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  const o = await a.post<SessionDetail>(`/api/pos/sessions/${s.body.id}/batches`, { id: newId(), items });
  expect(o.status, JSON.stringify(o.body)).toBe(201);
  if (!pay) return o.body;
  const total = o.body.totals.total;
  const p = await a.post<SessionDetail>(`/api/pos/sessions/${s.body.id}/payments`, {
    id: newId(),
    expectedTotal: total,
    method: pay.method,
    amount: total,
    ...(pay.method === 'CASH' ? { cashReceived: pay.cashReceived ?? total } : {}),
  });
  expect(p.status, JSON.stringify(p.body)).toBe(201);
  return p.body;
}
const cash = async (a: Agent = kasir) => (await a.get<CashBookResponse>('/api/cash/current')).body;
async function expectDbReject(p: Promise<unknown>, re: RegExp) {
  const err = await p.then(
    () => null,
    (e: { message: string; cause?: { message: string } }) => e,
  );
  expect(err, 'query seharusnya ditolak').not.toBeNull();
  expect(err!.cause?.message ?? err!.message).toMatch(re);
}
async function receipt(a: Agent, stockItemId: string, qty: number) {
  const r = await a.post<GoodsReceiptRow>('/api/inventory/receipts', { clientId: newId(), lines: [{ stockItemId, qty }] });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
async function enterAmount(r: GoodsReceiptRow, amount: number, paidFrom: string) {
  const res = await owner.post<GoodsReceiptRow>(`/api/inventory/receipts/${r.id}/amount`, { lines: [{ lineId: r.lines[0]!.id, amount }], paidFrom });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

beforeAll(async () => {
  ctx = await freshApp();
  owner = await setupOwner(ctx.app);
  kasir = (await createStaff(ctx.app, owner, { name: 'Dewi Kasir', username: 'dewi', roleCodes: ['KASIR'] })).agent;
  const g = await createStaff(ctx.app, owner, { name: 'Budi Gudang', username: 'budi', roleCodes: ['STOK'] });
  gudang = g.agent;
  gudangId = g.userId;
  karyawan = (await createStaff(ctx.app, owner, { name: 'Sari Karyawan', username: 'sari', roleCodes: ['KARYAWAN'] })).agent;
  const drink = await owner.post('/api/pos/menu/categories', { name: 'Minuman', station: 'DRINK' });
  ids.teh = (await owner.post('/api/pos/menu/items', { categoryId: drink.body.id, name: 'Es Teh', price: 8_000 })).body.id;
  const food = await owner.post('/api/pos/menu/categories', { name: 'Makanan', station: 'FOOD' });
  ids.nasi = (await owner.post('/api/pos/menu/items', { categoryId: food.body.id, name: 'Nasi Goreng', price: 20_000 })).body.id;
  for (const [key, name, unit] of [['gula', 'Gula', 'g'], ['tehCelup', 'Teh Celup', 'pcs']] as const) {
    const it = await owner.post<StockItemRow>('/api/inventory/items', { name, category: 'Bahan', baseUnit: unit });
    ids[key] = it.body.id;
    await owner.patch(`/api/inventory/items/${it.body.id}`, { status: 'ACTIVE' });
  }
});
afterAll(async () => ctx?.close());

describe('Buku kas laci (§9.1)', () => {
  it('sebelum dimulai: hanya Owner yang bisa memulai; kas kecil ditolak', async () => {
    await sale(kasir, [{ menuItemId: ids.nasi, qty: 1 }], { method: 'CASH', cashReceived: 50_000 }); // penjualan sebelum buku kas
    const c = await cash();
    expect(c).toMatchObject({ started: false, canStart: false, canSeeCash: true, period: null });
    expect((await kasir.post('/api/cash/start', { openingBalance: 100_000 })).status).toBe(403);
    const p = await kasir.post('/api/cash/petty', { clientId: newId(), takenByUserId: gudangId, amountTaken: 1000, purpose: 'INVENTARIS', reason: 'Beli es' });
    expect(p.status).toBe(409);
    expect(p.body.error.code).toBe('CASH_NOT_STARTED');
    expect((await cash(owner)).canStart).toBe(true);
  });

  it('Owner memulai buku kas dengan hitungan fisik', async () => {
    const r = await owner.post('/api/cash/start', { openingBalance: 100_000, note: 'Uang kembalian awal' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await owner.post('/api/cash/start', { openingBalance: 1 })).status).toBe(409);
    const c = await cash();
    expect(c.period).toMatchObject({ seq: 1, openingBalance: 100_000, expected: 100_000 });
    ids.period1 = c.period!.id;
  });

  it('penjualan tunai menambah kas ekspektasi; QRIS tidak', async () => {
    await sale(kasir, [{ menuItemId: ids.teh, qty: 2 }, { menuItemId: ids.nasi, qty: 1 }], { method: 'CASH', cashReceived: 50_000 });
    const q = await sale(kasir, [{ menuItemId: ids.teh, qty: 1 }], { method: 'QRIS' });
    const v = await kasir.post(`/api/pos/payments/${q.payments[0]!.id}/verify`, { reference: 'QR-1' });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    const c = await cash();
    expect(c.period!.parts.cashSales).toBe(36_000);
    expect(c.period!.cashSalesCount).toBe(1);
    expect(c.period!.expected).toBe(136_000);
  });

  it('akun gudang (tanpa izin lihat kas) tidak menerima nominal kas laci; karyawan biasa ditolak', async () => {
    const g = await cash(gudang);
    expect(g).toMatchObject({ canSeeCash: false, period: null, canRecordPetty: true });
    expect((await karyawan.get('/api/cash/current')).status).toBe(403);
  });
});

describe('Kas kecil (§9.2) dan pembelian tanpa dobel (§16)', () => {
  it('uang belanja diambil dari laci, dicatat siapa yang mengambil', async () => {
    const photo = await kasir.post('/api/files', { purpose: 'FINANCE_PROOF', mime: 'image/jpeg', dataBase64: TINY_JPEG });
    expect(photo.status, JSON.stringify(photo.body)).toBe(201);
    const clientId = newId();
    const body = { clientId, takenByUserId: gudangId, amountTaken: 50_000, purpose: 'INVENTARIS', reason: 'Beli gula 1 kg', receiptFileId: photo.body.id };
    const r = await kasir.post<PettyRow>('/api/cash/petty', body);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ takenByName: 'Budi Gudang', recordedByName: 'Dewi Kasir', status: 'OPEN', amountTaken: 50_000 });
    ids.p1 = r.body.id;
    // Kiriman ulang tidak mengambil uang dua kali.
    expect((await kasir.post<PettyRow>('/api/cash/petty', body)).body.id).toBe(ids.p1);
    expect((await cash()).period!.expected).toBe(86_000);
    expect((await cash()).openPetty.map((p) => p.id)).toEqual([ids.p1]);
  });

  it('nota barang datang dibayar dari kas kecil; sisa uang kembali ke laci', async () => {
    const r1 = await receipt(gudang, ids.gula, 1000);
    ids.r1 = r1.id;
    await enterAmount(r1, 45_000, 'PETTY_CASH');
    const s = await gudang.post<PettyRow>(`/api/cash/petty/${ids.p1}/settle`, { amountSpent: 45_000 });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body).toMatchObject({ status: 'SETTLED', amountSpent: 45_000, amountReturned: 5_000 });
    expect((await gudang.post(`/api/cash/petty/${ids.p1}/settle`, { amountSpent: 1 })).status).toBe(409);
    expect((await cash()).period!.expected).toBe(91_000);
  });

  it('bayar langsung (jumlah pasti) untuk keperluan operasional wajib kategori', async () => {
    const base = { clientId: newId(), takenByUserId: gudangId, amountTaken: 12_000, amountSpent: 12_000, purpose: 'OPERASIONAL', reason: 'Air galon' };
    expect((await kasir.post('/api/cash/petty', base)).status).toBe(400);
    const r = await kasir.post<PettyRow>('/api/cash/petty', { ...base, category: 'AIR_ES' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ status: 'SETTLED', amountReturned: 0 });
    expect((await cash()).period!.expected).toBe(79_000);
  });
});

describe('Penarikan Owner & pemindahan uang (§9.1, §9.4)', () => {
  it('penarikan Owner hanya oleh Owner; uang pribadi Owner tidak boleh lewat "pindah uang"', async () => {
    const w = { clientId: newId(), kind: 'OWNER_WITHDRAWAL', amount: 20_000, note: 'Ambil pribadi' };
    expect((await kasir.post('/api/cash/movements', w)).status).toBe(403);
    expect((await owner.post('/api/cash/movements', w)).status).toBe(201);
    expect((await owner.post('/api/cash/movements', w)).status).toBe(201); // kiriman ulang: tidak dobel
    expect((await kasir.post('/api/cash/movements', { clientId: newId(), kind: 'CASH_OUT', amount: 1, counterpart: 'OWNER' })).status).toBe(400);
    expect((await kasir.post('/api/cash/movements', { clientId: newId(), kind: 'CASH_OUT', amount: 10_000, counterpart: 'SAFE' })).status).toBe(201);
    expect((await owner.post('/api/cash/movements', { clientId: newId(), kind: 'CASH_ADD', amount: 5_000, counterpart: 'OWNER' })).status).toBe(201);
    expect((await gudang.post('/api/cash/movements', { clientId: newId(), kind: 'CASH_ADD', amount: 5_000, counterpart: 'SAFE' })).status).toBe(403);
    expect((await cash()).period!.expected).toBe(54_000);
  });
});

describe('Reimbursement (§9.3)', () => {
  it('karyawan mengajukan; hanya melihat miliknya; kasir tanpa wewenang tidak bisa menyetujui', async () => {
    const photo = await karyawan.post('/api/files', { purpose: 'FINANCE_PROOF', mime: 'image/jpeg', dataBase64: TINY_JPEG });
    expect(photo.status).toBe(201);
    const r = await karyawan.post<ReimbursementRow>('/api/reimbursements', { clientId: newId(), purpose: 'Isi gas', category: 'GAS', amount: 15_000, proofFileId: photo.body.id });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    ids.reimb1 = r.body.id;
    expect((await karyawan.get(`/api/files/${photo.body.id}`)).status).toBe(200);
    expect((await gudang.get(`/api/files/${photo.body.id}`)).status).toBe(403);
    const mine = (await karyawan.get<ReimbursementListResponse>('/api/reimbursements')).body;
    expect(mine.canApprove).toBe(false);
    expect(mine.rows.map((x) => x.id)).toEqual([ids.reimb1]);
    expect((await kasir.get<ReimbursementListResponse>('/api/reimbursements?view=pending')).body.rows).toEqual([]);
    expect((await kasir.post(`/api/reimbursements/${ids.reimb1}/decision`, { decision: 'APPROVE' })).status).toBe(403);
  });

  it('Owner mengubah nominal sebelum menyetujui: alasan wajib, nominal awal tetap tersimpan', async () => {
    const noReason = await owner.post(`/api/reimbursements/${ids.reimb1}/decision`, { decision: 'APPROVE', amount: 14_000 });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.code).toBe('REASON_REQUIRED');
    const ok = await owner.post<ReimbursementRow>(`/api/reimbursements/${ids.reimb1}/decision`, { decision: 'APPROVE', amount: 14_000, note: 'Nota hanya 14 ribu' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ status: 'APPROVED_UNPAID', amountRequested: 15_000, amountApproved: 14_000 });
    expect(ok.body.changes).toMatchObject([{ fromAmount: 15_000, toAmount: 14_000, reason: 'Nota hanya 14 ribu' }]);
    expect((await karyawan.post(`/api/reimbursements/${ids.reimb1}/cancel`, {})).status).toBe(409);
  });

  it('dibayar dari kas laci → tercatat di buku kas', async () => {
    const p = await owner.post<ReimbursementRow>(`/api/reimbursements/${ids.reimb1}/pay`, { method: 'CASH_DRAWER', paidOn: new Date().toISOString().slice(0, 10) });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body.status).toBe('PAID');
    expect((await owner.post(`/api/reimbursements/${ids.reimb1}/pay`, { method: 'BANK', paidOn: '2026-01-01' })).status).toBe(409);
    const c = await cash();
    expect(c.period!.expected).toBe(40_000);
    expect(c.period!.entries.find((e) => e.kind === 'REIMBURSEMENT_PAY')).toMatchObject({ amount: -14_000 });
  });

  it('reimbursement nota barang datang: nominal mengikuti nota yang dibayar uang karyawan', async () => {
    const r2 = await receipt(gudang, ids.tehCelup, 10);
    ids.r2 = r2.id;
    const linkable = (await gudang.get<{ id: string }[]>('/api/reimbursements/receipts')).body;
    expect(linkable.map((x) => x.id)).toContain(r2.id);
    expect((await karyawan.post('/api/reimbursements', { clientId: newId(), purpose: 'Coba tautkan nota orang lain', amount: 1, goodsReceiptId: r2.id })).status).toBe(403);
    const r = await gudang.post<ReimbursementRow>('/api/reimbursements', { clientId: newId(), purpose: 'Beli teh celup pakai uang sendiri', amount: 30_000, goodsReceiptId: r2.id });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    ids.reimb2 = r.body.id;
    const early = await owner.post(`/api/reimbursements/${ids.reimb2}/decision`, { decision: 'APPROVE' });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('RECEIPT_AMOUNT_PENDING');
    await enterAmount(r2, 30_000, 'EMPLOYEE');
    const wrong = await owner.post(`/api/reimbursements/${ids.reimb2}/decision`, { decision: 'APPROVE', amount: 25_000, note: 'coba' });
    expect(wrong.body.error.code).toBe('AMOUNT_FOLLOWS_RECEIPT');
    const ok = await owner.post<ReimbursementRow>(`/api/reimbursements/${ids.reimb2}/decision`, { decision: 'APPROVE' });
    expect(ok.body).toMatchObject({ status: 'APPROVED_UNPAID', amountApproved: 30_000, goodsReceiptTotal: 30_000 });
    expect((await owner.post(`/api/reimbursements/${ids.reimb2}/pay`, { method: 'BANK', paidOn: new Date().toISOString().slice(0, 10) })).status).toBe(200);
    expect((await cash()).period!.expected).toBe(40_000); // dibayar lewat bank: laci tidak berubah
  });
});

describe('Closing akhir hari (§9.1, acceptance §16)', () => {
  it('kas ekspektasi = rumus §9.1 untuk skenario uji', async () => {
    const p = (await cash()).period!;
    expect(p.parts).toEqual({ opening: 100_000, cashSales: 36_000, cashExpenses: 71_000, cashRefunds: 0, ownerWithdrawals: 20_000, depositsAndAdjustments: -5_000, bookingDeposits: 0 });
    expect(p.expected).toBe(100_000 + 36_000 - 71_000 - 0 - 20_000 + -5_000);
  });

  it('angka berubah sebelum disimpan → diminta cek ulang; selisih wajib alasan', async () => {
    const stale = await kasir.post('/api/cash/closing', { countedAmount: 33_000, expectedSeen: 39_999 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('EXPECTED_CHANGED');
    const noReason = await kasir.post('/api/cash/closing', { countedAmount: 33_000, expectedSeen: 40_000 });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.code).toBe('REASON_REQUIRED');
  });

  it('kasir tetap boleh closing; selisih masuk antrean review Owner (bukan otomatis biaya)', async () => {
    const r = await kasir.post<ClosingResponse>('/api/cash/closing', { countedAmount: 33_000, expectedSeen: 40_000, reason: 'Uang kembalian salah hitung' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.closing).toMatchObject({ expectedAmount: 40_000, countedAmount: 33_000, difference: -7_000, result: 'SHORT', reviewPending: true });
    expect(r.body.nextOpeningBalance).toBe(33_000);
    const c = await cash();
    expect(c.period).toMatchObject({ seq: 2, openingBalance: 33_000, expected: 33_000 });
    const pending = (await owner.get<ClosingRow[]>('/api/cash/closings?state=pending')).body;
    expect(pending.map((x) => x.periodId)).toEqual([ids.period1]);
    expect((await kasir.post(`/api/cash/closings/${ids.period1}/review`, { note: 'oke' })).status).toBe(403);
    expect((await owner.get<FinanceHomeSummary>('/api/cash/summary')).body.pendingClosingReviews).toBe(1);
  });

  it('Owner me-review selisih', async () => {
    const r = await owner.post<ClosingRow>(`/api/cash/closings/${ids.period1}/review`, { note: 'Sudah ditegur, hati-hati' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ reviewPending: false, reviewedAmount: -7_000 });
    expect((await owner.post(`/api/cash/closings/${ids.period1}/review`, { note: 'lagi' })).status).toBe(409);
  });

  it('pembayaran tunai dari tablet offline yang masuk setelah closing → closing itu perlu dicek lagi', async () => {
    const s = await sale(kasir, [{ menuItemId: ids.nasi, qty: 1 }], null);
    const [p1] = await ctx.db.execute<{ opened_at: string }>(sql`select opened_at from cash_periods where id = ${ids.period1}`);
    const [ow] = await ctx.db.execute<{ id: string; outlet_id: string }>(sql`select id, outlet_id from users where is_owner`);
    const at = new Date(new Date(p1!.opened_at).getTime() + 1).toISOString();
    await ctx.db.execute(sql`
      insert into payments (id, outlet_id, session_id, method, amount, cash_received, change_given, status, recorded_by, created_at, verified_by, verified_at)
      values (${newId()}, ${ow!.outlet_id}, ${s.id}, 'CASH', 20000, 20000, 0, 'VERIFIED', ${ow!.id}, ${at}::timestamptz, ${ow!.id}, ${at}::timestamptz)`);
    const [row] = (await owner.get<ClosingRow[]>('/api/cash/closings?state=pending')).body;
    expect(row).toMatchObject({ periodId: ids.period1, lateChange: 20_000, effectiveDifference: -27_000, reviewedAmount: -7_000, reviewPending: true });
    const r = await owner.post<ClosingRow>(`/api/cash/closings/${ids.period1}/review`, { note: 'Pembayaran tablet terlambat' });
    expect(r.body).toMatchObject({ reviewPending: false, reviewedAmount: -27_000 });
    expect(r.body.reviews.map((x) => x.amount)).toEqual([-7_000, -20_000]);
  });
});

describe('Jurnal otomatis & laporan (§9.4, acceptance §16)', () => {
  let report: FinanceReportResponse;
  const bal = (code: string) => report.balances.find((b) => b.code === code)!.balance;

  it('hanya Owner / izin laporan keuangan', async () => {
    expect((await kasir.get('/api/finance/report')).status).toBe(403);
    const r = await owner.get<FinanceReportResponse>('/api/finance/report');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    report = r.body;
    expect(report.notes.postingProblems).toBe(0);
  });

  it('laba rugi: penjualan dipisah, beban operasional per kategori, selisih kas setelah review', () => {
    expect(report.pl).toMatchObject({
      foodSales: '40000.00',
      drinkSales: '24000.00',
      netSales: '64000.00',
      operating: '26000.00',
      cashDifference: '27000.00',
      netProfit: '11000.00',
    });
    expect(report.pl.operatingByCategory).toEqual(
      expect.arrayContaining([
        { category: 'AIR_ES', amount: '12000.00' },
        { category: 'GAS', amount: '14000.00' },
      ]),
    );
  });

  it('pembelian persediaan tidak tercatat dua kali: masuk persediaan, penampung & uang belanja kembali nol', () => {
    expect(bal('1201')).toBe('75000.00');
    expect(bal('2103')).toBe('0.00');
    expect(bal('1102')).toBe('0.00');
    expect(bal('2102')).toBe('0.00');
    expect(report.pl.operatingByCategory.map((c) => c.category).sort()).toEqual(['AIR_ES', 'GAS']);
  });

  it('penarikan Owner bukan biaya; kas laci di buku = hitungan fisik closing', () => {
    expect(bal('3102')).toBe('20000.00');
    expect(bal('1101')).toBe('33000.00');
    expect(bal('1901')).toBe('0.00');
    expect(bal('2105')).toBe('20000.00'); // tagihan yang masih terbuka sudah dibayar
    expect(bal('1105')).toBe('8000.00');
  });

  it('setiap jurnal seimbang dan pembukuan ulang tidak menambah jurnal', async () => {
    const [unbalanced] = await ctx.db.execute<{ n: number }>(sql`
      select count(*)::int as n from (select entry_id from journal_lines group by entry_id having sum(debit) <> sum(credit)) x`);
    expect(unbalanced!.n).toBe(0);
    const count = async () => (await ctx.db.execute<{ n: number }>(sql`select count(*)::int as n from journal_entries`))[0]!.n;
    const before = await count();
    await owner.get('/api/finance/report');
    await owner.get('/api/finance/journal');
    expect(await count()).toBe(before);
    const assets = report.balances.filter((b) => b.type === 'ASSET').reduce((n, b) => n + Number(b.balance), 0);
    const liab = report.balances.filter((b) => b.type === 'LIABILITY').reduce((n, b) => n + Number(b.balance), 0);
    const equity = report.balances.filter((b) => b.type === 'EQUITY').reduce((n, b) => n + (b.code === '3102' ? -Number(b.balance) : Number(b.balance)), 0);
    expect(assets).toBe(liab + equity + Number(report.pl.netProfit));
  });

  it('buku jurnal & CSV untuk akuntan', async () => {
    const j = (await owner.get<JournalEntryRow[]>('/api/finance/journal')).body;
    expect(j.some((e) => e.memo.startsWith('Penarikan Owner') && e.lines.some((l) => l.account === '3102'))).toBe(true);
    const csv = await ctx.app.inject({ method: 'GET', url: '/api/finance/journal.csv', headers: { cookie: owner.cookie! } });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.body).toContain('Kode akun');
  });
});

describe('Penjaga database', () => {
  it('data kas & jurnal tidak bisa dihapus/diubah; jurnal tidak seimbang ditolak', async () => {
    await expectDbReject(ctx.db.execute(sql`delete from cash_movements`), /tidak boleh dihapus/);
    await expectDbReject(ctx.db.execute(sql`update journal_lines set debit = debit + 1`), /hanya boleh ditambah/);
    await expectDbReject(ctx.db.execute(sql`update cash_periods set counted_amount = 1 where id = ${ids.period1}`), /sudah closing/);
    await expectDbReject(ctx.db.execute(sql`update reimbursements set amount_requested = 1 where id = ${ids.reimb1}`), /tidak bisa diubah/);
    await expectDbReject(
      ctx.db.transaction(async (tx) => {
        const [o] = await tx.execute<{ id: string }>(sql`select id from outlets limit 1`);
        const e = newId();
        await tx.execute(sql`insert into journal_entries (id, outlet_id, entry_date, occurred_at, source_type, source_id, kind, memo)
          values (${e}, ${o!.id}, current_date, now(), 'test', ${newId()}, 'X', 'uji')`);
        await tx.execute(sql`insert into journal_lines (id, entry_id, line_no, account_code, debit, credit) values (${newId()}, ${e}, 1, '1101', 100, 0)`);
      }),
      /tidak seimbang/,
    );
  });
});

describe('Cek data (Fase 7) setelah semua skenario di atas', () => {
  it('semua rekonsiliasi cocok (tidak ada yang "tidak cocok")', async () => {
    expect(await dataCheckErrors(ctx.db)).toEqual([]);
  });
});
