import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../lib/auth';
import { speedScore, SPEED_OK_MS, SPEED_WARN_MS } from '../lib/benchmark';
import { formatDateTime } from '../lib/format';
import { idbAvailable, openDb } from '../offline/idb';
import { cryptoAvailable } from '../offline/crypto';
import { APP_VERSION } from '../offline/engine';
import { Alert, Badge, Button, Card, PageHeader, Spinner } from '../components/ui';

type Status = 'OK' | 'WARNING' | 'ERROR';
interface Check {
  id: string;
  title: string;
  status: Status;
  summary: string;
  hint?: string;
}

const TONE: Record<Status, 'success' | 'warning' | 'danger'> = { OK: 'success', WARNING: 'warning', ERROR: 'danger' };
const LABEL: Record<Status, string> = { OK: 'Siap', WARNING: 'Perlu dicek', ERROR: 'Belum siap' };
const MB = 1024 * 1024;

/** Batas (PROPOSED Fase 7). */
const FREE_OK_MB = 200;
const FREE_MIN_MB = 50;
const CLOCK_OK_S = 60;
const CLOCK_WARN_S = 300;
const PING_OK_MS = 300;
const PING_WARN_MS = 1000;
const SNAPSHOT_OLD_MIN = 60;
const WIDE_OK_PX = 900;

const size = (bytes: number) =>
  bytes >= 1024 * MB ? `${(bytes / (1024 * MB)).toLocaleString('id-ID', { maximumFractionDigits: 1 })} GB` : `${(bytes / MB).toLocaleString('id-ID', { maximumFractionDigits: 1 })} MB`;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

async function ping(): Promise<{ ms: number; serverTime: number; mid: number } | null> {
  const t0 = Date.now();
  const p0 = performance.now();
  try {
    const res = await fetch('/api/health', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return null;
    const body = (await res.json()) as { time?: string };
    const ms = performance.now() - p0;
    const serverTime = Date.parse(body.time ?? '');
    return Number.isFinite(serverTime) ? { ms, serverTime, mid: t0 + ms / 2 } : null;
  } catch {
    return null;
  }
}

/**
 * Cek Tablet (Fase 7): dibuka DI tablet kasir untuk memastikan tablet siap dipakai, termasuk saat internet mati.
 * Hanya memeriksa perangkat ini; tidak ada data cafe yang diubah atau dikirim.
 */
export function TabletCheckPage() {
  const { quick, tablet } = useAuth();
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async () => {
    setBusy(true);
    const out: Check[] = [];

    // 1. Penyimpanan di tablet (IndexedDB): tempat foto data & antrean offline.
    let idbOk = idbAvailable();
    if (idbOk) {
      try {
        (await openDb()).close();
      } catch {
        idbOk = false;
      }
    }
    out.push(
      idbOk
        ? { id: 'storage', title: 'Penyimpanan data di tablet', status: 'OK', summary: 'Tablet bisa menyimpan data kasir untuk dipakai saat internet mati.' }
        : {
            id: 'storage',
            title: 'Penyimpanan data di tablet',
            status: 'ERROR',
            summary: 'Browser tidak mengizinkan penyimpanan data.',
            hint: 'Jangan pakai mode penyamaran (incognito). Pakai Google Chrome versi terbaru.',
          },
    );

    // 2. Kunci keamanan (WebCrypto) untuk tanda tangan transaksi offline; hanya di alamat https.
    const secure = cryptoAvailable() && window.isSecureContext;
    out.push(
      secure
        ? { id: 'crypto', title: 'Kunci keamanan transaksi', status: 'OK', summary: 'Transaksi offline bisa ditandatangani dengan aman.' }
        : {
            id: 'crypto',
            title: 'Kunci keamanan transaksi',
            status: 'ERROR',
            summary: 'Browser tidak menyediakan kunci keamanan di alamat ini.',
            hint: 'Buka aplikasi lewat alamat resmi cafe yang diawali https://.',
          },
    );

    // 3. Aplikasi tersimpan (service worker): halaman tetap bisa dibuka tanpa internet.
    let sw: Check;
    if (!('serviceWorker' in navigator)) {
      sw = { id: 'app_cache', title: 'Aplikasi tersimpan di tablet', status: 'ERROR', summary: 'Browser ini tidak bisa menyimpan aplikasi untuk dibuka tanpa internet.', hint: 'Pakai Google Chrome versi terbaru.' };
    } else {
      const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
      sw = reg?.active
        ? { id: 'app_cache', title: 'Aplikasi tersimpan di tablet', status: 'OK', summary: `Aplikasi versi ${APP_VERSION} tersimpan; tetap bisa dibuka tanpa internet.` }
        : {
            id: 'app_cache',
            title: 'Aplikasi tersimpan di tablet',
            status: 'WARNING',
            summary: 'Aplikasi belum tersimpan untuk dibuka tanpa internet.',
            hint: 'Saat internet menyala, muat ulang halaman ini sekali lalu cek ulang.',
          };
    }
    out.push(sw);

    // 4. Penyimpanan permanen: browser tidak menghapus data offline saat memori penuh.
    let persisted: boolean | null = null;
    if (navigator.storage?.persisted) {
      persisted = await navigator.storage.persisted().catch(() => false);
      if (!persisted && navigator.storage.persist) persisted = await navigator.storage.persist().catch(() => false);
    }
    out.push(
      persisted
        ? { id: 'persist', title: 'Data offline tidak dihapus otomatis', status: 'OK', summary: 'Browser tidak akan menghapus data kasir walau memori tablet penuh.' }
        : {
            id: 'persist',
            title: 'Data offline tidak dihapus otomatis',
            status: 'WARNING',
            summary: persisted === null ? 'Browser ini tidak bisa menjamin data offline tetap tersimpan.' : 'Browser masih boleh menghapus data offline saat memori tablet penuh.',
            hint: 'Pasang aplikasi ke layar utama (menu Chrome ⋮ → "Instal aplikasi" atau "Tambahkan ke layar utama"), lalu selalu buka dari ikon itu.',
          },
    );

    // 5. Ruang penyimpanan tersisa.
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate().catch(() => null);
      if (est?.quota) {
        const used = est.usage ?? 0;
        const free = est.quota - used;
        const status: Status = free >= FREE_OK_MB * MB ? 'OK' : free >= FREE_MIN_MB * MB ? 'WARNING' : 'ERROR';
        out.push({
          id: 'space',
          title: 'Ruang penyimpanan',
          status,
          summary: `Aplikasi memakai ${size(used)}; ruang yang masih bisa dipakai sekitar ${size(free)}.`,
          hint: status === 'OK' ? undefined : 'Hapus foto, video, atau aplikasi yang tidak dipakai di tablet.',
        });
      }
    }

    // 6–7. Koneksi ke server dan jam tablet (dibandingkan dengan jam server).
    const pings: NonNullable<Awaited<ReturnType<typeof ping>>>[] = [];
    for (let i = 0; i < 5; i++) {
      const p = await ping();
      if (!p) break;
      pings.push(p);
    }
    if (pings.length === 0) {
      out.push({
        id: 'network',
        title: 'Koneksi ke server',
        status: 'WARNING',
        summary: 'Sedang tidak tersambung ke server.',
        hint: quick?.device?.isOfflinePos ? 'Kasir tetap bisa bekerja di tablet ini. Cek ulang saat internet menyala.' : 'Periksa Wi-Fi cafe, lalu cek ulang.',
      });
      out.push({ id: 'clock', title: 'Jam tablet', status: 'WARNING', summary: 'Belum bisa dibandingkan dengan jam server karena tidak tersambung.', hint: 'Cek ulang saat internet menyala.' });
    } else {
      const ms = median(pings.map((p) => p.ms));
      out.push({
        id: 'network',
        title: 'Koneksi ke server',
        status: ms <= PING_OK_MS ? 'OK' : 'WARNING',
        summary: `Tersambung; waktu jawab server sekitar ${Math.round(ms).toLocaleString('id-ID')} milidetik${ms <= PING_OK_MS ? '.' : ms <= PING_WARN_MS ? ' (agak lambat).' : ' (lambat).'}`,
        hint: ms <= PING_OK_MS ? undefined : 'Dekatkan tablet ke router Wi-Fi atau periksa kecepatan internet cafe. Kasir tetap bisa bekerja; pengiriman ke server hanya lebih lambat.',
      });
      const offset = median(pings.map((p) => p.serverTime - p.mid)) / 1000;
      const abs = Math.abs(offset);
      out.push({
        id: 'clock',
        title: 'Jam tablet',
        status: abs <= CLOCK_OK_S ? 'OK' : abs <= CLOCK_WARN_S ? 'WARNING' : 'ERROR',
        summary:
          abs < 1
            ? 'Jam tablet sama dengan jam server.'
            : `Jam tablet ${offset > 0 ? 'terlambat' : 'terlalu cepat'} sekitar ${abs < 120 ? `${Math.round(abs)} detik` : `${Math.round(abs / 60)} menit`} dibanding jam server.`,
        hint: abs <= CLOCK_OK_S ? undefined : 'Atur tanggal & jam tablet menjadi otomatis (Pengaturan tablet → Tanggal & waktu → Otomatis). Jam yang salah membuat waktu transaksi offline tidak tepat.',
      });
    }

    // 8. Pendaftaran Tablet POS.
    const dev = quick?.device ?? null;
    out.push(
      !dev
        ? {
            id: 'device',
            title: 'Terdaftar sebagai Tablet POS',
            status: 'WARNING',
            summary: 'Perangkat ini belum didaftarkan sebagai Tablet POS bersama.',
            hint: 'Owner: buka menu Tablet POS di perangkat ini, lalu daftarkan. Tanpa ini, karyawan tidak bisa masuk dengan PIN dan kasir tidak bisa bekerja saat internet mati.',
          }
        : dev.isOfflinePos
          ? { id: 'device', title: 'Terdaftar sebagai Tablet POS', status: 'OK', summary: `Terdaftar sebagai "${dev.name}" dan menjadi Tablet POS offline (kasir tetap bisa bekerja saat internet mati).` }
          : {
              id: 'device',
              title: 'Terdaftar sebagai Tablet POS',
              status: 'OK',
              summary: `Terdaftar sebagai "${dev.name}". Bukan Tablet POS offline: kasir di perangkat ini butuh internet.`,
            },
    );

    // 9. Data kasir offline di tablet (hanya untuk Tablet POS offline).
    if (dev?.isOfflinePos) {
      const st = tablet?.status ?? null;
      if (!st?.ready) {
        out.push({
          id: 'offline_data',
          title: 'Data kasir untuk saat offline',
          status: 'WARNING',
          summary: 'Data kasir (menu, harga, meja) belum tersimpan di tablet ini.',
          hint: 'Buka halaman Kasir sekali saat internet menyala, lalu cek ulang.',
        });
      } else {
        const age = st.snapshotAt ? (Date.now() - Date.parse(st.snapshotAt)) / 60_000 : Infinity;
        const problems: string[] = [];
        if (st.pending > 0) problems.push(`${st.pending} aksi kasir belum terkirim ke server`);
        if (age > SNAPSHOT_OLD_MIN) problems.push(`data terakhir diperbarui ${st.snapshotAt ? formatDateTime(st.snapshotAt) : '-'}`);
        if (st.issues > 0) problems.push(`${st.issues} masalah sinkron menunggu keputusan`);
        out.push(
          problems.length === 0
            ? { id: 'offline_data', title: 'Data kasir untuk saat offline', status: 'OK', summary: `Tersimpan dan terbaru (diperbarui ${st.snapshotAt ? formatDateTime(st.snapshotAt) : '-'}); semua aksi kasir sudah terkirim.` }
            : {
                id: 'offline_data',
                title: 'Data kasir untuk saat offline',
                status: 'WARNING',
                summary: `Tersimpan, tetapi: ${problems.join('; ')}.`,
                hint: 'Biarkan tablet tetap tersambung internet di halaman Kasir sampai semuanya terkirim. Masalah sinkron diselesaikan Owner di menu Sinkron Tablet.',
              },
        );
      }
    }

    // 10. Kecepatan tablet (pekerjaan tetap yang mirip layar kasir).
    await new Promise((r) => setTimeout(r, 30)); // beri layar kesempatan menampilkan "sedang memeriksa"
    const score = speedScore();
    out.push({
      id: 'speed',
      title: 'Kecepatan tablet',
      status: score <= SPEED_OK_MS ? 'OK' : score <= SPEED_WARN_MS ? 'WARNING' : 'ERROR',
      summary: `Skor ${Math.round(score).toLocaleString('id-ID')} (makin kecil makin cepat; siap bila ${SPEED_OK_MS.toLocaleString('id-ID')} atau kurang).`,
      hint:
        score <= SPEED_OK_MS
          ? undefined
          : 'Tutup aplikasi lain di tablet lalu cek ulang. Bila tetap lambat, layar kasir bisa terasa tersendat; pertimbangkan tablet yang lebih baru.',
    });

    // 11. Lebar layar.
    const w = window.innerWidth;
    out.push(
      w >= WIDE_OK_PX
        ? { id: 'screen', title: 'Ukuran layar', status: 'OK', summary: `Lebar layar ${w} titik: meja, menu, dan antrean muat berdampingan.` }
        : {
            id: 'screen',
            title: 'Ukuran layar',
            status: 'WARNING',
            summary: `Lebar layar ${w} titik: kasir tetap bisa dipakai, tetapi harus banyak menggeser.`,
            hint: 'Pakai tablet dalam posisi mendatar (landscape). Tablet 10 inci paling nyaman.',
          },
    );

    setChecks(out);
    setCheckedAt(new Date());
    setBusy(false);
  }, [quick, tablet]);

  useEffect(() => {
    void run();
    // Sekali saat halaman dibuka; selanjutnya lewat tombol "Cek ulang".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const count = (s: Status) => checks?.filter((c) => c.status === s).length ?? 0;
  const worst: Status = count('ERROR') ? 'ERROR' : count('WARNING') ? 'WARNING' : 'OK';

  return (
    <>
      <PageHeader
        title="Cek Tablet"
        description="Buka halaman ini di tablet kasir sebelum mulai dipakai, dan setiap kali tablet terasa lambat. Memeriksa apakah tablet siap dipakai, termasuk saat internet mati. Hanya memeriksa perangkat ini; tidak ada data yang diubah."
        actions={
          <Button icon="refresh" onClick={() => void run()} busy={busy}>
            Cek ulang
          </Button>
        }
      />
      <div className="stack-lg">
        {!checks && <Spinner label="Sedang memeriksa tablet…" />}
        {checks && (
          <>
            <Alert tone={TONE[worst]} title={worst === 'OK' ? 'Tablet siap dipakai' : worst === 'WARNING' ? 'Tablet bisa dipakai, ada yang perlu dicek' : 'Tablet belum siap'}>
              <span data-testid="tablet-check-summary">
                {count('OK')} siap · {count('WARNING')} perlu dicek · {count('ERROR')} belum siap. Dicek {checkedAt ? formatDateTime(checkedAt.toISOString()) : '-'}.
              </span>
            </Alert>
            <Card title="Hasil pemeriksaan">
              <ul className="check-list">
                {checks.map((c) => (
                  <li key={c.id} className={`check-row ${c.status.toLowerCase()}`} data-check={c.id}>
                    <div className="check-head">
                      <Badge tone={TONE[c.status]}>{LABEL[c.status]}</Badge>
                      <strong>{c.title}</strong>
                    </div>
                    <p className="check-summary">{c.summary}</p>
                    {c.hint && c.status !== 'OK' && <p className="small muted">Yang perlu dilakukan: {c.hint}</p>}
                  </li>
                ))}
              </ul>
            </Card>
            {!quick?.device && (
              <p className="small muted">
                Owner bisa mendaftarkan perangkat ini di menu <Link to="/perangkat">Tablet POS</Link>.
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}
