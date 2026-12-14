/**
 * Logika POS yang berjalan di Tablet POS (Fase 2).
 *
 * Tablet menyimpan salinan data terakhir dari server (snapshot), lalu menerapkan event yang
 * belum dikonfirmasi server di atasnya. Aturan di sini sama dengan aturan server Fase 1
 * (lihat apps/api/src/lib/pos-ops.ts); server tetap sumber kebenaran dan memeriksa ulang.
 *
 * - `recomputeDetail` dipakai server dan tablet, supaya angka tagihan selalu sama persis.
 * - `applyPosEvent` mengubah state. Bila aturan dilanggar, melempar PosRuleError dan state
 *   tidak berubah (setiap event bekerja pada salinan tagihan, baru disimpan bila lolos).
 */
import { computeBill, paymentSummary, percentToBasisPoints, type PaymentStatus } from './money';
import { paidStillQueued, type CancelReasonCode } from './pos';
import type { ParsedPosEvent, PosEventPayload } from './pos-events';
import type {
  FloorRow,
  MenuResponse,
  OpenSessionSummary,
  PosBoardResponse,
  PosSnapshot,
  QueueItem,
  SessionDetail,
} from './pos-types';

/** Pelanggaran aturan POS. Bentuknya sama dengan error API supaya tampilannya seragam. */
export class PosRuleError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}
const rule = (status: number, code: string, message: string, fields?: Record<string, string>) => new PosRuleError(status, code, message, fields);

export interface PosLocalState {
  outlet: PosSnapshot['outlet'];
  settings: PosSnapshot['settings'];
  floors: PosSnapshot['floors'];
  menu: MenuResponse;
  sessions: Record<string, SessionDetail>;
}

export interface PosEventContext {
  eventId: string;
  actorName: string | null;
  /** Waktu efektif aksi (ISO). */
  at: string;
}

export function stateFromSnapshot(s: PosSnapshot): PosLocalState {
  return {
    outlet: s.outlet,
    settings: s.settings,
    floors: s.floors,
    menu: s.menu,
    sessions: Object.fromEntries(s.sessions.map((d) => [d.id, d])),
  };
}

// ---------------- Hitung ulang tagihan ----------------

/** Isi ulang semua angka turunan tagihan dari item, diskon aktif, pajak, dan pembayaran. */
export function recomputeDetail(d: SessionDetail): SessionDetail {
  const totals = computeBill(
    d.items.map((i) => ({ id: i.id, qty: i.qty, cancelledQty: i.cancelledQty, unitPrice: i.unitPrice })),
    d.discounts
      .filter((x) => x.status === 'ACTIVE')
      .map((x) => ({ id: x.id, orderItemId: x.orderItemId, kind: x.kind, value: x.kind === 'PERCENT' ? percentToBasisPoints(x.value) : x.value })),
    { enabled: d.tax.enabled, basisPoints: percentToBasisPoints(d.tax.ratePercent), base: d.tax.base },
    (d.charges ?? []).map((c) => ({ id: c.id, amount: c.amount })),
  );
  const lines = new Map(totals.lines.map((l) => [l.id, l]));
  const discAmount = new Map(totals.discounts.map((x) => [x.id, x.amount]));
  const pay = paymentSummary(totals.total, d.payments);
  return {
    ...d,
    items: d.items.map((i) => {
      const l = lines.get(i.id)!;
      return { ...i, activeQty: l.activeQty, gross: l.gross, discount: l.discount, net: l.net };
    }),
    discounts: d.discounts.map((x) => ({ ...x, amount: x.status === 'ACTIVE' ? (discAmount.get(x.id) ?? 0) : 0 })),
    totals: {
      subtotal: totals.subtotal,
      itemDiscount: totals.itemDiscount,
      billDiscount: totals.billDiscount,
      discountTotal: totals.discountTotal,
      taxAmount: totals.taxAmount,
      chargeTotal: totals.chargeTotal,
      total: totals.total,
      cancelledValue: totals.cancelledValue,
    },
    payment: {
      verified: pay.verified,
      pending: pay.pending,
      remaining: pay.remaining,
      unpaid: pay.unpaid,
      changeGiven: d.payments.filter((p) => p.status === 'VERIFIED').reduce((n, p) => n + (p.change ?? 0), 0),
    },
  };
}

const activeQty = (d: SessionDetail) => d.items.reduce((n, i) => n + (i.qty - i.cancelledQty), 0);

/** Sama dengan refreshTotals di server: total baru tidak boleh lebih kecil dari pembayaran tercatat. */
function assertPaymentsFit(d: SessionDetail): void {
  if (d.payment.remaining < 0) {
    throw rule(
      409,
      'PAYMENTS_EXCEED_TOTAL',
      `Sudah ada pembayaran Rp${fmt(d.payment.verified + d.payment.pending)}, lebih besar dari total baru Rp${fmt(d.totals.total)}. Batalkan pembayaran yang perlu dulu.`,
    );
  }
}

const fmt = (n: number) =>
  Math.abs(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Sama dengan trySettle di server: lunas bila pembayaran terverifikasi = total dan tak ada QRIS menunggu. */
function trySettle(d: SessionDetail, ctx: PosEventContext, allowZero = false): SessionDetail {
  if (activeQty(d) === 0) return d;
  if (d.totals.total === 0 && !allowZero) return d;
  const pay = paymentSummary(d.totals.total, d.payments as { amount: number; status: PaymentStatus }[]);
  if (!pay.isFullyPaid) return d;
  return { ...d, status: 'PAID', closedAt: ctx.at, closedByName: ctx.actorName };
}

// ---------------- Penerapan event ----------------

function sessionOf(st: PosLocalState, sessionId: string): SessionDetail {
  const s = st.sessions[sessionId];
  if (!s) throw rule(404, 'NOT_FOUND', 'Tagihan tidak ditemukan.');
  return structuredClone(s);
}

function requireOpen(s: SessionDetail): void {
  if (s.status === 'PAID') throw rule(409, 'SESSION_CLOSED', `Transaksi ${s.billNo} sudah lunas dan tidak bisa diubah.`);
  if (s.status === 'CANCELLED') throw rule(409, 'SESSION_CLOSED', `Transaksi ${s.billNo} sudah dibatalkan.`);
}

function findTable(st: PosLocalState, tableId: string) {
  for (const f of st.floors) {
    const t = f.tables.find((x) => x.id === tableId);
    if (t) return { table: t, floor: f };
  }
  return null;
}

function openSessionOnTable(st: PosLocalState, tableId: string): SessionDetail | undefined {
  return Object.values(st.sessions).find((s) => s.status === 'OPEN' && s.table?.id === tableId);
}

function setTableCleaning(st: PosLocalState, tableId: string, needsCleaning: boolean): PosLocalState {
  return {
    ...st,
    floors: st.floors.map((f) => ({ ...f, tables: f.tables.map((t) => (t.id === tableId ? { ...t, needsCleaning } : t)) })),
  };
}

const put = (st: PosLocalState, s: SessionDetail): PosLocalState => ({ ...st, sessions: { ...st.sessions, [s.id]: s } });

type Handler<T extends ParsedPosEvent['type']> = (st: PosLocalState, p: PosEventPayload<T>, ctx: PosEventContext) => PosLocalState;

const handlers: { [T in ParsedPosEvent['type']]: Handler<T> } = {
  'session.open'(st, p, ctx) {
    if (st.sessions[p.sessionId]) return st; // sudah ada (kiriman ulang)
    let table: SessionDetail['table'] = null;
    if (p.tableId) {
      const found = findTable(st, p.tableId);
      if (!found) throw rule(400, 'VALIDATION_ERROR', 'Meja tidak ditemukan atau nonaktif.', { tableId: 'Meja tidak ditemukan.' });
      const open = openSessionOnTable(st, p.tableId);
      if (open) throw rule(409, 'TABLE_OCCUPIED', `Meja ${found.table.code} sudah terisi (tagihan ${open.billNo}). Pesanan tambahan masuk ke tagihan itu.`);
      table = { id: found.table.id, code: found.table.code, floorName: found.floor.name };
    }
    const d: SessionDetail = recomputeDetail({
      id: p.sessionId,
      billNo: p.billNo,
      kind: p.kind,
      status: 'OPEN',
      table,
      customerName: p.customerName,
      guestCount: p.guestCount ?? null,
      openedAt: ctx.at,
      openedByName: ctx.actorName,
      closedAt: null,
      closedByName: null,
      cancelReason: null,
      tax: { enabled: p.tax.enabled, name: p.tax.name, ratePercent: p.tax.basisPoints / 100, base: p.tax.base },
      batches: [],
      items: [],
      cancellations: [],
      discounts: [],
      payments: [],
      moves: [],
      checks: [],
      prints: [],
      charges: [],
      booking: null,
      totals: { subtotal: 0, itemDiscount: 0, billDiscount: 0, discountTotal: 0, taxAmount: 0, chargeTotal: 0, total: 0, cancelledValue: 0 },
      payment: { verified: 0, pending: 0, remaining: 0, unpaid: 0, changeGiven: 0 },
    });
    const next = put(st, d);
    return p.tableId ? setTableCleaning(next, p.tableId, false) : next;
  },

  'order.send'(st, p, ctx) {
    const s = sessionOf(st, p.sessionId);
    if (s.batches.some((b) => b.id === p.batchId)) return st;
    requireOpen(s);
    const batchNo = s.batches.reduce((n, b) => Math.max(n, b.batchNo), 0) + 1;
    s.batches.push({ id: p.batchId, batchNo, sentAt: ctx.at, sentByName: ctx.actorName });
    for (const it of p.items) {
      s.items.push({
        id: it.itemId,
        batchId: p.batchId,
        batchNo,
        menuItemId: it.menuItemId,
        name: it.name,
        unitPrice: it.unitPrice,
        qty: it.qty,
        cancelledQty: 0,
        activeQty: it.qty,
        station: it.station,
        note: it.note,
        isDone: false,
        doneAt: null,
        doneByName: null,
        sentAt: ctx.at,
        gross: 0,
        discount: 0,
        net: 0,
      });
    }
    const d = recomputeDetail(s);
    assertPaymentsFit(d);
    return put(st, d);
  },

  'item.check'(st, p, ctx) {
    const s = sessionOf(st, p.sessionId);
    if (s.status === 'CANCELLED') throw rule(409, 'SESSION_CLOSED', 'Tagihan ini sudah dibatalkan.');
    const it = s.items.find((i) => i.id === p.itemId);
    if (!it) throw rule(404, 'NOT_FOUND', 'Item pesanan tidak ditemukan.');
    if (it.cancelledQty >= it.qty) throw rule(409, 'ITEM_CANCELLED', 'Item ini sudah dibatalkan.');
    if (it.isDone === p.checked) return st;
    it.isDone = p.checked;
    it.doneAt = p.checked ? ctx.at : null;
    it.doneByName = p.checked ? ctx.actorName : null;
    s.checks.push({ id: ctx.eventId, orderItemId: it.id, itemName: it.name, checked: p.checked, byName: ctx.actorName, at: ctx.at });
    return put(st, s);
  },

  'item.cancel'(st, p, ctx) {
    const s = sessionOf(st, p.sessionId);
    if (s.cancellations.some((c) => c.id === p.cancellationId)) return st;
    const it = s.items.find((i) => i.id === p.itemId);
    if (!it) throw rule(404, 'NOT_FOUND', 'Item pesanan tidak ditemukan.');
    requireOpen(s);
    const remaining = it.qty - it.cancelledQty;
    if (remaining <= 0) throw rule(409, 'ITEM_CANCELLED', 'Item ini sudah dibatalkan semua.');
    if (p.qty > remaining) throw rule(400, 'VALIDATION_ERROR', `Maksimal ${remaining}.`, { qty: `Maksimal ${remaining}.` });
    s.cancellations.push({
      id: p.cancellationId,
      orderItemId: it.id,
      itemName: it.name,
      qty: p.qty,
      reasonCode: p.reasonCode as CancelReasonCode,
      note: p.note,
      wasDone: it.isDone,
      value: p.qty * it.unitPrice,
      byName: ctx.actorName,
      at: ctx.at,
    });
    it.cancelledQty += p.qty;
    const d = recomputeDetail(s);
    assertPaymentsFit(d);
    return put(st, d);
  },

  'discount.add'(st, p, ctx) {
    const s = sessionOf(st, p.sessionId);
    if (s.discounts.some((x) => x.id === p.discountId)) return st;
    requireOpen(s);
    let itemName: string | null = null;
    if (p.orderItemId) {
      const it = s.items.find((i) => i.id === p.orderItemId);
      if (!it) throw rule(400, 'VALIDATION_ERROR', 'Item tidak ada di tagihan ini.', { orderItemId: 'Item tidak ditemukan.' });
      if (it.cancelledQty >= it.qty) throw rule(409, 'ITEM_CANCELLED', 'Item ini sudah dibatalkan.');
      itemName = it.name;
    }
    const target = p.orderItemId ?? null;
    if (s.discounts.some((x) => x.status === 'ACTIVE' && x.orderItemId === target)) {
      throw rule(409, 'DISCOUNT_EXISTS', 'Sudah ada diskon untuk tagihan/item ini. Hapus dulu bila ingin mengganti.');
    }
    s.discounts.push({
      id: p.discountId,
      orderItemId: target,
      itemName,
      kind: p.kind,
      value: p.value,
      amount: 0,
      reason: p.reason,
      byName: ctx.actorName,
      at: ctx.at,
      status: 'ACTIVE',
      removedByName: null,
      removedAt: null,
      removeReason: null,
    });
    const d = recomputeDetail(s);
    assertPaymentsFit(d);
    return put(st, d);
  },

  'discount.remove'(st, p, ctx) {
    const s = sessionOf(st, p.sessionId);
    const x = s.discounts.find((v) => v.id === p.discountId);
    if (!x) throw rule(404, 'NOT_FOUND', 'Diskon tidak ditemukan.');
    requireOpen(s);
    if (x.status !== 'ACTIVE') throw rule(409, 'ALREADY_REMOVED', 'Diskon ini sudah dihapus.');
    x.status = 'REMOVED';
    x.removedAt = ctx.at;
    x.removedByName = ctx.actorName;
    x.removeReason = p.reason;
    const d = recomputeDetail(s);
    assertPaymentsFit(d);
    return put(st, d);
  },

  'payment.add'(st, p, ctx) {
    const s = sessionOf(st, p.sessionId);
    if (s.payments.some((x) => x.id === p.paymentId)) return st;
    requireOpen(s);
    const cur = recomputeDetail(s);
    if (cur.totals.total !== p.expectedTotal) {
      throw rule(409, 'TOTAL_CHANGED', `Total tagihan berubah menjadi Rp${fmt(cur.totals.total)} (mungkin ada perubahan dari perangkat lain). Periksa lagi sebelum menerima uang.`);
    }
    if (activeQty(cur) === 0) throw rule(409, 'EMPTY_BILL', 'Tagihan belum berisi item aktif.');
    if (p.amount > cur.payment.remaining) {
      const msg = cur.payment.remaining === 0 ? 'Tagihan sudah tertutup oleh pembayaran yang ada.' : `Melebihi sisa tagihan Rp${fmt(cur.payment.remaining)}.`;
      throw rule(400, 'VALIDATION_ERROR', msg, { amount: msg });
    }
    const cash = p.method === 'CASH';
    cur.payments.push({
      id: p.paymentId,
      method: p.method,
      amount: p.amount,
      cashReceived: cash ? p.cashReceived! : null,
      change: cash ? p.cashReceived! - p.amount : null,
      status: cash ? 'VERIFIED' : 'PENDING_VERIFICATION',
      reference: cash ? null : p.reference,
      recordedByName: ctx.actorName,
      createdAt: ctx.at,
      verifiedByName: cash ? ctx.actorName : null,
      verifiedAt: cash ? ctx.at : null,
      cancelledByName: null,
      cancelledAt: null,
      cancelReason: null,
    });
    return put(st, trySettle(recomputeDetail(cur), ctx));
  },

  'payment.verify'(st, p, ctx) {
    const s = sessionOf(st, p.sessionId);
    const pay = s.payments.find((x) => x.id === p.paymentId);
    if (!pay) throw rule(404, 'NOT_FOUND', 'Pembayaran tidak ditemukan.');
    requireOpen(s);
    if (pay.status !== 'PENDING_VERIFICATION') throw rule(409, 'NOT_PENDING', 'Pembayaran ini tidak sedang menunggu verifikasi.');
    pay.status = 'VERIFIED';
    pay.verifiedAt = ctx.at;
    pay.verifiedByName = ctx.actorName;
    pay.reference = p.reference ?? pay.reference;
    return put(st, trySettle(recomputeDetail(s), ctx));
  },

  'payment.cancel'(st, p, ctx) {
    const s = sessionOf(st, p.sessionId);
    const pay = s.payments.find((x) => x.id === p.paymentId);
    if (!pay) throw rule(404, 'NOT_FOUND', 'Pembayaran tidak ditemukan.');
    requireOpen(s);
    if (pay.status === 'CANCELLED') throw rule(409, 'ALREADY_CANCELLED', 'Pembayaran ini sudah dibatalkan.');
    pay.status = 'CANCELLED';
    pay.cancelledAt = ctx.at;
    pay.cancelledByName = ctx.actorName;
    pay.cancelReason = p.reason;
    return put(st, recomputeDetail(s));
  },

  'session.move'(st, p, ctx) {
    const s = sessionOf(st, p.sessionId);
    if (s.moves.some((m) => m.id === p.moveId)) return st;
    requireOpen(s);
    if (s.kind !== 'DINE_IN' || !s.table) throw rule(400, 'NOT_DINE_IN', 'Takeaway tidak memakai meja.');
    if (s.table.id === p.toTableId) throw rule(400, 'SAME_TABLE', 'Pilih meja yang berbeda.', { toTableId: 'Meja sama.' });
    const to = findTable(st, p.toTableId);
    if (!to) throw rule(400, 'VALIDATION_ERROR', 'Meja tidak ditemukan atau nonaktif.', { tableId: 'Meja tidak ditemukan.' });
    if (openSessionOnTable(st, p.toTableId)) throw rule(409, 'TABLE_OCCUPIED', `Meja ${to.table.code} sedang terisi.`);
    s.moves.push({ id: p.moveId, fromTableCode: s.table.code, toTableCode: to.table.code, byName: ctx.actorName, at: ctx.at });
    s.table = { id: to.table.id, code: to.table.code, floorName: to.floor.name };
    return setTableCleaning(put(st, s), p.toTableId, false);
  },

  'session.update'(st, p) {
    const s = sessionOf(st, p.sessionId);
    requireOpen(s);
    s.customerName = p.customerName;
    s.guestCount = p.guestCount ?? null;
    return put(st, s);
  },

  'session.cancel'(st, p, ctx) {
    const s = sessionOf(st, p.sessionId);
    requireOpen(s);
    if (activeQty(s) > 0) throw rule(409, 'HAS_ACTIVE_ITEMS', 'Masih ada item aktif. Batalkan item satu per satu dengan alasan, atau selesaikan pembayaran.');
    if (s.payments.some((x) => x.status !== 'CANCELLED')) throw rule(409, 'HAS_PAYMENTS', 'Masih ada pembayaran tercatat. Batalkan pembayarannya dulu.');
    return put(st, { ...s, status: 'CANCELLED', cancelReason: p.reason, closedAt: ctx.at, closedByName: ctx.actorName });
  },

  'session.settle'(st, p, ctx) {
    const s = recomputeDetail(sessionOf(st, p.sessionId));
    requireOpen(s);
    if (s.totals.total !== 0) throw rule(409, 'NOT_ZERO', `Tagihan masih Rp${fmt(s.totals.total)}. Catat pembayarannya.`);
    const settled = trySettle(s, ctx, true);
    if (settled.status !== 'PAID') throw rule(409, 'NOTHING_TO_SETTLE', 'Tidak ada item aktif. Gunakan "Tutup tanpa transaksi".');
    return put(st, settled);
  },

  'receipt.print'(st, p, ctx) {
    const s = sessionOf(st, p.sessionId);
    if (s.prints.some((x) => x.id === p.printId)) return st;
    if (p.kind === 'BILL' && s.status !== 'OPEN') throw rule(409, 'SESSION_CLOSED', 'Tagihan sementara hanya untuk transaksi yang belum lunas.');
    if (p.kind === 'RECEIPT' && s.status !== 'PAID') throw rule(409, 'NOT_PAID', 'Struk lunas hanya untuk transaksi yang sudah lunas.');
    const isReprint = s.prints.some((x) => x.kind === p.kind);
    s.prints.push({ id: p.printId, kind: p.kind, isReprint, byName: ctx.actorName, at: ctx.at });
    return put(st, s);
  },

  'table.cleaning'(st, p) {
    if (!findTable(st, p.tableId)) throw rule(404, 'NOT_FOUND', 'Meja tidak ditemukan.');
    return setTableCleaning(st, p.tableId, p.needsCleaning);
  },
};

/** Terapkan satu event. Melempar PosRuleError bila melanggar aturan; state lama tidak berubah. */
export function applyPosEvent(st: PosLocalState, e: ParsedPosEvent, ctx: PosEventContext): PosLocalState {
  const h = handlers[e.type] as Handler<typeof e.type>;
  return h(st, e.payload as never, ctx);
}

/** Peringatan yang ditampilkan setelah membatalkan item yang sudah selesai dibuat. */
export function cancelWarning(before: SessionDetail, itemId: string): string | null {
  const it = before.items.find((i) => i.id === itemId);
  return it?.isDone ? 'Item ini sudah ditandai selesai. Pembatalan dicatat di laporan pengecualian Owner.' : null;
}

// ---------------- Papan POS dari state lokal ----------------

export function placeLabelOf(kind: SessionDetail['kind'], tableCode: string | null | undefined, customerName: string | null | undefined): string {
  if (kind === 'DINE_IN') return `Meja ${tableCode ?? '?'}`;
  return customerName ? `Takeaway · ${customerName}` : 'Takeaway';
}

function summary(s: SessionDetail): OpenSessionSummary {
  return {
    id: s.id,
    billNo: s.billNo,
    kind: s.kind,
    tableId: s.table?.id ?? null,
    tableCode: s.table?.code ?? null,
    customerName: s.customerName,
    guestCount: s.guestCount,
    openedAt: s.openedAt,
    total: s.totals.total,
    itemCount: s.items.reduce((n, i) => n + i.activeQty, 0),
    pendingQris: s.payments.filter((p) => p.status === 'PENDING_VERIFICATION').length,
  };
}

/** Bentuk sama dengan GET /api/pos/board supaya layar kasir tidak perlu tahu sumbernya. */
export function deriveBoard(st: PosLocalState, serverTime: string): PosBoardResponse {
  const sessions = Object.values(st.sessions);
  const open = sessions.filter((s) => s.status === 'OPEN');
  const byTable = new Map(open.filter((s) => s.table).map((s) => [s.table!.id, s]));
  const floors: FloorRow[] = [...st.floors]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map((f) => ({
      id: f.id,
      name: f.name,
      sortOrder: f.sortOrder,
      isActive: true,
      tables: [...f.tables]
        .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
        .map((t) => {
          const o = byTable.get(t.id);
          return {
            id: t.id,
            floorId: f.id,
            code: t.code,
            sortOrder: t.sortOrder,
            isActive: true,
            needsCleaning: t.needsCleaning,
            status: o ? 'OCCUPIED' : t.needsCleaning ? 'NEEDS_CLEANING' : 'AVAILABLE',
            openSession: o ? summary(o) : null,
          };
        }),
    }));
  const takeaways = open
    .filter((s) => s.kind === 'TAKEAWAY')
    .sort((a, b) => a.openedAt.localeCompare(b.openedAt))
    .map(summary);

  const queue: (QueueItem & { order: number })[] = [];
  for (const s of sessions) {
    const visible = s.status === 'OPEN' || (s.status === 'PAID' && paidStillQueued(s.closedAt, serverTime) && s.items.some((i) => !i.isDone && i.cancelledQty < i.qty));
    if (!visible) continue;
    const place = placeLabelOf(s.kind, s.table?.code, s.customerName);
    s.items.forEach((i, order) =>
      queue.push({
        order,
        id: i.id,
        sessionId: s.id,
        billNo: s.billNo,
        place,
        name: i.name,
        qty: i.qty,
        cancelledQty: i.cancelledQty,
        note: i.note,
        station: i.station,
        batchNo: i.batchNo,
        sentAt: i.sentAt,
        isDone: i.isDone,
        doneAt: i.doneAt,
        doneByName: i.doneByName,
        sessionStatus: s.status,
      }),
    );
  }
  queue.sort((a, b) => a.sentAt.localeCompare(b.sentAt) || a.sessionId.localeCompare(b.sessionId) || a.batchNo - b.batchNo || a.order - b.order);
  return { floors, takeaways, queue: queue.map(({ order: _o, ...q }) => q), serverTime };
}
