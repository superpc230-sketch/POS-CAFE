import { useState, type FormEvent } from 'react';
import { changePasswordSchema, passwordProblem, PASSWORD_MIN } from '@pos/shared';
import { api } from '../lib/api';
import { useFormErrors } from '../lib/forms';
import { Alert, Button, TextField } from './ui';

export function ChangePasswordForm({ username, onDone, temporary }: { username: string; onDone: () => void | Promise<void>; temporary?: boolean }) {
  const f = useFormErrors();
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState({ currentPassword: '', newPassword: '', newPasswordConfirm: '' });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const schema = changePasswordSchema.superRefine((val, ctx) => {
      const problem = passwordProblem(val.newPassword, username);
      if (problem) ctx.addIssue({ code: 'custom', path: ['newPassword'], message: problem });
    });
    const input = f.check(schema, v);
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/auth/change-password', input);
      setV({ currentPassword: '', newPassword: '', newPasswordConfirm: '' });
      f.reset();
      await onDone();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack-lg" onSubmit={submit} noValidate>
      <TextField
        label={temporary ? 'Password sementara dari Owner' : 'Password lama'}
        type="password"
        value={v.currentPassword}
        onChange={(e) => setV({ ...v, currentPassword: e.target.value })}
        error={f.fields.currentPassword}
        autoComplete="current-password"
      />
      <TextField
        label="Password baru"
        type="password"
        value={v.newPassword}
        onChange={(e) => setV({ ...v, newPassword: e.target.value })}
        error={f.fields.newPassword}
        hint={`Minimal ${PASSWORD_MIN} karakter, tidak memuat username.`}
        autoComplete="new-password"
      />
      <TextField label="Ulangi password baru" type="password" value={v.newPasswordConfirm} onChange={(e) => setV({ ...v, newPasswordConfirm: e.target.value })} error={f.fields.newPasswordConfirm} autoComplete="new-password" />
      {f.formError && <Alert tone="danger">{f.formError}</Alert>}
      <Button type="submit" variant="primary" busy={busy}>
        Simpan password baru
      </Button>
      <p className="muted small">Setelah diganti, perangkat lain yang masih login dengan akun ini akan dikeluarkan.</p>
    </form>
  );
}
