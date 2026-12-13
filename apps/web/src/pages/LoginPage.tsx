import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { loginSchema, PIN_LENGTH, type PosSnapshot, type QuickSwitchStatus } from '@pos/shared';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatTime, initials } from '../lib/format';
import { useFormErrors } from '../lib/forms';
import { Icon } from '../components/icons';
import { Alert, Button, TextField } from '../components/ui';
import { offlineUsers } from '../offline/identity';
import { AuthLayout } from './AuthLayout';

type OfflineUser = Awaited<ReturnType<typeof offlineUsers>>[number];

export function LoginPage() {
  const { quick, state, tablet } = useAuth();
  if (state.status === 'anonymous' && state.offline && tablet?.snapshot) return <OfflineLogin snap={tablet.snapshot} />;
  return <OnlineLogin quick={quick} />;
}

function OnlineLogin({ quick }: { quick: QuickSwitchStatus | null }) {
  const hasPins = !!quick?.device && quick.users.length > 0;
  const [mode, setMode] = useState<'pin' | 'password'>(hasPins ? 'pin' : 'password');
  useEffect(() => {
    if (!hasPins) setMode('password');
  }, [hasPins]);

  if (mode === 'pin' && quick?.device) return <QuickSwitch quick={quick} onPassword={() => setMode('password')} />;
  return <PasswordLogin quick={quick} onPin={hasPins ? () => setMode('pin') : undefined} />;
}

function PasswordLogin({ quick, onPin }: { quick: QuickSwitchStatus | null; onPin: (() => void) | undefined }) {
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
    <AuthLayout title="Masuk" subtitle={quick?.device ? `Tablet POS: ${quick.device.name}` : 'Gunakan username dan password Anda.'}>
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
        {onPin && (
          <Button variant="ghost" icon="back" onClick={onPin}>
            Kembali ke pilih nama (PIN)
          </Button>
        )}
        {quick?.device && !onPin && <p className="muted small center">Setelah masuk, buat PIN di menu Akun Saya agar bisa ganti pengguna cepat di tablet ini.</p>}
        <p className="muted small center">Lupa password? Minta Owner untuk mereset akun Anda.</p>
      </form>
    </AuthLayout>
  );
}

function QuickSwitch({ quick, onPassword }: { quick: QuickSwitchStatus; onPassword: () => void }) {
  const { refresh, afterPinLogin } = useAuth();
  const [userId, setUserId] = useState<string | null>(null);
  const user = quick.users.find((u) => u.userId === userId) ?? null;

  return (
    <AuthLayout title={user ? user.displayName : 'Siapa yang bertugas?'} subtitle={user ? 'Masukkan PIN 6 angka.' : `Tablet POS: ${quick.device!.name}. Ketuk nama Anda.`} wide>
      {user ? (
        <PinPad
          key={user.userId}
          lockedUntil={user.lockedUntil}
          onBack={() => setUserId(null)}
          onSubmit={async (pin) => {
            await api.post('/quick-switch/login', { userId: user.userId, pin });
            // Tablet POS offline: simpan kunci terkunci PIN agar bisa masuk saat internet mati.
            await afterPinLogin({ userId: user.userId, displayName: user.displayName }, pin);
            await refresh();
          }}
        />
      ) : (
        <div className="stack-lg">
          <div className="user-grid">
            {quick.users.map((u) => {
              const locked = !!u.lockedUntil && new Date(u.lockedUntil).getTime() > Date.now();
              return (
                <button key={u.userId} type="button" className="user-tile" onClick={() => setUserId(u.userId)}>
                  <span className="avatar big" aria-hidden>
                    {initials(u.displayName)}
                  </span>
                  <span className="ut-name">{u.displayName}</span>
                  {locked && (
                    <span className="ut-lock">
                      <Icon name="lock" /> s/d {formatTime(u.lockedUntil)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <Button variant="ghost" onClick={onPassword}>
            Masuk dengan username & password
          </Button>
        </div>
      )}
    </AuthLayout>
  );
}

/** Masuk saat internet mati: hanya pengguna yang pernah masuk dengan PIN di tablet ini. */
function OfflineLogin({ snap }: { snap: PosSnapshot }) {
  const { offlineLogin, refresh } = useAuth();
  const [users, setUsers] = useState<OfflineUser[] | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const load = useCallback(() => {
    void offlineUsers(snap)
      .then(setUsers)
      .catch(() => setUsers([]));
  }, [snap]);
  useEffect(load, [load]);
  const user = users?.find((u) => u.userId === userId) ?? null;

  return (
    <AuthLayout title={user ? user.displayName : 'Internet sedang mati'} subtitle={user ? 'Masukkan PIN 6 angka.' : `Tablet POS: ${snap.device.name}. Kasir tetap bisa bekerja. Ketuk nama Anda.`} wide>
      {user ? (
        <PinPad
          key={user.userId}
          lockedUntil={user.lockedUntil}
          onBack={() => {
            setUserId(null);
            load();
          }}
          onSubmit={async (pin) => {
            try {
              await offlineLogin(user.userId, pin);
            } catch (err) {
              load();
              throw err;
            }
          }}
        />
      ) : (
        <div className="stack-lg">
          {users && users.length === 0 && (
            <Alert tone="warning">
              Belum ada pengguna yang bisa masuk tanpa internet di tablet ini. Saat internet menyala, masuk dulu dengan PIN di tablet ini, setelah itu nama Anda muncul di sini.
            </Alert>
          )}
          {users && users.length > 0 && (
            <div className="user-grid">
              {users.map((u) => (
                <button key={u.userId} type="button" className="user-tile" onClick={() => setUserId(u.userId)}>
                  <span className="avatar big" aria-hidden>
                    {initials(u.displayName)}
                  </span>
                  <span className="ut-name">{u.displayName}</span>
                  {u.lockedUntil && (
                    <span className="ut-lock">
                      <Icon name="lock" /> s/d {formatTime(u.lockedUntil)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
          <p className="muted small center">Owner dan akun baru hanya bisa masuk saat internet menyala. QRIS tidak bisa dipakai sampai internet kembali.</p>
          <Button
            variant="ghost"
            icon="refresh"
            busy={checking}
            onClick={() => {
              setChecking(true);
              void refresh().finally(() => setChecking(false));
            }}
          >
            Cek internet lagi
          </Button>
        </div>
      )}
    </AuthLayout>
  );
}

function PinPad({ lockedUntil, onBack, onSubmit }: { lockedUntil: string | null; onBack: () => void; onSubmit: (pin: string) => Promise<void> }) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    lockedUntil && new Date(lockedUntil).getTime() > Date.now() ? `PIN terkunci sampai ${formatTime(lockedUntil)}. Tunggu, atau masuk dengan password.` : null,
  );

  const submit = useCallback(
    async (value: string) => {
      busyRef.current = true;
      setBusy(true);
      setError(null);
      try {
        await onSubmit(value);
      } catch (err) {
        setError(errorMessage(err));
        pinRef.current = '';
        setPin('');
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [onSubmit],
  );

  // pinRef: ketukan cepat (atau keyboard fisik) selalu membaca isi terbaru.
  // Efek samping (kirim PIN) di luar updater state: aman di React StrictMode.
  const pinRef = useRef('');
  const busyRef = useRef(false);
  const press = useCallback(
    (k: string) => {
      if (busyRef.current) return;
      const cur = pinRef.current;
      const next = k === 'del' ? cur.slice(0, -1) : cur.length >= PIN_LENGTH ? cur : cur + k;
      pinRef.current = next;
      setPin(next);
      if (k !== 'del' && next.length === PIN_LENGTH && cur.length < PIN_LENGTH) void submit(next);
    },
    [submit],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('del');
      else if (e.key === 'Escape') onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [press, onBack]);

  return (
    <div className="stack-lg pin-wrap">
      <div className="pin-dots" aria-label={`${pin.length} dari ${PIN_LENGTH} angka`} role="status">
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <span key={i} className={i < pin.length ? 'on' : ''} />
        ))}
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="pin-pad" aria-busy={busy || undefined}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => (
          <button key={k} type="button" className="pin-key" onClick={() => press(k)} disabled={busy}>
            {k}
          </button>
        ))}
        <button type="button" className="pin-key ghost" onClick={onBack} disabled={busy}>
          Kembali
        </button>
        <button type="button" className="pin-key" onClick={() => press('0')} disabled={busy}>
          0
        </button>
        <button type="button" className="pin-key ghost" onClick={() => press('del')} disabled={busy} aria-label="Hapus satu angka">
          ⌫
        </button>
      </div>
    </div>
  );
}
