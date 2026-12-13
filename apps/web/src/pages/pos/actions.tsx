/**
 * Aksi kasir. Dua cara kerja dengan tampilan yang sama:
 * - remote : perangkat biasa → langsung ke server (Fase 1).
 * - local  : Tablet POS offline → lewat antrean di tablet (Fase 2), bisa tanpa internet.
 */
import { createContext, useContext } from 'react';
import { cancelWarning, PosRuleError, type PosEventType, type SessionDetail, type SettingsResponse } from '@pos/shared';
import { api, ApiError } from '../../lib/api';
import { newClientId } from '../../lib/ids';
import type { PosEngine } from '../../offline/engine';
import { getIdentity } from '../../offline/identity';

export interface PaymentInput {
  id: string;
  method: 'CASH' | 'QRIS';
  amount: number;
  cashReceived: number | null;
  reference: string | null;
  expectedTotal: number;
}

export interface PosActions {
  /** true = Tablet POS offline (lewat antrean). */
  local: boolean;
  /** QRIS bisa dipakai sekarang (butuh internet). */
  qrisAvailable: () => boolean;
  openSession(input: { id: string; kind: 'DINE_IN' | 'TAKEAWAY'; tableId: string | null; customerName: string | null; guestCount: number | null }): Promise<SessionDetail>;
  sendBatch(sessionId: string, input: { id: string; items: { menuItemId: string; qty: number; note: string | null }[] }): Promise<SessionDetail>;
  checkItem(sessionId: string, itemId: string, checked: boolean): Promise<void>;
  cancelItem(sessionId: string, itemId: string, input: { qty: number; reasonCode: string; note: string | null }): Promise<{ detail: SessionDetail; warning: string | null }>;
  addDiscount(sessionId: string, input: { orderItemId: string | null; kind: 'PERCENT' | 'AMOUNT'; value: number; reason: string }): Promise<SessionDetail>;
  removeDiscount(sessionId: string, discountId: string, reason: string): Promise<SessionDetail>;
  addPayment(sessionId: string, input: PaymentInput): Promise<SessionDetail>;
  verifyPayment(sessionId: string, paymentId: string): Promise<SessionDetail>;
  cancelPayment(sessionId: string, paymentId: string, reason: string): Promise<SessionDetail>;
  moveSession(sessionId: string, toTableId: string): Promise<SessionDetail>;
  updateSession(sessionId: string, input: { customerName: string | null; guestCount: number | null }): Promise<SessionDetail>;
  cancelSession(sessionId: string, reason: string): Promise<SessionDetail>;
  settleZero(sessionId: string): Promise<SessionDetail>;
  /** Pakai DP booking sebagai pembayaran (butuh internet: DP dicatat di server). */
  applyDeposit(sessionId: string, input: { paymentId: string; expectedTotal: number }): Promise<SessionDetail>;
  print(sessionId: string, kind: 'BILL' | 'RECEIPT'): Promise<{ detail: SessionDetail; isReprint: boolean }>;
  setCleaning(tableId: string, needsCleaning: boolean): Promise<void>;
  getSession(sessionId: string): Promise<SessionDetail>;
  settings(): Promise<SettingsResponse>;
}

export const remoteActions: PosActions = {
  local: false,
  qrisAvailable: () => true,
  openSession: (input) => api.post<SessionDetail>('/pos/sessions', input),
  sendBatch: (sid, input) => api.post<SessionDetail>(`/pos/sessions/${sid}/batches`, input),
  checkItem: async (_sid, itemId, checked) => {
    await api.post(`/pos/items/${itemId}/check`, { checked });
  },
  cancelItem: async (_sid, itemId, input) => {
    const { warning, ...detail } = await api.post<SessionDetail & { warning: string | null }>(`/pos/items/${itemId}/cancel`, input);
    return { detail, warning };
  },
  addDiscount: (sid, input) => api.post<SessionDetail>(`/pos/sessions/${sid}/discounts`, input),
  removeDiscount: (_sid, discountId, reason) => api.post<SessionDetail>(`/pos/discounts/${discountId}/remove`, { reason }),
  addPayment: (sid, input) => api.post<SessionDetail>(`/pos/sessions/${sid}/payments`, input),
  verifyPayment: (_sid, paymentId) => api.post<SessionDetail>(`/pos/payments/${paymentId}/verify`, {}),
  cancelPayment: (_sid, paymentId, reason) => api.post<SessionDetail>(`/pos/payments/${paymentId}/cancel`, { reason }),
  moveSession: (sid, toTableId) => api.post<SessionDetail>(`/pos/sessions/${sid}/move`, { toTableId }),
  updateSession: (sid, input) => api.patch<SessionDetail>(`/pos/sessions/${sid}`, input),
  cancelSession: (sid, reason) => api.post<SessionDetail>(`/pos/sessions/${sid}/cancel`, { reason }),
  settleZero: (sid) => api.post<SessionDetail>(`/pos/sessions/${sid}/settle`, {}),
  applyDeposit: (sid, input) => api.post<SessionDetail>(`/pos/sessions/${sid}/deposit`, input),
  print: (sid, kind) => api.post<{ isReprint: boolean; detail: SessionDetail }>(`/pos/sessions/${sid}/prints`, { kind }),
  setCleaning: async (tableId, needsCleaning) => {
    await api.post(`/pos/tables/${tableId}/cleaning`, { needsCleaning });
  },
  getSession: (sid) => api.get<SessionDetail>(`/pos/sessions/${sid}`),
  settings: () => api.get<SettingsResponse>('/settings'),
};

/** Pelanggaran aturan di tablet ditampilkan sama seperti penolakan dari server. */
function asApiError(err: unknown): unknown {
  if (err instanceof PosRuleError) return new ApiError(err.status, err.code, err.message, err.fields);
  return err;
}

export function localActions(engine: PosEngine): PosActions {
  const identity = () => {
    const i = getIdentity();
    if (!i) throw new ApiError(401, 'NO_IDENTITY', 'Masuk ulang dengan PIN atau password untuk melanjutkan.');
    return i;
  };
  const session = (sid: string) => {
    const d = engine.state?.sessions[sid];
    if (!d) throw new ApiError(404, 'NOT_FOUND', 'Tagihan tidak ditemukan di tablet ini.');
    return d;
  };
  const run = async (type: PosEventType, payload: Record<string, unknown>, sid: string | null, fresh = false): Promise<SessionDetail> => {
    try {
      const st = await engine.dispatch(identity(), type, payload, { fresh });
      return sid ? st.sessions[sid]! : (undefined as never);
    } catch (err) {
      throw asApiError(err);
    }
  };
  return {
    local: true,
    qrisAvailable: () => engine.status.online,
    openSession: (input) =>
      run('session.open', { sessionId: input.id, kind: input.kind, tableId: input.tableId, customerName: input.customerName, guestCount: input.guestCount }, input.id, true),
    sendBatch: (sid, input) => {
      const menu = new Map((engine.state?.menu.items ?? []).map((m) => [m.id, m]));
      const items = input.items.map((l) => {
        const m = menu.get(l.menuItemId);
        if (!m) throw new ApiError(400, 'MENU_UNAVAILABLE', 'Menu tidak dikenal. Tunggu data menu terbaru.');
        return { itemId: newClientId(), menuItemId: m.id, name: m.name, unitPrice: m.price, station: m.station, qty: l.qty, note: l.note };
      });
      return run('order.send', { sessionId: sid, batchId: input.id, items }, sid);
    },
    checkItem: async (sid, itemId, checked) => {
      await run('item.check', { sessionId: sid, itemId, checked }, sid);
    },
    cancelItem: async (sid, itemId, input) => {
      const before = session(sid);
      const detail = await run('item.cancel', { sessionId: sid, itemId, cancellationId: newClientId(), ...input }, sid);
      return { detail, warning: cancelWarning(before, itemId) };
    },
    addDiscount: (sid, input) => run('discount.add', { sessionId: sid, discountId: newClientId(), ...input }, sid),
    removeDiscount: (sid, discountId, reason) => run('discount.remove', { sessionId: sid, discountId, reason }, sid),
    addPayment: (sid, input) =>
      run(
        'payment.add',
        { sessionId: sid, paymentId: input.id, method: input.method, amount: input.amount, cashReceived: input.cashReceived, reference: input.reference, expectedTotal: input.expectedTotal },
        sid,
        true,
      ),
    verifyPayment: (sid, paymentId) => run('payment.verify', { sessionId: sid, paymentId, reference: null }, sid, true),
    cancelPayment: (sid, paymentId, reason) => run('payment.cancel', { sessionId: sid, paymentId, reason }, sid),
    moveSession: (sid, toTableId) => run('session.move', { sessionId: sid, moveId: newClientId(), toTableId }, sid),
    updateSession: (sid, input) => run('session.update', { sessionId: sid, ...input }, sid),
    cancelSession: (sid, reason) => run('session.cancel', { sessionId: sid, reason }, sid),
    settleZero: (sid) => run('session.settle', { sessionId: sid }, sid),
    applyDeposit: async (sid, input) => {
      // DP tersimpan di server, jadi hanya bisa saat online dan setelah semua aksi tablet terkirim
      // (supaya total tagihan di tablet sama dengan di server).
      if (!engine.status.online) throw new ApiError(0, 'NETWORK', 'DP booking hanya bisa dipakai saat internet tersambung.');
      if (engine.status.pending > 0) throw new ApiError(409, 'PENDING_EVENTS', 'Tunggu sampai semua aksi tablet terkirim, lalu coba lagi.');
      await api.post<SessionDetail>(`/pos/sessions/${sid}/deposit`, input);
      await engine.refreshSnapshot(true);
      return session(sid);
    },
    print: async (sid, kind) => {
      const printId = newClientId();
      const detail = await run('receipt.print', { sessionId: sid, printId, kind }, sid);
      return { detail, isReprint: detail.prints.find((p) => p.id === printId)?.isReprint ?? false };
    },
    setCleaning: async (tableId, needsCleaning) => {
      await run('table.cleaning', { tableId, needsCleaning }, null);
    },
    getSession: async (sid) => session(sid),
    settings: async () => {
      if (!engine.snapshot) throw new ApiError(503, 'NOT_READY', 'Data pengaturan belum ada di tablet ini.');
      return engine.snapshot.settings;
    },
  };
}

export const PosActionsContext = createContext<PosActions>(remoteActions);
export const usePosActions = () => useContext(PosActionsContext);
