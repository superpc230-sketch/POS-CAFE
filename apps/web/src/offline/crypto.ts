/**
 * Kunci pengguna di Tablet POS (Fase 2).
 *
 * - Server memberi kunci acak 32 byte per (tablet, pengguna) saat pengguna masuk online.
 * - Tablet menyimpannya TERKUNCI dengan PIN: PBKDF2-SHA256 (310.000 putaran) → AES-GCM.
 *   Tanpa PIN yang benar kunci tidak bisa dibuka; salah PIN 5 kali → dikunci sementara.
 * - Kunci yang sudah dibuka dipakai menandatangani setiap aksi (HMAC-SHA256), supaya server
 *   tahu aksi offline benar-benar dibuat oleh pengguna itu di tablet ini.
 * Web Crypto hanya tersedia di HTTPS (atau localhost).
 */
const PBKDF2_ITERATIONS = 310_000;
const enc = new TextEncoder();

export function cryptoAvailable(): boolean {
  return typeof crypto !== 'undefined' && !!crypto.subtle;
}

export function toB64url(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(b.length));
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

export interface WrappedKey {
  salt: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
  iterations: number;
}

async function pinKey(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Kunci server (base64url) dikunci dengan PIN. */
export async function wrapWithPin(secretB64: string, pin: string): Promise<WrappedKey> {
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const k = await pinKey(pin, salt, PBKDF2_ITERATIONS);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, fromB64url(secretB64));
  return { salt, iv, data, iterations: PBKDF2_ITERATIONS };
}

/** Buka kunci dengan PIN. PIN salah → null. */
export async function unwrapWithPin(w: WrappedKey, pin: string): Promise<string | null> {
  try {
    const k = await pinKey(pin, w.salt, w.iterations);
    const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: w.iv }, k, w.data);
    return toB64url(raw);
  } catch {
    return null;
  }
}

/** Tanda tangan HMAC-SHA256 (base64url, 43 karakter). */
export async function hmacSign(secretB64: string, text: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', fromB64url(secretB64), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toB64url(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
}
