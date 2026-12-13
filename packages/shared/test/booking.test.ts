import { describe, expect, it } from 'vitest';
import {
  assetStatusOf,
  BOOKING_DEFAULTS,
  bookingCreateSchema,
  bookingTimes,
  cashPartsFromMovements,
  computeBill,
  depositSummary,
  expectedCash,
  extensionAmount,
  journalForCashMovement,
  journalForDepositReceived,
  journalForDepositRefund,
  journalForDepositForfeited,
  journalForPayment,
  journalForSale,
  karaokeEndsAt,
  karaokeOrderValue,
  karaokeTimer,
  leadTimeOk,
  localParts,
  lockWindow,
  prepDisplay,
  rangesOverlap,
  suggestedDeposit,
  zonedTimeToUtc,
  type JournalLine,
} from '../src';

function ledger(...journals: JournalLine[][]) {
  const m = new Map<string, number>();
  for (const j of journals) for (const l of j) m.set(l.account, Math.round(((m.get(l.account) ?? 0) + Number(l.amount)) * 100) / 100);
  for (const [k, v] of m) if (v === 0) m.delete(k);
  return Object.fromEntries(m);
}

describe('nilai CONFIRMED dari blueprint', () => {
  it('bawaan pengaturan sesuai §5.2–§5.3; tarif ekstensi TBD 3 kosong', () => {
    expect(BOOKING_DEFAULTS).toEqual({
      prepBufferMinutes: 30,
      minLeadDays: 1,
      depositPercent: 50,
      karaokeMinOrder: 200_000,
      karaokeFreeMinutes: 60,
      karaokeWarningMinutes: 10,
      karaokeExtensionRatePerHour: null,
    });
  });
});

describe('waktu lokal cafe', () => {
  it('jam lokal WIB/WITA/WIT → UTC', () => {
    expect(zonedTimeToUtc('2026-12-20', '19:00', 'Asia/Jakarta').toISOString()).toBe('2026-12-20T12:00:00.000Z');
    expect(zonedTimeToUtc('2026-12-20', '19:00', 'Asia/Makassar').toISOString()).toBe('2026-12-20T11:00:00.000Z');
    expect(zonedTimeToUtc('2026-12-20', '07:30', 'Asia/Jayapura').toISOString()).toBe('2026-12-19T22:30:00.000Z');
  });
  it('jam selesai lewat tengah malam = besoknya', () => {
    const t = bookingTimes('2026-12-20', '22:00', '01:00', 'Asia/Jakarta');
    expect(t.startAt.toISOString()).toBe('2026-12-20T15:00:00.000Z');
    expect(t.endAt.toISOString()).toBe('2026-12-20T18:00:00.000Z');
    expect(localParts(t.endAt, 'Asia/Jakarta')).toEqual({ date: '2026-12-21', time: '01:00' });
  });
  it('minimal H-1 untuk acara/karaoke', () => {
    expect(leadTimeOk('2026-12-20', '2026-12-20', 1)).toBe(false);
    expect(leadTimeOk('2026-12-20', '2026-12-21', 1)).toBe(true);
    expect(leadTimeOk('2026-12-31', '2027-01-01', 1)).toBe(true);
    expect(leadTimeOk('2026-12-20', '2026-12-20', 0)).toBe(true);
  });
});

describe('kunci slot & buffer 30 menit (§16)', () => {
  const tz = 'Asia/Jakarta';
  const slot = (start: string, end: string) => {
    const t = bookingTimes('2026-12-20', start, end, tz);
    return lockWindow(t.startAt, t.endAt, 30);
  };
  it('booking yang mulai kurang dari 30 menit setelah booking lain selesai dianggap bentrok', () => {
    const a = slot('18:00', '20:00');
    expect(rangesOverlap(a, slot('20:15', '22:00'))).toBe(true); // persiapan mulai 19:45
    expect(rangesOverlap(a, slot('20:30', '22:00'))).toBe(false); // persiapan mulai tepat 20:00
    expect(rangesOverlap(a, slot('16:00', '17:30'))).toBe(false);
    expect(rangesOverlap(a, slot('16:00', '18:00'))).toBe(true); // tumpang dengan persiapan 17:30–18:00
  });
});

describe('DP', () => {
  it('DP standar 50% estimasi; tanpa estimasi tidak ada saran', () => {
    expect(suggestedDeposit(450_000, 50)).toBe(225_000);
    expect(suggestedDeposit(333_333, 50)).toBe(166_667);
    expect(suggestedDeposit(null, 50)).toBeNull();
  });
  it('ringkasan DP: hanya yang terverifikasi bisa dipakai', () => {
    const s = depositSummary(
      [
        { amount: 200_000, status: 'VERIFIED' },
        { amount: 50_000, status: 'UNVERIFIED' },
        { amount: 70_000, status: 'VOID' },
      ],
      120_000,
      [{ kind: 'FORFEIT', amount: 30_000 }],
    );
    expect(s).toEqual({ verified: 200_000, unverified: 50_000, applied: 120_000, refunded: 0, forfeited: 30_000, available: 50_000 });
  });
  it('DP tunai = liabilitas, bukan penjualan; dipakai bayar tagihan sebagai pembayaran terdahulu', () => {
    const received = journalForCashMovement({ kind: 'BOOKING_DP', amount: 150_000 });
    expect(ledger(received)).toEqual({ '1101': 150_000, '2101': -150_000 });
    // Tagihan 400.000 (makanan) dibayar DP 150.000 + tunai 250.000.
    const all = ledger(
      received,
      journalForPayment({ method: 'DEPOSIT', amount: 150_000 }),
      journalForPayment({ method: 'CASH', amount: 250_000 }),
      journalForSale({ foodGross: 400_000, drinkGross: 0, discountTotal: 0, taxAmount: 0, total: 400_000 }),
    );
    expect(all).toEqual({ '1101': 400_000, '4101': -400_000 }); // liabilitas DP habis; pendapatan = penjualan, bukan dobel
  });
  it('DP transfer/QRIS, hangus, dan dikembalikan', () => {
    expect(ledger(journalForDepositReceived({ amount: 100_000, source: 'BANK' }))).toEqual({ '1104': 100_000, '2101': -100_000 });
    const forfeit = ledger(journalForDepositReceived({ amount: 100_000, source: 'QRIS' }), journalForDepositForfeited({ amount: 100_000 }));
    expect(forfeit).toEqual({ '1105': 100_000, '4201': -100_000 }); // pendapatan pembatalan booking, terpisah dari penjualan
    expect(ledger(journalForDepositReceived({ amount: 100_000, source: 'BANK' }), journalForDepositRefund({ amount: 100_000, source: 'BANK' }))).toEqual({});
    const cash = ledger(journalForCashMovement({ kind: 'BOOKING_DP', amount: 80_000 }), journalForCashMovement({ kind: 'BOOKING_REFUND', amount: -80_000 }));
    expect(cash).toEqual({});
    expect(ledger(journalForCashMovement({ kind: 'BOOKING_DP', amount: 80_000 }), journalForCashMovement({ kind: 'BOOKING_DP_VOID', amount: -80_000 }))).toEqual({});
  });
  it('kas ekspektasi ikut DP tunai masuk dan pengembalian DP tunai', () => {
    const parts = cashPartsFromMovements(100_000, 50_000, [
      { kind: 'BOOKING_DP', amount: 200_000 },
      { kind: 'BOOKING_DP', amount: 30_000 },
      { kind: 'BOOKING_DP_VOID', amount: -30_000 },
      { kind: 'BOOKING_REFUND', amount: -75_000 },
    ]);
    expect(parts.bookingDeposits).toBe(200_000);
    expect(parts.cashRefunds).toBe(75_000);
    expect(expectedCash(parts)).toBe(100_000 + 50_000 + 200_000 - 75_000);
  });
});

describe('status persiapan', () => {
  const start = new Date('2026-12-20T12:00:00Z');
  it('belum siap saat jam mulai lewat → terlambat', () => {
    expect(prepDisplay('SEDANG', 'CONFIRMED', start, new Date('2026-12-20T11:59:00Z'), false)).toBe('SEDANG');
    expect(prepDisplay('SEDANG', 'CONFIRMED', start, new Date('2026-12-20T12:00:00Z'), false)).toBe('TERLAMBAT');
    expect(prepDisplay('SIAP', 'CONFIRMED', start, new Date('2026-12-20T13:00:00Z'), false)).toBe('SIAP');
    expect(prepDisplay('BELUM', 'CONFIRMED', start, new Date('2026-12-20T13:00:00Z'), true)).toBe('BELUM');
    expect(prepDisplay('BELUM', 'DRAFT', start, new Date('2026-12-20T13:00:00Z'), false)).toBe('BELUM');
  });
});

describe('karaoke', () => {
  it('minimum order dihitung dari menu setelah diskon, sebelum pajak', () => {
    expect(karaokeOrderValue({ subtotal: 220_000, discountTotal: 30_000 })).toBe(190_000);
  });
  it('biaya ekstensi = tarif per jam × durasi', () => {
    expect(extensionAmount(60_000, 60)).toBe(60_000);
    expect(extensionAmount(50_000, 30)).toBe(25_000);
    expect(extensionAmount(55_000, 20)).toBe(18_333);
    expect(() => extensionAmount(0, 60)).toThrow();
  });
  it('waktu habis, peringatan 10 menit, lewat waktu tanpa pemutusan', () => {
    const started = new Date('2026-12-20T12:00:00Z');
    const ends = karaokeEndsAt(started, 60, [60, 30]);
    expect(ends.toISOString()).toBe('2026-12-20T14:30:00.000Z');
    expect(karaokeTimer(ends, new Date('2026-12-20T14:00:00Z'), 10).state).toBe('RUNNING');
    expect(karaokeTimer(ends, new Date('2026-12-20T14:20:00Z'), 10)).toEqual({ state: 'WARNING', remainingSeconds: 600 });
    expect(karaokeTimer(ends, new Date('2026-12-20T14:35:00Z'), 10)).toEqual({ state: 'OVERTIME', remainingSeconds: -300 });
  });
  it('biaya ekstensi masuk tagihan tanpa diskon dan tanpa pajak; pendapatan karaoke terpisah', () => {
    const b = computeBill(
      [{ id: 'a', qty: 2, cancelledQty: 0, unitPrice: 100_000 }],
      [{ id: 'd', orderItemId: null, kind: 'PERCENT', value: 1000 }],
      { enabled: true, basisPoints: 1000, base: 'AFTER_DISCOUNT' },
      [{ id: 'x', amount: 50_000 }],
    );
    expect(b).toMatchObject({ subtotal: 200_000, discountTotal: 20_000, taxAmount: 18_000, chargeTotal: 50_000, total: 248_000 });
    const j = journalForSale({ foodGross: 200_000, drinkGross: 0, discountTotal: 20_000, taxAmount: 18_000, chargeTotal: 50_000, total: 248_000 });
    expect(ledger(j)).toEqual({ '2105': 248_000, '4103': 20_000, '4101': -200_000, '4104': -50_000, '2104': -18_000 });
  });
});

describe('aset', () => {
  it('status dari kerusakan terbuka dan pemakaian', () => {
    expect(assetStatusOf(null, false)).toBe('AVAILABLE');
    expect(assetStatusOf(null, true)).toBe('IN_USE');
    expect(assetStatusOf('REPORTED', true)).toBe('DAMAGED');
    expect(assetStatusOf('IN_REPAIR', false)).toBe('OUT_OF_SERVICE');
  });
});

describe('validasi booking', () => {
  const base = {
    clientId: '0193f7a0-0000-7000-8000-000000000001',
    date: '2026-12-21',
    startTime: '19:00',
    endTime: '21:00',
    customerName: 'Budi',
    channel: 'WA_OWNER',
  };
  it('booking meja wajib pilih meja; karaoke hanya untuk satu lantai', () => {
    expect(bookingCreateSchema.safeParse({ ...base, kind: 'TABLE' }).success).toBe(false);
    expect(bookingCreateSchema.safeParse({ ...base, kind: 'TABLE', tableId: base.clientId, karaoke: true }).success).toBe(false);
    expect(bookingCreateSchema.safeParse({ ...base, kind: 'FULL_FLOOR', floorId: base.clientId, karaoke: true }).success).toBe(true);
  });
  it('jam selesai harus berbeda dari jam mulai', () => {
    const r = bookingCreateSchema.safeParse({ ...base, kind: 'TABLE', tableId: base.clientId, endTime: '19:00' });
    expect(r.success).toBe(false);
  });
});
