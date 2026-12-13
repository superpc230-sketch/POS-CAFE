import { useState, type FormEvent } from 'react';
import { loginSchema } from '@pos/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useFormErrors } from '../lib/forms';
import { Alert, Button, TextField } from '../components/ui';
import { AuthLayout } from './AuthLayout';

export function LoginPage() {
  const { refresh } = useAuth();
  const f = useFormErrors();
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState({ username: '', password: '' });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const input = f.check(loginSchema, v);
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/auth/login', input);
      setV({ ...v, password: '' });
      await refresh();
    } catch (err) {
      f.fromError(err);
      setV({ ...v, password: '' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Masuk" subtitle="Gunakan username dan password Anda.">
      <form className="stack-lg" onSubmit={submit} noValidate>
        <TextField
          label="Username"
          value={v.username}
          onChange={(e) => setV({ ...v, username: e.target.value })}
          error={f.fields.username}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
        />
        <TextField label="Password" type="password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} error={f.fields.password} autoComplete="current-password" />
        {f.formError && <Alert tone="danger">{f.formError}</Alert>}
        <Button type="submit" variant="primary" block busy={busy} className="btn-pos">
          Masuk
        </Button>
        <p className="muted small center">Lupa password? Minta Owner untuk mereset akun Anda.</p>
      </form>
    </AuthLayout>
  );
}
