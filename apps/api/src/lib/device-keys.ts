/**
 * Kunci pengguna per Tablet POS (Fase 2).
 *
 * - Server membuat kunci acak 32 byte untuk pasangan (tablet, pengguna) saat pengguna masuk
 *   di tablet terdaftar, lalu mengirimkannya ke tablet lewat HTTPS.
 * - Tablet menyimpan kunci itu terkunci dengan PIN pengguna (PBKDF2 + AES-GCM di browser),
 *   jadi saat offline hanya pemilik PIN yang bisa membukanya.
 * - Setiap event offline ditandatangani HMAC-SHA256 dengan kunci ini; server memeriksanya.
 *   Orang lain di tablet yang sama tidak bisa membuat event atas nama pengguna lain.
 * - Kunci dicabut bersama perangkatnya (Owner mencabut tablet).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { canonicalEventString, resumeChallengeString, type UnsignedPosEvent } from '@pos/shared';
import type { DbOrTx } from '../db/client';
import { deviceUserKeys } from '../db/schema';

/** Kunci pengguna di tablet ini; dibuat bila belum ada (`created`). */
export async function ensureDeviceKey(db: DbOrTx, deviceId: string, userId: string): Promise<{ secret: string; created: boolean }> {
  const inserted = await db
    .insert(deviceUserKeys)
    .values({ deviceId, userId, secret: randomBytes(32).toString('base64url') })
    .onConflictDoNothing()
    .returning({ secret: deviceUserKeys.secret });
  if (inserted[0]) return { secret: inserted[0].secret, created: true };
  const [row] = await db
    .select({ secret: deviceUserKeys.secret })
    .from(deviceUserKeys)
    .where(and(eq(deviceUserKeys.deviceId, deviceId), eq(deviceUserKeys.userId, userId)));
  return { secret: row!.secret, created: false };
}

export async function findDeviceKey(db: DbOrTx, deviceId: string, userId: string): Promise<string | null> {
  const [row] = await db
    .select({ secret: deviceUserKeys.secret })
    .from(deviceUserKeys)
    .where(and(eq(deviceUserKeys.deviceId, deviceId), eq(deviceUserKeys.userId, userId)));
  return row?.secret ?? null;
}

export async function touchDeviceKey(db: DbOrTx, deviceId: string, userId: string): Promise<void> {
  await db
    .update(deviceUserKeys)
    .set({ lastUsedAt: sql`now()` })
    .where(and(eq(deviceUserKeys.deviceId, deviceId), eq(deviceUserKeys.userId, userId)));
}

function hmac(secret: string, text: string): Buffer {
  return createHmac('sha256', Buffer.from(secret, 'base64url')).update(text, 'utf8').digest();
}

function sameMac(expected: Buffer, given: string): boolean {
  const g = Buffer.from(given, 'base64url');
  return g.length === expected.length && timingSafeEqual(g, expected);
}

export function signEvent(secret: string, e: UnsignedPosEvent): string {
  return hmac(secret, canonicalEventString(e)).toString('base64url');
}

export function verifyEventSignature(secret: string, e: UnsignedPosEvent, sig: string): boolean {
  return sameMac(hmac(secret, canonicalEventString(e)), sig);
}

// ---------------- Tantangan untuk melanjutkan sesi server (ganti pengguna saat offline) ----------------

/** Rahasia acak per proses server: tantangan kedaluwarsa 2 menit, jadi restart server cukup minta ulang. */
const CHALLENGE_SECRET = randomBytes(32);
const CHALLENGE_TTL_MS = 2 * 60_000;

export function newChallenge(deviceId: string): string {
  const body = `${Date.now() + CHALLENGE_TTL_MS}.${randomBytes(12).toString('base64url')}`;
  const mac = createHmac('sha256', CHALLENGE_SECRET).update(`${deviceId}.${body}`).digest('base64url');
  return `${body}.${mac}`;
}

export function challengeValid(deviceId: string, challenge: string): boolean {
  const parts = challenge.split('.');
  if (parts.length !== 3) return false;
  const [exp, nonce, mac] = parts as [string, string, string];
  const expected = createHmac('sha256', CHALLENGE_SECRET).update(`${deviceId}.${exp}.${nonce}`).digest();
  if (!sameMac(expected, mac)) return false;
  return Number(exp) > Date.now();
}

export function verifyResume(secret: string, deviceId: string, userId: string, challenge: string, sig: string): boolean {
  return sameMac(hmac(secret, resumeChallengeString(deviceId, userId, challenge)), sig);
}
