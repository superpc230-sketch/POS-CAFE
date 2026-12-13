import { useState } from 'react';
import { POS_EVENT_LABELS } from '@pos/shared';
import { useTabletStatus } from '../lib/auth';
import { formatDateTime, formatTime } from '../lib/format';
import type { PosEngine } from '../offline/engine';
import { Icon } from './icons';
import { Alert, Badge, Button, Modal } from './ui';

/**
 * Penanda sinkron Tablet POS offline: online/offline, antrean belum terkirim,
 * waktu sinkron terakhir, dan masalah yang menunggu Owner. Ketuk untuk rincian.
 */
export function TabletSyncChip({ engine }: { engine: PosEngine }) {
  const st = useTabletStatus();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!st) return null;

  const problems = st.issues;
  const tone = !st.online ? 'offline' : problems > 0 || st.lastError ? 'warn' : 'online';
  const label = !st.online ? 'Offline' : st.syncing ? 'Mengirim…' : st.pending > 0 ? 'Antre' : 'Online';
  const title = !st.online
    ? `Internet mati. ${st.pending} aksi menunggu dikirim. Kasir tetap bisa bekerja.`
    : st.pending > 0
      ? `${st.pending} aksi menunggu dikirim.`
      : `Tersinkron${st.lastSyncAt ? ` pukul ${formatTime(st.lastSyncAt)}` : ''}.`;

  return (
    <>
      <button type="button" className={`sync sync-btn ${tone}`} title={title} onClick={() => setOpen(true)} aria-label={`Status sinkron: ${label}. ${title} Ketuk untuk rincian.`}>
        <span className="dot" aria-hidden />
        <span className="sync-label">{label}</span>
        {st.pending > 0 && <span className="sync-count">{st.pending}</span>}
        {problems > 0 && <Icon name="alert" />}
      </button>
      <Modal
        open={open}
        title="Sinkron Tablet POS"
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Tutup</Button>
            <Button
              variant="primary"
              icon="refresh"
              busy={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await engine.syncNow();
                  await engine.refreshSnapshot(true).catch(() => undefined);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Kirim sekarang
            </Button>
          </>
        }
      >
        <div className="stack">
          {st.online ? (
            <Alert tone="success" title="Tersambung ke server">
              Semua aksi kasir dikirim otomatis.
            </Alert>
          ) : (
            <Alert tone="warning" title="Internet mati — kasir tetap bisa bekerja">
              Pesanan, ceklis dapur/bar, pembatalan, dan pembayaran tunai disimpan di tablet ini lalu dikirim otomatis saat internet kembali. QRIS tidak bisa dipakai sampai internet
              kembali. Jangan hapus data browser atau aplikasi di tablet ini.
            </Alert>
          )}
          <dl className="kv">
            <dt>Antrean belum terkirim</dt>
            <dd>{st.pending === 0 ? 'Kosong' : `${st.pending} aksi`}</dd>
            <dt>Sinkron terakhir</dt>
            <dd>{st.lastSyncAt ? formatDateTime(st.lastSyncAt) : 'Belum pernah'}</dd>
            <dt>Data menu & meja</dt>
            <dd>{st.snapshotAt ? `Diambil ${formatDateTime(st.snapshotAt)}` : 'Belum ada'}</dd>
            {st.lastError && (
              <>
                <dt>Gangguan terakhir</dt>
                <dd>{st.lastError}</dd>
              </>
            )}
          </dl>
          {problems > 0 && (
            <Alert tone="danger" title={`${problems} aksi perlu dicek Owner`}>
              Aksi ini tidak otomatis menimpa data di server. Owner memeriksanya di menu <b>Sinkron Tablet</b> (kirim ulang, terapkan paksa, atau buang dengan alasan).
            </Alert>
          )}
          {st.problems.length > 0 && (
            <ul className="plain-list">
              {st.problems.slice(-8).map((r) => (
                <li key={r.id}>
                  <Badge tone={r.result?.status === 'HELD' ? 'warning' : 'danger'}>{r.result?.status === 'HELD' ? 'Tertahan' : r.result?.status === 'REJECTED' ? 'Ditolak' : 'Konflik'}</Badge>{' '}
                  <b>{POS_EVENT_LABELS[r.type]}</b> oleh {r.actorName} · {formatTime(r.envelope.deviceTime)}
                  {r.result?.message && <div className="muted small">{r.result.message}</div>}
                </li>
              ))}
            </ul>
          )}
          {!st.role && <Alert tone="info">Perangkat ini bukan lagi Tablet POS offline. Sisa antrean tetap dikirim, tapi kasir offline tidak tersedia di sini.</Alert>}
          {st.sessionNeeded && <Alert tone="info">Masuk ulang diperlukan untuk mengambil data menu & meja terbaru.</Alert>}
        </div>
      </Modal>
    </>
  );
}
