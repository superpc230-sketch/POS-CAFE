import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { MeResponse, QuickSwitchStatus, SetupStatusResponse } from '@pos/shared';
import { api, ApiError, onApiError } from './api';
import { setOutletTimeZone } from './format';
import { getEngine, type EngineStatus, type PosEngine } from '../offline/engine';
import {
  fetchDeviceKey,
  getIdentity,
  identityFromMe,
  logoutPending,
  markLogoutPending,
  meFromIdentity,
  offlinePinLogin,
  resumeServerSession,
  setIdentity,
  storeWrappedKey,
} from '../offline/identity';

type AuthState =
  | { status: 'loading' }
  | { status: 'unreachable'; message: string }
  | { status: 'setup' }
  /** offline: server tidak terjangkau, tapi tablet ini bisa masuk dengan PIN tanpa internet. */
  | { status: 'anonymous'; offline: boolean }
  /** offline: bekerja tanpa server (Tablet POS offline). */
  | { status: 'ready'; me: MeResponse; offline: boolean };

interface AuthContextValue {
  state: AuthState;
  /** Status Tablet POS bersama (Quick Switch PIN). null = belum dimuat / offline. */
  quick: QuickSwitchStatus | null;
  /** Mesin Tablet POS offline bila perangkat ini Tablet POS offline. */
  tablet: PosEngine | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  /** Setelah masuk PIN online: simpan kunci offline terkunci PIN ini. */
  afterPinLogin: (user: { userId: string; displayName: string }, pin: string) => Promise<void>;
  /** Masuk dengan PIN tanpa internet. */
  offlineLogin: (userId: string, pin: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const isNetworkish = (err: unknown) => err instanceof ApiError && (err.isNetwork || err.status >= 500);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [quick, setQuick] = useState<QuickSwitchStatus | null>(null);
  const [tablet, setTablet] = useState<PosEngine | null>(null);
  const refreshing = useRef<Promise<void> | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const loadQuick = useCallback(async (): Promise<QuickSwitchStatus | null> => {
    try {
      const q = await api.get<QuickSwitchStatus>('/quick-switch');
      setQuick(q);
      return q;
    } catch (err) {
      setQuick(null);
      if (isNetworkish(err)) throw err;
      return null;
    }
  }, []);

  /** Masuk mode offline bila tablet ini Tablet POS offline yang sudah punya foto data. */
  const goOffline = useCallback(async (engine: PosEngine | null, message: string) => {
    if (engine && engine.status.role && engine.snapshot) {
      engine.start();
      engine.setSessionActive(false);
      setTablet(engine);
      setOutletTimeZone(engine.snapshot.outlet.timezone);
      const ident = getIdentity();
      setState(ident ? { status: 'ready', me: meFromIdentity(ident, engine.snapshot), offline: true } : { status: 'anonymous', offline: true });
      return;
    }
    setState({ status: 'unreachable', message });
  }, []);

  const doRefresh = useCallback(async () => {
    const engine = await getEngine();
    try {
      const setup = await api.get<SetupStatusResponse>('/setup/status');
      if (setup.setupRequired) return setState({ status: 'setup' });
      if (logoutPending()) {
        await api.post('/auth/logout').catch(() => undefined);
        markLogoutPending(false);
      }
      let q = await loadQuick();
      const device = q?.device ?? null;
      if (engine && device) await engine.setRole(device.isOfflinePos);
      const isTablet = !!engine && !!device?.isOfflinePos;
      // Antrean lama tetap dikirim walau peran offline sudah dipindah ke tablet lain.
      if (engine && (isTablet || engine.rows.some((r) => r.state === 'pending'))) engine.start();

      let me: MeResponse | null = null;
      try {
        me = await api.get<MeResponse>('/auth/me');
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 401)) throw err;
      }

      // Pengguna yang masuk dengan PIN saat offline: lanjutkan sesi server untuk orang yang sama.
      const ident = getIdentity();
      if (isTablet && ident && (!me || me.user.id !== ident.userId)) {
        const r = ident.isOwner ? 'denied' : await resumeServerSession(ident, device!.id);
        if (r === 'network') return goOffline(engine, 'Tidak tersambung ke server.');
        if (r === 'ok') {
          me = await api.get<MeResponse>('/auth/me');
          q = await loadQuick();
        } else {
          setIdentity(null);
          if (me) await api.post('/auth/logout').catch(() => undefined);
          me = null;
        }
      }
      if (!me) {
        setIdentity(null);
        engine?.setSessionActive(false);
        setTablet(isTablet ? engine : null);
        return setState({ status: 'anonymous', offline: false });
      }
      setOutletTimeZone(me.outlet.timezone);
      if (isTablet && !me.user.mustChangeCredential) {
        const cur = getIdentity();
        const key = cur && cur.userId === me.user.id ? cur.key : await fetchDeviceKey().catch(() => null);
        setIdentity(key ? identityFromMe(me, key) : null);
        engine!.setSessionActive(true);
        void engine!.refreshSnapshot(true).catch(() => undefined);
      } else {
        setIdentity(null);
        engine?.setSessionActive(false);
      }
      setTablet(isTablet ? engine : null);
      setState({ status: 'ready', me, offline: false });
    } catch (err) {
      if (isNetworkish(err)) return goOffline(engine, err instanceof ApiError ? err.message : 'Tidak tersambung ke server.');
      setState({ status: 'unreachable', message: err instanceof ApiError ? err.message : 'Tidak dapat memuat aplikasi.' });
    }
  }, [loadQuick, goOffline]);

  const refresh = useCallback(() => {
    refreshing.current ??= doRefresh().finally(() => {
      refreshing.current = null;
    });
    return refreshing.current;
  }, [doRefresh]);

  const logout = useCallback(async () => {
    setIdentity(null);
    tablet?.setSessionActive(false);
    try {
      await api.post('/auth/logout');
      await loadQuick().catch(() => null);
      setState({ status: 'anonymous', offline: false });
    } catch (err) {
      if (isNetworkish(err) && tablet?.snapshot) {
        // Sesi server ditutup otomatis begitu internet kembali.
        markLogoutPending(true);
        setState({ status: 'anonymous', offline: true });
        return;
      }
      await loadQuick().catch(() => null);
      setState({ status: 'anonymous', offline: false });
    }
  }, [loadQuick, tablet]);

  const afterPinLogin = useCallback(async (user: { userId: string; displayName: string }, pin: string) => {
    const engine = await getEngine();
    const q = await loadQuick().catch(() => null);
    if (!engine || !q?.device?.isOfflinePos) return;
    try {
      const key = await fetchDeviceKey();
      await storeWrappedKey(user, q.device.id, key, pin);
      setIdentity({ userId: user.userId, displayName: user.displayName, username: '', isOwner: false, employeeId: null, permissions: [], key });
    } catch {
      // Tidak fatal: pengguna tetap bisa bekerja online; masuk offline tersedia setelah masuk PIN berikutnya.
    }
  }, [loadQuick]);

  const offlineLogin = useCallback(async (userId: string, pin: string) => {
    const engine = await getEngine();
    if (!engine?.snapshot) throw new ApiError(0, 'NETWORK', 'Tablet ini belum siap dipakai offline.');
    const ident = await offlinePinLogin(userId, pin, engine.snapshot);
    setIdentity(ident);
    setTablet(engine);
    setState({ status: 'ready', me: meFromIdentity(ident, engine.snapshot), offline: true });
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Sesi dicabut / kedaluwarsa di tengah pemakaian → kembali ke halaman masuk.
  useEffect(
    () =>
      onApiError((err) => {
        const s = stateRef.current;
        // Saat bekerja offline, 401 dari server ditangani oleh penyambungan ulang (lanjut sesi).
        if (err.status === 401 && s.status === 'ready' && !s.offline) {
          setState({ status: 'anonymous', offline: false });
          setIdentity(null);
          void loadQuick().catch(() => null);
        }
        if (err.code === 'MUST_CHANGE_CREDENTIAL') void refresh();
      }),
    [refresh, loadQuick],
  );

  // Internet kembali saat bekerja offline → sambungkan lagi ke server (lanjut sesi, ambil data terbaru).
  const offlineNow = (state.status === 'ready' || state.status === 'anonymous') && state.offline;
  useEffect(() => {
    if (!offlineNow) return;
    const retry = () => void refresh();
    const unsub = tablet?.subscribe(() => {
      if (tablet.status.online) retry();
    });
    window.addEventListener('online', retry);
    const t = setInterval(retry, 15_000);
    return () => {
      unsub?.();
      window.removeEventListener('online', retry);
      clearInterval(t);
    };
  }, [offlineNow, tablet, refresh]);

  const value = useMemo(() => ({ state, quick, tablet, refresh, logout, afterPinLogin, offlineLogin }), [state, quick, tablet, refresh, logout, afterPinLogin, offlineLogin]);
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

/** Sedang bekerja tanpa server (Tablet POS offline). */
export function useOfflineMode(): boolean {
  const { state } = useAuth();
  return state.status === 'ready' && state.offline;
}

/** Status mesin Tablet POS (online/offline, antrean, sinkron terakhir). null bila bukan Tablet POS offline. */
export function useTabletStatus(): EngineStatus | null {
  const { tablet } = useAuth();
  const subscribe = useCallback((fn: () => void) => (tablet ? tablet.subscribe(fn) : () => undefined), [tablet]);
  useSyncExternalStore(subscribe, () => tablet?.version ?? 0);
  return tablet ? tablet.status : null;
}

export function can(me: MeResponse, permission: string) {
  return me.user.isOwner || me.permissions.includes(permission);
}

export function canAny(me: MeResponse, permissions: readonly string[]) {
  return me.user.isOwner || permissions.some((p) => me.permissions.includes(p));
}

/** Owner atau yang diberi wewenang approval "Selesaikan konflik sinkronisasi tablet". */
export function canResolveSync(me: MeResponse) {
  return me.user.isOwner || me.approvalScopes.includes('pos.sync_conflict.resolve');
}

/** Izin yang membuat seseorang bisa membuka layar POS. */
export const POS_PERMISSIONS = ['pos.order.manage', 'pos.queue.check', 'pos.payment.take', 'pos.history.view', 'pos.reports.view'] as const;
