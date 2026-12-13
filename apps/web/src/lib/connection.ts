import { useEffect, useState } from 'react';
import { onApiError } from './api';

/**
 * Status koneksi ke server: gabungan status internet perangkat dan hasil permintaan terakhir.
 * Saat terputus, aplikasi mengecek /api/health setiap 10 detik sampai tersambung lagi.
 */
export function useConnection() {
  const [online, setOnline] = useState(() => navigator.onLine);
  const [reachable, setReachable] = useState(true);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    const off = onApiError((err) => {
      if (err.isNetwork) setReachable(false);
    });
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      off();
    };
  }, []);

  useEffect(() => {
    if (reachable && online) return;
    const timer = setInterval(async () => {
      try {
        const r = await fetch('/api/health', { cache: 'no-store' });
        if (r.ok) setReachable(true);
      } catch {
        /* masih terputus */
      }
    }, 10_000);
    return () => clearInterval(timer);
  }, [reachable, online]);

  return online && reachable;
}
