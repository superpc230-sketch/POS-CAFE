import type { FastifyRequest } from 'fastify';

/**
 * Siapa melakukan aksi, kapan, dan dari mana. Dipakai logika POS supaya aksi online (REST)
 * dan aksi dari antrean Tablet POS (event sinkron) melewati aturan yang sama persis.
 */
export interface Actor {
  readonly kind: 'actor';
  userId: string;
  outletId: string;
  employeeId: string | null;
  isOwner: boolean;
  permissions: ReadonlySet<string>;
  /** Sesi login server (null untuk event dari tablet: identitas dibuktikan tanda tangan event). */
  sessionId: string | null;
  deviceId: string | null;
  ip: string | null;
  /** Waktu aksi yang disimpan di data transaksi. Online = jam server; event tablet = jam tablet terkoreksi. */
  at: Date;
  /** OFFLINE bila tablet sedang offline saat aksi dibuat. */
  source: 'ONLINE' | 'OFFLINE';
  /** Jam tablet apa adanya (hanya event tablet). */
  deviceTime: Date | null;
  eventId: string | null;
  /** SYNCED = event diterapkan saat sinkron; RESOLVED = diterapkan oleh Owner dari daftar konflik. */
  syncStatus: 'SYNCED' | 'RESOLVED' | null;
}

export function actorFromRequest(req: FastifyRequest): Actor {
  const a = req.auth!;
  return {
    kind: 'actor',
    userId: a.userId,
    outletId: a.outletId,
    employeeId: a.employeeId,
    isOwner: a.isOwner,
    permissions: a.permissions,
    sessionId: a.sessionId,
    deviceId: req.device?.id ?? null,
    ip: req.ip ?? null,
    at: new Date(),
    source: 'ONLINE',
    deviceTime: null,
    eventId: null,
    syncStatus: null,
  };
}

export function isActor(x: unknown): x is Actor {
  return typeof x === 'object' && x !== null && (x as { kind?: unknown }).kind === 'actor';
}

export function actorCan(a: Actor, codes: readonly string[]): boolean {
  return a.isOwner || codes.some((c) => a.permissions.has(c));
}
