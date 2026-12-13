import { randomInt } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

// Parameter Argon2id mengikuti rekomendasi OWASP (m=19 MiB, t=2, p=1).
// algorithm 2 = Argon2id (const enum di @node-rs/argon2 tidak bisa diimpor dengan verbatimModuleSyntax).
const OPTIONS = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (password: string): Promise<string> => hash(password, OPTIONS);

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

// Hash acak untuk menyamakan waktu respons saat username tidak ada (mencegah tebak username).
let dummyHash: Promise<string> | null = null;
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword('dummy-password-untuk-penyamaan-waktu');
  await verifyPassword(await dummyHash, password);
}

// Tanpa huruf/angka yang mudah tertukar (0/O, 1/l/I).
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Password sementara 12 karakter, dibagi 3 kelompok agar mudah didiktekan: abcd-efgh-jkmn. */
export function generateTemporaryPassword(): string {
  const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]);
  return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8, 12)].map((g) => g.join('')).join('-');
}
