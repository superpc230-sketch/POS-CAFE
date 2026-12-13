import { useRegisterSW } from 'virtual:pwa-register/react';

/** Versi baru tidak dipasang diam-diam: pengguna memilih kapan memuat ulang. */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      // Cek pembaruan setiap 30 menit selama aplikasi terbuka.
      if (registration) setInterval(() => void registration.update(), 30 * 60 * 1000);
    },
  });
  if (!needRefresh) return null;
  return (
    <div className="update-banner" role="status">
      <span>Versi baru aplikasi tersedia. Muat ulang saat tidak sedang melayani pelanggan.</span>
      <div className="row">
        <button type="button" className="btn btn-ghost" onClick={() => setNeedRefresh(false)}>
          Nanti
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void updateServiceWorker(true)}>
          Muat ulang
        </button>
      </div>
    </div>
  );
}
