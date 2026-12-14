import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { createAccountSchema, employeeUpdateSchema, type EmployeeRow, type RoleSummary, type TemporaryCredentialResponse } from '@pos/shared';
import { api } from '../lib/api';
import { useFormErrors } from '../lib/forms';
import { formatDate, formatDateTime } from '../lib/format';
import { Icon } from '../components/icons';
import { RolePicker } from '../components/RolePicker';
import { TempPasswordDialog } from '../components/TempPasswordDialog';
import { Alert, Button, Card, ConfirmDialog, LoadState, PageHeader, TextField, useLoad, useToast } from '../components/ui';
import { accountBadge } from './EmployeesPage';
import { SalaryCard } from './hr/SalaryCard';

export function EmployeeDetailPage() {
  const { id = '' } = useParams();
  const data = useLoad(async () => {
    const [list, roles] = await Promise.all([api.get<EmployeeRow[]>('/employees'), api.get<RoleSummary[]>('/roles')]);
    return { employee: list.find((e) => e.id === id) ?? null, roles };
  }, [id]);
  const [temp, setTemp] = useState<TemporaryCredentialResponse | null>(null);

  const back = (
    <Link to="/karyawan" className="back-link">
      <Icon name="back" /> Karyawan & Akun
    </Link>
  );
  if (!data.data) return <><PageHeader title="Karyawan" back={back} /><LoadState loading={data.loading} error={data.error} onRetry={data.reload} /></>;
  const { employee, roles } = data.data;
  if (!employee) return <><PageHeader title="Karyawan" back={back} /><Alert tone="warning">Karyawan tidak ditemukan.</Alert></>;

  return (
    <>
      <PageHeader title={employee.fullName} description={employee.position ?? undefined} back={back} actions={accountBadge(employee)} />
      <div className="two-col">
        <ProfileCard employee={employee} onSaved={data.reload} />
        {employee.account ? (
          <AccountCard employee={employee} roles={roles} onChanged={data.reload} onTemp={setTemp} />
        ) : (
          <CreateAccountCard employee={employee} roles={roles} onCreated={(r) => { setTemp(r); data.reload(); }} />
        )}
      </div>
      <div className="settings">
        <SalaryCard employeeId={employee.id} />
      </div>
      <TempPasswordDialog result={temp} onClose={() => setTemp(null)} />
    </>
  );
}

function ProfileCard({ employee, onSaved }: { employee: EmployeeRow; onSaved: () => void }) {
  const f = useFormErrors();
  const toast = useToast();
  const initial = { fullName: employee.fullName, position: employee.position ?? '', phone: employee.phone ?? '', startDate: employee.startDate ?? '' };
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setV(initial), [employee]); // eslint-disable-line react-hooks/exhaustive-deps
  const inactive = employee.status === 'INACTIVE';

  async function submit(e: FormEvent) {
    e.preventDefault();
    const input = f.check(employeeUpdateSchema, v);
    if (!input) return;
    setBusy(true);
    try {
      await api.patch(`/employees/${employee.id}`, input);
      toast('Profil disimpan.');
      onSaved();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Profil karyawan" description={`Ditambahkan ${formatDateTime(employee.createdAt)}${employee.startDate ? ` · mulai kerja ${formatDate(employee.startDate)}` : ''}`}>
      <form className="stack-lg" onSubmit={submit} noValidate>
        <TextField label="Nama lengkap" value={v.fullName} onChange={(e) => setV({ ...v, fullName: e.target.value })} error={f.fields.fullName} />
        <TextField label="Posisi" value={v.position} onChange={(e) => setV({ ...v, position: e.target.value })} error={f.fields.position} />
        <TextField label="No. HP" type="tel" inputMode="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} error={f.fields.phone} />
        <TextField label="Tanggal mulai kerja" type="date" value={v.startDate} onChange={(e) => setV({ ...v, startDate: e.target.value })} error={f.fields.startDate} />
        {f.formError && <Alert tone="danger">{f.formError}</Alert>}
        <div className="row between">
          <Button type="submit" variant="primary" busy={busy}>
            Simpan profil
          </Button>
          <Button variant={inactive ? 'secondary' : 'ghost'} onClick={() => setConfirm(true)}>
            {inactive ? 'Aktifkan karyawan' : 'Nonaktifkan karyawan'}
          </Button>
        </div>
      </form>
      <ConfirmDialog
        open={confirm}
        title={inactive ? 'Aktifkan karyawan?' : 'Nonaktifkan karyawan?'}
        message={
          inactive
            ? 'Karyawan akan aktif kembali. Akun login-nya tetap nonaktif sampai Anda mengaktifkannya sendiri.'
            : 'Karyawan yang keluar/berhenti dinonaktifkan, bukan dihapus, agar riwayatnya tetap ada. Akun login-nya ikut nonaktif dan semua perangkatnya langsung keluar.'
        }
        confirmLabel={inactive ? 'Aktifkan' : 'Nonaktifkan'}
        tone={inactive ? 'primary' : 'danger'}
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          await api.patch(`/employees/${employee.id}`, { status: inactive ? 'ACTIVE' : 'INACTIVE' });
          toast(inactive ? 'Karyawan diaktifkan.' : 'Karyawan dinonaktifkan.');
          onSaved();
        }}
      />
    </Card>
  );
}

function CreateAccountCard({ employee, roles, onCreated }: { employee: EmployeeRow; roles: RoleSummary[]; onCreated: (r: TemporaryCredentialResponse) => void }) {
  const f = useFormErrors();
  const [username, setUsername] = useState('');
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  if (employee.status === 'INACTIVE') {
    return (
      <Card title="Akun login">
        <Alert tone="info">Karyawan nonaktif tidak bisa dibuatkan akun.</Alert>
      </Card>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const input = f.check(createAccountSchema, { username, roleIds });
    if (!input) return;
    setBusy(true);
    try {
      const r = await api.post<TemporaryCredentialResponse>(`/employees/${employee.id}/account`, input);
      setUsername('');
      setRoleIds([]);
      onCreated(r);
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Buat akun login" description="Sistem membuat password sementara. Karyawan wajib menggantinya saat login pertama.">
      <form className="stack-lg" onSubmit={submit} noValidate>
        <TextField
          label="Username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          error={f.fields.username}
          hint="Huruf kecil, angka, titik, minus, atau garis bawah."
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="off"
        />
        <RolePicker roles={roles} value={roleIds} onChange={setRoleIds} />
        {f.formError && <Alert tone="danger">{f.formError}</Alert>}
        <Button type="submit" variant="primary" busy={busy}>
          Buat akun
        </Button>
      </form>
    </Card>
  );
}

function AccountCard({ employee, roles, onChanged, onTemp }: { employee: EmployeeRow; roles: RoleSummary[]; onChanged: () => void; onTemp: (r: TemporaryCredentialResponse) => void }) {
  const account = employee.account!;
  const toast = useToast();
  const [roleIds, setRoleIds] = useState(account.roleIds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | 'reset' | 'disable' | 'enable'>(null);
  useEffect(() => setRoleIds(account.roleIds), [account.roleIds]);
  const dirty = [...roleIds].sort().join() !== [...account.roleIds].sort().join();
  const disabled = account.status === 'DISABLED';

  async function saveRoles() {
    setBusy(true);
    setError(null);
    try {
      await api.put(`/users/${account.id}/roles`, { roleIds });
      toast('Role disimpan. Berlaku pada permintaan berikutnya.');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Akun login" description={`@${account.username} · login terakhir ${formatDateTime(account.lastLoginAt)}`}>
      <div className="stack-lg">
        {account.mustChangeCredential && !disabled && <Alert tone="warning">Pemilik akun belum mengganti password sementara.</Alert>}
        {disabled && <Alert tone="danger">Akun nonaktif: tidak bisa login.</Alert>}
        <RolePicker roles={roles} value={roleIds} onChange={setRoleIds} />
        {roleIds.length === 0 && <p className="muted small">Tanpa role, akun hanya bisa membuka Beranda dan Akun Saya.</p>}
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="row">
          <Button variant="primary" onClick={saveRoles} disabled={!dirty} busy={busy}>
            Simpan role
          </Button>
          <Link className="btn btn-ghost" to={`/akses?tab=approval&user=${account.id}`}>
            <Icon name="key" /> Wewenang approval
          </Link>
        </div>
        <hr />
        <div className="row">
          <Button icon="refresh" onClick={() => setDialog('reset')}>
            Reset password
          </Button>
          {disabled ? (
            <Button onClick={() => setDialog('enable')} disabled={employee.status === 'INACTIVE'} title={employee.status === 'INACTIVE' ? 'Aktifkan karyawan terlebih dahulu' : undefined}>
              Aktifkan akun
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => setDialog('disable')}>
              Nonaktifkan akun
            </Button>
          )}
        </div>
        <p className="muted small">Semua perubahan akun tercatat di Catatan Aktivitas.</p>
      </div>
      <ConfirmDialog
        open={dialog === 'reset'}
        title="Reset password?"
        message="Password lama tidak bisa dilihat siapa pun. Sistem akan membuat password sementara baru, dan semua perangkat yang memakai akun ini langsung keluar."
        confirmLabel="Buat password sementara"
        onClose={() => setDialog(null)}
        onConfirm={async () => {
          const r = await api.post<TemporaryCredentialResponse>(`/users/${account.id}/reset-credential`);
          onChanged();
          onTemp(r);
        }}
      />
      <ConfirmDialog
        open={dialog === 'disable'}
        title="Nonaktifkan akun?"
        message="Akun tidak bisa login dan semua perangkatnya langsung keluar. Data dan riwayatnya tetap tersimpan."
        confirmLabel="Nonaktifkan"
        tone="danger"
        askReason
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          await api.post(`/users/${account.id}/disable`, { reason });
          toast('Akun dinonaktifkan.');
          onChanged();
        }}
      />
      <ConfirmDialog
        open={dialog === 'enable'}
        title="Aktifkan akun?"
        message="Akun bisa login kembali dengan password terakhirnya. Jika ragu, lakukan juga Reset password."
        confirmLabel="Aktifkan"
        askReason
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          await api.post(`/users/${account.id}/enable`, { reason });
          toast('Akun diaktifkan.');
          onChanged();
        }}
      />
    </Card>
  );
}
