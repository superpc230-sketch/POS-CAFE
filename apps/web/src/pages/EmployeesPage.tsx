import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { employeeCreateSchema, type EmployeeRow } from '@pos/shared';
import { api } from '../lib/api';
import { useFormErrors } from '../lib/forms';
import { formatRelative } from '../lib/format';
import { Alert, Badge, Button, Card, EmptyState, LoadState, Modal, PageHeader, TextField, useLoad, useToast } from '../components/ui';

export function accountBadge(e: EmployeeRow) {
  if (!e.account) return <Badge tone="neutral">Belum punya akun</Badge>;
  if (e.account.status === 'DISABLED') return <Badge tone="danger">Akun nonaktif</Badge>;
  if (e.account.mustChangeCredential) return <Badge tone="warning">Menunggu ganti password</Badge>;
  return <Badge tone="success">Akun aktif</Badge>;
}

export function EmployeesPage() {
  const list = useLoad(() => api.get<EmployeeRow[]>('/employees'));
  const [adding, setAdding] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const rows = (list.data ?? []).filter((e) => showInactive || e.status === 'ACTIVE');
  const inactiveCount = (list.data ?? []).filter((e) => e.status === 'INACTIVE').length;

  return (
    <>
      <PageHeader
        title="Karyawan & Akun"
        description="Data karyawan dan akun login mereka. Akun dibuat dari profil karyawan."
        actions={
          <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
            Tambah karyawan
          </Button>
        }
      />
      <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
      {list.data && (
        <Card>
          {inactiveCount > 0 && (
            <label className="checkbox inline">
              <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
              <span>Tampilkan karyawan nonaktif ({inactiveCount})</span>
            </label>
          )}
          {rows.length === 0 ? (
            <EmptyState icon="users" title="Belum ada karyawan">
              Tekan “Tambah karyawan” untuk mulai.
            </EmptyState>
          ) : (
            <ul className="list">
              {rows.map((e) => (
                <li key={e.id}>
                  <Link to={`/karyawan/${e.id}`} className="list-row">
                    <span className="list-main">
                      <strong>{e.fullName}</strong>
                      <span className="muted small">
                        {e.position ?? 'Posisi belum diisi'}
                        {e.account ? ` · @${e.account.username} · login ${formatRelative(e.account.lastLoginAt)}` : ''}
                      </span>
                    </span>
                    <span className="row">
                      {e.status === 'INACTIVE' && <Badge tone="neutral">Karyawan nonaktif</Badge>}
                      {accountBadge(e)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      <AddEmployeeDialog
        open={adding}
        onClose={() => setAdding(false)}
        onSaved={() => {
          setAdding(false);
          list.reload();
        }}
      />
    </>
  );
}

function AddEmployeeDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const f = useFormErrors();
  const toast = useToast();
  const empty = { fullName: '', position: '', phone: '', startDate: '' };
  const [v, setV] = useState(empty);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const input = f.check(employeeCreateSchema, v);
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/employees', input);
      toast(`${input.fullName} ditambahkan.`);
      setV(empty);
      onSaved();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="Tambah karyawan" onClose={onClose}>
      <form className="stack-lg" onSubmit={submit} noValidate>
        <TextField label="Nama lengkap" value={v.fullName} onChange={(e) => setV({ ...v, fullName: e.target.value })} error={f.fields.fullName} autoFocus />
        <TextField label="Posisi (opsional)" value={v.position} onChange={(e) => setV({ ...v, position: e.target.value })} error={f.fields.position} placeholder="Contoh: Barista, Kasir" />
        <TextField label="No. HP (opsional)" type="tel" inputMode="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} error={f.fields.phone} />
        <TextField label="Tanggal mulai kerja (opsional)" type="date" value={v.startDate} onChange={(e) => setV({ ...v, startDate: e.target.value })} error={f.fields.startDate} />
        <p className="muted small">Gaji, rekening, dan data pribadi lain belum diminta di fase ini (Fase 6, data privat).</p>
        {f.formError && <Alert tone="danger">{f.formError}</Alert>}
        <div className="row end">
          <Button onClick={onClose}>Batal</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Simpan
          </Button>
        </div>
      </form>
    </Modal>
  );
}
