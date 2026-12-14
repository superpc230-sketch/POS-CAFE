import { useState } from 'react';
import { Link } from 'react-router';
import { deviceRegisterSchema, type DeviceRow } from '@pos/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import { useFormErrors } from '../lib/forms';
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, LoadState, PageHeader, TextField, useLoad, useToast } from '../components/ui';

/**
 * Tablet POS bersama: perangkat yang boleh dipakai bergantian dengan PIN (ganti pengguna cepat).
 * Hanya Owner yang bisa mendaftarkan dan mencabut.
 */
export function DevicesPage() {
  const { quick, refresh } = useAuth();
  const toast = useToast();
  const f = useFormErrors();
  const list = useLoad(() => api.get<DeviceRow[]>('/devices'));
  const [name, setName] = useState('Tablet Kasir');
  const [busy, setBusy] = useState(false);
  const [revoke, setRevoke] = useState<DeviceRow | null>(null);
  const [makeOffline, setMakeOffline] = useState<DeviceRow | null>(null);
  const currentOffline = list.data?.find((d) => d.isOfflinePos && !d.revokedAt) ?? null;

  async function register() {
    const input = f.check(deviceRegisterSchema, { name });
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/devices/this', input);
      toast('Perangkat ini sekarang Tablet POS bersama.');
      list.reload();
      await refresh();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Tablet POS"
        description="Tablet yang dipakai bergantian. Karyawan masuk cepat dengan PIN 6 angka; setiap transaksi tetap tercatat atas nama yang masuk. Hanya satu tablet yang tetap bisa dipakai kasir saat internet mati (Tablet POS offline)."
      />
      <div className="two-col">
        <Card title="Perangkat ini">
          {quick?.device ? (
            <div className="stack">
              <Alert tone="success" title={`Terdaftar sebagai "${quick.device.name}"`}>
                Karyawan bisa membuat PIN di menu Akun Saya saat masuk di perangkat ini.
                {quick.device.isOfflinePos
                  ? ' Perangkat ini Tablet POS offline: kasir tetap bisa bekerja saat internet mati.'
                  : ' Perangkat ini butuh internet untuk kasir (bukan Tablet POS offline).'}
              </Alert>
              <p className="small">
                <Link to="/cek-tablet">Cek kesiapan tablet ini</Link> (penyimpanan offline, jam, koneksi, kecepatan).
              </p>
            </div>
          ) : (
            <div className="stack">
              <p className="muted small">Lakukan ini dari tablet kasir yang akan dipakai bersama, bukan dari HP pribadi.</p>
              <TextField label="Nama perangkat" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} error={f.fields.name} hint='Contoh: "Tablet Kasir", "Tablet Bar".' />
              {f.formError && <Alert tone="danger">{f.formError}</Alert>}
              <Button variant="primary" busy={busy} onClick={() => void register()}>
                Jadikan perangkat ini Tablet POS
              </Button>
            </div>
          )}
        </Card>
        <Card title="Daftar perangkat">
          <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
          {list.data && list.data.length === 0 && <EmptyState icon="device" title="Belum ada Tablet POS" />}
          {list.data && list.data.length > 0 && (
            <ul className="list">
              {list.data.map((d) => (
                <li key={d.id} className="list-row">
                  <span className="list-main">
                    <strong>
                      {d.name} {d.current && <Badge tone="new">Perangkat ini</Badge>} {d.isOfflinePos && !d.revokedAt && <Badge tone="success">Tablet POS offline</Badge>}{' '}
                      {d.revokedAt && <Badge tone="neutral">Dicabut</Badge>}
                    </strong>
                    <span className="small muted">
                      Didaftarkan {formatDateTime(d.createdAt)}
                      {d.registeredByName ? ` oleh ${d.registeredByName}` : ''} · {d.pinUserCount} pengguna punya PIN · nomor tagihan berhuruf {d.billPrefix}
                      {d.revokedAt ? ` · dicabut ${formatDateTime(d.revokedAt)}` : ''}
                    </span>
                    <SyncLine d={d} />
                  </span>
                  {!d.revokedAt && (
                    <span className="row">
                      {!d.isOfflinePos && <Button onClick={() => setMakeOffline(d)}>Jadikan Tablet POS offline</Button>}
                      <Button variant="danger" onClick={() => setRevoke(d)}>
                        Cabut
                      </Button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <ConfirmDialog
        open={!!revoke}
        title={`Cabut ${revoke?.name ?? ''}?`}
        message="Semua pengguna di perangkat itu langsung keluar dan semua PIN-nya dihapus. Pakai ini bila tablet hilang atau diganti."
        confirmLabel="Cabut perangkat"
        tone="danger"
        onConfirm={async () => {
          if (!revoke) return;
          await api.post(`/devices/${revoke.id}/revoke`);
          toast('Perangkat dicabut.');
          list.reload();
          await refresh();
        }}
        onClose={() => setRevoke(null)}
      />
      <ConfirmDialog
        open={!!makeOffline}
        title={`Jadikan ${makeOffline?.name ?? ''} Tablet POS offline?`}
        message={
          <div className="stack">
            <p>Hanya satu tablet yang bisa dipakai kasir saat internet mati. {currentOffline ? `"${currentOffline.name}" tidak lagi bisa bekerja offline.` : ''}</p>
            {currentOffline && (currentOffline.pendingCount ?? 0) > 0 && (
              <Alert tone="warning">
                "{currentOffline.name}" masih punya {currentOffline.pendingCount} aksi yang belum terkirim (laporan terakhir). Antrean itu tetap dikirim otomatis begitu tablet tersebut tersambung internet; jangan hapus data
                browsernya.
              </Alert>
            )}
            <p className="muted small">Setelah ini, buka tablet baru saat internet menyala dan minta tiap karyawan masuk dengan PIN sekali, supaya mereka bisa masuk di tablet itu saat internet mati.</p>
          </div>
        }
        confirmLabel="Jadikan Tablet POS offline"
        onConfirm={async () => {
          if (!makeOffline) return;
          await api.post(`/devices/${makeOffline.id}/offline-pos`);
          toast(`${makeOffline.name} sekarang Tablet POS offline.`);
          list.reload();
          await refresh();
        }}
        onClose={() => setMakeOffline(null)}
      />
    </>
  );
}

/** Status sinkron tablet: kapan terakhir tersambung, antrean, masalah yang menunggu Owner. */
function SyncLine({ d }: { d: DeviceRow }) {
  if (d.revokedAt) return null;
  if (!d.lastSyncAt && !d.isOfflinePos && d.openIssues === 0) return null;
  return (
    <span className="small">
      {d.lastSyncAt ? `Sinkron terakhir ${formatDateTime(d.lastSyncAt)}` : 'Belum pernah sinkron'}
      {d.pendingCount ? ` · ${d.pendingCount} aksi belum terkirim` : ''}
      {d.appVersion ? ` · versi ${d.appVersion}` : ''}
      {d.openIssues > 0 && (
        <>
          {' · '}
          <Link to="/sinkron">
            <Badge tone="danger">{d.openIssues} perlu dicek</Badge>
          </Link>
        </>
      )}
      {d.lastSyncError && <span className="muted"> · gangguan terakhir: {d.lastSyncError}</span>}
    </span>
  );
}
