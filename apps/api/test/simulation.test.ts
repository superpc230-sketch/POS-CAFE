/**
 * Simulasi operasional acak (QA "cek semua fitur").
 *
 * Ratusan tagihan dijalankan dengan urutan acak tapi bisa diulang (seed tetap):
 * buka meja/takeaway, kirim pesanan bertahap, batal sebagian, diskon item/tagihan, hapus diskon,
 * pindah meja, bayar tunai/QRIS/split, verifikasi atau batalkan QRIS, batalkan pembayaran,
 * tagihan Rp0, dan batalkan tagihan. Di sela-selanya: barang datang, waste, kas kecil, uang keluar/masuk laci,
 * pajak dinyalakan di tengah hari, dan resep diganti di tengah hari.
 *
 * Setiap langkah dibandingkan dengan model sederhana yang ditulis terpisah di file ini:
 * - total tagihan di server = total model;
 * - aturan yang menolak (diskon dobel, bayar melebihi sisa, batal setelah dibayar, dll.) sama persis;
 * - di akhir: dashboard, kas ekspektasi, stok bahan, dan laporan keuangan cocok dengan model,
 *   dan Cek Data (rekonsiliasi Fase 7) tidak menemukan selisih.
 *
 * Semua nominal di sini hanya angka uji, bukan harga, tarif pajak, atau saldo cafe.
 * Seed lain: SIM_SEED=123 SIM_BILLS=400 npm test -w @pos/api -- simulation
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CashBookResponse, DashboardResponse, FinanceReportResponse, SessionDetail, StockItemRow, StockListResponse } from '@pos/shared';
import { newId } from '../src/lib/ids';
import { Agent, createStaff, dataCheckErrors, freshApp, setupOwner, type Res, type TestCtx } from './helpers';

const SEED = Number(process.env.SIM_SEED ?? 20261215);
const BILLS = Number(process.env.SIM_BILLS ?? 160);

/** PRNG kecil yang bisa diulang (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(SEED);
const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const chance = (p: number) => rand() < p;

// ---------------- Model terpisah ----------------

interface MItem {
  id: string;
  menuKey: string;
  price: number;
  qty: number;
  cancelled: number;
}
interface MDiscount {
  id: string;
  itemId: string | null;
  kind: 'AMOUNT' | 'PERCENT';
  /** AMOUNT: rupiah. PERCENT: basis poin. */
  value: number;
}
interface MPayment {
  id: string;
  method: 'CASH' | 'QRIS';
  amount: number;
  status: 'VERIFIED' | 'PENDING' | 'CANCELLED';
}
interface MBill {
  id: string;
  tableId: string | null;
  status: 'OPEN' | 'PAID' | 'CANCELLED';
  tax: { enabled: boolean; bp: number; base: 'AFTER_DISCOUNT' | 'BEFORE_DISCOUNT' };
  items: MItem[];
  discounts: MDiscount[];
  payments: MPayment[];
}

const pct = (amount: number, bp: number) => Math.floor((amount * bp + 5000) / 10000);
const cut = (d: MDiscount, base: number) => (base <= 0 ? 0 : Math.min(d.kind === 'PERCENT' ? pct(base, d.value) : d.value, base));

function modelTotals(b: MBill) {
  let subtotal = 0;
  let itemDisc = 0;
  for (const it of b.items) {
    const gross = (it.qty - it.cancelled) * it.price;
    subtotal += gross;
    const d = b.discounts.find((x) => x.itemId === it.id);
    if (d) itemDisc += cut(d, gross);
  }
  const afterItems = subtotal - itemDisc;
  const bd = b.discounts.find((x) => x.itemId === null);
  const billDisc = bd ? cut(bd, afterItems) : 0;
  const afterBill = afterItems - billDisc;
  const tax = b.tax.enabled ? pct(b.tax.base === 'BEFORE_DISCOUNT' ? subtotal : afterBill, b.tax.bp) : 0;
  return { subtotal, discount: itemDisc + billDisc, tax, total: afterBill + tax };
}
const active = (b: MBill) => b.items.reduce((n, i) => n + i.qty - i.cancelled, 0);
const paidSum = (b: MBill, st: MPayment['status']) => b.payments.filter((p) => p.status === st).reduce((n, p) => n + p.amount, 0);
const recorded = (b: MBill) => paidSum(b, 'VERIFIED') + paidSum(b, 'PENDING');
const remaining = (b: MBill) => modelTotals(b).total - recorded(b);
function settleIfPaid(b: MBill) {
  const t = modelTotals(b).total;
  if (active(b) > 0 && t > 0 && paidSum(b, 'VERIFIED') === t && paidSum(b, 'PENDING') === 0) b.status = 'PAID';
}

// ---------------- Data uji ----------------

let ctx: TestCtx;
let owner: Agent;
let kasir: Agent;
let gudang: Agent;
let gudangId: string;
const tables: string[] = [];
const menu: Record<string, { id: string; price: number }> = {};
const MENU = [
  ['esteh', 'Es Teh', 8_000, 'DRINK'],
  ['kopi', 'Kopi Susu', 18_500, 'DRINK'],
  ['jeruk', 'Jus Jeruk', 15_000, 'DRINK'],
  ['nasi', 'Nasi Goreng', 22_000, 'FOOD'],
  ['mie', 'Mie Goreng', 21_500, 'FOOD'],
  ['kentang', 'Kentang Goreng', 13_000, 'FOOD'],
] as const;
const stock: Record<string, { id: string; qty: number }> = {};
/** Resep yang berlaku: menu → [bahan, jumlah per porsi]. */
let recipes: Record<string, Array<[string, number]>> = {};

const bills: MBill[] = [];
let taxNow: MBill['tax'] = { enabled: false, bp: 0, base: 'AFTER_DISCOUNT' };
const cashModel = { opening: 300_000, sales: 0, petty: 0, withdrawals: 0, deposits: 0 };
const openPetty: Array<{ id: string; taken: number }> = [];
const log: string[] = [];
let lastServer: SessionDetail | null = null;

function expectOk(r: Res, what: string, status = [200, 201]) {
  expect(status, `${what}: ${r.status} ${JSON.stringify(r.body)}\n${log.slice(-8).join('\n')}`).toContain(r.status);
}
function expectRule(r: Res, status: number, code: string, what: string) {
  expect(`${r.status} ${r.body?.error?.code}`, `${what}: ${JSON.stringify(r.body)}\n${log.slice(-8).join('\n')}`).toBe(`${status} ${code}`);
}
/** Bandingkan tagihan di server dengan model. */
function compare(b: MBill, s: SessionDetail, what: string) {
  lastServer = s;
  const m = modelTotals(b);
  const ctxMsg = `${what} (tagihan ${s.billNo})\n${log.slice(-8).join('\n')}`;
  expect({ total: s.totals.total, subtotal: s.totals.subtotal, discount: s.totals.discountTotal, tax: s.totals.taxAmount }, ctxMsg).toEqual({
    total: m.total,
    subtotal: m.subtotal,
    discount: m.discount,
    tax: m.tax,
  });
  expect(s.status, ctxMsg).toBe(b.status);
  expect(s.payment.remaining, ctxMsg).toBe(remaining(b));
  expect(s.table?.id ?? null, ctxMsg).toBe(b.tableId);
}
const detail = async (b: MBill) => (await kasir.get<SessionDetail>(`/api/pos/sessions/${b.id}`)).body;
const freeTables = () => tables.filter((t) => !bills.some((b) => b.status === 'OPEN' && b.tableId === t));

// ---------------- Langkah-langkah ----------------

async function openBill() {
  const dineIn = chance(0.7);
  const free = freeTables();
  // Kadang sengaja mencoba meja yang sedang terisi.
  const occupied = tables.filter((t) => !free.includes(t));
  if (dineIn && occupied.length > 0 && chance(0.08)) {
    const r = await kasir.post('/api/pos/sessions', { id: newId(), kind: 'DINE_IN', tableId: pick(occupied) });
    log.push('buka meja terisi');
    expectRule(r, 409, 'TABLE_OCCUPIED', 'buka meja terisi');
    return null;
  }
  const tableId = dineIn && free.length > 0 ? pick(free) : null;
  const id = newId();
  const r = await kasir.post<SessionDetail>('/api/pos/sessions', tableId ? { id, kind: 'DINE_IN', tableId, guestCount: int(1, 6) } : { id, kind: 'TAKEAWAY' });
  log.push(`buka ${tableId ? 'meja' : 'takeaway'}`);
  expectOk(r, 'buka tagihan');
  const b: MBill = { id, tableId, status: 'OPEN', tax: { ...taxNow }, items: [], discounts: [], payments: [] };
  bills.push(b);
  compare(b, r.body, 'buka tagihan');
  return b;
}

async function sendBatch(b: MBill) {
  const lines = Array.from({ length: int(1, 3) }, () => ({ key: pick(MENU)[0], qty: int(1, 4) }));
  const r = await kasir.post<SessionDetail>(`/api/pos/sessions/${b.id}/batches`, {
    id: newId(),
    items: lines.map((l) => ({ menuItemId: menu[l.key]!.id, qty: l.qty })),
  });
  log.push(`kirim ${lines.map((l) => `${l.key}×${l.qty}`).join(',')}`);
  if (b.status !== 'OPEN') return expectRule(r, 409, 'SESSION_CLOSED', 'kirim ke tagihan tertutup');
  expectOk(r, 'kirim pesanan');
  const known = new Set(b.items.map((i) => i.id));
  const fresh = r.body.items.filter((i) => !known.has(i.id));
  expect(fresh.map((i) => [i.menuItemId, i.qty])).toEqual(lines.map((l) => [menu[l.key]!.id, l.qty]));
  for (const [i, it] of fresh.entries()) {
    const l = lines[i]!;
    b.items.push({ id: it.id, menuKey: l.key, price: menu[l.key]!.price, qty: l.qty, cancelled: 0 });
    for (const [stockKey, per] of recipes[l.key] ?? []) stock[stockKey]!.qty -= per * l.qty;
  }
  compare(b, r.body, 'kirim pesanan');
}

async function cancelSome(b: MBill) {
  const cands = b.items.filter((i) => i.qty > i.cancelled);
  if (cands.length === 0) return;
  const it = pick(cands);
  const qty = int(1, it.qty - it.cancelled);
  const r = await kasir.post<SessionDetail>(`/api/pos/items/${it.id}/cancel`, { qty, reasonCode: pick(['SALAH_INPUT', 'BERUBAH_PIKIRAN', 'STOK_HABIS', 'TERLALU_LAMA']) });
  log.push(`batal ${it.menuKey}×${qty}`);
  it.cancelled += qty;
  if (remaining(b) < 0) {
    it.cancelled -= qty;
    return expectRule(r, 409, 'PAYMENTS_EXCEED_TOTAL', 'batal item setelah dibayar');
  }
  expectOk(r, 'batal item');
  compare(b, await detail(b), 'batal item');
}

async function addDiscount(b: MBill) {
  const forItem = chance(0.5) && b.items.length > 0;
  const it = forItem ? pick(b.items) : null;
  const kind = chance(0.5) ? 'PERCENT' : 'AMOUNT';
  const typed = kind === 'PERCENT' ? pick([5, 10, 12.5, 15, 33.33, 50, 100]) : pick([500, 1_000, 2_500, 5_000, 10_000, 50_000]);
  const r = await kasir.post<SessionDetail>(`/api/pos/sessions/${b.id}/discounts`, {
    kind,
    value: typed,
    reason: 'Promo uji',
    ...(it ? { orderItemId: it.id } : {}),
  });
  log.push(`diskon ${kind} ${typed} ${it ? it.menuKey : 'tagihan'}`);
  if (it && it.cancelled >= it.qty) return expectRule(r, 409, 'ITEM_CANCELLED', 'diskon item batal');
  if (b.discounts.some((d) => d.itemId === (it?.id ?? null))) return expectRule(r, 409, 'DISCOUNT_EXISTS', 'diskon dobel');
  const d: MDiscount = { id: '', itemId: it?.id ?? null, kind, value: kind === 'PERCENT' ? Math.round(typed * 100) : typed };
  b.discounts.push(d);
  if (remaining(b) < 0) {
    b.discounts.pop();
    return expectRule(r, 409, 'PAYMENTS_EXCEED_TOTAL', 'diskon setelah dibayar');
  }
  expectOk(r, 'diskon');
  const s = r.body;
  d.id = s.discounts.find((x) => x.status === 'ACTIVE' && x.orderItemId === d.itemId)!.id;
  compare(b, s, 'diskon');
}

async function removeDiscount(b: MBill) {
  if (b.discounts.length === 0) return;
  const d = pick(b.discounts);
  const r = await kasir.post<SessionDetail>(`/api/pos/discounts/${d.id}/remove`, { reason: 'Salah pilih promo' });
  log.push('hapus diskon');
  expectOk(r, 'hapus diskon');
  b.discounts.splice(b.discounts.indexOf(d), 1);
  compare(b, await detail(b), 'hapus diskon');
}

async function moveTable(b: MBill) {
  const free = freeTables();
  if (!b.tableId || free.length === 0) return;
  const to = pick(free);
  const r = await kasir.post<SessionDetail>(`/api/pos/sessions/${b.id}/move`, { toTableId: to });
  log.push('pindah meja');
  expectOk(r, 'pindah meja');
  b.tableId = to;
  compare(b, await detail(b), 'pindah meja');
}

async function pay(b: MBill, full = false) {
  const rem = remaining(b);
  const method: 'CASH' | 'QRIS' = chance(0.6) ? 'CASH' : 'QRIS';
  // Kadang sengaja lebih dari sisa, atau total di layar sudah basi.
  const over = !full && chance(0.05);
  const stale = !full && !over && chance(0.04);
  const amount = over ? rem + 1_000 : !full && rem > 1 && chance(0.3) ? int(1, rem - 1) : rem;
  if (amount <= 0) return;
  const total = modelTotals(b).total;
  const cashReceived = method === 'CASH' ? Math.ceil((amount + int(0, 60_000)) / 1_000) * 1_000 : undefined;
  const r = await kasir.post<SessionDetail>(`/api/pos/sessions/${b.id}/payments`, {
    id: newId(),
    method,
    amount,
    expectedTotal: stale ? total + 500 : total,
    ...(cashReceived !== undefined ? { cashReceived } : { reference: `QR-${int(1000, 9999)}` }),
  });
  log.push(`bayar ${method} ${amount} dari sisa ${rem}${stale ? ' (total basi)' : ''}`);
  if (stale) return expectRule(r, 409, 'TOTAL_CHANGED', 'bayar dengan total basi');
  if (active(b) === 0) return expectRule(r, 409, 'EMPTY_BILL', 'bayar tagihan kosong');
  if (over) return expectRule(r, 400, 'VALIDATION_ERROR', 'bayar melebihi sisa');
  expectOk(r, 'bayar');
  const created = r.body.payments.find((p) => !b.payments.some((m) => m.id === p.id))!;
  b.payments.push({ id: created.id, method, amount, status: method === 'CASH' ? 'VERIFIED' : 'PENDING' });
  if (method === 'CASH') cashModel.sales += amount;
  expect(created.change ?? 0).toBe(method === 'CASH' ? cashReceived! - amount : 0);
  settleIfPaid(b);
  compare(b, r.body, 'bayar');
}

async function resolveQris(b: MBill) {
  const p = b.payments.find((x) => x.status === 'PENDING');
  if (!p) return;
  const ok = chance(0.8);
  const r = ok
    ? await kasir.post<SessionDetail>(`/api/pos/payments/${p.id}/verify`, { reference: `QR-${int(1000, 9999)}` })
    : await kasir.post<SessionDetail>(`/api/pos/payments/${p.id}/cancel`, { reason: 'Tidak masuk di aplikasi merchant' });
  log.push(ok ? 'verifikasi QRIS' : 'batal QRIS');
  expectOk(r, ok ? 'verifikasi QRIS' : 'batal QRIS');
  p.status = ok ? 'VERIFIED' : 'CANCELLED';
  settleIfPaid(b);
  compare(b, await detail(b), 'putuskan QRIS');
}

async function cancelPayment(b: MBill) {
  const p = b.payments.find((x) => x.status === 'VERIFIED');
  if (!p) return;
  const r = await kasir.post<SessionDetail>(`/api/pos/payments/${p.id}/cancel`, { reason: 'Salah catat metode' });
  log.push(`batal bayar ${p.method} ${p.amount}`);
  expectOk(r, 'batal bayar');
  p.status = 'CANCELLED';
  if (p.method === 'CASH') cashModel.sales -= p.amount;
  compare(b, await detail(b), 'batal bayar');
}

async function settleZero(b: MBill) {
  const r = await kasir.post<SessionDetail>(`/api/pos/sessions/${b.id}/settle`, {});
  const t = modelTotals(b).total;
  log.push(`tutup Rp0 (total ${t})`);
  if (t !== 0) return expectRule(r, 409, 'NOT_ZERO', 'tutup Rp0 padahal ada sisa');
  if (active(b) === 0) return expectRule(r, 409, 'NOTHING_TO_SETTLE', 'tutup Rp0 tanpa item');
  expectOk(r, 'tutup Rp0');
  b.status = 'PAID';
  compare(b, r.body, 'tutup Rp0');
}

async function cancelBill(b: MBill) {
  // Batalkan pembayaran & item dulu, sesuai aturan (§4.3).
  for (const p of b.payments.filter((x) => x.status !== 'CANCELLED')) {
    const r = await kasir.post(`/api/pos/payments/${p.id}/cancel`, { reason: 'Pelanggan batal' });
    expectOk(r, 'batal bayar sebelum batal tagihan');
    if (p.method === 'CASH' && p.status === 'VERIFIED') cashModel.sales -= p.amount;
    p.status = 'CANCELLED';
  }
  const tryEarly = active(b) > 0 && chance(0.5);
  if (tryEarly) {
    const r = await kasir.post(`/api/pos/sessions/${b.id}/cancel`, { reason: 'Pelanggan pergi' });
    expectRule(r, 409, 'HAS_ACTIVE_ITEMS', 'batal tagihan yang masih ada item');
  }
  for (const it of b.items.filter((i) => i.qty > i.cancelled)) {
    const r = await kasir.post(`/api/pos/items/${it.id}/cancel`, { qty: it.qty - it.cancelled, reasonCode: 'BERUBAH_PIKIRAN' });
    expectOk(r, 'batal semua item');
    it.cancelled = it.qty;
  }
  const r = await kasir.post<SessionDetail>(`/api/pos/sessions/${b.id}/cancel`, { reason: 'Pelanggan pergi' });
  log.push('batal tagihan');
  expectOk(r, 'batal tagihan');
  b.status = 'CANCELLED';
  compare(b, r.body, 'batal tagihan');
}

/** Selesaikan tagihan: lunasi sisa (tunai/QRIS/split) atau tutup Rp0. */
async function finish(b: MBill) {
  for (let guard = 0; b.status === 'OPEN' && guard < 20; guard++) {
    if (active(b) === 0) return cancelBill(b);
    if (modelTotals(b).total === 0) {
      // Pembayaran (bila ada) harus 0 juga di sini.
      await settleZero(b);
      continue;
    }
    if (b.payments.some((p) => p.status === 'PENDING')) {
      await resolveQris(b);
      continue;
    }
    await pay(b, guard >= 3);
  }
  expect(b.status, log.slice(-10).join('\n')).not.toBe('OPEN');
}

async function sideActivity() {
  const roll = rand();
  if (roll < 0.25) {
    // Barang datang (stok bertambah).
    const key = pick(Object.keys(stock));
    const qty = int(1, 20) * 100;
    const r = await gudang.post('/api/inventory/receipts', { clientId: newId(), supplierName: 'Toko Uji', lines: [{ stockItemId: stock[key]!.id, qty }] });
    log.push(`barang datang ${key} ${qty}`);
    expectOk(r, 'barang datang');
    stock[key]!.qty += qty;
  } else if (roll < 0.4) {
    // Waste: disetujui (stok berkurang) atau ditolak (stok tetap).
    const key = pick(Object.keys(stock));
    const qty = int(1, 30);
    const w = await gudang.post('/api/inventory/waste', { clientId: newId(), stockItemId: stock[key]!.id, qty, category: pick(['RUSAK', 'TUMPAH', 'MAKAN_KARYAWAN']) });
    expectOk(w, 'lapor waste');
    const approve = chance(0.7);
    const d = await owner.post(`/api/inventory/waste/${w.body.id}/decision`, approve ? { decision: 'APPROVE' } : { decision: 'REJECT', note: 'Tidak sesuai' });
    log.push(`waste ${key} ${qty} ${approve ? 'setuju' : 'tolak'}`);
    expectOk(d, 'putuskan waste');
    if (approve) stock[key]!.qty -= qty;
  } else if (roll < 0.55) {
    // Kas kecil: ambil uang belanja, nanti diselesaikan.
    if (openPetty.length > 0 && chance(0.6)) {
      const p = openPetty.shift()!;
      const spent = int(0, p.taken / 1_000) * 1_000;
      const r = await gudang.post(`/api/cash/petty/${p.id}/settle`, { amountSpent: spent });
      log.push(`kas kecil selesai ${spent}/${p.taken}`);
      expectOk(r, 'selesaikan kas kecil');
      cashModel.petty -= p.taken - spent;
    } else {
      const taken = int(1, 10) * 10_000;
      const r = await kasir.post('/api/cash/petty', { clientId: newId(), takenByUserId: gudangId, amountTaken: taken, purpose: 'INVENTARIS', reason: 'Belanja bahan' });
      log.push(`kas kecil ambil ${taken}`);
      expectOk(r, 'ambil kas kecil');
      cashModel.petty += taken;
      openPetty.push({ id: r.body.id, taken });
    }
  } else if (roll < 0.62) {
    const amount = int(1, 5) * 10_000;
    if (chance(0.5)) {
      const r = await owner.post('/api/cash/movements', { clientId: newId(), kind: 'OWNER_WITHDRAWAL', amount, note: 'Ambil pribadi' });
      expectOk(r, 'penarikan Owner');
      cashModel.withdrawals += amount;
    } else {
      const r = await owner.post('/api/cash/movements', { clientId: newId(), kind: 'CASH_ADD', amount, counterpart: 'SAFE' });
      expectOk(r, 'tambah uang laci');
      cashModel.deposits += amount;
    }
    log.push(`uang laci ${amount}`);
  }
}

async function setTax(enabled: boolean, ratePercent: number, base: 'AFTER_DISCOUNT' | 'BEFORE_DISCOUNT') {
  const settings = (await owner.get('/api/settings')).body;
  const r = await owner.put('/api/settings', { ...settings, tax: { enabled, name: 'Pajak Uji', ratePercent, base } });
  expectOk(r, 'ubah pajak');
  taxNow = { enabled, bp: Math.round(ratePercent * 100), base };
}

async function approveRecipe(menuKey: string, lines: Array<[string, number]>) {
  const d = await owner.put(`/api/inventory/recipes/${menu[menuKey]!.id}/draft`, { lines: lines.map(([k, qty]) => ({ stockItemId: stock[k]!.id, qty })) });
  expectOk(d, 'draft resep');
  const a = await owner.post(`/api/inventory/recipes/${menu[menuKey]!.id}/approve`);
  expectOk(a, 'setujui resep');
  recipes = { ...recipes, [menuKey]: lines };
}

beforeAll(async () => {
  ctx = await freshApp();
  owner = await setupOwner(ctx.app);
  kasir = (await createStaff(ctx.app, owner, { name: 'Dewi Kasir', username: 'dewi', roleCodes: ['KASIR'] })).agent;
  const g = await createStaff(ctx.app, owner, { name: 'Budi Gudang', username: 'budi', roleCodes: ['STOK'] });
  gudang = g.agent;
  gudangId = g.userId;

  const floor = await owner.post('/api/pos/floors', { name: 'Lantai 1' });
  for (const code of ['1', '2', '3', '4', '5', '6', '7', '8']) tables.push((await owner.post('/api/pos/tables', { floorId: floor.body.id, code })).body.id);
  const cats = {
    DRINK: (await owner.post('/api/pos/menu/categories', { name: 'Minuman', station: 'DRINK' })).body.id,
    FOOD: (await owner.post('/api/pos/menu/categories', { name: 'Makanan', station: 'FOOD' })).body.id,
  };
  for (const [key, name, price, station] of MENU) {
    const r = await owner.post('/api/pos/menu/items', { categoryId: cats[station], name, price });
    expectOk(r, 'buat menu');
    menu[key] = { id: r.body.id, price };
  }
  for (const [key, name, unit] of [['gula', 'Gula', 'g'], ['kopi', 'Biji Kopi', 'g'], ['susu', 'Susu', 'ml'], ['beras', 'Beras', 'g']] as const) {
    const it = await owner.post<StockItemRow>('/api/inventory/items', { name, category: 'Bahan', baseUnit: unit });
    expectOk(it, 'buat bahan');
    expectOk(await owner.patch(`/api/inventory/items/${it.body.id}`, { status: 'ACTIVE' }), 'aktifkan bahan');
    stock[key] = { id: it.body.id, qty: 0 };
  }
  await approveRecipe('esteh', [['gula', 20]]);
  await approveRecipe('kopi', [['kopi', 18], ['susu', 150], ['gula', 10]]);
  await approveRecipe('nasi', [['beras', 200]]);
  expectOk(await owner.post('/api/cash/start', { openingBalance: cashModel.opening, note: 'Modal laci uji' }), 'mulai buku kas');
}, 60_000);
afterAll(async () => ctx?.close());

describe(`Simulasi operasional acak (seed ${SEED}, ${BILLS} tagihan)`, () => {
  it('setiap langkah cocok dengan model; aturan penolakan sama persis', async () => {
    const working: MBill[] = [];
    for (let n = 0; n < BILLS; n++) {
      if (n === Math.floor(BILLS / 3)) await setTax(true, 10, 'AFTER_DISCOUNT');
      if (n === Math.floor(BILLS / 2)) await approveRecipe('esteh', [['gula', 25]]); // resep baru hanya untuk pesanan berikutnya
      if (n === Math.floor((BILLS * 2) / 3)) await setTax(true, 11, 'BEFORE_DISCOUNT');

      const b = await openBill();
      if (b) {
        await sendBatch(b);
        working.push(b);
      }
      // Kerjakan beberapa tagihan yang masih terbuka secara acak (meja-meja berjalan bersamaan).
      for (let k = int(1, 4); k > 0 && working.length > 0; k--) {
        const w = pick(working);
        const roll = rand();
        if (roll < 0.25) await sendBatch(w);
        else if (roll < 0.37) await cancelSome(w);
        else if (roll < 0.52) await addDiscount(w);
        else if (roll < 0.58) await removeDiscount(w);
        else if (roll < 0.63) await moveTable(w);
        else if (roll < 0.78) await pay(w);
        else if (roll < 0.84) await resolveQris(w);
        else if (roll < 0.88) await cancelPayment(w);
        else if (roll < 0.9) await settleZero(w);
        else if (roll < 0.93) await cancelBill(w);
        else await finish(w);
        if (w.status !== 'OPEN') working.splice(working.indexOf(w), 1);
      }
      // Tagihan lama ditutup supaya meja tidak habis.
      while (working.length > 6) {
        const w = working.shift()!;
        await finish(w);
      }
      await sideActivity();
    }
    for (const w of working) await finish(w);
    expect(bills.filter((b) => b.status === 'OPEN')).toEqual([]);
    // Pastikan variasi benar-benar terjadi.
    expect(bills.filter((b) => b.status === 'PAID').length).toBeGreaterThan(BILLS / 2);
    expect(bills.some((b) => b.status === 'CANCELLED')).toBe(true);
    expect(bills.some((b) => b.discounts.length > 0 && b.status === 'PAID')).toBe(true);
    expect(bills.some((b) => b.payments.filter((p) => p.status === 'VERIFIED').length > 1)).toBe(true);
    expect(bills.some((b) => b.tax.enabled && b.status === 'PAID')).toBe(true);
    expect(lastServer).not.toBeNull();
  }, 600_000);

  it('dashboard hari ini = jumlah tagihan lunas di model', async () => {
    const paid = bills.filter((b) => b.status === 'PAID');
    const d = (await owner.get<DashboardResponse>('/api/pos/dashboard')).body;
    const sum = (f: (b: MBill) => number) => paid.reduce((n, b) => n + f(b), 0);
    expect(d.sales).toEqual({
      total: sum((b) => modelTotals(b).total),
      transactions: paid.length,
      subtotal: sum((b) => modelTotals(b).subtotal),
      discountTotal: sum((b) => modelTotals(b).discount),
      taxAmount: sum((b) => modelTotals(b).tax),
    });
    expect(d.open).toEqual({ count: 0, total: 0 });
    for (const method of ['CASH', 'QRIS'] as const) {
      const want = paid.flatMap((b) => b.payments).filter((p) => p.method === method && p.status === 'VERIFIED');
      expect(d.methods.find((m) => m.method === method) ?? { amount: 0, count: 0 }).toMatchObject({ amount: want.reduce((n, p) => n + p.amount, 0), count: want.length });
    }
  });

  it('kas ekspektasi laci = modal + tunai − kas kecil − penarikan + tambahan', async () => {
    const c = (await owner.get<CashBookResponse>('/api/cash/current')).body;
    expect(c.period!.parts).toMatchObject({
      opening: cashModel.opening,
      cashSales: cashModel.sales,
      cashExpenses: cashModel.petty,
      ownerWithdrawals: cashModel.withdrawals,
      depositsAndAdjustments: cashModel.deposits,
    });
    expect(c.period!.expected).toBe(cashModel.opening + cashModel.sales - cashModel.petty - cashModel.withdrawals + cashModel.deposits);
  });

  it('stok bahan = barang datang − pemakaian resep (snapshot saat pesanan dikirim) − waste disetujui', async () => {
    const list = (await owner.get<StockListResponse>('/api/inventory/items')).body.items;
    for (const [key, s] of Object.entries(stock)) {
      expect(Number(list.find((i) => i.id === s.id)!.qtyOnHand), key).toBe(s.qty);
    }
  });

  it('laporan keuangan: penjualan bersih + pajak = total tagihan lunas', async () => {
    const r = (await owner.get<FinanceReportResponse>('/api/finance/report')).body;
    const paid = bills.filter((b) => b.status === 'PAID');
    const net = paid.reduce((n, b) => n + modelTotals(b).total - modelTotals(b).tax, 0);
    expect(Number(r.pl.netSales)).toBe(net);
    expect(r.notes.postingProblems).toBe(0);
  });

  it('closing laci dengan hitungan pas, lalu Cek Data tidak menemukan selisih apa pun', async () => {
    for (const p of openPetty.splice(0)) {
      expectOk(await gudang.post(`/api/cash/petty/${p.id}/settle`, { amountSpent: p.taken }), 'selesaikan kas kecil');
    }
    const c = (await kasir.get<CashBookResponse>('/api/cash/current')).body;
    const r = await kasir.post('/api/cash/closing', { countedAmount: c.period!.expected, expectedSeen: c.period!.expected });
    expectOk(r, 'closing');
    expect(await dataCheckErrors(ctx.db)).toEqual([]);
  });
});
