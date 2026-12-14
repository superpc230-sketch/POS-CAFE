import type { ApiErrorBody } from '@pos/shared';

/** Kesalahan dari server atau jaringan, dengan pesan siap tampil dalam bahasa Indonesia. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
  get isNetwork() {
    return this.code === 'NETWORK';
  }
}

type Listener = (err: ApiError) => void;
const listeners = new Set<Listener>();
/** Dipakai AuthProvider untuk bereaksi ketika sesi berakhir (401) atau wajib ganti password. */
export function onApiError(fn: Listener) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    const err = new ApiError(0, 'NETWORK', 'Tidak terhubung ke server. Periksa internet lalu coba lagi.');
    listeners.forEach((l) => l(err));
    throw err;
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const e = (data as ApiErrorBody | null)?.error;
    const err = new ApiError(
      res.status,
      e?.code ?? `HTTP_${res.status}`,
      e?.message ?? (res.status >= 500 ? 'Terjadi gangguan di server. Coba lagi sebentar lagi.' : 'Permintaan tidak dapat diproses.'),
      e?.fields ?? {},
    );
    listeners.forEach((l) => l(err));
    throw err;
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T = { ok: true }>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  put: <T = { ok: true }>(path: string, body: unknown) => request<T>('PUT', path, body),
  patch: <T = { ok: true }>(path: string, body: unknown) => request<T>('PATCH', path, body),
  del: <T = { ok: true }>(path: string) => request<T>('DELETE', path),
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return 'Terjadi kesalahan yang tidak terduga.';
}
