/**
 * Acceptance test Fase 2 — Tablet POS offline & sinkronisasi (Blueprint §1.3, §14, §16; doc 07).
 *
 * "POS tetap dapat dibuka; transaksi bertahan; retry tidak menggandakan; outbox tidak hilang saat
 *  sync parsial; konflik tidak overwrite; QRIS tidak otomatis paid; perangkat lain tidak diklaim ikut offline."
 * Data menu/harga di sini hanya contoh untuk pengujian, bukan harga cafe.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { parsePosEvent, resumeChallengeString, type PosEventType, type PosSnapshot, type PosSyncResult, type SessionDetail, type SyncIssueRow } from '@pos/shared';
import { newId } from '../src/lib/ids';
import { signEvent } from '../src/lib/device-keys';
import { Agent, createStaff, dataCheckErrors, freshApp, OWNER_PASSWORD, setupOwner, type TestCtx } from './helpers';

let ctx: TestCtx;
let owner: Agent; // browser Owner (bukan tablet)
let tablet: Agent; // browser Tablet POS offline
let tablet2: Agent; // tablet kedua (bukan offline)
const staff: Record<string, { userId: string; password: string; key?: string }> = {};
const ids: Record<string, string> = {};
let seq = 0;
let billNo = 0;
const DAY = '261213';

async function login(a: Agent, username: string, password: string) {
  const r = await a.post('/api/auth/login', { username, password });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}

/** Buat event bertanda tangan seperti tablet. */
function ev(type: PosEventType, payload: Record<string, unknown>, opts: { user?: string; offline?: boolean; deviceTime?: Date; clockOffsetMs?: number; key?: string } = {}) {
  const user = staff[opts.user ?? 'dewi']!;
  const unsigned = {
    id: newId(),
    seq: ++seq,
    type,
    actorUserId: user.userId,
    deviceTime: (opts.deviceTime ?? new Date()).toISOString(),
    clockOffsetMs: opts.clockOffsetMs ?? 0,
    offline: opts.offline ?? true,
    v: 1 as const,
    payload,
  };
  return { ...unsigned, sig: signEvent(opts.key ?? user.key!, unsigned) };
}

const nextBill = () => `${DAY}-A${String(++billNo).padStart(3, '0')}`;
const TAX = { enabled: false, name: 'PBJT', basisPoints: 0, base: 'AFTER_DISCOUNT' };
const line = (menuKey: string, name: string, unitPrice: number, qty = 1) => ({ itemId: newId(), menuItemId: ids[menuKey], name, unitPrice, station: menuKey === 'nasi' ? 'FOOD' : 'DRINK', qty, note: null });

async function sync(a: Agent, events: unknown[], status?: Record<string, unknown>) {
  const r = await a.post<{ results: PosSyncResult[]; lastSeq: number; serverTime: string }>('/api/pos/sync', { events, ...(status ? { status } : {}) });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}
const count = async (q: ReturnType<typeof sql>) => Number(((await ctx.db.execute(q)) as unknown as [{ n: number }])[0].n);

beforeAll(async () => {
  ctx = await freshApp();
  owner = await setupOwner(ctx.app);
  for (const [username, name] of [
    ['dewi', 'Dewi Kasir'],
    ['raka', 'Raka Kasir'],
  ] as const) {
    const s = await createStaff(ctx.app, owner, { name, username, roleCodes: ['KASIR'] });
    staff[username] = { userId: s.userId, password: s.password };
  }
  const f = await owner.post('/api/pos/floors', { name: 'Lantai 1' });
  ids.floor = f.body.id;
  for (const code of ['01', '02', '03', '04', '05']) ids[`t${code}`] = (await owner.post('/api/pos/tables', { floorId: ids.floor, code })).body.id;
  ids.catFood = (await owner.post('/api/pos/menu/categories', { name: 'Makanan', station: 'FOOD' })).body.id;
  ids.catDrink = (await owner.post('/api/pos/menu/categories', { name: 'Minuman', station: 'DRINK' })).body.id;
  ids.nasi = (await owner.post('/api/pos/menu/items', { categoryId: ids.catFood, name: 'Nasi Goreng', price: 25_000 })).body.id;
  ids.kopi = (await owner.post('/api/pos/menu/items', { categoryId: ids.catDrink, name: 'Kopi Susu', price: 18_000 })).body.id;

  // Owner mendaftarkan tablet → otomatis menjadi Tablet POS offline (huruf A).
  tablet = new Agent(ctx.app);
  await login(tablet, 'owner', OWNER_PASSWORD);
  expect((await tablet.post('/api/devices/this', { name: 'Tablet Kasir' })).status).toBe(201);
  await tablet.post('/api/auth/logout');
  tablet2 = new Agent(ctx.app);
  await login(tablet2, 'owner', OWNER_PASSWORD);
  expect((await tablet2.post('/api/devices/this', { name: 'Tablet Bar' })).status).toBe(201);
  await tablet2.post('/api/auth/logout');
  ids.device1 = (await tablet.get('/api/quick-switch')).body.device.id;
  ids.device2 = (await tablet2.get('/api/quick-switch')).body.device.id;
});
afterAll(async () => ctx?.close());

describe('Tablet POS offline dan kunci pengguna', () => {
  it('tablet pertama menjadi Tablet POS offline (huruf A); tablet kedua tidak (huruf B)', async () => {
    expect((await tablet.get('/api/quick-switch')).body.device).toMatchObject({ name: 'Tablet Kasir', isOfflinePos: true, billPrefix: 'A' });
    expect((await tablet2.get('/api/quick-switch')).body.device).toMatchObject({ name: 'Tablet Bar', isOfflinePos: false, billPrefix: 'B' });
    const list = await owner.get('/api/devices');
    expect(list.body.map((d: { name: string; isOfflinePos: boolean }) => [d.name, d.isOfflinePos])).toEqual([
      ['Tablet Kasir', true],
      ['Tablet Bar', false],
    ]);
  });

  it('kunci offline hanya diberikan di Tablet POS offline, untuk pengguna yang login di sana', async () => {
    const dewiElsewhere = new Agent(ctx.app);
    await login(dewiElsewhere, 'dewi', staff.dewi!.password);
    expect((await dewiElsewhere.post('/api/quick-switch/key')).status).toBe(403);
    await login(tablet2, 'dewi', staff.dewi!.password);
    expect((await tablet2.post('/api/quick-switch/key')).body.error.code).toBe('NOT_OFFLINE_POS');
    await tablet2.post('/api/auth/logout');
    expect((await tablet.post('/api/quick-switch/key')).status).toBe(401);

    for (const u of ['dewi', 'raka'] as const) {
      await login(tablet, u, staff[u]!.password);
      const k = await tablet.post('/api/quick-switch/key');
      expect(k.status).toBe(200);
      expect(k.body.deviceKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
      staff[u]!.key = k.body.deviceKey;
      expect((await tablet.post('/api/quick-switch/key')).body.deviceKey).toBe(k.body.deviceKey);
    }
    expect(await count(sql`select count(*)::int as n from audit_logs where action = 'device.offline_key.issued'`)).toBe(2);
    // Kunci tidak pernah masuk ke catatan aktivitas.
    const leak = await ctx.db.execute(sql`select 1 from audit_logs where after_data::text like ${`%${staff.dewi!.key}%`}`);
    expect([...leak]).toHaveLength(0);
  });

  it('foto data hanya untuk Tablet POS offline yang sedang dipakai login; etag sama → tidak dikirim ulang', async () => {
    await login(tablet, 'dewi', staff.dewi!.password);
    const s = await tablet.get<PosSnapshot>('/api/pos/sync/snapshot');
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body.device).toMatchObject({ name: 'Tablet Kasir', billPrefix: 'A', isOfflinePos: true });
    expect(s.body.menu.items.map((i) => i.name).sort()).toEqual(['Kopi Susu', 'Nasi Goreng']);
    expect(s.body.floors[0]!.tables).toHaveLength(5);
    expect(s.body.settings.tax.enabled).toBe(false);
    expect(s.body.users.map((u) => [u.displayName, u.canWork, u.hasPin])).toEqual([
      ['Dewi Kasir', true, false],
      ['Raka Kasir', true, false],
    ]);
    expect(s.body.users[0]!.permissions).toContain('pos.order.manage');
    expect(s.body.lastSeq).toBe(0);
    const again = await tablet.get(`/api/pos/sync/snapshot?etag=${s.body.etag}`);
    expect(again.body).toMatchObject({ unchanged: true, etag: s.body.etag, lastSeq: 0 });

    expect((await owner.get('/api/pos/sync/snapshot')).body.error.code).toBe('DEVICE_REQUIRED');
    await login(tablet2, 'dewi', staff.dewi!.password);
    expect((await tablet2.get('/api/pos/sync/snapshot')).body.error.code).toBe('NOT_OFFLINE_POS');
    await tablet2.post('/api/auth/logout');
    const anon = new Agent(ctx.app).shareDeviceWith(tablet);
    expect((await anon.get('/api/pos/sync/snapshot')).status).toBe(401);
  });
});

describe('Kirim antrean dari tablet', () => {
  let open: ReturnType<typeof ev>;
  let order: ReturnType<typeof ev>;
  let payCash: ReturnType<typeof ev>;
  const sessionId = newId();
  const offlineAt = new Date(Date.now() - 20 * 60_000);

  it('aksi offline diterapkan dengan aturan yang sama; waktu & sumber OFFLINE tercatat di audit', async () => {
    open = ev('session.open', { sessionId, billNo: nextBill(), kind: 'DINE_IN', tableId: ids.t01, customerName: null, guestCount: 2, tax: TAX }, { deviceTime: offlineAt, clockOffsetMs: 30_000 });
    order = ev('order.send', { sessionId, batchId: newId(), items: [line('nasi', 'Nasi Goreng', 25_000, 2), line('kopi', 'Kopi Susu', 18_000)] }, { deviceTime: offlineAt });
    payCash = ev('payment.add', { sessionId, paymentId: newId(), method: 'CASH', amount: 68_000, cashReceived: 100_000, reference: null, expectedTotal: 68_000 }, { deviceTime: offlineAt });
    // Tablet tidak perlu sesi login untuk mengirim: cukup cookie perangkat + tanda tangan pengguna.
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    const r = await sync(device, [open, order, payCash], { pending: 0, appVersion: 'uji' });
    expect(r.results.map((x) => x.status)).toEqual(['APPLIED', 'APPLIED', 'APPLIED']);
    expect(r.lastSeq).toBe(payCash.seq);

    const detail = await owner.get<SessionDetail>(`/api/pos/sessions/${sessionId}`);
    expect(detail.body).toMatchObject({ billNo: `${DAY}-A001`, status: 'PAID' });
    expect(detail.body.totals.total).toBe(68_000);
    expect(detail.body.payments[0]).toMatchObject({ method: 'CASH', change: 32_000, status: 'VERIFIED' });

    const audits = (await ctx.db.execute(sql`
      select action, source, sync_status, event_id, device_time, actor_user_id, device_id from audit_logs
      where event_id is not null order by server_time`)) as unknown as { action: string; source: string; sync_status: string; event_id: string; device_time: Date; actor_user_id: string; device_id: string }[];
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(['pos.session.opened', 'pos.order.sent', 'pos.payment.recorded']));
    for (const a of audits) {
      expect(a).toMatchObject({ source: 'OFFLINE', sync_status: 'SYNCED', actor_user_id: staff.dewi!.userId, device_id: ids.device1 });
      expect(new Date(a.device_time).getTime()).toBe(offlineAt.getTime());
    }
    // Waktu transaksi = jam tablet + koreksi selisih jam server.
    const [s] = (await ctx.db.execute(sql`select opened_at from table_sessions where id = ${sessionId}`)) as unknown as [{ opened_at: Date }];
    expect(new Date(s.opened_at).getTime()).toBe(offlineAt.getTime() + 30_000);
  });

  it('kirim ulang (koneksi putus saat upload) tidak menggandakan; jawaban sama', async () => {
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    const before = await count(sql`select count(*)::int as n from payments`);
    const items = await count(sql`select count(*)::int as n from order_items`);
    const r = await sync(device, [open, order, payCash]);
    expect(r.results.map((x) => [x.id, x.status])).toEqual([
      [open.id, 'APPLIED'],
      [order.id, 'APPLIED'],
      [payCash.id, 'APPLIED'],
    ]);
    expect(await count(sql`select count(*)::int as n from payments`)).toBe(before);
    expect(await count(sql`select count(*)::int as n from order_items`)).toBe(items);
    expect(await count(sql`select count(*)::int as n from pos_sync_events`)).toBe(3);
  });

  it('sinkron parsial: batch terpotong lalu dikirim ulang bersama sisanya → semua tepat sekali', async () => {
    const sid = newId();
    const e1 = ev('session.open', { sessionId: sid, billNo: nextBill(), kind: 'TAKEAWAY', tableId: null, customerName: 'Budi', guestCount: null, tax: TAX });
    const e2 = ev('order.send', { sessionId: sid, batchId: newId(), items: [line('kopi', 'Kopi Susu', 18_000, 3)] });
    const e3 = ev('session.update', { sessionId: sid, customerName: 'Budi S', guestCount: null });
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    expect((await sync(device, [e1])).results[0]!.status).toBe('APPLIED');
    // Urutan kiriman acak tetap diproses menurut nomor urut.
    const r = await sync(device, [e3, e2, e1]);
    expect(r.results.map((x) => [x.seq, x.status])).toEqual([
      [e1.seq, 'APPLIED'],
      [e2.seq, 'APPLIED'],
      [e3.seq, 'APPLIED'],
    ]);
    const d = await owner.get<SessionDetail>(`/api/pos/sessions/${sid}`);
    expect(d.body).toMatchObject({ customerName: 'Budi S', status: 'OPEN' });
    expect(d.body.items).toHaveLength(1);
    ids.takeaway = sid;
  });

  it('teks berisi karakter NUL: tablet membuangnya sebelum ditandatangani; kiriman lama ditolak jelas, antrean tidak macet', async () => {
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    // Tablet versi sekarang: parsePosEvent membuang NUL sebelum event ditandatangani.
    const sid = newId();
    const typed = { sessionId: sid, billNo: nextBill(), kind: 'TAKEAWAY', tableId: null, customerName: 'Ra\u0000ni', guestCount: null, tax: TAX };
    const parsed = parsePosEvent('session.open', typed);
    expect(parsed.ok).toBe(true);
    const clean = ev('session.open', (parsed as { event: { payload: Record<string, unknown> } }).event.payload);
    expect((await sync(device, [clean])).results[0]).toMatchObject({ status: 'APPLIED' });
    expect((await owner.get<SessionDetail>(`/api/pos/sessions/${sid}`)).body.customerName).toBe('Rani');
    // Kiriman lama yang masih membawa NUL: ditolak sebagai event rusak (bukan error server berulang).
    const old = ev('session.open', { ...typed, sessionId: newId(), billNo: nextBill() });
    const r = await sync(device, [old]);
    expect(r.results[0]).toMatchObject({ status: 'REJECTED', code: 'BAD_SIGNATURE' });
    // Owner melihatnya di Sinkron Tablet dan bisa membuangnya.
    expect((await owner.post(`/api/pos/sync/issues/${old.id}/discard`, { reason: 'Uji teks NUL' })).status).toBe(200);
  });

  it('tanda tangan salah ditolak dan event berikutnya di tagihan itu tertahan', async () => {
    const sid = newId();
    const forged = ev('session.open', { sessionId: sid, billNo: nextBill(), kind: 'DINE_IN', tableId: ids.t05, customerName: null, guestCount: 1, tax: TAX }, { user: 'dewi', key: staff.raka!.key });
    const next = ev('order.send', { sessionId: sid, batchId: newId(), items: [line('kopi', 'Kopi Susu', 18_000)] });
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    const r = await sync(device, [forged, next]);
    expect(r.results.map((x) => [x.status, x.code])).toEqual([
      ['REJECTED', 'BAD_SIGNATURE'],
      ['HELD', 'HELD'],
    ]);
    const [row] = (await ctx.db.execute(sql`select actor_user_id from pos_sync_events where id = ${forged.id}`)) as unknown as [{ actor_user_id: string | null }];
    expect(row.actor_user_id).toBeNull();
    expect((await owner.get(`/api/pos/sessions/${sid}`)).status).toBe(404);
    // Event tidak sah tidak bisa diterapkan; hanya dibuang (bersama yang tertahan).
    expect((await owner.post(`/api/pos/sync/issues/${forged.id}/retry`, {})).body.error.code).toBe('NOT_RETRYABLE');
    const d = await owner.post(`/api/pos/sync/issues/${forged.id}/discard`, { reason: 'Uji tanda tangan', includeHeld: true });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body.alsoDiscarded).toBe(1);
    const st = (await ctx.db.execute(sql`select status from pos_sync_events where id in (${forged.id}, ${next.id})`)) as unknown as { status: string }[];
    expect(st.map((x) => x.status)).toEqual(['DISCARDED', 'DISCARDED']);
    // Event sinkron tidak bisa dihapus dan yang sudah selesai tidak bisa diubah.
    await expect(ctx.db.execute(sql`delete from pos_sync_events where id = ${forged.id}`)).rejects.toThrow();
    await expect(ctx.db.execute(sql`update pos_sync_events set status = 'CONFLICT' where id = ${forged.id}`)).rejects.toThrow();
    await expect(ctx.db.execute(sql`update pos_sync_events set payload = '{}' where id = ${open.id}`)).rejects.toThrow();
  });

  it('event rusak ditolak tanpa menggagalkan event lain dalam satu kiriman', async () => {
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    const broken = { id: newId(), seq: ++seq, type: 'order.send', payload: {} };
    const bad = ev('session.update', { sessionId: ids.takeaway, customerName: 'x'.repeat(100), guestCount: null });
    const ok = ev('item.check', { sessionId: ids.takeaway, itemId: (await owner.get<SessionDetail>(`/api/pos/sessions/${ids.takeaway}`)).body.items[0]!.id, checked: true });
    const r = await sync(device, [broken, bad, ok]);
    expect(r.results.map((x) => [x.status, x.code])).toEqual([
      ['REJECTED', 'INVALID_EVENT'],
      ['REJECTED', 'VALIDATION_ERROR'],
      ['HELD', 'HELD'],
    ]);
    // Bersihkan: buang yang rusak; item.check lalu diproses otomatis.
    await owner.post(`/api/pos/sync/issues/${broken.id}/discard`, { reason: 'Uji event rusak' });
    const d = await owner.post(`/api/pos/sync/issues/${bad.id}/discard`, { reason: 'Uji nama terlalu panjang' });
    expect(d.body.followers.map((f: PosSyncResult) => [f.id, f.status])).toEqual([[ok.id, 'APPLIED']]);
  });
});

describe('Konflik tidak menimpa data server', () => {
  it('total berubah di server → konflik; event berikutnya tertahan; Owner menerapkan paksa', async () => {
    const sid = newId();
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    const o = ev('session.open', { sessionId: sid, billNo: nextBill(), kind: 'DINE_IN', tableId: ids.t02, customerName: null, guestCount: 2, tax: TAX });
    const b = ev('order.send', { sessionId: sid, batchId: newId(), items: [line('nasi', 'Nasi Goreng', 25_000)] });
    expect((await sync(device, [o, b])).results.map((x) => x.status)).toEqual(['APPLIED', 'APPLIED']);
    // Sementara itu Owner menambah pesanan dari perangkat lain (online).
    const add = await owner.post(`/api/pos/sessions/${sid}/batches`, { id: newId(), items: [{ menuItemId: ids.kopi, qty: 1 }] });
    expect(add.status).toBe(201);
    const itemId = add.body.items.find((i: { name: string }) => i.name === 'Kopi Susu').id;
    const p = ev('payment.add', { sessionId: sid, paymentId: newId(), method: 'CASH', amount: 25_000, cashReceived: 25_000, reference: null, expectedTotal: 25_000 });
    const c = ev('item.check', { sessionId: sid, itemId, checked: true });
    const r = await sync(device, [p, c]);
    expect(r.results.map((x) => [x.status, x.code])).toEqual([
      ['CONFLICT', 'TOTAL_CHANGED'],
      ['HELD', 'HELD'],
    ]);
    expect(r.results[0]!.message).toMatch(/Rp25\.000.*Rp43\.000/);
    // Data server tidak berubah oleh event yang konflik.
    expect((await owner.get<SessionDetail>(`/api/pos/sessions/${sid}`)).body.payments).toHaveLength(0);

    // Kasir tidak bisa melihat/menyelesaikan; Owner bisa.
    await login(tablet, 'dewi', staff.dewi!.password);
    expect((await tablet.get('/api/pos/sync/issues')).status).toBe(403);
    const list = await owner.get<SyncIssueRow[]>('/api/pos/sync/issues');
    const issue = list.body.find((i) => i.id === p.id)!;
    expect(issue).toMatchObject({ status: 'CONFLICT', code: 'TOTAL_CHANGED', heldCount: 1, actorName: 'Dewi Kasir', deviceName: 'Tablet Kasir', typeLabel: 'Catat pembayaran', billNo: `${DAY}-A00${billNo}` });
    expect(issue.summary).toMatch(/Bayar Tunai Rp25\.000/);

    // Coba lagi tanpa paksa → tetap konflik. Paksa → diterapkan dengan catatan; yang tertahan ikut diproses.
    const again = await owner.post(`/api/pos/sync/issues/${p.id}/retry`, {});
    expect(again.body.result).toMatchObject({ status: 'CONFLICT', code: 'TOTAL_CHANGED' });
    const forced = await owner.post(`/api/pos/sync/issues/${p.id}/retry`, { force: true, note: 'Tamu bayar nasi dulu' });
    expect(forced.status, JSON.stringify(forced.body)).toBe(200);
    expect(forced.body.result).toMatchObject({ status: 'APPLIED' });
    expect(forced.body.result.warnings.join(' ')).toMatch(/Pembayaran tetap dicatat/);
    expect(forced.body.followers.map((f: PosSyncResult) => [f.id, f.status])).toEqual([[c.id, 'APPLIED']]);
    const d = (await owner.get<SessionDetail>(`/api/pos/sessions/${sid}`)).body;
    expect(d.payments).toHaveLength(1);
    expect(d.status).toBe('OPEN'); // masih kurang Rp18.000
    const [aud] = (await ctx.db.execute(sql`select sync_status, source, actor_user_id from audit_logs where event_id = ${p.id}`)) as unknown as [{ sync_status: string; source: string; actor_user_id: string }];
    expect(aud).toMatchObject({ sync_status: 'RESOLVED', source: 'OFFLINE', actor_user_id: staff.dewi!.userId });
    expect(await count(sql`select count(*)::int as n from audit_logs where action = 'pos.sync.forced'`)).toBe(1);
    const resolved = await owner.get<SyncIssueRow[]>('/api/pos/sync/issues?state=resolved');
    expect(resolved.body.find((i) => i.id === p.id)).toMatchObject({ status: 'APPLIED', resolution: 'FORCED', resolvedByName: 'Pemilik Cafe', resolutionNote: 'Tamu bayar nasi dulu' });
    // Sudah selesai → tidak bisa diselesaikan lagi.
    expect((await owner.post(`/api/pos/sync/issues/${p.id}/discard`, { reason: 'lagi' })).body.error.code).toBe('ALREADY_RESOLVED');
    ids.t02Session = sid;
  });

  it('meja sudah terisi → konflik yang tidak bisa dipaksa; dibuang → event berikutnya diproses lagi', async () => {
    const sid = newId();
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    const o = ev('session.open', { sessionId: sid, billNo: nextBill(), kind: 'DINE_IN', tableId: ids.t02, customerName: null, guestCount: 1, tax: TAX });
    const b = ev('order.send', { sessionId: sid, batchId: newId(), items: [line('kopi', 'Kopi Susu', 18_000)] });
    const r = await sync(device, [o, b]);
    expect(r.results.map((x) => [x.status, x.code])).toEqual([
      ['CONFLICT', 'TABLE_OCCUPIED'],
      ['HELD', 'HELD'],
    ]);
    expect((await owner.post(`/api/pos/sync/issues/${o.id}/retry`, { force: true })).body.error.code).toBe('NOT_FORCEABLE');
    const d = await owner.post(`/api/pos/sync/issues/${o.id}/discard`, { reason: 'Meja sudah dipakai tamu lain' });
    expect(d.body.followers).toEqual([expect.objectContaining({ id: b.id, status: 'CONFLICT', code: 'NOT_FOUND' })]);
    await owner.post(`/api/pos/sync/issues/${b.id}/discard`, { reason: 'Tagihannya dibuang' });
  });

  it('harga offline: harga lama yang pernah berlaku diterima dengan catatan; harga yang tidak pernah ada → konflik', async () => {
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    expect((await owner.patch(`/api/pos/menu/items/${ids.kopi}`, { price: 20_000 })).status).toBe(200);
    const sid = newId();
    const o = ev('session.open', { sessionId: sid, billNo: nextBill(), kind: 'DINE_IN', tableId: ids.t03, customerName: null, guestCount: 1, tax: TAX });
    const old = ev('order.send', { sessionId: sid, batchId: newId(), items: [line('kopi', 'Kopi Susu', 18_000)] });
    const r1 = await sync(device, [o, old]);
    expect(r1.results.map((x) => x.status)).toEqual(['APPLIED', 'APPLIED']);
    expect(r1.results[1]!.warnings.join(' ')).toMatch(/Rp18\.000.*Rp20\.000/);
    // Owner melihatnya di "Diterima dengan catatan" (bukan masalah terbuka).
    const notes = await owner.get<SyncIssueRow[]>('/api/pos/sync/issues?state=notes');
    expect(notes.body.find((n) => n.id === old.id)).toMatchObject({ status: 'APPLIED', resolvedAt: null });
    expect((await owner.get<SyncIssueRow[]>('/api/pos/sync/issues')).body.some((n) => n.id === old.id)).toBe(false);
    const wrong = ev('order.send', { sessionId: sid, batchId: newId(), items: [line('kopi', 'Kopi Susu', 1_000)] });
    const r2 = await sync(device, [wrong]);
    expect(r2.results[0]).toMatchObject({ status: 'CONFLICT', code: 'PRICE_INVALID' });
    expect((await owner.get<SessionDetail>(`/api/pos/sessions/${sid}`)).body.totals.total).toBe(18_000);
    await owner.post(`/api/pos/sync/issues/${wrong.id}/discard`, { reason: 'Harga salah ketik' });
    ids.t03Session = sid;
  });

  it('QRIS tidak pernah dicatat/diverifikasi dari tablet offline; online → menunggu verifikasi (tidak otomatis lunas)', async () => {
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    const qOff = ev('payment.add', { sessionId: ids.t03Session, paymentId: newId(), method: 'QRIS', amount: 18_000, cashReceived: null, reference: null, expectedTotal: 18_000 }, { offline: true });
    expect((await sync(device, [qOff])).results[0]).toMatchObject({ status: 'CONFLICT', code: 'QRIS_OFFLINE' });
    await owner.post(`/api/pos/sync/issues/${qOff.id}/discard`, { reason: 'Uji QRIS offline' });
    const paymentId = newId();
    const qOn = ev('payment.add', { sessionId: ids.t03Session, paymentId, method: 'QRIS', amount: 18_000, cashReceived: null, reference: null, expectedTotal: 18_000 }, { offline: false });
    expect((await sync(device, [qOn])).results[0]!.status).toBe('APPLIED');
    let d = (await owner.get<SessionDetail>(`/api/pos/sessions/${ids.t03Session}`)).body;
    expect(d.status).toBe('OPEN');
    expect(d.payments[0]!.status).toBe('PENDING_VERIFICATION');
    const vOff = ev('payment.verify', { sessionId: ids.t03Session, paymentId, reference: null }, { offline: true });
    expect((await sync(device, [vOff])).results[0]).toMatchObject({ status: 'CONFLICT', code: 'QRIS_OFFLINE' });
    await owner.post(`/api/pos/sync/issues/${vOff.id}/discard`, { reason: 'Uji verifikasi offline' });
    const vOn = ev('payment.verify', { sessionId: ids.t03Session, paymentId, reference: 'RRN-1' }, { offline: false });
    expect((await sync(device, [vOn])).results[0]!.status).toBe('APPLIED');
    d = (await owner.get<SessionDetail>(`/api/pos/sessions/${ids.t03Session}`)).body;
    expect(d.status).toBe('PAID');
  });

  it('akun dinonaktifkan sebelum sinkron → konflik; Owner bisa menerapkan atas nama orangnya', async () => {
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    expect((await owner.post(`/api/users/${staff.raka!.userId}/disable`, { reason: 'Uji nonaktif' })).status).toBe(200);
    const sid = newId();
    const o = ev('session.open', { sessionId: sid, billNo: nextBill(), kind: 'TAKEAWAY', tableId: null, customerName: 'Sinta', guestCount: null, tax: TAX }, { user: 'raka' });
    const r = await sync(device, [o]);
    expect(r.results[0]).toMatchObject({ status: 'CONFLICT', code: 'USER_NOT_ALLOWED' });
    const f = await owner.post(`/api/pos/sync/issues/${o.id}/retry`, { force: true, note: 'Raka sempat jaga sebelum dinonaktifkan' });
    expect(f.body.result.status).toBe('APPLIED');
    const [row] = (await ctx.db.execute(sql`select opened_by from table_sessions where id = ${sid}`)) as unknown as [{ opened_by: string }];
    expect(row.opened_by).toBe(staff.raka!.userId);
    await owner.post(`/api/users/${staff.raka!.userId}/enable`);
  });

  it('jam tablet di masa depan dicatat memakai jam server, dengan catatan', async () => {
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    const sid = newId();
    const o = ev('session.open', { sessionId: sid, billNo: nextBill(), kind: 'DINE_IN', tableId: ids.t04, customerName: null, guestCount: 1, tax: TAX }, { deviceTime: new Date(Date.now() + 3 * 3_600_000) });
    const r = await sync(device, [o]);
    expect(r.results[0]!.status).toBe('APPLIED');
    expect(r.results[0]!.warnings.join(' ')).toMatch(/masa depan/);
    const [row] = (await ctx.db.execute(sql`select opened_at from table_sessions where id = ${sid}`)) as unknown as [{ opened_at: Date }];
    expect(new Date(row.opened_at).getTime()).toBeLessThanOrEqual(Date.now());
  });
});

describe('Status tablet, peran offline, dan lanjut sesi', () => {
  it('foto data memuat nomor urut terakhir, nomor tagihan terpakai (termasuk yang konflik), dan masalah terbuka', async () => {
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    const sid = newId();
    const o = ev('session.open', { sessionId: sid, billNo: nextBill(), kind: 'DINE_IN', tableId: ids.t04, customerName: null, guestCount: 1, tax: TAX });
    expect((await sync(device, [o], { pending: 3, appVersion: 'uji-2', lastError: null })).results[0]!.code).toBe('TABLE_OCCUPIED');
    await login(tablet, 'dewi', staff.dewi!.password);
    const s = (await tablet.get<PosSnapshot>('/api/pos/sync/snapshot')).body;
    expect(s.lastSeq).toBe(seq);
    expect(s.billCounters[DAY]).toBe(billNo);
    expect(s.issues.map((i) => i.id)).toEqual([o.id]);
    expect(s.sessions.map((x) => x.id)).toEqual(expect.arrayContaining([ids.t02Session, ids.takeaway]));
    const dash = await owner.get('/api/pos/dashboard');
    expect(dash.body.tablets[0]).toMatchObject({ name: 'Tablet Kasir', isOfflinePos: true, pendingCount: 3, openIssues: 1 });
    const devs = await owner.get('/api/devices');
    expect(devs.body[0]).toMatchObject({ appVersion: 'uji-2', openIssues: 1, pendingCount: 3 });
    expect(devs.body[0].lastSyncAt).toBeTruthy();
    await owner.post(`/api/pos/sync/issues/${o.id}/discard`, { reason: 'Meja 04 sudah terisi' });
  });

  it('lanjut sesi setelah masuk PIN offline: wajib tanda tangan kunci pengguna; Owner tidak bisa', async () => {
    const t = new Agent(ctx.app).shareDeviceWith(tablet);
    const ch = (await t.post('/api/quick-switch/challenge')).body.challenge as string;
    const sigOf = (key: string, userId: string, c: string) => createHmac('sha256', Buffer.from(key, 'base64url')).update(resumeChallengeString(ids.device1!, userId, c)).digest('base64url');
    expect((await t.post('/api/quick-switch/resume', { userId: staff.dewi!.userId, challenge: ch, sig: sigOf(staff.raka!.key!, staff.dewi!.userId, ch) })).status).toBe(401);
    expect((await t.post('/api/quick-switch/resume', { userId: staff.dewi!.userId, challenge: `${ch}x`, sig: sigOf(staff.dewi!.key!, staff.dewi!.userId, ch) })).status).toBe(401);
    const ok = await t.post('/api/quick-switch/resume', { userId: staff.dewi!.userId, challenge: ch, sig: sigOf(staff.dewi!.key!, staff.dewi!.userId, ch) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await t.get('/api/auth/me')).body.user.username).toBe('dewi');
    expect(await count(sql`select count(*)::int as n from audit_logs where action = 'auth.offline.resume'`)).toBe(1);
    // Browser lain (bukan tablet) tidak bisa.
    expect((await owner.post('/api/quick-switch/challenge')).status).toBe(403);
  });

  it('Owner memindah peran offline; tablet lama tetap bisa mengirim sisa antrean, tapi tidak bisa ambil foto data', async () => {
    expect((await owner.post(`/api/devices/${ids.device2}/offline-pos`)).status).toBe(200);
    expect((await tablet2.get('/api/quick-switch')).body.device.isOfflinePos).toBe(true);
    expect((await tablet.get('/api/quick-switch')).body.device.isOfflinePos).toBe(false);
    const device = new Agent(ctx.app).shareDeviceWith(tablet);
    const late = ev('session.update', { sessionId: ids.takeaway, customerName: 'Budi Santoso', guestCount: null });
    expect((await sync(device, [late])).results[0]!.status).toBe('APPLIED');
    await login(tablet, 'dewi', staff.dewi!.password);
    expect((await tablet.get('/api/pos/sync/snapshot')).body.error.code).toBe('NOT_OFFLINE_POS');
    expect((await tablet.post('/api/quick-switch/key')).status).toBe(403);
    expect((await owner.post(`/api/devices/${ids.device1}/offline-pos`)).status).toBe(200);
    expect(await count(sql`select count(*)::int as n from devices where is_offline_pos`)).toBe(1);
  });

  it('perangkat dicabut tidak bisa mengirim; event tidak dikenal tanpa cookie perangkat ditolak', async () => {
    const outsider = new Agent(ctx.app);
    expect((await outsider.post('/api/pos/sync', { events: [] })).body.error.code).toBe('DEVICE_REQUIRED');
    expect((await owner.post(`/api/devices/${ids.device2}/revoke`)).status).toBe(200);
    const d2 = new Agent(ctx.app).shareDeviceWith(tablet2);
    expect((await d2.post('/api/pos/sync', { events: [] })).status).toBe(403);
    expect((await owner.post('/api/pos/sync', { events: [] })).status).toBe(403);
    expect((await new Agent(ctx.app).shareDeviceWith(tablet).post('/api/pos/sync', { events: new Array(51).fill({}) })).status).toBe(400);
  });
});

describe('Cek data (Fase 7) setelah semua skenario di atas', () => {
  it('semua rekonsiliasi cocok (tidak ada yang "tidak cocok")', async () => {
    expect(await dataCheckErrors(ctx.db)).toEqual([]);
  });
});
