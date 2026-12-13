/**
 * Penyimpanan di perangkat (IndexedDB) untuk Tablet POS offline (Fase 2).
 * Data di sini bertahan saat halaman dimuat ulang, tab ditutup, atau tablet dinyalakan ulang.
 *
 * Isi:
 * - meta    : foto data terakhir dari server, nomor urut event, nomor tagihan harian, status sinkron.
 * - outbox  : antrean aksi kasir (event bertanda tangan) yang dikirim ke server.
 * - keys    : kunci pengguna yang terkunci dengan PIN masing-masing (untuk masuk saat offline).
 */
const DB_NAME = 'cafe-pos';
const DB_VERSION = 1;

export type StoreName = 'meta' | 'outbox' | 'keys';

let dbPromise: Promise<IDBDatabase> | null = null;

export function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

export function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'seq' });
      if (!db.objectStoreNames.contains('keys')) db.createObjectStore('keys', { keyPath: 'userId' });
    };
    req.onsuccess = () => {
      const db = req.result;
      // Versi aplikasi lain (tab lama) minta upgrade: tutup supaya tidak menghalangi.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('IndexedDB tidak bisa dibuka'));
    };
    req.onblocked = () => reject(new Error('Penyimpanan tablet sedang dipakai versi lain. Tutup tab lain lalu muat ulang.'));
  });
  return dbPromise;
}

export function reqP<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/**
 * Jalankan beberapa operasi dalam SATU transaksi: semuanya tersimpan, atau tidak sama sekali.
 * `fn` hanya boleh memakai request IndexedDB (jangan menunggu fetch/timer di dalamnya).
 */
export async function tx<T>(stores: StoreName[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => Promise<T> | T): Promise<T> {
  const db = await openDb();
  const t = db.transaction(stores, mode, { durability: 'strict' } as IDBTransactionOptions);
  const done = new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error('Penyimpanan dibatalkan'));
  });
  let result: T;
  try {
    result = await fn(t);
  } catch (err) {
    try {
      t.abort();
    } catch {
      /* sudah selesai */
    }
    await done.catch(() => undefined);
    throw err;
  }
  await done;
  return result;
}

export const getMeta = <T>(key: string) => tx(['meta'], 'readonly', (t) => reqP(t.objectStore('meta').get(key)) as Promise<T | undefined>);
export const setMeta = (key: string, value: unknown) => tx(['meta'], 'readwrite', (t) => reqP(t.objectStore('meta').put(value, key)).then(() => undefined));
