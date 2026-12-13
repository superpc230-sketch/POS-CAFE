import { useState, type FormEvent } from 'react';
import { pinSetSchema } from '@pos/shared';
import { api } from '../lib/api';
import { useAuth, useMe } from '../lib/auth';
import { useFormErrors } from '../lib/forms';
import { fetchDeviceKey, getIdentity, removeWrappedKey, storeWrappedKey } from '../offline/identity';
import { Alert, Button, Card, ConfirmDialog, TextField, useToast } from './ui';

/** PIN untuk ganti pengguna cepat, hanya berlaku di tablet POS bersama ini. */
export function PinCard() {
  const me = useMe();
  const { quick, refresh } = useAuth();
  const toast = useToast();
  const f = useFormErrors();
  const [v, setV] = useState({ password: '', pin: '', pinConfirm: '' });
  const [busy, setBusy] = useState(false);
  const [askRemove, setAskRemove] = useState(false);
  const [editing, setEditing] = useState(false);

  if (!quick?.device) return null;
  const hasPin = !!quick.me?.hasPin;

  if (me.user.isOwner || !quick.me?.canUsePin) {
    return (
      <Card title="PIN tablet POS">
        <p className="muted">{me.user.isOwner ? 'Demi keamanan, akun Owner tidak memakai PIN. Owner selalu masuk dengan password.' : 'Akun ini belum bisa memakai PIN.'}</p>
      </Card>
    );
  }

  /** Tablet POS offline: kunci offline ikut dikunci dengan PIN baru (untuk masuk saat internet mati). */
  async function saveOfflineKey(pin: string) {
    if (!quick?.device?.isOfflinePos) return;
    try {
      const cur = getIdentity();
      const key = cur && cur.userId === me.user.id ? cur.key : await fetchDeviceKey();
      await storeWrappedKey({ userId: me.user.id, displayName: me.user.displayName }, quick.device.id, key, pin);
    } catch {
      // Tidak fatal: kunci offline disimpan lagi saat masuk dengan PIN berikutnya.
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const input = f.check(pinSetSchema, v);
    if (!input) return;
    setBusy(true);
    try {
      await api.put('/quick-switch/pin', input);
      await saveOfflineKey(input.pin);
      setV({ password: '', pin: '', pinConfirm: '' });
      setEditing(false);
      toast('PIN disimpan. Gunakan untuk ganti pengguna di tablet ini.');
      await refresh();
    } catch (err) {
      f.fromError(err);
      setV({ ...v, password: '' });
    } finally {
      setBusy(false);
    }
  }

  const digits = (s: string) => s.replace(/\D/g, '').slice(0, 6);
  return (
    <Card title="PIN tablet POS" description={`Berlaku hanya di perangkat ini: ${quick.device.name}.`}>
      {hasPin && !editing ? (
        <div className="stack">
          <Alert tone="success">
            PIN aktif. Di layar masuk, ketuk nama Anda lalu masukkan PIN.
            {quick.device.isOfflinePos && ' Tablet ini Tablet POS offline: PIN yang sama dipakai untuk masuk saat internet mati.'}
          </Alert>
          <div className="row">
            <Button onClick={() => setEditing(true)}>Ganti PIN</Button>
            <Button variant="ghost" onClick={() => setAskRemove(true)}>
              Hapus PIN
            </Button>
          </div>
        </div>
      ) : (
        <form className="stack" onSubmit={submit} noValidate>
          <p className="muted small">PIN 6 angka. Tidak boleh angka sama semua atau berurutan (mis. 111111, 123456). Salah 5 kali → PIN terkunci sementara.</p>
          <TextField label="Password Anda (konfirmasi)" type="password" autoComplete="current-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} error={f.fields.password} />
          <TextField label="PIN baru" type="password" inputMode="numeric" autoComplete="off" value={v.pin} onChange={(e) => setV({ ...v, pin: digits(e.target.value) })} error={f.fields.pin} />
          <TextField label="Ulangi PIN" type="password" inputMode="numeric" autoComplete="off" value={v.pinConfirm} onChange={(e) => setV({ ...v, pinConfirm: digits(e.target.value) })} error={f.fields.pinConfirm} />
          {f.formError && <Alert tone="danger">{f.formError}</Alert>}
          <div className="row">
            <Button type="submit" variant="primary" busy={busy}>
              Simpan PIN
            </Button>
            {editing && (
              <Button onClick={() => setEditing(false)} disabled={busy}>
                Batal
              </Button>
            )}
          </div>
        </form>
      )}
      <ConfirmDialog
        open={askRemove}
        title="Hapus PIN?"
        message="Anda tidak bisa lagi masuk dengan PIN di tablet ini sampai membuat PIN baru."
        confirmLabel="Hapus PIN"
        tone="danger"
        onConfirm={async () => {
          await api.post('/quick-switch/pin/remove');
          await removeWrappedKey(me.user.id).catch(() => undefined);
          toast('PIN dihapus.');
          await refresh();
        }}
        onClose={() => setAskRemove(false)}
      />
    </Card>
  );
}
