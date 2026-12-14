/**
 * Acceptance test Fase 5 — booking, DP, karaoke, aset (Blueprint §5, §6, §16).
 * Semua nominal & tarif di sini hanya contoh pengujian, bukan harga cafe.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { localParts, type AssetsResponse, type BookingListResponse, type BookingRow, type CashBookResponse, type FinanceReportResponse, type KaraokeResponse, type KaraokeRow, type SessionDetail } from '@pos/shared';
import { newId } from '../src/lib/ids';
import { Agent, createStaff, dataCheckErrors, freshApp, setupOwner, type TestCtx } from './helpers';

const TZ = 'Asia/Jakarta';
const TINY_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]).toString('base64');

let ctx: TestCtx;
let owner: Agent;
let kasir: Agent; // KASIR: booking.manage, karaoke.operate, POS
let karyawan: Agent; // KARYAWAN: lapor kerusakan
const ids: Record<string, string> = {};

const MIN = 60_000;
const day = (offset: number) => localParts(new Date(Date.now() + offset * 24 * 60 * MIN), TZ).date;
/** Tanggal & jam lokal untuk "sekarang + menit". */
const at = (minutes: number) => localParts(new Date(Date.now() + minutes * MIN), TZ);

async function create(a: Agent, body: Record<string, unknown>) {
  return a.post<BookingRow & { error: { code: string; message: string } }>('/api/bookings', { clientId: newId(), customerName: 'Pelanggan Uji', channel: 'WA_OWNER', ...body });
}
async function deposit(a: Agent, bookingId: string, method: 'TRANSFER_OWNER' | 'QRIS' | 'CASH', amount: number) {
  const r = await a.post<BookingRow>(`/api/bookings/${bookingId}/deposits`, { clientId: newId(), method, amount });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.deposits.at(-1)!;
}
async function verify(a: Agent, depositId: string) {
  return a.post<{ booking: BookingRow; warning: string | null }>(`/api/bookings/deposits/${depositId}/verify`, {});
}
/** Booking yang mulai `startIn` menit dari sekarang, durasi `minutes`. */
function nowSlot(startIn: number, minutes = 120) {
  const s = at(startIn);
  const e = at(startIn + minutes);
  return { date: s.date, startTime: s.time, endTime: e.time };
}
async function confirmedNow(table: string, startIn: number, method: 'QRIS' | 'CASH', amount: number, est = 100_000) {
  const b = await create(kasir, { kind: 'TABLE', tableId: ids[table], ...nowSlot(startIn), estimatedBill: est });
  expect(b.status, JSON.stringify(b.body)).toBe(201);
  const d = await deposit(kasir, b.body.id, method, amount);
  const v = await verify(owner, d.id);
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  expect(v.body.booking.status).toBe('CONFIRMED');
  return v.body.booking;
}
async function order(a: Agent, sessionId: string, items: { menuItemId: string | undefined; qty: number }[]) {
  const r = await a.post<SessionDetail>(`/api/pos/sessions/${sessionId}/batches`, { id: newId(), items });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
async function expectDbReject(p: Promise<unknown>, re: RegExp) {
  const err = await p.then(
    () => null,
    (e: { message: string; cause?: { message: string } }) => e,
  );
  expect(err, 'query seharusnya ditolak').not.toBeNull();
  expect(err!.cause?.message ?? err!.message).toMatch(re);
}
const locks = async (bookingId: string) =>
  (await ctx.db.execute<{ n: number }>(sql`select count(*)::int as n from booking_locks where booking_id = ${bookingId} and active`))[0]!.n;
const report = async () => {
  const r = await owner.get<FinanceReportResponse>('/api/finance/report');
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(r.body.notes.postingProblems).toBe(0);
  return r.body;
};
const balance = (r: FinanceReportResponse, code: string) => Number(r.balances.find((b) => b.code === code)?.balance ?? 0);
const cashBook = async () => (await owner.get<CashBookResponse>('/api/cash/current')).body;

beforeAll(async () => {
  ctx = await freshApp();
  owner = await setupOwner(ctx.app);
  kasir = (await createStaff(ctx.app, owner, { name: 'Dewi Kasir', username: 'dewi', roleCodes: ['KASIR'] })).agent;
  karyawan = (await createStaff(ctx.app, owner, { name: 'Sari Karyawan', username: 'sari', roleCodes: ['KARYAWAN'] })).agent;
  ids.floor1 = (await owner.post('/api/pos/floors', { name: 'Lantai 1' })).body.id;
  ids.floor2 = (await owner.post('/api/pos/floors', { name: 'Lantai 2' })).body.id;
  for (const [key, floor, code] of [['t01', 'floor1', '01'], ['t02', 'floor1', '02'], ['t03', 'floor1', '03'], ['t21', 'floor2', '21'], ['t22', 'floor2', '22']] as const) {
    ids[key] = (await owner.post('/api/pos/tables', { floorId: ids[floor], code })).body.id;
  }
  const drink = await owner.post('/api/pos/menu/categories', { name: 'Minuman', station: 'DRINK' });
  ids.teh = (await owner.post('/api/pos/menu/items', { categoryId: drink.body.id, name: 'Es Teh', price: 8_000 })).body.id;
  const food = await owner.post('/api/pos/menu/categories', { name: 'Makanan', station: 'FOOD' });
  ids.nasi = (await owner.post('/api/pos/menu/items', { categoryId: food.body.id, name: 'Nasi Goreng', price: 20_000 })).body.id;
  expect((await owner.post('/api/cash/start', { openingBalance: 100_000 })).status).toBe(201);
});
afterAll(async () => ctx?.close());

describe('Pengaturan booking & karaoke', () => {
  it('bawaan sesuai blueprint; tarif ekstensi kosong (TBD 3); hanya Owner yang mengubah', async () => {
    const s = await kasir.get('/api/bookings/settings');
    expect(s.body).toEqual({
      prepBufferMinutes: 30,
      minLeadDays: 1,
      depositPercent: 50,
      karaokeMinOrder: 200_000,
      karaokeFreeMinutes: 60,
      karaokeWarningMinutes: 10,
      karaokeExtensionRatePerHour: null,
    });
    expect((await kasir.put('/api/bookings/settings', { ...s.body, depositPercent: 10 })).status).toBe(403);
  });
});

describe('Booking meja: Draft → DP → Confirmed (§5.3, §16)', () => {
  it('Draft dibuat; slot belum dikunci', async () => {
    const r = await create(kasir, { kind: 'TABLE', tableId: ids.t01, date: day(1), startTime: '19:00', endTime: '21:00', estimatedBill: 300_000, customerPhone: '0812-3456' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ status: 'DRAFT', locked: false, suggestedDeposit: 150_000, place: 'Meja 01 · Lantai 1', prepBufferMinutes: 30 });
    expect(r.body.code).toMatch(/^BK-\d{6}-01$/);
    ids.A = r.body.id;
    expect(await locks(ids.A)).toBe(0);
    // Draft lain di slot yang sama tetap boleh (slot belum dikunci).
    const b = await create(kasir, { kind: 'TABLE', tableId: ids.t01, date: day(1), startTime: '19:00', endTime: '21:00', customerName: 'Pelanggan B' });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    ids.B = b.body.id;
  });

  it('kirim ulang (clientId sama) tidak membuat booking ganda', async () => {
    const clientId = newId();
    const body = { clientId, customerName: 'Ulang', channel: 'TELEPON', kind: 'TABLE', tableId: ids.t03, date: day(3), startTime: '10:00', endTime: '11:00' };
    const r1 = await kasir.post<BookingRow>('/api/bookings', body);
    const r2 = await kasir.post<BookingRow>('/api/bookings', body);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(200);
    expect(r2.body.id).toBe(r1.body.id);
    ids.draftNoDp = r1.body.id;
  });

  it('DP transfer dicatat kasir; hanya Owner/wewenang yang memverifikasi → Confirmed & slot dikunci', async () => {
    const d = await deposit(kasir, ids.A!, 'TRANSFER_OWNER', 150_000);
    expect(d).toMatchObject({ status: 'UNVERIFIED', canVerify: false });
    expect(d.no).toMatch(/^DP-\d{6}-01$/);
    expect((await verify(kasir, d.id)).status).toBe(403);
    const v = await verify(owner, d.id);
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(v.body.warning).toBeNull();
    expect(v.body.booking).toMatchObject({ status: 'CONFIRMED', locked: true });
    expect(v.body.booking.deposit).toMatchObject({ verified: 150_000, available: 150_000 });
    expect(v.body.booking.events.map((e) => e.kind)).toEqual(['CREATED', 'DEPOSIT_RECORDED', 'DEPOSIT_VERIFIED', 'CONFIRMED']);
    expect(await locks(ids.A!)).toBe(1);
  });

  it('booking lain di slot yang sudah Confirmed: DP terverifikasi tetapi tetap Draft', async () => {
    const d = await deposit(kasir, ids.B!, 'QRIS', 50_000);
    const v = await verify(owner, d.id);
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(v.body.booking.status).toBe('DRAFT');
    expect(v.body.booking.deposit.verified).toBe(50_000);
    expect(v.body.warning).toMatch(/belum bisa Confirmed/);
    expect(v.body.booking.events.at(-1)!.kind).toBe('CONFIRM_BLOCKED');
    // Booking baru di slot yang sudah Confirmed langsung ditolak.
    const c = await create(kasir, { kind: 'TABLE', tableId: ids.t01, date: day(1), startTime: '20:00', endTime: '22:00' });
    expect(c.status).toBe(409);
    expect(c.body.error.code).toBe('SLOT_TAKEN');
  });

  it('buffer persiapan 30 menit ikut dikunci (§16)', async () => {
    // Mulai tepat saat booking A selesai: buffer 20:30–21:00 bentrok.
    const r1 = await create(kasir, { kind: 'TABLE', tableId: ids.t01, date: day(1), startTime: '21:00', endTime: '22:00' });
    expect(r1.status).toBe(409);
    expect(r1.body.error.message).toMatch(/persiapan/);
    // Mulai 21:30 → buffer 21:00–21:30, tidak bentrok.
    const r2 = await create(kasir, { kind: 'TABLE', tableId: ids.t01, date: day(1), startTime: '21:30', endTime: '23:00' });
    expect(r2.status, JSON.stringify(r2.body)).toBe(201);
    // Selesai 18:30 = awal buffer booking A → tidak bentrok; selesai 18:31 → bentrok.
    expect((await create(kasir, { kind: 'TABLE', tableId: ids.t01, date: day(1), startTime: '17:00', endTime: '18:30' })).status).toBe(201);
    expect((await create(kasir, { kind: 'TABLE', tableId: ids.t01, date: day(1), startTime: '17:00', endTime: '18:31' })).status).toBe(409);
  });

  it('pindah jadwal lalu Konfirmasi manual', async () => {
    const r = await kasir.post<BookingRow>(`/api/bookings/${ids.B}/reschedule`, { kind: 'TABLE', tableId: ids.t02, date: day(1), startTime: '19:00', endTime: '21:00', reason: 'Meja 01 sudah dipesan' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: 'DRAFT', place: 'Meja 02 · Lantai 1' });
    const c = await kasir.post<BookingRow>(`/api/bookings/${ids.B}/confirm`);
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body).toMatchObject({ status: 'CONFIRMED', locked: true });
    // Booking tanpa DP tidak bisa dikonfirmasi.
    const n = await kasir.post(`/api/bookings/${ids.draftNoDp}/confirm`);
    expect(n.status).toBe(409);
    expect(n.body.error.code).toBe('NO_VERIFIED_DEPOSIT');
  });
});

describe('Satu lantai penuh / karaoke (§5.3, §16)', () => {
  it('minimal H-n (bawaan H-1); hanya Owner yang bisa mengizinkan pengecualian', async () => {
    // Dibuat H-2 sementara supaya tes tidak bergantung jam berjalan.
    const s = (await owner.get('/api/bookings/settings')).body;
    expect((await owner.put('/api/bookings/settings', { ...s, minLeadDays: 2 })).status).toBe(200);
    const soon = { kind: 'FULL_FLOOR', floorId: ids.floor2, karaoke: true, date: day(1), startTime: '10:00', endTime: '11:00' };
    const r = await create(kasir, soon);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('LEAD_TIME');
    expect((await create(kasir, { ...soon, allowShortNotice: true })).status).toBe(403);
    const o = await create(owner, { ...soon, allowShortNotice: true });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    expect(o.body.events[0]!.note).toMatch(/Pengecualian/);
    expect((await owner.post(`/api/bookings/${o.body.id}/cancel`, { reason: 'Hanya uji' })).status).toBe(200);
    expect((await owner.put('/api/bookings/settings', s)).status).toBe(200);
  });

  it('DP tunai masuk buku kas laci sebagai DP (bukan penjualan); lantai 2 dikunci seluruhnya', async () => {
    const before = await cashBook();
    const r = await create(kasir, { kind: 'FULL_FLOOR', floorId: ids.floor2, karaoke: true, date: day(2), startTime: '19:00', endTime: '23:00', estimatedBill: 400_000 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.place).toBe('Lantai 2 (semua meja)');
    ids.F = r.body.id;
    const d = await deposit(kasir, ids.F, 'CASH', 200_000);
    const after = await cashBook();
    expect(after.period!.parts.bookingDeposits).toBe(200_000);
    expect(after.period!.expected).toBe(before.period!.expected + 200_000);
    expect(after.period!.parts.cashSales).toBe(before.period!.parts.cashSales);
    // Kasir tanpa izin khusus tidak bisa memverifikasi DP tunai yang ia terima sendiri.
    expect((await verify(kasir, d.id)).status).toBe(403);
    const v = await verify(owner, d.id);
    expect(v.body.booking).toMatchObject({ status: 'CONFIRMED', locked: true });
    expect(await locks(ids.F)).toBe(3); // floor:2 + meja 21 + meja 22
  });

  it('booking meja di lantai yang dipesan penuh ditolak; lantai lain boleh', async () => {
    const r = await create(kasir, { kind: 'TABLE', tableId: ids.t21, date: day(2), startTime: '20:00', endTime: '21:00' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('SLOT_TAKEN');
    expect((await create(kasir, { kind: 'TABLE', tableId: ids.t03, date: day(2), startTime: '20:00', endTime: '21:00' })).status).toBe(201);
  });

  it('jadwal slot per tanggal', async () => {
    const s = await kasir.get(`/api/bookings/slots?date=${day(2)}`);
    expect(s.status).toBe(200);
    expect(s.body).toHaveLength(1);
    expect(s.body[0]).toMatchObject({ bookingId: ids.F, place: 'Lantai 2 (semua meja)' });
  });

  it('database menolak bentrok, kunci untuk Draft, dan Confirmed tanpa DP', async () => {
    const [f] = await ctx.db.execute<{ during: string }>(sql`select during::text from booking_locks where booking_id = ${ids.F} limit 1`);
    await expectDbReject(
      ctx.db.execute(sql`insert into booking_locks (id, outlet_id, booking_id, resource_key, during)
        select ${newId()}, outlet_id, id, ${`table:${ids.t21}`}, ${f!.during}::tstzrange from bookings where id = ${ids.A}`),
      /booking_locks_no_overlap|conflicting key/,
    );
    await expectDbReject(
      ctx.db.execute(sql`insert into booking_locks (id, outlet_id, booking_id, resource_key, during)
        select ${newId()}, outlet_id, id, 'table:x', tstzrange(now(), now() + interval '1 hour') from bookings where id = ${ids.draftNoDp}`),
      /hanya dikunci untuk booking Confirmed/,
    );
    await expectDbReject(ctx.db.execute(sql`update bookings set status = 'CONFIRMED' where id = ${ids.draftNoDp}`), /setelah DP diverifikasi/);
    await expectDbReject(ctx.db.execute(sql`delete from bookings where id = ${ids.draftNoDp}`), /tidak boleh dihapus/);
    await expectDbReject(ctx.db.execute(sql`update booking_deposits set amount = 1 where booking_id = ${ids.F}`), /tidak bisa diubah/);
    await expectDbReject(ctx.db.execute(sql`update booking_events set note = 'x' where booking_id = ${ids.F}`), /hanya boleh ditambah/);
  });

  it('DP adalah liabilitas, bukan pendapatan (§9.4, §16)', async () => {
    const r = await report();
    // A 150.000 transfer + B 50.000 QRIS + F 200.000 tunai.
    expect(balance(r, '2101')).toBe(400_000);
    expect(r.pl.netSales).toBe('0.00');
    expect(balance(r, '1104')).toBe(150_000); // transfer ke Owner = rekening cafe (PROPOSED)
    expect(balance(r, '1105')).toBe(50_000);
  });
});

describe('Hari H: meja dipesan, pelanggan datang, DP dipakai sebagai pembayaran terdahulu', () => {
  it('meja yang terkunci tampil "dipesan" dan tidak bisa dibuka tamu lain', async () => {
    const b = await confirmedNow('t02', 20, 'QRIS', 30_000);
    ids.N = b.id;
    const board = await kasir.get('/api/pos/board');
    const t02 = board.body.floors[0].tables.find((t: { id: string }) => t.id === ids.t02);
    expect(t02.status).toBe('RESERVED');
    expect(t02.booking).toMatchObject({ bookingId: ids.N, lockedNow: true, customerName: 'Pelanggan Uji' });
    const s = await kasir.post('/api/pos/sessions', { id: newId(), kind: 'DINE_IN', tableId: ids.t02 });
    expect(s.status).toBe(409);
    expect(s.body.error.code).toBe('TABLE_RESERVED');
  });

  it('pelanggan datang → tagihan dibuka di meja booking dengan nama pemesan', async () => {
    const wrong = await kasir.post(`/api/bookings/${ids.N}/arrive`, { tableId: ids.t03, newSessionId: newId() });
    expect(wrong.status).toBe(400);
    ids.S = newId();
    const r = await kasir.post<BookingRow>(`/api/bookings/${ids.N}/arrive`, { tableId: ids.t02, newSessionId: ids.S, guestCount: 2 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.session).toMatchObject({ id: ids.S, status: 'OPEN' });
    const board = await kasir.get('/api/pos/board');
    expect(board.body.floors[0].tables.find((t: { id: string }) => t.id === ids.t02).status).toBe('OCCUPIED');
  });

  it('DP dipakai sebagai pembayaran (bukan diskon); lunas → booking Selesai & kunci dilepas', async () => {
    const o = await order(kasir, ids.S!, [{ menuItemId: ids.nasi, qty: 2 }, { menuItemId: ids.teh, qty: 1 }]);
    expect(o.totals.total).toBe(48_000);
    expect(o.booking).toMatchObject({ id: ids.N, depositAvailable: 30_000 });
    const stale = await kasir.post(`/api/pos/sessions/${ids.S}/deposit`, { paymentId: newId(), expectedTotal: 40_000 });
    expect(stale.status).toBe(409);
    const pid = newId();
    const p = await kasir.post<SessionDetail>(`/api/pos/sessions/${ids.S}/deposit`, { paymentId: pid, expectedTotal: 48_000 });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect(p.body.totals.discountTotal).toBe(0);
    expect(p.body.payments).toEqual([expect.objectContaining({ method: 'DEPOSIT', amount: 30_000, status: 'VERIFIED' })]);
    expect(p.body.payment.remaining).toBe(18_000);
    expect(p.body.booking!.depositAvailable).toBe(0);
    // Kirim ulang tidak dobel.
    expect((await kasir.post(`/api/pos/sessions/${ids.S}/deposit`, { paymentId: pid, expectedTotal: 48_000 })).status).toBe(200);
    const cashPay = await kasir.post<SessionDetail>(`/api/pos/sessions/${ids.S}/payments`, { id: newId(), expectedTotal: 48_000, method: 'CASH', amount: 18_000, cashReceived: 20_000 });
    expect(cashPay.status, JSON.stringify(cashPay.body)).toBe(201);
    expect(cashPay.body.status).toBe('PAID');
    const b = (await kasir.get<BookingRow>(`/api/bookings/${ids.N}`)).body;
    expect(b).toMatchObject({ status: 'COMPLETED', locked: false });
    expect(b.deposit).toMatchObject({ verified: 30_000, applied: 30_000, available: 0 });
    expect(b.events.map((e) => e.kind)).toEqual(expect.arrayContaining(['ARRIVED', 'DEPOSIT_APPLIED', 'COMPLETED']));
  });

  it('jurnal: penjualan diakui saat lunas; DP mengurangi liabilitas', async () => {
    const r = await report();
    expect(r.pl.netSales).toBe('48000.00');
    expect(balance(r, '2101')).toBe(400_000); // 400.000 + 30.000 masuk − 30.000 dipakai
    expect(balance(r, '2105')).toBe(0);
  });

  it('sisa DP setelah tagihan lunas diputuskan Owner (dikembalikan / hangus)', async () => {
    const b = await confirmedNow('t03', 15, 'CASH', 50_000, 50_000);
    const sid = newId();
    expect((await kasir.post(`/api/bookings/${b.id}/arrive`, { tableId: ids.t03, newSessionId: sid })).status).toBe(200);
    await order(kasir, sid, [{ menuItemId: ids.teh, qty: 1 }]);
    const p = await kasir.post<SessionDetail>(`/api/pos/sessions/${sid}/deposit`, { paymentId: newId(), expectedTotal: 8_000 });
    expect(p.body.status).toBe('PAID'); // DP 50.000 ≥ tagihan 8.000 → dipakai 8.000 saja
    const att = await owner.get<BookingListResponse>('/api/bookings?scope=attention');
    expect(att.body.rows.map((x) => x.id)).toContain(b.id);
    const cashBefore = await cashBook();
    const body = { refundAmount: 40_000, refundMethod: 'CASH_DRAWER', forfeitAmount: 2_000, reason: 'Sisa DP sesuai kesepakatan' };
    expect((await kasir.post(`/api/bookings/${b.id}/settle-deposit`, body)).status).toBe(403);
    // Sisa DP 42.000: melebihi sisa ditolak.
    expect((await owner.post(`/api/bookings/${b.id}/settle-deposit`, { ...body, forfeitAmount: 3_000 })).status).toBe(400);
    expect((await owner.post(`/api/bookings/${b.id}/settle-deposit`, body)).status).toBe(200);
    const again = await owner.post(`/api/bookings/${b.id}/settle-deposit`, { refundAmount: 0, forfeitAmount: 1, reason: 'Tambahan' });
    expect(again.status).toBe(400);
    const row = (await owner.get<BookingRow>(`/api/bookings/${b.id}`)).body;
    expect(row.deposit).toMatchObject({ applied: 8_000, refunded: 40_000, forfeited: 2_000, available: 0 });
    const cashAfter = await cashBook();
    expect(cashAfter.period!.parts.cashRefunds).toBe(cashBefore.period!.parts.cashRefunds + 40_000);
    expect(cashAfter.period!.expected).toBe(cashBefore.period!.expected - 40_000);
    const r = await report();
    expect(r.pl.bookingCancellation).toBe('2000.00');
    expect(balance(r, '2101')).toBe(400_000);
  });
});

describe('Batal & terlambat', () => {
  it('staf hanya bisa membatalkan Draft tanpa DP', async () => {
    const r = await kasir.post<BookingRow>(`/api/bookings/${ids.draftNoDp}/cancel`, { reason: 'Pelanggan batal' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.status).toBe('CANCELLED');
    expect((await kasir.post(`/api/bookings/${ids.A}/cancel`, { reason: 'Pelanggan batal' })).status).toBe(403);
  });

  it('Owner membatalkan booking Confirmed: sisa DP wajib diputuskan seluruhnya; slot dilepas', async () => {
    const partial = await owner.post(`/api/bookings/${ids.A}/cancel`, { forfeitAmount: 100_000, reason: 'Batal H-1' });
    expect(partial.status).toBe(400);
    const r = await owner.post<BookingRow>(`/api/bookings/${ids.A}/cancel`, { refundAmount: 100_000, refundMethod: 'TRANSFER', forfeitAmount: 50_000, reason: 'Batal H-1' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: 'CANCELLED', locked: false });
    expect(r.body.deposit).toMatchObject({ refunded: 100_000, forfeited: 50_000, available: 0 });
    // Slot meja 01 kosong lagi.
    expect((await create(kasir, { kind: 'TABLE', tableId: ids.t01, date: day(1), startTime: '20:00', endTime: '21:00' })).status).toBe(201);
    const rep = await report();
    expect(rep.pl.bookingCancellation).toBe('52000.00');
    expect(balance(rep, '2101')).toBe(250_000);
  });

  it('pelanggan terlambat: slot dilepas, DP menunggu keputusan Owner', async () => {
    const b = await confirmedNow('t22', -10, 'QRIS', 20_000);
    const board = await kasir.get('/api/pos/board');
    expect(board.body.floors[1].tables.find((t: { id: string }) => t.id === ids.t22).status).toBe('RESERVED');
    const r = await kasir.post<BookingRow>(`/api/bookings/${b.id}/late`, { decision: 'RELEASE', reason: 'Tidak datang 10 menit, tidak bisa dihubungi' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.locked).toBe(false);
    expect(r.body.releasedAt).not.toBeNull();
    const board2 = await kasir.get('/api/pos/board');
    expect(board2.body.floors[1].tables.find((t: { id: string }) => t.id === ids.t22).status).toBe('AVAILABLE');
    const att = await owner.get<BookingListResponse>('/api/bookings?scope=attention');
    expect(att.body.rows.map((x) => x.id)).toContain(b.id);
    const summary = await owner.get('/api/bookings/summary');
    expect(summary.body.awaitingOwner).toBeGreaterThanOrEqual(1);
  });
});

describe('Karaoke (§5.4)', () => {
  let k: KaraokeRow;
  it('minimum order dicek saat aktivasi; di bawah minimum hanya dengan izin Owner + alasan', async () => {
    ids.KS = newId();
    expect((await kasir.post('/api/pos/sessions', { id: ids.KS, kind: 'DINE_IN', tableId: ids.t21 })).status).toBe(201);
    await order(kasir, ids.KS, [{ menuItemId: ids.teh, qty: 2 }]);
    const r = await kasir.post('/api/karaoke/start', { sessionId: ids.KS });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('MIN_ORDER');
    expect((await owner.post('/api/karaoke/start', { sessionId: ids.KS })).status).toBe(400);
    const o = await owner.post<KaraokeRow>('/api/karaoke/start', { sessionId: ids.KS, overrideNote: 'Tamu langganan, pesan lagi nanti' });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    expect(o.body).toMatchObject({ status: 'RUNNING', minOrderMet: false, orderValueAtStart: 16_000, minOrder: 200_000, freeMinutes: 60 });
    expect(o.body.timer!.state).toBe('RUNNING');
    k = o.body;
    // Hanya satu karaoke berjalan.
    const other = newId();
    await kasir.post('/api/pos/sessions', { id: other, kind: 'TAKEAWAY' });
    expect((await owner.post('/api/karaoke/start', { sessionId: other, overrideNote: 'tes' })).status).toBe(409);
  });

  it('ekstensi: tarif belum diisi Owner → staf ditolak; setelah diisi, biaya masuk tagihan (tidak didiskon/dipajaki)', async () => {
    const r1 = await kasir.post(`/api/karaoke/${k.id}/extend`, { clientId: newId(), minutes: 30, ratePerHour: 60_000 });
    expect(r1.status).toBe(409);
    expect(r1.body.error.code).toBe('RATE_NOT_SET');
    const s = (await owner.get('/api/bookings/settings')).body;
    expect((await owner.put('/api/bookings/settings', { ...s, karaokeExtensionRatePerHour: 60_000 })).status).toBe(200);
    expect((await kasir.post(`/api/karaoke/${k.id}/extend`, { clientId: newId(), minutes: 30, ratePerHour: 50_000 })).status).toBe(403);
    const r2 = await kasir.post<KaraokeRow>(`/api/karaoke/${k.id}/extend`, { clientId: newId(), minutes: 30, ratePerHour: 60_000 });
    expect(r2.status, JSON.stringify(r2.body)).toBe(201);
    const ext = r2.body.extensions[0]!;
    expect(ext).toMatchObject({ seq: 1, minutes: 30, amount: 30_000, status: 'ACTIVE', canVoid: true });
    expect(new Date(ext.startsAt).getTime()).toBe(new Date(k.startedAt).getTime() + 60 * MIN);
    expect(new Date(r2.body.endsAt).getTime()).toBe(new Date(k.startedAt).getTime() + 90 * MIN);
    const d = await kasir.post<SessionDetail>(`/api/pos/sessions/${ids.KS}/discounts`, { kind: 'PERCENT', value: 50, reason: 'Promo uji' });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect(d.body.totals).toMatchObject({ subtotal: 16_000, discountTotal: 8_000, chargeTotal: 30_000, total: 38_000 });
    expect(d.body.charges).toEqual([expect.objectContaining({ kind: 'KARAOKE_EXTENSION', amount: 30_000 })]);
  });

  it('ekstensi salah catat dibatalkan sebelum mulai; tagihan dihitung ulang', async () => {
    const ext = (await kasir.get<KaraokeResponse>('/api/karaoke')).body.running[0]!.extensions[0]!;
    const v = await kasir.post<KaraokeRow>(`/api/karaoke/extensions/${ext.id}/void`, { reason: 'Salah durasi' });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(v.body.extensionTotal).toBe(0);
    const s = (await kasir.get<SessionDetail>(`/api/pos/sessions/${ids.KS}`)).body;
    expect(s.totals.chargeTotal).toBe(0);
    expect(s.totals.total).toBe(8_000);
    const r = await kasir.post<KaraokeRow>(`/api/karaoke/${k.id}/extend`, { clientId: newId(), minutes: 60, ratePerHour: 60_000 });
    expect(r.body.extensions.at(-1)).toMatchObject({ seq: 2, amount: 60_000 });
  });

  it('bayar → biaya ekstensi tercatat sebagai pendapatan karaoke; karaoke diselesaikan manual', async () => {
    const pay = await kasir.post<SessionDetail>(`/api/pos/sessions/${ids.KS}/payments`, { id: newId(), expectedTotal: 68_000, method: 'QRIS', amount: 68_000 });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    expect((await kasir.post(`/api/pos/payments/${pay.body.payments[0]!.id}/verify`, { reference: 'QR-K1' })).status).toBe(200);
    const r = await report();
    expect(r.pl.karaokeSales).toBe('60000.00');
    const end = await kasir.post<KaraokeRow>(`/api/karaoke/${k.id}/end`);
    expect(end.body.status).toBe('ENDED');
    expect((await kasir.get<KaraokeResponse>('/api/karaoke')).body.running).toHaveLength(0);
    await expectDbReject(ctx.db.execute(sql`update karaoke_extensions set amount = 1 where karaoke_session_id = ${k.id}`), /ditutup|tidak bisa/);
  });
});

describe('Aset & kerusakan (§6)', () => {
  it('Owner menambahkan aset awal; staf tidak bisa mengubah daftar aset', async () => {
    expect((await kasir.post('/api/assets/seed')).status).toBe(403);
    const r = await owner.post<AssetsResponse>('/api/assets/seed');
    expect(r.status).toBe(200);
    expect(r.body.assets.map((a) => a.name).sort()).toEqual(['Mikrofon 1', 'Mikrofon 2', 'Mikrofon 3', 'Mikrofon 4', 'Speaker JBL portable', 'TV karaoke']);
    expect(r.body.mics).toEqual({ total: 4, available: 4 });
    expect((await owner.post<AssetsResponse>('/api/assets/seed')).body.assets).toHaveLength(6);
    for (const a of r.body.assets) ids[a.name] = a.id;
  });

  it('semua karyawan bisa lapor kerusakan dengan foto; Owner mencatat perbaikan (biaya hanya untuk Owner)', async () => {
    const photo = await karyawan.post('/api/files', { purpose: 'DAMAGE_PHOTO', mime: 'image/jpeg', dataBase64: TINY_JPEG });
    expect(photo.status, JSON.stringify(photo.body)).toBe(201);
    const r = await karyawan.post<AssetsResponse>('/api/assets/damages', { clientId: newId(), assetId: ids['Mikrofon 1'], description: 'Suara putus-putus', photoFileId: photo.body.id });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.assets.find((a) => a.id === ids['Mikrofon 1'])!.status).toBe('DAMAGED');
    expect(r.body.mics.available).toBe(3);
    const dmg = r.body.damages[0]!;
    expect((await kasir.post(`/api/assets/damages/${dmg.id}/repairs`, { status: 'IN_REPAIR', action: 'Bawa ke servis' })).status).toBe(403);
    const rep = await owner.post<AssetsResponse>(`/api/assets/damages/${dmg.id}/repairs`, { status: 'IN_REPAIR', action: 'Bawa ke servis', spareParts: 'Kabel', cost: 25_000 });
    expect(rep.status, JSON.stringify(rep.body)).toBe(201);
    expect(rep.body.assets.find((a) => a.id === ids['Mikrofon 1'])!.status).toBe('OUT_OF_SERVICE');
    expect(rep.body.damages[0]!.totalCost).toBe(25_000);
    const seen = (await kasir.get<AssetsResponse>('/api/assets')).body;
    expect(seen.damages[0]!.totalCost).toBeNull();
    expect(seen.damages[0]!.repairs[0]!.cost).toBeNull();
    expect((await kasir.post(`/api/assets/${ids['Mikrofon 1']}/use`, {})).status).toBe(409);
    const done = await owner.post<AssetsResponse>(`/api/assets/damages/${dmg.id}/repairs`, { status: 'DONE', action: 'Sudah diperbaiki' });
    expect(done.body.assets.find((a) => a.id === ids['Mikrofon 1'])!.status).toBe('AVAILABLE');
    await expectDbReject(ctx.db.execute(sql`update asset_repairs set cost = 1`), /hanya boleh ditambah/);
  });

  it('speaker portable dipakai di satu tempat dalam satu waktu', async () => {
    const u = await kasir.post<AssetsResponse>(`/api/assets/${ids['Speaker JBL portable']}/use`, { note: 'Dibawa ke lantai 1' });
    expect(u.status, JSON.stringify(u.body)).toBe(201);
    const sp = u.body.assets.find((a) => a.id === ids['Speaker JBL portable'])!;
    expect(sp.status).toBe('IN_USE');
    expect((await kasir.post(`/api/assets/${ids['Speaker JBL portable']}/use`, {})).status).toBe(409);
    expect((await kasir.post(`/api/assets/${ids['TV karaoke']}/use`, {})).status).toBe(409);
    const back = await kasir.post<AssetsResponse>(`/api/assets/usages/${sp.inUse!.usageId}/return`);
    expect(back.body.assets.find((a) => a.id === ids['Speaker JBL portable'])!.status).toBe('AVAILABLE');
  });

  it('aset portable ikut dipesan & dikunci bersama booking', async () => {
    const b = await create(kasir, { kind: 'TABLE', tableId: ids.t03, date: day(4), startTime: '19:00', endTime: '21:00', assetIds: [ids['Speaker JBL portable']] });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    const d = await deposit(kasir, b.body.id, 'QRIS', 10_000);
    expect((await verify(owner, d.id)).body.booking.status).toBe('CONFIRMED');
    expect(await locks(b.body.id)).toBe(2);
    // Booking lain yang memesan speaker di jam yang sama: ditolak walau mejanya berbeda.
    const c = await create(kasir, { kind: 'TABLE', tableId: ids.t02, date: day(4), startTime: '20:00', endTime: '22:00', assetIds: [ids['Speaker JBL portable']] });
    expect(c.status).toBe(409);
    const list = (await kasir.get<AssetsResponse>('/api/assets')).body;
    expect(list.assets.find((a) => a.id === ids['Speaker JBL portable'])!.upcoming).toHaveLength(1);
  });
});

describe('Jurnal tetap seimbang', () => {
  it('semua jurnal seimbang dan tidak ada masalah pembukuan', async () => {
    await report();
    const [x] = await ctx.db.execute<{ n: number }>(sql`
      select count(*)::int as n from (select entry_id from journal_lines group by entry_id having sum(debit) <> sum(credit)) x`);
    expect(x!.n).toBe(0);
  });
});

describe('Cek data (Fase 7) setelah semua skenario di atas', () => {
  it('semua rekonsiliasi cocok (tidak ada yang "tidak cocok")', async () => {
    expect(await dataCheckErrors(ctx.db)).toEqual([]);
  });
});
