import { useState } from 'react';
import { kasbonSchema, PAY_METHODS, payMethodLabel, periodLabel, type KasbonCreateResult, type KasbonRow, type KasbonView, type PayMethod } from '@pos/shared';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { newClientId } from '../../lib/ids';
import { Alert, Badge, Button, Card, EmptyState, LoadState, Modal, MoneyInput, PageHeader, SelectField, TextField, useLoad, useToast } from '../../components/ui';
import { FormError, SectionNote } from '../stock/common';
import { rp } from '../finance/common';
import { EmployeeSelect, PayrollTabs, ReasonDialog, SharedDeviceNotice, useActiveEmployees, useHrPerms } from './common';

/** Kasbon karyawan (§10.5): dicatat Owner, dipotong dari slip gaji sesuai nominal yang diisi Owner. */
export function KasbonPage() {
  const p = useHrPerms();
  const data = useLoad(() => (p.shared ? Promise.resolve(null) : api.get<KasbonView>('/hr/kasbon')), [p.shared]);
  const emps = useActiveEmployees(p.editPayroll);
  const [adding, setAdding] = useState(false);
  const [voiding, setVoiding] = useState<KasbonRow | null>(null);
  const toast = useToast();
  const d = data.data;
  if (p.shared) return <><PageHeader title="Gaji & Kasbon" /><SharedDeviceNotice /></>;
  const open = d?.balances.filter((b) => b.balance > 0) ?? [];

  return (
    <>
      <PageHeader
        title="Gaji & Kasbon"
        description="Kasbon tidak dihapus. Bila salah catat, batalkan dengan alasan."
        actions={
          d?.canEdit && (
            <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
              Beri kasbon
            </Button>
          )
        }
      />
      <PayrollTabs refreshKey={d} />
      <div className="stack-lg">
        <LoadState loading={data.loading && !d} error={data.error} onRetry={data.reload} />
        {d && (
          <>
            <Card title="Sisa kasbon" description="Dipotong dari slip gaji sesuai nominal yang Owner isi di slip tiap bulan.">
              {open.length === 0 ? (
                <EmptyState icon="check" title="Tidak ada kasbon yang belum lunas" />
              ) : (
                <div className="table-scroll">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Karyawan</th>
                        <th className="num-col">Total kasbon</th>
                        <th className="num-col">Sudah dipotong</th>
                        <th className="num-col">Sisa</th>
                      </tr>
                    </thead>
                    <tbody>
                      {open.map((b) => (
                        <tr key={b.employeeId}>
                          <td>{b.fullName}</td>
                          <td className="num-col">{rp(b.given)}</td>
                          <td className="num-col">{rp(b.deducted)}</td>
                          <td className="num-col">
                            <strong>{rp(b.balance)}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <Card title="Riwayat kasbon">
              {d.rows.length === 0 ? (
                <EmptyState icon="wallet" title="Belum ada kasbon" />
              ) : (
                <ul className="list">
                  {d.rows.map((r) => (
                    <li key={r.id}>
                      <div className="list-row">
                        <span className="list-main">
                          <strong>
                            {r.employeeName} · {rp(r.amount)} {r.status === 'VOID' && <Badge tone="neutral">Dibatalkan</Badge>}
                          </strong>
                          <span className="muted small">
                            {r.no} · {payMethodLabel(r.method).toLowerCase()} · {r.givenByName}, {formatDateTime(r.givenAt)}
                            {r.note && ` — ${r.note}`}
                          </span>
                          {r.voidReason && (
                            <span className="muted small">
                              Dibatalkan {formatDateTime(r.voidedAt)}: {r.voidReason}
                            </span>
                          )}
                        </span>
                        <span className="list-end">
                          {d.canEdit && r.canVoid && (
                            <Button variant="ghost" onClick={() => setVoiding(r)}>
                              Batalkan
                            </Button>
                          )}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            {d.deductions.length > 0 && (
              <Card title="Potongan kasbon dari slip gaji">
                <ul className="list">
                  {d.deductions.map((x) => (
                    <li key={x.payslipId}>
                      <div className="list-row">
                        <span className="list-main">
                          <strong>
                            {d.balances.find((b) => b.employeeId === x.employeeId)?.fullName ?? '—'} · {rp(x.amount)}
                          </strong>
                          <span className="muted small">
                            Slip {periodLabel(x.period)}, disetujui {formatDateTime(x.approvedAt)}
                          </span>
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </>
        )}
      </div>
      {adding && <KasbonDialog employees={emps.data ?? []} balances={d?.balances ?? []} onClose={() => setAdding(false)} onSaved={data.reload} />}
      {voiding && (
        <ReasonDialog
          title="Batalkan kasbon?"
          message={
            <>
              {voiding.employeeName} · {rp(voiding.amount)} ({voiding.no}).
              {voiding.method === 'CASH_DRAWER' && ' Uangnya dianggap kembali ke laci; kas ekspektasi laci bertambah.'}
            </>
          }
          confirmLabel="Batalkan kasbon"
          tone="danger"
          onClose={() => setVoiding(null)}
          onConfirm={async (reason) => {
            await api.post(`/hr/kasbon/${voiding.id}/void`, { reason });
            toast('Kasbon dibatalkan.');
            data.reload();
          }}
        />
      )}
    </>
  );
}

function KasbonDialog({
  employees,
  balances,
  onClose,
  onSaved,
}: {
  employees: ReadonlyArray<{ id: string; fullName: string }>;
  balances: KasbonView['balances'];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const f = useFormErrors();
  const [clientId] = useState(newClientId);
  const [employeeId, setEmployeeId] = useState('');
  const [method, setMethod] = useState<PayMethod | ''>('');
  const [amount, setAmount] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const balance = balances.find((b) => b.employeeId === employeeId)?.balance ?? 0;

  async function save() {
    const input = f.check(kasbonSchema, { clientId, employeeId, amount: amount ?? undefined, method: method || undefined, note: note || null });
    if (!input) return;
    setBusy(true);
    try {
      const res = await api.post<KasbonCreateResult>('/hr/kasbon', input);
      onSaved();
      if (res.warning) {
        setWarning(res.warning);
      } else {
        toast(`Kasbon ${res.row.no} dicatat.`);
        onClose();
      }
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  if (warning)
    return (
      <Modal open title="Kasbon dicatat" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Mengerti</Button>}>
        <Alert tone="warning">{warning}</Alert>
      </Modal>
    );

  return (
    <Modal
      open
      title="Beri kasbon"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Catat kasbon
          </Button>
        </>
      }
    >
      <div className="stack">
        <EmployeeSelect value={employeeId} onChange={setEmployeeId} employees={employees} error={f.fields.employeeId} />
        {balance > 0 && <Alert tone="info">Kasbon sebelumnya masih {rp(balance)} belum lunas.</Alert>}
        <MoneyInput label="Nominal kasbon" value={amount} onChange={setAmount} error={f.fields.amount} />
        <SelectField label="Diberikan dari" value={method} onChange={(e) => setMethod(e.target.value as PayMethod)} error={f.fields.method}>
          <option value="">— Pilih —</option>
          {PAY_METHODS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </SelectField>
        {method === 'CASH_DRAWER' && (
          <SectionNote>Uang diambil dari laci sekarang. Buku kas mencatat “Kasbon karyawan” tanpa nama, tetapi nominalnya terlihat oleh yang boleh melihat kas laci.</SectionNote>
        )}
        <TextField label="Catatan (opsional)" placeholder="mis. rencana dipotong 2 bulan" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}
