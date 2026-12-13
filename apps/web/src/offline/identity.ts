/**
 * Siapa yang sedang bekerja di Tablet POS offline (Fase 2).
 *
 * - Kunci pengguna yang sudah dibuka disimpan di sessionStorage tab ini (hilang saat tab ditutup).
 * - Untuk masuk saat internet mati, kunci disimpan terkunci dengan PIN di IndexedDB.
 *   Hanya pengguna yang pernah masuk dengan PIN di tablet ini saat online yang bisa masuk offline.
 * - Saat internet kembali, sesi server dilanjutkan untuk pengguna yang sama (tanda tangan tantangan).
 */
import { resumeChallengeString, type MeResponse, type PosSnapshot } from '@pos/shared';
import { api, ApiError } from '../lib/api';
import { hmacSign, unwrapWithPin, wrapWithPin, type WrappedKey } from './crypto';
import { reqP, tx } from './idb';
import type { Identity } from './engine';

const IDENTITY_KEY = 'cafe-pos.identity';
const LOGOUT_KEY = 'cafe-pos.logout-pending';
/** Batas salah PIN saat offline (PROPOSED, sama dengan server). */
export const OFFLINE_PIN_MAX_FAILS = 5;
export const OFFLINE_PIN_LOCK_MS = 5 * 60_000;

export interface StoredKey {
  userId: string;
  displayName: string;
  deviceId: string;
  wrapped: WrappedKey;
  fails: number;
  lockedUntil: number | null;
  savedAt: string;
}

export function getIdentity(): Identity | null {
  try {
    const raw = sessionStorage.getItem(IDENTITY_KEY);
    return raw ? (JSON.parse(raw) as Identity) : null;
  } catch {
    return null;
  }
}

export function setIdentity(i: Identity | null): void {
  if (i) sessionStorage.setItem(IDENTITY_KEY, JSON.stringify(i));
  else sessionStorage.removeItem(IDENTITY_KEY);
}

/** Keluar saat offline: sesi server ditutup begitu internet kembali. */
export function markLogoutPending(on: boolean): void {
  if (on) localStorage.setItem(LOGOUT_KEY, '1');
  else localStorage.removeItem(LOGOUT_KEY);
}
export const logoutPending = () => localStorage.getItem(LOGOUT_KEY) === '1';

export function identityFromMe(me: MeResponse, key: string): Identity {
  return {
    userId: me.user.id,
    displayName: me.user.displayName,
    username: me.user.username,
    isOwner: me.user.isOwner,
    employeeId: me.user.employeeId,
    permissions: me.permissions,
    key,
  };
}

/** Data "saya" saat offline, dari identitas + foto data terakhir. */
export function meFromIdentity(i: Identity, snap: PosSnapshot): MeResponse {
  const u = snap.users.find((x) => x.id === i.userId);
  return {
    user: { id: i.userId, username: i.username, displayName: u?.displayName ?? i.displayName, isOwner: i.isOwner, mustChangeCredential: false, employeeId: i.employeeId },
    permissions: u ? u.permissions : i.permissions,
    approvalScopes: [],
    outlet: snap.outlet,
  };
}

export async function fetchDeviceKey(): Promise<string> {
  return (await api.post<{ deviceKey: string }>('/quick-switch/key')).deviceKey;
}

// ---------------- Kunci terkunci PIN di perangkat ----------------

export async function storeWrappedKey(user: { userId: string; displayName: string }, deviceId: string, key: string, pin: string): Promise<void> {
  const wrapped = await wrapWithPin(key, pin);
  const row: StoredKey = { userId: user.userId, displayName: user.displayName, deviceId, wrapped, fails: 0, lockedUntil: null, savedAt: new Date().toISOString() };
  await tx(['keys'], 'readwrite', (t) => reqP(t.objectStore('keys').put(row)).then(() => undefined));
}

export async function removeWrappedKey(userId: string): Promise<void> {
  await tx(['keys'], 'readwrite', (t) => reqP(t.objectStore('keys').delete(userId)).then(() => undefined));
}

export async function storedKeys(): Promise<StoredKey[]> {
  return tx(['keys'], 'readonly', (t) => reqP(t.objectStore('keys').getAll()) as Promise<StoredKey[]>);
}

/** Pengguna yang bisa masuk dengan PIN saat offline di tablet ini. */
export async function offlineUsers(snap: PosSnapshot): Promise<{ userId: string; displayName: string; lockedUntil: string | null }[]> {
  const keys = await storedKeys();
  return keys
    .filter((k) => k.deviceId === snap.device.id)
    .map((k) => ({ k, u: snap.users.find((u) => u.id === k.userId) }))
    .filter(({ u }) => !!u && u.canWork && u.hasPin && !u.isOwner)
    .map(({ k, u }) => ({ userId: k.userId, displayName: u!.displayName, lockedUntil: k.lockedUntil && k.lockedUntil > Date.now() ? new Date(k.lockedUntil).toISOString() : null }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** Masuk dengan PIN tanpa internet: PIN benar = kunci terbuka. */
export async function offlinePinLogin(userId: string, pin: string, snap: PosSnapshot): Promise<Identity> {
  const keys = await storedKeys();
  const k = keys.find((x) => x.userId === userId && x.deviceId === snap.device.id);
  const u = snap.users.find((x) => x.id === userId);
  if (!k || !u || !u.canWork || !u.hasPin || u.isOwner) throw new ApiError(401, 'NO_OFFLINE_KEY', 'Pengguna ini belum bisa masuk saat offline di tablet ini.');
  if (k.lockedUntil && k.lockedUntil > Date.now()) {
    const mins = Math.ceil((k.lockedUntil - Date.now()) / 60_000);
    throw new ApiError(429, 'PIN_LOCKED', `PIN terkunci karena terlalu banyak salah. Coba lagi dalam ${mins} menit.`);
  }
  const key = await unwrapWithPin(k.wrapped, pin);
  if (!key) {
    const fails = k.fails + 1;
    const lock = fails >= OFFLINE_PIN_MAX_FAILS;
    const next: StoredKey = { ...k, fails: lock ? 0 : fails, lockedUntil: lock ? Date.now() + OFFLINE_PIN_LOCK_MS : null };
    await tx(['keys'], 'readwrite', (t) => reqP(t.objectStore('keys').put(next)).then(() => undefined));
    if (lock) throw new ApiError(429, 'PIN_LOCKED', `PIN salah ${OFFLINE_PIN_MAX_FAILS} kali. PIN dikunci ${OFFLINE_PIN_LOCK_MS / 60_000} menit.`);
    throw new ApiError(401, 'WRONG_PIN', `PIN salah. Sisa percobaan: ${OFFLINE_PIN_MAX_FAILS - fails}.`);
  }
  if (k.fails || k.lockedUntil) await tx(['keys'], 'readwrite', (t) => reqP(t.objectStore('keys').put({ ...k, fails: 0, lockedUntil: null })).then(() => undefined));
  return { userId: u.id, displayName: u.displayName, username: u.username, isOwner: u.isOwner, employeeId: null, permissions: u.permissions, key };
}

/** Lanjutkan sesi server untuk pengguna yang masuk dengan PIN saat offline. */
export async function resumeServerSession(i: Identity, deviceId: string): Promise<'ok' | 'denied' | 'network'> {
  try {
    const { challenge } = await api.post<{ challenge: string }>('/quick-switch/challenge');
    const sig = await hmacSign(i.key, resumeChallengeString(deviceId, i.userId, challenge));
    await api.post('/quick-switch/resume', { userId: i.userId, challenge, sig });
    return 'ok';
  } catch (err) {
    if (err instanceof ApiError && (err.isNetwork || err.status >= 500)) return 'network';
    return 'denied';
  }
}
