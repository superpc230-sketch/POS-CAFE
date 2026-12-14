import { describe, expect, it } from 'vitest';
import {
  applyPosEvent,
  canonicalEventString,
  canonicalJson,
  deriveBoard,
  PAID_QUEUE_HOURS,
  paidStillQueued,
  parsePosEvent,
  PosRuleError,
  type PosEventType,
  type PosLocalState,
} from '../src';

const T1 = '00000000-0000-4000-8000-0000000000a1';
const T2 = '00000000-0000-4000-8000-0000000000a2';
const KOPI = '00000000-0000-4000-8000-0000000000b1';
const NASI = '00000000-0000-4000-8000-0000000000b2';
let n = 0;
const uid = () => `00000000-0000-4000-8000-${(++n).toString(16).padStart(12, '0')}`;

function base(): PosLocalState {
  return {
    outlet: { id: uid(), name: 'Cafe', timezone: 'Asia/Jakarta' },
    settings: { cafeName: 'Cafe', timezone: 'Asia/Jakarta', tax: { enabled: false, name: 'PB1', ratePercent: 0, base: 'AFTER_DISCOUNT' }, printer: { paperWidthMm: 80, receiptFooter: '' } },
    floors: [
      {
        id: uid(),
        name: 'Lantai 1',
        sortOrder: 1,
        tables: [
          { id: T1, floorId: 'f', code: '1', sortOrder: 1, needsCleaning: true },
          { id: T2, floorId: 'f', code: '2', sortOrder: 2, needsCleaning: false },
        ],
      },
    ],
    menu: {
      categories: [],
      items: [
        { id: KOPI, categoryId: 'c', name: 'Es Kopi Susu', station: 'DRINK', price: 22000, sortOrder: 1, isActive: true },
        { id: NASI, categoryId: 'c', name: 'Nasi Goreng', station: 'FOOD', price: 28000, sortOrder: 2, isActive: true },
      ],
    },
    sessions: {},
  };
}

let clock = Date.parse('2026-12-13T03:00:00.000Z');
function apply<T extends PosEventType>(st: PosLocalState, type: T, payload: Record<string, unknown>, actorName = 'Dewi') {
  const p = parsePosEvent(type, payload);
  if (!p.ok) throw new Error(`payload tidak valid: ${p.message}`);
  clock += 1000;
  return applyPosEvent(st, p.event, { eventId: uid(), actorName, at: new Date(clock).toISOString() });
}

const TAX0 = { enabled: false, name: 'PB1', basisPoints: 0, base: 'AFTER_DISCOUNT' };

function openWithOrder(st: PosLocalState, tableId: string | null = T1) {
  const sessionId = uid();
  st = apply(st, 'session.open', { sessionId, billNo: '261213-A001', kind: tableId ? 'DINE_IN' : 'TAKEAWAY', tableId, customerName: null, guestCount: 2, tax: TAX0 });
  const kopi = uid();
  const nasi = uid();
  st = apply(st, 'order.send', {
    sessionId,
    batchId: uid(),
    items: [
      { itemId: kopi, menuItemId: KOPI, name: 'Es Kopi Susu', unitPrice: 22000, station: 'DRINK', qty: 2, note: null },
      { itemId: nasi, menuItemId: NASI, name: 'Nasi Goreng', unitPrice: 28000, station: 'FOOD', qty: 1, note: 'tidak pedas' },
    ],
  });
  return { st, sessionId, kopi, nasi };
}

describe('state POS lokal (tablet offline)', () => {
  it('buka meja + pesan → meja terisi, total dan antrean benar, tanda bersih hilang', () => {
    const { st, sessionId } = openWithOrder(base());
    const d = st.sessions[sessionId]!;
    expect(d.totals.total).toBe(72000);
    expect(d.payment.remaining).toBe(72000);
    expect(d.batches).toHaveLength(1);
    const board = deriveBoard(st, new Date().toISOString());
    const t1 = board.floors[0]!.tables[0]!;
    expect(t1.status).toBe('OCCUPIED');
    expect(t1.needsCleaning).toBe(false);
    expect(t1.openSession?.total).toBe(72000);
    expect(t1.openSession?.itemCount).toBe(3);
    expect(board.queue.map((q) => q.name)).toEqual(['Es Kopi Susu', 'Nasi Goreng']);
    expect(board.queue[0]!.place).toBe('Meja 1');
  });

  it('meja yang sudah terisi tidak bisa dibuka lagi; state lama tidak berubah', () => {
    const { st } = openWithOrder(base());
    expect(() => apply(st, 'session.open', { sessionId: uid(), billNo: '261213-A002', kind: 'DINE_IN', tableId: T1, customerName: null, guestCount: null, tax: TAX0 })).toThrow(
      expect.objectContaining({ code: 'TABLE_OCCUPIED' }),
    );
  });

  it('batal item, diskon, bayar tunai split → lunas; kiriman ulang event tidak menggandakan', () => {
    let { st, sessionId, kopi } = openWithOrder(base());
    st = apply(st, 'item.cancel', { sessionId, itemId: kopi, cancellationId: uid(), qty: 1, reasonCode: 'SALAH_INPUT', note: null });
    expect(st.sessions[sessionId]!.totals.total).toBe(50000);
    expect(() => apply(st, 'item.cancel', { sessionId, itemId: kopi, cancellationId: uid(), qty: 2, reasonCode: 'SALAH_INPUT', note: null })).toThrow(PosRuleError);

    st = apply(st, 'discount.add', { sessionId, discountId: uid(), orderItemId: null, kind: 'PERCENT', value: 10, reason: 'Pelanggan tetap' });
    expect(st.sessions[sessionId]!.totals.total).toBe(45000);

    const p1 = uid();
    const before = st;
    st = apply(st, 'payment.add', { sessionId, paymentId: p1, method: 'CASH', amount: 20000, cashReceived: 20000, reference: null, expectedTotal: 45000 });
    // event yang sama diterapkan lagi (mis. diputar ulang) → tidak berubah
    const again = parsePosEvent('payment.add', { sessionId, paymentId: p1, method: 'CASH', amount: 20000, cashReceived: 20000, reference: null, expectedTotal: 45000 });
    if (!again.ok) throw new Error('x');
    expect(applyPosEvent(st, again.event, { eventId: uid(), actorName: 'Dewi', at: new Date().toISOString() })).toBe(st);
    expect(before.sessions[sessionId]!.payments).toHaveLength(0);

    expect(() => apply(st, 'payment.add', { sessionId, paymentId: uid(), method: 'CASH', amount: 25000, cashReceived: 30000, reference: null, expectedTotal: 44000 })).toThrow(
      expect.objectContaining({ code: 'TOTAL_CHANGED' }),
    );
    st = apply(st, 'payment.add', { sessionId, paymentId: uid(), method: 'CASH', amount: 25000, cashReceived: 30000, reference: null, expectedTotal: 45000 });
    const d = st.sessions[sessionId]!;
    expect(d.status).toBe('PAID');
    expect(d.payment.changeGiven).toBe(5000);
    expect(() => apply(st, 'order.send', { sessionId, batchId: uid(), items: [{ itemId: uid(), menuItemId: NASI, name: 'Nasi Goreng', unitPrice: 28000, station: 'FOOD', qty: 1, note: null }] })).toThrow(
      expect.objectContaining({ code: 'SESSION_CLOSED' }),
    );
    // Lunas tetapi antrean belum selesai → tetap tampil di antrean, paling lama PAID_QUEUE_HOURS jam (PROPOSED Fase 7)
    expect(deriveBoard(st, '').queue).toHaveLength(2);
    const closed = new Date(d.closedAt!).getTime();
    expect(deriveBoard(st, new Date(closed + (PAID_QUEUE_HOURS - 1) * 3_600_000).toISOString()).queue).toHaveLength(2);
    expect(deriveBoard(st, new Date(closed + PAID_QUEUE_HOURS * 3_600_000).toISOString()).queue).toHaveLength(0);
    expect(paidStillQueued(null, new Date())).toBe(true);
  });

  it('QRIS menunggu verifikasi tidak membuat lunas', () => {
    let { st, sessionId } = openWithOrder(base(), null);
    const pid = uid();
    st = apply(st, 'payment.add', { sessionId, paymentId: pid, method: 'QRIS', amount: 72000, cashReceived: null, reference: null, expectedTotal: 72000 });
    expect(st.sessions[sessionId]!.status).toBe('OPEN');
    expect(deriveBoard(st, '').takeaways[0]!.pendingQris).toBe(1);
    st = apply(st, 'payment.verify', { sessionId, paymentId: pid, reference: 'REF1' });
    expect(st.sessions[sessionId]!.status).toBe('PAID');
  });

  it('pindah meja, centang antrean, cetak ulang ditandai, tagihan kosong dibatalkan', () => {
    let { st, sessionId, kopi, nasi } = openWithOrder(base());
    st = apply(st, 'session.move', { sessionId, moveId: uid(), toTableId: T2 });
    expect(st.sessions[sessionId]!.table?.code).toBe('2');
    st = apply(st, 'item.check', { sessionId, itemId: nasi, checked: true });
    expect(st.sessions[sessionId]!.items.find((i) => i.id === nasi)?.isDone).toBe(true);
    st = apply(st, 'receipt.print', { sessionId, printId: uid(), kind: 'BILL' });
    st = apply(st, 'receipt.print', { sessionId, printId: uid(), kind: 'BILL' });
    expect(st.sessions[sessionId]!.prints.map((p) => p.isReprint)).toEqual([false, true]);
    expect(() => apply(st, 'session.cancel', { sessionId, reason: 'salah buka' })).toThrow(expect.objectContaining({ code: 'HAS_ACTIVE_ITEMS' }));
    st = apply(st, 'item.cancel', { sessionId, itemId: kopi, cancellationId: uid(), qty: 2, reasonCode: 'BERUBAH_PIKIRAN', note: null });
    st = apply(st, 'item.cancel', { sessionId, itemId: nasi, cancellationId: uid(), qty: 1, reasonCode: 'LAINNYA', note: 'tamu pergi' });
    st = apply(st, 'session.cancel', { sessionId, reason: 'tamu pergi' });
    expect(st.sessions[sessionId]!.status).toBe('CANCELLED');
    expect(deriveBoard(st, '').floors[0]!.tables[1]!.status).toBe('AVAILABLE');
  });

  it('validasi payload event memakai pesan yang sama dengan endpoint online', () => {
    const r = parsePosEvent('item.cancel', { sessionId: uid(), itemId: uid(), cancellationId: uid(), qty: 1, reasonCode: 'LAINNYA', note: '' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.fields.note).toBe('Catatan wajib diisi untuk alasan "Lainnya".');
    const bad = parsePosEvent('session.open', { sessionId: uid(), billNo: '261213-001', kind: 'TAKEAWAY', tableId: null, tax: TAX0 });
    expect(bad.ok).toBe(false);
  });
});

describe('tanda tangan event', () => {
  it('teks kanonik tidak bergantung urutan kunci dan mengabaikan undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 'x', null], c: true }, z: undefined })).toBe('{"a":{"c":true,"d":[1,"x",null]},"b":1}');
    const e = { id: uid(), seq: 3, type: 'item.check' as const, actorUserId: uid(), deviceTime: '2026-12-13T03:00:00.000Z', clockOffsetMs: 0, offline: true, v: 1 as const, payload: { y: 1, x: 2 } };
    expect(canonicalEventString(e)).toBe(canonicalEventString({ ...e, payload: { x: 2, y: 1 } }));
  });
});
