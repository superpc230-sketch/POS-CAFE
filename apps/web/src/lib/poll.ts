import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Muat data lalu ulangi setiap `intervalMs` selama halaman terlihat.
 * Permintaan tidak pernah tumpang-tindih. `reload()` mengembalikan janji yang selesai
 * setelah data terbaru diterima (bila sedang memuat, satu muat ulang diantrekan).
 * Data lama tetap tampil bila satu kali muat gagal (mis. internet putus sebentar).
 */
export function usePoll<T>(load: () => Promise<T>, intervalMs: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  const inflight = useRef<Promise<void> | null>(null);
  const queued = useRef<Promise<void> | null>(null);
  const gen = useRef(0);

  const run = useCallback((): Promise<void> => {
    if (inflight.current) {
      queued.current ??= inflight.current.then(() => {
        queued.current = null;
        return run();
      });
      return queued.current;
    }
    const myGen = gen.current;
    const p = (async () => {
      try {
        const d = await loadRef.current();
        if (myGen === gen.current) {
          setData(d);
          setError(null);
        }
      } catch (err) {
        if (myGen === gen.current) setError(err instanceof Error ? err.message : 'Gagal memuat data.');
      }
    })().finally(() => {
      inflight.current = null;
    });
    inflight.current = p;
    return p;
  }, []);

  useEffect(() => {
    gen.current += 1;
    setData(null);
    setError(null);
    void run();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void run();
    }, intervalMs);
    const onVis = () => {
      if (document.visibilityState === 'visible') void run();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      gen.current += 1;
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, run, ...deps]);

  /** Pasang data terbaru dari hasil aksi; jawaban polling yang masih di jalan diabaikan. */
  const set = useCallback((d: T | null) => {
    gen.current += 1;
    setData(d);
  }, []);

  return { data, error, reload: run, setData: set };
}
