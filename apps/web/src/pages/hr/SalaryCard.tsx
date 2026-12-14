import { useState } from 'react';
import { Link } from 'react-router';
import { salarySetSchema, type SalaryView } from '@pos/shared';
import { api } from '../../lib/api';
import { formatDate, formatDateTime, outletToday } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { Button, Card, LoadState, Modal, MoneyInput, TextField, useLoad, useToast } from '../../components/ui';
import { FormError, SectionNote } from '../stock/common';
import { rp } from '../finance/common';
import { useHrPerms } from './common';

/** Gaji pokok di profil karyawan (privat). Perubahan disimpan sebagai riwayat, tidak menimpa yang lama. */
export function SalaryCard({ employeeId }: { employeeId: string }) {
  const p = useHrPerms();
  const data = useLoad(() => (p.viewPayroll ? api.get<SalaryView>(`/employees/${employeeId}/salary`) : Promise.resolve(null)), [employeeId, p.viewPayroll]);
  const [editing, setEditing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  if (p.shared) return null;
  if (!p.viewPayroll) return null;
  const s = data.data;
  return (
    <Card
      title="Gaji pokok"
      description="Privat. Hanya Owner, yang diberi wewenang, dan karyawan ini yang bisa melihat."
      actions={
        s?.canEdit && (
          <Button icon="edit" onClick={() => setEditing(true)}>
            {s.current || s.upcoming ? 'Ubah gaji' : 'Isi gaji pokok'}
          </Button>
        )
      }
    >
      <LoadState loading={data.loading && !s} error={data.error} onRetry={data.reload} />
      {s && (
        <div className="stack">
          <dl className="kv">
            <dt>Berlaku sekarang</dt>
            <dd>{s.current ? `${rp(s.current.amount)} sejak ${formatDate(s.current.effectiveFrom)}` : 'Belum diisi'}</dd>
            {s.upcoming && (
              <>
                <dt>Berubah nanti</dt>
                <dd>
                  {rp(s.upcoming.amount)} mulai {formatDate(s.upcoming.effectiveFrom)}
                </dd>
              </>
            )}
          </dl>
          <SectionNote>
            Jadwal kerja karyawan diatur di <Link to="/absensi/jadwal">Absensi & Jadwal</Link>.
          </SectionNote>
          {s.history.length > 1 && (
            <div>
              <Button variant="ghost" onClick={() => setShowHistory((x) => !x)}>
                {showHistory ? 'Sembunyikan riwayat' : `Lihat riwayat (${s.history.length})`}
              </Button>
            </div>
          )}
          {showHistory && (
            <ul className="plain-list">
              {s.history.map((h) => (
                <li key={h.id} className="muted small">
                  {rp(h.amount)} mulai {formatDate(h.effectiveFrom)} · diisi {h.setByName}, {formatDateTime(h.setAt)}
                  {h.note && ` — ${h.note}`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {editing && s && <SalaryDialog employeeId={employeeId} current={s.current?.amount ?? null} onClose={() => setEditing(false)} onSaved={data.reload} />}
    </Card>
  );
}

function SalaryDialog({ employeeId, current, onClose, onSaved }: { employeeId: string; current: number | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [amount, setAmount] = useState<number | null>(current);
  const [effectiveFrom, setEffectiveFrom] = useState(outletToday());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    const input = f.check(salarySetSchema, { amount: amount ?? undefined, effectiveFrom, note: note || null });
    if (!input) return;
    setBusy(true);
    try {
      await api.post(`/employees/${employeeId}/salary`, input);
      toast('Gaji pokok disimpan.');
      onSaved();
      onClose();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title="Gaji pokok"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="stack">
        <MoneyInput label="Gaji pokok per bulan" value={amount} onChange={setAmount} error={f.fields.amount} />
        <TextField
          label="Berlaku mulai"
          type="date"
          value={effectiveFrom}
          onChange={(e) => setEffectiveFrom(e.target.value)}
          error={f.fields.effectiveFrom}
          hint="Slip gaji memakai gaji pokok yang berlaku di akhir bulan."
        />
        <TextField label="Catatan (opsional)" placeholder="mis. naik gaji setelah 1 tahun" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}
