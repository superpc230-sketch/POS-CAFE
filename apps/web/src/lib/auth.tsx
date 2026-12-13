import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MeResponse, QuickSwitchStatus, SetupStatusResponse } from '@pos/shared';
import { api, ApiError, onApiError } from './api';
import { setOutletTimeZone } from './format';

type AuthState =
  | { status: 'loading' }
  | { status: 'unreachable'; message: string }
  | { status: 'setup' }
  | { status: 'anonymous' }
  | { status: 'ready'; me: MeResponse };

interface AuthContextValue {
  state: AuthState;
  /** Status Tablet POS bersama (Quick Switch PIN). null = belum dimuat. */
  quick: QuickSwitchStatus | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [quick, setQuick] = useState<QuickSwitchStatus | null>(null);

  const loadQuick = useCallback(async () => {
    try {
      setQuick(await api.get<QuickSwitchStatus>('/quick-switch'));
    } catch {
      setQuick(null);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const setup = await api.get<SetupStatusResponse>('/setup/status');
      if (setup.setupRequired) return setState({ status: 'setup' });
      await loadQuick();
      const me = await api.get<MeResponse>('/auth/me');
      setOutletTimeZone(me.outlet.timezone);
      setState({ status: 'ready', me });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return setState({ status: 'anonymous' });
      setState({ status: 'unreachable', message: err instanceof ApiError ? err.message : 'Tidak dapat memuat aplikasi.' });
    }
  }, [loadQuick]);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      await loadQuick();
      setState({ status: 'anonymous' });
    }
  }, [loadQuick]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Sesi dicabut / kedaluwarsa di tengah pemakaian → kembali ke halaman masuk.
  useEffect(
    () =>
      onApiError((err) => {
        if (err.status === 401) {
          setState((s) => (s.status === 'ready' ? { status: 'anonymous' } : s));
          void loadQuick();
        }
        if (err.code === 'MUST_CHANGE_CREDENTIAL') void refresh();
      }),
    [refresh, loadQuick],
  );

  const value = useMemo(() => ({ state, quick, refresh, logout }), [state, quick, refresh, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth harus di dalam AuthProvider');
  return ctx;
}

/** Hanya dipakai di halaman yang sudah login. */
export function useMe(): MeResponse {
  const { state } = useAuth();
  if (state.status !== 'ready') throw new Error('Belum login');
  return state.me;
}

export function can(me: MeResponse, permission: string) {
  return me.user.isOwner || me.permissions.includes(permission);
}

export function canAny(me: MeResponse, permissions: readonly string[]) {
  return me.user.isOwner || permissions.some((p) => me.permissions.includes(p));
}

/** Izin yang membuat seseorang bisa membuka layar POS. */
export const POS_PERMISSIONS = ['pos.order.manage', 'pos.queue.check', 'pos.payment.take', 'pos.history.view', 'pos.reports.view'] as const;
