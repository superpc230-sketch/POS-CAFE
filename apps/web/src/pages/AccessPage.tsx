import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import {
  APPROVAL_SCOPES,
  MODULES,
  PERMISSIONS,
  approvalGrantSchema,
  createOwnerSchema,
  roleCreateSchema,
  type AccountSummary,
  type ApprovalGrantRow,
  type ModuleCode,
  type RoleSummary,
  type TemporaryCredentialResponse,
} from '@pos/shared';
import { api } from '../lib/api';
import { useMe } from '../lib/auth';
import { useFormErrors } from '../lib/forms';
import { formatDateTime, formatRelative } from '../lib/format';
import { TempPasswordDialog } from '../components/TempPasswordDialog';
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, LoadState, Modal, PageHeader, SelectField, TextField, useLoad, useToast } from '../components/ui';

const TABS = [
  { id: 'role', label: 'Role & izin' },
  { id: 'approval', label: 'Wewenang approval' },
  { id: 'owner', label: 'Akun Owner' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const scopeLabel = (code: string) => APPROVAL_SCOPES.find((s) => s.code === code)?.label ?? code;

export function AccessPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.id === params.get('tab'))?.id ?? 'role') as TabId;
  return (
    <>
      <PageHeader
        title="Hak Akses"
        description="Role menentukan pekerjaan sehari-hari. Wewenang approval diberikan per orang dan terpisah dari role. Owner selalu punya akses penuh."
      />
      <div className="tabs" role="tablist" aria-label="Bagian hak akses">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className="tab" onClick={() => setParams({ tab: t.id })}>
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'role' && <RolesTab />}
        {tab === 'approval' && <ApprovalTab preselectUser={params.get('user')} />}
        {tab === 'owner' && <OwnersTab />}
      </div>
    </>
  );
}

/* ---------- Role & izin ---------- */
function RolesTab() {
  const roles = useLoad(() => api.get<RoleSummary[]>('/roles'));
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const role = roles.data?.find((r) => r.id === selected) ?? roles.data?.[0] ?? null;

  return (
    <>
      <LoadState loading={roles.loading && !roles.data} error={roles.error} onRetry={roles.reload} />
      {roles.data && (
        <div className="split">
          <Card
            title="Role"
            actions={
              <Button icon="plus" onClick={() => setAdding(true)}>
                Role baru
              </Button>
            }
          >
            <ul className="list compact">
              {roles.data.map((r) => (
                <li key={r.id}>
                  <button type="button" className={`list-row${role?.id === r.id ? ' active' : ''}`} onClick={() => setSelected(r.id)} aria-current={role?.id === r.id}>
                    <span className="list-main">
                      <strong>{r.name}</strong>
                      <span className="muted small">
                        {r.userCount} akun · {r.permissionCodes.length} izin
                      </span>
                    </span>
                    {!r.isSystem && <Badge tone="info">Buatan Owner</Badge>}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {role && <RolePermissions key={role.id} role={role} onSaved={roles.reload} />}
        </div>
      )}
      <NewRoleDialog
        open={adding}
        onClose={() => setAdding(false)}
        onCreated={(id) => {
          setAdding(false);
          setSelected(id);
          roles.reload();
        }}
      />
    </>
  );
}

function RolePermissions({ role, onSaved }: { role: RoleSummary; onSaved: () => void }) {
  const toast = useToast();
  const [codes, setCodes] = useState<string[]>(role.permissionCodes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setCodes(role.permissionCodes), [role.permissionCodes]);
  const dirty = [...codes].sort().join() !== [...role.permissionCodes].sort().join();
  const byModule = useMemo(() => {
    const m = new Map<ModuleCode, (typeof PERMISSIONS)[number][]>();
    for (const p of PERMISSIONS) m.set(p.module, [...(m.get(p.module) ?? []), p]);
    return m;
  }, []);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.put(`/roles/${role.id}/permissions`, { permissionCodes: codes });
      toast(`Izin role ${role.name} disimpan.`);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title={`Izin: ${role.name}`}
      description={role.description ?? undefined}
      actions={
        <Button variant="primary" onClick={save} disabled={!dirty} busy={busy}>
          Simpan izin
        </Button>
      }
    >
      <p className="muted small">Izin bertanda “Fase N” sudah bisa diatur sekarang, tetapi fiturnya baru tersedia saat fase itu selesai.</p>
      {error && <Alert tone="danger">{error}</Alert>}
      {[...byModule.entries()].map(([mod, perms]) => (
        <fieldset key={mod} className="fieldset perm-group">
          <legend>{MODULES[mod]}</legend>
          {perms.map((p) => (
            <label key={p.code} className="perm-row">
              <input type="checkbox" checked={codes.includes(p.code)} onChange={(e) => setCodes(e.target.checked ? [...codes, p.code] : codes.filter((c) => c !== p.code))} />
              <span className="perm-label">{p.label}</span>
              {p.phase > 0 && <Badge tone="neutral">Fase {p.phase}</Badge>}
            </label>
          ))}
        </fieldset>
      ))}
      {dirty && <p className="help">Ada perubahan yang belum disimpan.</p>}
    </Card>
  );
}

function NewRoleDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const f = useFormErrors();
  const [v, setV] = useState({ name: '', description: '' });
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const input = f.check(roleCreateSchema, v);
    if (!input) return;
    setBusy(true);
    try {
      const r = await api.post<{ id: string }>('/roles', input);
      setV({ name: '', description: '' });
      onCreated(r.id);
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} title="Role baru" onClose={onClose}>
      <form className="stack-lg" onSubmit={submit} noValidate>
        <TextField label="Nama role" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} error={f.fields.name} placeholder="Contoh: Barista" autoFocus />
        <TextField label="Keterangan (opsional)" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} error={f.fields.description} />
        <p className="muted small">Role baru dimulai tanpa izin. Centang izinnya setelah dibuat.</p>
        {f.formError && <Alert tone="danger">{f.formError}</Alert>}
        <div className="row end">
          <Button onClick={onClose}>Batal</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Buat role
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Wewenang approval ---------- */
function ApprovalTab({ preselectUser }: { preselectUser: string | null }) {
  const toast = useToast();
  const [showRevoked, setShowRevoked] = useState(false);
  const grants = useLoad(() => api.get<ApprovalGrantRow[]>(`/approval-grants${showRevoked ? '?includeRevoked=1' : ''}`), [showRevoked]);
  const users = useLoad(() => api.get<AccountSummary[]>('/users'));
  const [revoking, setRevoking] = useState<ApprovalGrantRow | null>(null);
  const candidates = (users.data ?? []).filter((u) => !u.isOwner && u.status === 'ACTIVE');

  return (
    <div className="split">
      <GrantForm candidates={candidates} preselectUser={preselectUser} onGranted={grants.reload} loading={users.loading} />
      <Card
        title="Wewenang yang berlaku"
        actions={
          <label className="checkbox inline">
            <input type="checkbox" checked={showRevoked} onChange={(e) => setShowRevoked(e.target.checked)} />
            <span>Tampilkan yang sudah dicabut</span>
          </label>
        }
      >
        <LoadState loading={grants.loading && !grants.data} error={grants.error} onRetry={grants.reload} />
        {grants.data && grants.data.length === 0 && <EmptyState icon="key" title="Belum ada wewenang yang diberikan">Saat ini hanya Owner yang bisa menyetujui.</EmptyState>}
        {grants.data && grants.data.length > 0 && (
          <ul className="list">
            {grants.data.map((g) => (
              <li key={g.id} className="list-row static">
                <span className="list-main">
                  <strong>
                    {g.displayName} <span className="muted">@{g.username}</span>
                  </strong>
                  <span>{scopeLabel(g.scope)}</span>
                  <span className="muted small">
                    Diberikan {g.grantedByName}, {formatDateTime(g.grantedAt)}
                    {g.note ? ` · “${g.note}”` : ''}
                  </span>
                </span>
                {g.revokedAt ? (
                  <Badge tone="neutral">Dicabut {formatRelative(g.revokedAt)}</Badge>
                ) : (
                  <Button variant="ghost" onClick={() => setRevoking(g)}>
                    Cabut
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <ConfirmDialog
        open={!!revoking}
        title="Cabut wewenang?"
        message={revoking ? `${revoking.displayName} tidak lagi bisa: ${scopeLabel(revoking.scope)}.` : ''}
        confirmLabel="Cabut"
        tone="danger"
        onClose={() => setRevoking(null)}
        onConfirm={async () => {
          await api.post(`/approval-grants/${revoking!.id}/revoke`);
          toast('Wewenang dicabut.');
          grants.reload();
        }}
      />
    </div>
  );
}

function GrantForm({ candidates, preselectUser, onGranted, loading }: { candidates: AccountSummary[]; preselectUser: string | null; onGranted: () => void; loading: boolean }) {
  const f = useFormErrors();
  const toast = useToast();
  const [v, setV] = useState({ userId: preselectUser ?? '', scope: '', note: '' });
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const input = f.check(approvalGrantSchema, v);
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/approval-grants', input);
      toast('Wewenang diberikan.');
      setV({ userId: v.userId, scope: '', note: '' });
      onGranted();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }
  const modules = Object.entries(MODULES) as [ModuleCode, string][];
  return (
    <Card title="Beri wewenang" description="Contoh: Supervisor boleh menyetujui waste. Setiap pemberian dan pencabutan tercatat.">
      <form className="stack-lg" onSubmit={submit} noValidate>
        <SelectField label="Untuk akun" value={v.userId} onChange={(e) => setV({ ...v, userId: e.target.value })} error={f.fields.userId} disabled={loading}>
          <option value="">Pilih akun…</option>
          {candidates.map((u) => (
            <option key={u.id} value={u.id}>
              {u.displayName} (@{u.username})
            </option>
          ))}
        </SelectField>
        <SelectField label="Wewenang" value={v.scope} onChange={(e) => setV({ ...v, scope: e.target.value })} error={f.fields.scope}>
          <option value="">Pilih wewenang…</option>
          {modules.map(([mod, label]) => {
            const items = APPROVAL_SCOPES.filter((s) => s.module === mod);
            if (items.length === 0) return null;
            return (
              <optgroup key={mod} label={label}>
                {items.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.label} — Fase {s.phase}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </SelectField>
        <TextField label="Catatan (opsional)" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} error={f.fields.note} maxLength={200} />
        {f.formError && <Alert tone="danger">{f.formError}</Alert>}
        <Button type="submit" variant="primary" busy={busy}>
          Beri wewenang
        </Button>
      </form>
    </Card>
  );
}

/* ---------- Akun Owner ---------- */
function OwnersTab() {
  const me = useMe();
  const toast = useToast();
  const users = useLoad(() => api.get<AccountSummary[]>('/users'));
  const [temp, setTemp] = useState<TemporaryCredentialResponse | null>(null);
  const [action, setAction] = useState<null | { kind: 'reset' | 'disable' | 'enable'; user: AccountSummary }>(null);
  const owners = (users.data ?? []).filter((u) => u.isOwner);
  const f = useFormErrors();
  const [v, setV] = useState({ displayName: '', username: '' });
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const input = f.check(createOwnerSchema, v);
    if (!input) return;
    setBusy(true);
    try {
      const r = await api.post<TemporaryCredentialResponse>('/users/owners', input);
      setV({ displayName: '', username: '' });
      setTemp(r);
      users.reload();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="split">
      <Card title="Owner" description="Owner punya akses penuh, termasuk data gaji. Harus selalu ada minimal satu Owner aktif.">
        <LoadState loading={users.loading && !users.data} error={users.error} onRetry={users.reload} />
        <ul className="list">
          {owners.map((u) => (
            <li key={u.id} className="list-row static">
              <span className="list-main">
                <strong>
                  {u.displayName} {u.id === me.user.id && <Badge tone="new">Anda</Badge>}
                </strong>
                <span className="muted small">
                  @{u.username} · login {formatRelative(u.lastLoginAt)}
                </span>
              </span>
              <span className="row">
                {u.status === 'DISABLED' ? <Badge tone="danger">Nonaktif</Badge> : u.mustChangeCredential ? <Badge tone="warning">Menunggu ganti password</Badge> : <Badge tone="success">Aktif</Badge>}
                {u.id !== me.user.id && (
                  <>
                    <Button variant="ghost" onClick={() => setAction({ kind: 'reset', user: u })}>
                      Reset password
                    </Button>
                    <Button variant="ghost" onClick={() => setAction({ kind: u.status === 'DISABLED' ? 'enable' : 'disable', user: u })}>
                      {u.status === 'DISABLED' ? 'Aktifkan' : 'Nonaktifkan'}
                    </Button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Tambah Owner" description="Misalnya untuk partner usaha. Pertimbangkan baik-baik: Owner bisa melihat dan mengubah semua data.">
        <form className="stack-lg" onSubmit={submit} noValidate>
          <TextField label="Nama" value={v.displayName} onChange={(e) => setV({ ...v, displayName: e.target.value })} error={f.fields.displayName} />
          <TextField label="Username" value={v.username} onChange={(e) => setV({ ...v, username: e.target.value })} error={f.fields.username} autoCapitalize="none" spellCheck={false} autoComplete="off" />
          {f.formError && <Alert tone="danger">{f.formError}</Alert>}
          <Button type="submit" variant="primary" busy={busy}>
            Tambah Owner
          </Button>
        </form>
      </Card>
      <TempPasswordDialog result={temp} onClose={() => setTemp(null)} />
      <ConfirmDialog
        open={!!action}
        title={action?.kind === 'reset' ? 'Reset password Owner?' : action?.kind === 'disable' ? 'Nonaktifkan Owner?' : 'Aktifkan Owner?'}
        message={
          action?.kind === 'reset'
            ? `Password ${action.user.displayName} diganti dengan password sementara baru dan semua perangkatnya keluar.`
            : action?.kind === 'disable'
              ? `${action.user.displayName} tidak bisa login lagi sampai diaktifkan.`
              : `${action?.user.displayName ?? ''} bisa login kembali.`
        }
        confirmLabel={action?.kind === 'reset' ? 'Reset' : action?.kind === 'disable' ? 'Nonaktifkan' : 'Aktifkan'}
        tone={action?.kind === 'disable' ? 'danger' : 'primary'}
        askReason={action?.kind !== 'reset'}
        onClose={() => setAction(null)}
        onConfirm={async (reason) => {
          const a = action!;
          if (a.kind === 'reset') setTemp(await api.post<TemporaryCredentialResponse>(`/users/${a.user.id}/reset-credential`));
          else {
            await api.post(`/users/${a.user.id}/${a.kind}`, { reason });
            toast(a.kind === 'disable' ? 'Owner dinonaktifkan.' : 'Owner diaktifkan.');
          }
          users.reload();
        }}
      />
    </div>
  );
}
