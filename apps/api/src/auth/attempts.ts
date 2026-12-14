import type { FastifyReply } from 'fastify';
import { and, count, eq, gt, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { loginAttempts } from '../db/schema';
import { AppError } from '../lib/errors';

/** Batas percobaan password (PROPOSED): 5 gagal per username atau 20 gagal per IP dalam 15 menit. */
export const LOGIN_WINDOW_MINUTES = 15;
export const MAX_FAILS_PER_USERNAME = 5;
export const MAX_FAILS_PER_IP = 20;

/**
 * Dipanggil SEBELUM password diperiksa (login, ganti password, konfirmasi password saat membuat PIN).
 * Percobaan dicatat dulu sebagai gagal, baru dihitung. Urutan ini penting: tebakan yang dikirim
 * bersamaan saling melihat, jadi paling banyak 5 per username / 20 per IP yang sampai ke pemeriksaan
 * password. Bila dihitung dulu baru dicatat, puluhan tebakan serentak lolos semua.
 * Mengembalikan nomor catatan; panggil `passwordAttemptSucceeded` bila password benar.
 */
export async function reservePasswordAttempt(db: Db, reply: FastifyReply, username: string, ip: string): Promise<number> {
  const since = sql`now() - make_interval(mins => ${LOGIN_WINDOW_MINUTES})`;
  const [attempt] = await db.insert(loginAttempts).values({ username, ip, success: false }).returning({ id: loginAttempts.id });
  const id = attempt!.id;
  const [byUser] = await db
    .select({ n: count() })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.username, username), eq(loginAttempts.success, false), gt(loginAttempts.at, since)));
  const [byIp] = await db
    .select({ n: count() })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.ip, ip), eq(loginAttempts.success, false), gt(loginAttempts.at, since)));
  if ((byUser?.n ?? 0) > MAX_FAILS_PER_USERNAME || (byIp?.n ?? 0) > MAX_FAILS_PER_IP) {
    // Percobaan yang ditolak tidak ikut dihitung: kunci tetap habis 15 menit setelah salah yang terakhir.
    await db.delete(loginAttempts).where(eq(loginAttempts.id, id));
    reply.header('Retry-After', String(LOGIN_WINDOW_MINUTES * 60));
    throw new AppError(429, 'TOO_MANY_ATTEMPTS', `Terlalu banyak percobaan password yang salah. Coba lagi dalam ${LOGIN_WINDOW_MINUTES} menit.`);
  }
  return id;
}

export async function passwordAttemptSucceeded(db: Db, id: number): Promise<void> {
  await db.update(loginAttempts).set({ success: true }).where(eq(loginAttempts.id, id));
}
