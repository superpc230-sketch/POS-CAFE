import { useState, type FormEvent } from 'react';
import { setupOwnerSchema, TIMEZONES, PASSWORD_MIN } from '@pos/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useFormErrors } from '../lib/forms';
import { Alert, Button, SelectField, TextField } from '../components/ui';
import { AuthLayout } from './AuthLayout';

/** Pendaftaran Owner pertama. Hanya bisa sekali; butuh kode setup dari server (SETUP_TOKEN). */
export function SetupPage() {
  const { refresh } = useAuth();
  const f = useFormErrors();
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState({ setupToken: '', cafeName: '', timezone: '', displayName: '', username: '', password: '', passwordConfirm: '' });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const input = f.check(setupOwnerSchema, v);
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/setup/owner', input);
      await refresh();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Selamat datang" subtitle="Daftarkan cafe dan akun Owner pertama. Langkah ini hanya dilakukan sekali." wide>
      <form className="stack-lg" onSubmit={submit} noValidate>
        <Alert tone="info" title="Kode setup">
          Kode setup ada di server: variabel <code>SETUP_TOKEN</code> di file <code>.env</code>, atau di log server saat pertama kali dijalankan. Lihat panduan{' '}
          <code>docs/runbook.md</code>.
        </Alert>
        <TextField label="Kode setup" value={v.setupToken} onChange={set('setupToken')} error={f.fields.setupToken} autoComplete="off" spellCheck={false} required />

        <fieldset className="fieldset">
          <legend>Cafe</legend>
          <TextField label="Nama cafe" value={v.cafeName} onChange={set('cafeName')} error={f.fields.cafeName} hint="Bisa diubah nanti di Pengaturan." required />
          <SelectField label="Zona waktu" value={v.timezone} onChange={set('timezone')} error={f.fields.timezone} hint="Dipakai untuk jam di struk, laporan harian, dan catatan aktivitas." required>
            <option value="" disabled>
              Pilih zona waktu…
            </option>
            {TIMEZONES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </SelectField>
        </fieldset>

        <fieldset className="fieldset">
          <legend>Akun Owner</legend>
          <TextField label="Nama Anda" value={v.displayName} onChange={set('displayName')} error={f.fields.displayName} autoComplete="name" required />
          <TextField
            label="Username"
            value={v.username}
            onChange={set('username')}
            error={f.fields.username}
            hint="Huruf kecil, angka, titik, minus, atau garis bawah. Dipakai untuk login."
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
          <TextField
            label="Password"
            type="password"
            value={v.password}
            onChange={set('password')}
            error={f.fields.password}
            hint={`Minimal ${PASSWORD_MIN} karakter dan tidak memuat username. Contoh pola yang mudah diingat: tiga kata + angka.`}
            autoComplete="new-password"
            required
          />
          <TextField label="Ulangi password" type="password" value={v.passwordConfirm} onChange={set('passwordConfirm')} error={f.fields.passwordConfirm} autoComplete="new-password" required />
        </fieldset>

        {f.formError && <Alert tone="danger">{f.formError}</Alert>}
        <Button type="submit" variant="primary" block busy={busy} className="btn-pos">
          Daftarkan cafe dan Owner
        </Button>
      </form>
    </AuthLayout>
  );
}
