/**
 * Mesin Tablet POS offline (Fase 2, doc 07).
 *
 * Semua aksi kasir di Tablet POS offline — online maupun offline — lewat jalur yang sama:
 *   1. Aksi diperiksa dengan aturan POS yang sama dengan server (packages/shared/pos-local).
 *   2. Bila lolos, aksi ditulis sebagai event bertanda tangan ke antrean di perangkat (IndexedDB)
 *      dan langsung tampil di layar.
 *   3. Antrean dikirim ke server berurutan. Kiriman ulang aman (id event = kunci idempoten).
 *      Hasil: diterapkan / konflik / tertahan / ditolak. Gangguan → dicoba lagi otomatis.
 *   4. Foto data dari server (menu, meja, tagihan) diambil berkala; layar = foto + antrean
 *      yang belum masuk ke foto.
 * Antrean tidak pernah dihapus sebelum server menyimpan event-nya.
 */
import {
  applyPosEvent,
  canonicalEventString,
  parsePosEvent,
  PosRuleError,
  POS_EVENT_PERMISSIONS,
  POS_EVENT_VERSION,
  POS_SYNC_MAX_EVENTS,
  stateFromSnapshot,
  type PosEventEnvelope,
  type PosEventType,
  type PosLocalState,
  type PosSnapshot,
  type PosSnapshotResponse,
  type PosSyncResponse,
  type PosSyncResult,
  type UnsignedPosEvent,
} from '@pos/shared';
import { newClientId } from '../lib/ids';
import { cryptoAvailable, hmacSign } from './crypto';
import { getMeta, idbAvailable, reqP, setMeta, tx } from './idb';

export const APP_VERSION = '2.0.0';
const SNAPSHOT_INTERVAL_ACTIVE_MS = 5_000;
const SNAPSHOT_INTERVAL_IDLE_MS = 30_000;
const HEARTBEAT_MS = 60_000;
const TICK_MS = 5_000;

/** Pengguna yang sedang bekerja di tablet, dengan kunci yang sudah dibuka. */
export interface Identity {
  userId: string;
  displayName: string;
  username: string;
  isOwner: boolean;
  employeeId: string | null;
  permissions: string[];
  /** Kunci HMAC (base64url). Hanya di sessionStorage tab ini. */
  key: string;
}

export interface OutboxRow {
  seq: number;
  id: string;
  type: PosEventType;
  actorUserId: string;
  actorName: string;
  envelope: PosEventEnvelope;
  state: 'pending' | 'sent';
  result: PosSyncResult | null;
  createdAt: string;
}

export interface EngineStatus {
  /** Foto data sudah ada di perangkat. */
  ready: boolean;
  online: boolean;
  syncing: boolean;
  pending: number;
  lastSyncAt: string | null;
  lastError: string | null;
  /** Jumlah aksi dari tablet ini yang menunggu keputusan Owner (konflik/tertahan/ditolak). */
  issues: number;
  /** Event yang baru saja dijawab server dengan konflik/ditolak (belum tercermin di foto). */
  problems: OutboxRow[];
  /** Server minta login ulang untuk mengambil foto data. */
  sessionNeeded: boolean;
  /** Tablet ini (masih) Tablet POS offline. */
  role: boolean;
  snapshotAt: string | null;
}

interface SyncMeta {
  lastSyncAt: string | null;
  lastError: string | null;
  clockOffsetMs: number;
}

async function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) return navigator.locks.request(name, () => fn()) as Promise<T>;
  return fn();
}

class NetworkError extends Error {}
class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function fetchJson<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new NetworkError('Tidak tersambung ke server.');
  }
  // 502/503/504 dari proxy = server belum bisa dihubungi (sama dengan offline).
  if (res.status === 502 || res.status === 503 || res.status === 504) throw new NetworkError('Server belum bisa dihubungi.');
  const data = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  if (!res.ok) throw new HttpError(res.status, data?.error?.code ?? `HTTP_${res.status}`, data?.error?.message ?? 'Permintaan ditolak server.');
  return data as T;
}

/** Tanggal lokal cafe (YYMMDD) untuk nomor tagihan. */
function localDay(at: Date, timezone: string): string {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  return s.slice(2, 4) + s.slice(5, 7) + s.slice(8, 10);
}

export class PosEngine {
  snapshot: PosSnapshot | null = null;
  rows: OutboxRow[] = [];
  state: PosLocalState | null = null;
  status: EngineStatus = {
    ready: false,
    online: typeof navigator === 'undefined' ? true : navigator.onLine,
    syncing: false,
    pending: 0,
    lastSyncAt: null,
    lastError: null,
    issues: 0,
    problems: [],
    sessionNeeded: false,
    role: false,
    snapshotAt: null,
  };
  /** Naik setiap ada perubahan (untuk React). */
  version = 0;
  private listeners = new Set<() => void>();
  private clockOffsetMs = 0;
  private bills: Record<string, number> = {};
  private lastSeq = 0;
  private channel: BroadcastChannel | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private syncing: Promise<void> | null = null;
  private snapshotting: Promise<void> | null = null;
  private lastSnapshotTry = 0;
  private lastHeartbeat = 0;
  private activeViews = 0;
  sessionActive = false;

  // ---------------- Muat & perhatikan perubahan ----------------

  async load(): Promise<void> {
    await this.reloadFromDb();
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel('cafe-pos-engine');
      this.channel.onmessage = () => void this.reloadFromDb().then(() => this.emit(false));
    }
    this.emit(false);
  }

  private async reloadFromDb(): Promise<void> {
    const [snapshot, rows, sync, seq, bills, role] = await tx(['meta', 'outbox'], 'readonly', async (t) => {
      const meta = t.objectStore('meta');
      return Promise.all([
        reqP(meta.get('snapshot')) as Promise<PosSnapshot | undefined>,
        reqP(t.objectStore('outbox').getAll()) as Promise<OutboxRow[]>,
        reqP(meta.get('sync')) as Promise<SyncMeta | undefined>,
        reqP(meta.get('seq')) as Promise<number | undefined>,
        reqP(meta.get('bills')) as Promise<Record<string, number> | undefined>,
        reqP(meta.get('role')) as Promise<boolean | undefined>,
      ]);
    });
    this.snapshot = snapshot ?? null;
    this.rows = rows.sort((a, b) => a.seq - b.seq);
    this.clockOffsetMs = sync?.clockOffsetMs ?? 0;
    this.lastSeq = seq ?? 0;
    this.bills = bills ?? {};
    this.status = {
      ...this.status,
      lastSyncAt: sync?.lastSyncAt ?? this.status.lastSyncAt,
      lastError: sync?.lastError ?? null,
      role: role ?? snapshot?.device.isOfflinePos ?? false,
    };
    this.rebuild();
  }

  /** Layar = foto data server + event yang belum tercermin di foto. */
  private rebuild(): void {
    const snap = this.snapshot;
    const pending = this.rows.filter((r) => r.state === 'pending').length;
    const problems = this.rows.filter((r) => r.state === 'sent' && r.result && r.result.status !== 'APPLIED');
    // Masalah yang sama bisa ada di antrean (jawaban server) dan di foto data: hitung sekali.
    const issueIds = new Set(snap?.issues.map((i) => i.id) ?? []);
    const issues = issueIds.size + problems.filter((p) => !issueIds.has(p.id)).length;
    this.status = { ...this.status, ready: !!snap, pending, problems, issues, snapshotAt: snap?.serverTime ?? null };
    if (!snap) {
      this.state = null;
      return;
    }
    let st = stateFromSnapshot(snap);
    for (const r of this.rows) {
      const replay = r.state === 'pending' || (r.result?.status === 'APPLIED' && r.seq > snap.lastSeq);
      if (!replay) continue;
      const parsed = parsePosEvent(r.type, r.envelope.payload);
      if (!parsed.ok) continue;
      try {
        st = applyPosEvent(st, parsed.event, { eventId: r.id, actorName: r.actorName, at: new Date(Date.parse(r.envelope.deviceTime) + r.envelope.clockOffsetMs).toISOString() });
      } catch {
        // Tidak lagi berlaku di atas data terbaru (mis. diubah perangkat lain): server yang memutuskan.
      }
    }
    this.state = st;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(broadcast = true): void {
    this.version += 1;
    this.listeners.forEach((l) => l());
    if (broadcast) this.channel?.postMessage('changed');
  }

  private setStatus(p: Partial<EngineStatus>): void {
    this.status = { ...this.status, ...p };
    this.emit(false);
  }

  /** Jam server menurut tablet (jam tablet + selisih terakhir yang diketahui). */
  now(): Date {
    return new Date(Date.now() + this.clockOffsetMs);
  }

  async setRole(isOfflinePos: boolean): Promise<void> {
    if (this.status.role === isOfflinePos) return;
    await setMeta('role', isOfflinePos);
    this.setStatus({ role: isOfflinePos });
  }

  // ---------------- Aksi kasir ----------------

  /**
   * Catat satu aksi. Melempar PosRuleError bila melanggar aturan (tidak ada yang tersimpan).
   * `fresh`: bila online, kirim antrean & ambil foto terbaru dulu (mis. sebelum menerima uang).
   */
  async dispatch(identity: Identity, type: PosEventType, payload: Record<string, unknown>, opts: { fresh?: boolean } = {}): Promise<PosLocalState> {
    if (opts.fresh && this.status.online) {
      await this.syncNow().catch(() => undefined);
      await this.refreshSnapshot(true).catch(() => undefined);
    }
    const out = await withLock('cafe-pos-dispatch', async () => {
      await this.reloadFromDb();
      const snap = this.snapshot;
      if (!snap || !this.state) throw new PosRuleError(503, 'NOT_READY', 'Data kasir belum ada di tablet ini. Sambungkan internet sebentar supaya data termuat.');
      const allowed = identity.isOwner || POS_EVENT_PERMISSIONS[type].some((p) => identity.permissions.includes(p));
      if (!allowed) throw new PosRuleError(403, 'FORBIDDEN', 'Anda tidak punya izin untuk aksi ini.');

      const deviceNow = new Date();
      const at = new Date(deviceNow.getTime() + this.clockOffsetMs);
      const online = this.status.online;
      if (!online && (type === 'payment.verify' || (type === 'payment.add' && payload.method === 'QRIS'))) {
        throw new PosRuleError(409, 'QRIS_OFFLINE', 'QRIS tidak bisa dipakai saat internet mati. Terima tunai, atau tunggu internet kembali.');
      }
      let bills = this.bills;
      let body = payload;
      if (type === 'session.open') {
        const day = localDay(at, snap.outlet.timezone);
        const n = Math.max(this.bills[day] ?? 0, snap.billCounters[day] ?? 0) + 1;
        bills = { ...this.bills, [day]: n };
        const t = snap.settings.tax;
        body = {
          ...payload,
          billNo: `${day}-${snap.device.billPrefix}${String(n).padStart(3, '0')}`,
          tax: { enabled: t.enabled, name: t.name, basisPoints: Math.round(t.ratePercent * 100), base: t.base },
        };
      }
      const parsed = parsePosEvent(type, body);
      if (!parsed.ok) throw new PosRuleError(400, 'VALIDATION_ERROR', parsed.message, parsed.fields);
      const seq = Math.max(this.lastSeq, snap.lastSeq) + 1;
      const id = newClientId();
      const next = applyPosEvent(this.state, parsed.event, { eventId: id, actorName: identity.displayName, at: at.toISOString() });

      const unsigned: UnsignedPosEvent = {
        id,
        seq,
        type,
        actorUserId: identity.userId,
        deviceTime: deviceNow.toISOString(),
        clockOffsetMs: Math.round(this.clockOffsetMs),
        offline: !online,
        v: POS_EVENT_VERSION,
        payload: parsed.event.payload as Record<string, unknown>,
      };
      const sig = await hmacSign(identity.key, canonicalEventString(unsigned));
      const row: OutboxRow = {
        seq,
        id,
        type,
        actorUserId: identity.userId,
        actorName: identity.displayName,
        envelope: { ...unsigned, sig },
        state: 'pending',
        result: null,
        createdAt: deviceNow.toISOString(),
      };
      await tx(['meta', 'outbox'], 'readwrite', async (t) => {
        await reqP(t.objectStore('outbox').add(row));
        await reqP(t.objectStore('meta').put(seq, 'seq'));
        await reqP(t.objectStore('meta').put(bills, 'bills'));
      });
      this.rows = [...this.rows, row];
      this.lastSeq = seq;
      this.bills = bills;
      this.state = next;
      this.status = { ...this.status, pending: this.status.pending + 1 };
      return next;
    });
    this.emit();
    void this.syncNow();
    return out;
  }

  // ---------------- Kirim antrean ----------------

  syncNow(): Promise<void> {
    this.syncing ??= withLock('cafe-pos-sync', () => this.syncLoop()).finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async saveSyncMeta(p: Partial<SyncMeta>): Promise<void> {
    const cur: SyncMeta = { lastSyncAt: this.status.lastSyncAt, lastError: this.status.lastError, clockOffsetMs: this.clockOffsetMs, ...p };
    await setMeta('sync', cur);
  }

  private async syncLoop(): Promise<void> {
    await this.reloadFromDb();
    let pending = this.rows.filter((r) => r.state === 'pending');
    if (pending.length === 0 && Date.now() - this.lastHeartbeat < HEARTBEAT_MS) return;
    this.setStatus({ syncing: true });
    let changed = false;
    try {
      for (let round = 0; round < 50; round++) {
        const batch = pending.slice(0, POS_SYNC_MAX_EVENTS);
        const t0 = Date.now();
        const res = await fetchJson<PosSyncResponse>('POST', '/api/pos/sync', {
          events: batch.map((r) => r.envelope),
          status: { pending: pending.length - batch.length, appVersion: APP_VERSION, lastError: this.status.lastError?.slice(0, 300) ?? null },
        });
        this.lastHeartbeat = Date.now();
        this.clockOffsetMs = Date.parse(res.serverTime) - (t0 + Date.now()) / 2;
        const byId = new Map(res.results.map((r) => [r.id, r]));
        let retry = false;
        const done: OutboxRow[] = [];
        for (const row of batch) {
          const r = byId.get(row.id);
          if (!r || r.status === 'RETRY') {
            retry = true;
            continue;
          }
          done.push({ ...row, state: 'sent', result: r });
        }
        if (done.length) {
          await tx(['outbox'], 'readwrite', async (t) => {
            for (const d of done) await reqP(t.objectStore('outbox').put(d));
          });
          const map = new Map(done.map((d) => [d.seq, d]));
          this.rows = this.rows.map((r) => map.get(r.seq) ?? r);
          changed = true;
        }
        if (retry) throw new HttpError(503, 'RETRY', 'Server sedang sibuk; sisa antrean dikirim ulang otomatis.');
        pending = this.rows.filter((r) => r.state === 'pending');
        if (pending.length === 0) break;
      }
      const lastSyncAt = new Date().toISOString();
      await this.saveSyncMeta({ lastSyncAt, lastError: null });
      this.status = { ...this.status, online: true, lastSyncAt, lastError: null };
    } catch (err) {
      const offline = err instanceof NetworkError;
      const message = err instanceof HttpError && err.code === 'DEVICE_REQUIRED' ? 'Tablet ini sudah dicabut Owner. Antrean tidak bisa dikirim; hubungi Owner.' : (err as Error).message;
      await this.saveSyncMeta({ lastError: message }).catch(() => undefined);
      this.status = { ...this.status, online: !offline, lastError: message };
    } finally {
      this.rebuild();
      this.status = { ...this.status, syncing: false };
      this.emit(changed);
    }
    if (changed && this.sessionActive) void this.refreshSnapshot(true);
  }

  // ---------------- Foto data dari server ----------------

  refreshSnapshot(force = false): Promise<void> {
    if (!force && Date.now() - this.lastSnapshotTry < 1_000) return Promise.resolve();
    this.snapshotting ??= this.fetchSnapshot().finally(() => {
      this.snapshotting = null;
    });
    return this.snapshotting;
  }

  private async fetchSnapshot(): Promise<void> {
    this.lastSnapshotTry = Date.now();
    const etag = this.snapshot?.etag;
    const t0 = Date.now();
    let body: PosSnapshotResponse;
    try {
      body = await fetchJson<PosSnapshotResponse>('GET', `/api/pos/sync/snapshot${etag ? `?etag=${encodeURIComponent(etag)}` : ''}`);
    } catch (err) {
      if (err instanceof NetworkError) return this.setStatus({ online: false });
      if (err instanceof HttpError && err.status === 401) return this.setStatus({ sessionNeeded: true, online: true });
      if (err instanceof HttpError && err.code === 'NOT_OFFLINE_POS') {
        await setMeta('role', false);
        return this.setStatus({ role: false, online: true });
      }
      throw err;
    }
    this.clockOffsetMs = Date.parse(body.serverTime) - (t0 + Date.now()) / 2;
    await this.saveSyncMeta({});
    if ('unchanged' in body) {
      this.setStatus({ online: true, sessionNeeded: false, role: true });
      return;
    }
    const snap = body;
    await tx(['meta', 'outbox'], 'readwrite', async (t) => {
      await reqP(t.objectStore('meta').put(snap, 'snapshot'));
      await reqP(t.objectStore('meta').put(true, 'role'));
      // Event yang sudah tersimpan di server dan sudah tercermin di foto ini tidak perlu disimpan lagi.
      const store = t.objectStore('outbox');
      const all = (await reqP(store.getAll())) as OutboxRow[];
      for (const r of all) if (r.state === 'sent' && r.seq <= snap.lastSeq) await reqP(store.delete(r.seq));
    });
    await this.reloadFromDb();
    this.status = { ...this.status, online: true, sessionNeeded: false, role: true };
    this.emit();
  }

  // ---------------- Jalankan berkala ----------------

  /** Layar kasir sedang terbuka → foto data diperbarui lebih sering. */
  setActiveView(on: boolean): void {
    this.activeViews += on ? 1 : -1;
    if (on) void this.refreshSnapshot();
  }

  setSessionActive(on: boolean): void {
    this.sessionActive = on;
    if (on) this.status = { ...this.status, sessionNeeded: false };
  }

  start(): void {
    if (this.timer) return;
    if (typeof navigator !== 'undefined' && 'storage' in navigator && navigator.storage?.persist) void navigator.storage.persist().catch(() => false);
    const tick = () => {
      if (this.rows.some((r) => r.state === 'pending') || Date.now() - this.lastHeartbeat > HEARTBEAT_MS) void this.syncNow();
      const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
      const every = this.activeViews > 0 ? SNAPSHOT_INTERVAL_ACTIVE_MS : SNAPSHOT_INTERVAL_IDLE_MS;
      if (this.sessionActive && this.status.role && visible && Date.now() - this.lastSnapshotTry >= every - 500) void this.refreshSnapshot().catch(() => undefined);
    };
    this.timer = setInterval(tick, TICK_MS);
    window.addEventListener('online', () => {
      void this.syncNow();
      if (this.sessionActive) void this.refreshSnapshot(true).catch(() => undefined);
    });
    // Perangkat tahu internet putus → tampilkan "Offline" segera (tanpa menunggu kiriman gagal).
    window.addEventListener('offline', () => this.setStatus({ online: false }));
    tick();
  }
}

let enginePromise: Promise<PosEngine | null> | null = null;

/** Mesin Tablet POS (satu per tab). null bila browser tidak mendukung penyimpanan/kunci. */
export function getEngine(): Promise<PosEngine | null> {
  enginePromise ??= (async () => {
    if (!idbAvailable() || !cryptoAvailable()) return null;
    try {
      const e = new PosEngine();
      await e.load();
      return e;
    } catch {
      return null;
    }
  })();
  return enginePromise;
}

export { getMeta };
