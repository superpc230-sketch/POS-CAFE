import type { FastifyRequest } from 'fastify';
import type { DbOrTx } from '../db/client';
import { auditLogs } from '../db/schema';
import { newId } from './ids';
import { isActor, type Actor } from './actor';

export interface AuditEntry {
  action: string;
  entityType?: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  /** Diisi jika pelaku bukan pengguna yang sedang login (mis. setup awal, perintah CLI). */
  actorUserId?: string | null;
  outletId?: string | null;
}

/** Kolom yang tidak boleh pernah masuk ke catatan aktivitas. */
const SECRET_KEYS = new Set(['passwordHash', 'password_hash', 'password', 'tokenHash', 'token_hash', 'temporaryPassword', 'pin', 'pinHash', 'secret', 'deviceKey', 'sig']);

function scrub(value: unknown): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(scrub);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!SECRET_KEYS.has(k)) out[k] = scrub(v);
    }
    return out;
  }
  return value;
}

export async function writeAudit(db: DbOrTx, who: FastifyRequest | Actor | null, entry: AuditEntry): Promise<void> {
  if (isActor(who)) {
    await db.insert(auditLogs).values({
      id: newId(),
      outletId: entry.outletId ?? who.outletId,
      actorUserId: entry.actorUserId !== undefined ? entry.actorUserId : who.userId,
      employeeId: who.employeeId,
      action: entry.action,
      entityType: entry.entityType ?? null,
      entityId: entry.entityId ?? null,
      beforeData: entry.before === undefined ? null : scrub(entry.before),
      afterData: entry.after === undefined ? null : scrub(entry.after),
      reason: entry.reason ?? null,
      sessionId: who.sessionId,
      deviceId: who.deviceId,
      ip: who.ip,
      source: who.source,
      deviceTime: who.deviceTime,
      eventId: who.eventId,
      syncStatus: who.syncStatus,
    });
    return;
  }
  const req = who;
  // Jika pelaku ditentukan berbeda dari pengguna yang sedang login (mis. percobaan PIN di tablet),
  // jangan tempelkan identitas/sesi pengguna yang sedang login ke catatan ini.
  const auth = entry.actorUserId !== undefined && entry.actorUserId !== req?.auth?.userId ? null : (req?.auth ?? null);
  await db.insert(auditLogs).values({
    id: newId(),
    outletId: entry.outletId ?? auth?.outletId ?? req?.auth?.outletId ?? null,
    actorUserId: entry.actorUserId !== undefined ? entry.actorUserId : (auth?.userId ?? null),
    employeeId: auth?.employeeId ?? null,
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    beforeData: entry.before === undefined ? null : scrub(entry.before),
    afterData: entry.after === undefined ? null : scrub(entry.after),
    reason: entry.reason ?? null,
    sessionId: auth?.sessionId ?? null,
    deviceId: req?.device?.id ?? null,
    ip: req?.ip ?? null,
    source: 'ONLINE',
  });
}
