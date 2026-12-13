import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MeResponse, SetupStatusResponse } from '@pos/shared';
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
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  const refresh = useCallback(async () => {
    try {
      const setup = await api.get<SetupStatusResponse>('/setup/status');
      if (setup.setupRequired) return setState({ status: 'setup' });
      const me = await api.get<MeResponse>('/auth/me');
      setOutletTimeZone(me.outlet.timezone);
      setState({ status: 'ready', me });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return setState({ status: 'anonymous' });
      setState({ status: 'unreachable', message: err instanceof ApiError ? err.message : 'Tidak dapat memuat aplikasi.' });
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      setState({ status: 'anonymous' });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Sesi dicabut / kedaluwarsa di tengah pemakaian → kembali ke halaman masuk.
  useEffect(
    () =>
      onApiError((err) => {
        if (err.status === 401) setState((s) => (s.status === 'ready' ? { status: 'anonymous' } : s));
        if (err.code === 'MUST_CHANGE_CREDENTIAL') void refresh();
      }),
    [refresh],
  );

  const value = useMemo(() => ({ state, refresh, logout }), [state, refresh, logout]);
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
