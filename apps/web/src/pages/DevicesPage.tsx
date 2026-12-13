import { useState } from 'react';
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
      <PageHeader title="Tablet POS" description="Tablet yang dipakai bergantian. Karyawan masuk cepat dengan PIN 6 angka; setiap transaksi tetap tercatat atas nama yang masuk." />
      <div className="two-col">
        <Card title="Perangkat ini">
          {quick?.device ? (
            <Alert tone="success" title={`Terdaftar sebagai "${quick.device.name}"`}>
              Karyawan bisa membuat PIN di menu Akun Saya saat masuk di perangkat ini.
            </Alert>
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
                      {d.name} {d.current && <Badge tone="new">Perangkat ini</Badge>} {d.revokedAt && <Badge tone="neutral">Dicabut</Badge>}
                    </strong>
                    <span className="small muted">
                      Didaftarkan {formatDateTime(d.createdAt)}
                      {d.registeredByName ? ` oleh ${d.registeredByName}` : ''} · {d.pinUserCount} pengguna punya PIN
                      {d.revokedAt ? ` · dicabut ${formatDateTime(d.revokedAt)}` : ''}
                    </span>
                  </span>
                  {!d.revokedAt && (
                    <Button variant="danger" onClick={() => setRevoke(d)}>
                      Cabut
                    </Button>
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
    </>
  );
}
