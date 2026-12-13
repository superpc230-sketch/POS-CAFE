import type { FastifyReply } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { devices } from '../db/schema';
import { hashToken } from '../lib/tokens';

/**
 * Tablet POS bersama (§2.3, doc 05). Owner mendaftarkan browser tablet; tablet menyimpan
 * token perangkat di cookie HttpOnly. Quick Switch PIN hanya berlaku di perangkat terdaftar.
 */
export const DEVICE_COOKIE = 'pos_dev';
/** Batas umur cookie di Chrome adalah 400 hari. */
const DEVICE_COOKIE_DAYS = 400;

export interface DeviceContext {
  id: string;
  name: string;
  outletId: string;
  /** Tablet yang boleh bekerja offline (Fase 2). */
  isOfflinePos: boolean;
  billPrefix: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    device: DeviceContext | null;
  }
}

export async function loadDevice(db: DbOrTx, token: string): Promise<DeviceContext | null> {
  const [row] = await db
    .select({ id: devices.id, name: devices.name, outletId: devices.outletId, isOfflinePos: devices.isOfflinePos, billPrefix: devices.billPrefix })
    .from(devices)
    .where(and(eq(devices.deviceTokenHash, hashToken(token)), isNull(devices.revokedAt)))
    .limit(1);
  return row ?? null;
}

export function setDeviceCookie(reply: FastifyReply, token: string, cookieSecure: boolean): void {
  reply.setCookie(DEVICE_COOKIE, token, {
    httpOnly: true,
    secure: cookieSecure,
    sameSite: 'strict',
    path: '/',
    maxAge: DEVICE_COOKIE_DAYS * 86_400,
  });
}

export function clearDeviceCookie(reply: FastifyReply, cookieSecure: boolean): void {
  reply.clearCookie(DEVICE_COOKIE, { path: '/', httpOnly: true, secure: cookieSecure, sameSite: 'strict' });
}
