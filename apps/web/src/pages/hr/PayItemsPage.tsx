import { useState } from 'react';
import { bonusSchema, formatDuration, overtimeSchema, overtimeSuggestion, periodLabel, periodOf, shiftPeriod, type BonusRow, type OvertimeRow, type PayItemsView } from '@pos/shared';
import { api } from '../../lib/api';
import { formatDate, formatDateTime, outletToday } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { newClientId } from '../../lib/ids';
import { Badge, Button, Card, EmptyState, LoadState, Modal, MoneyInput, PageHeader, TextField, useLoad, useToast } from '../../components/ui';
import { FormError, SectionNote } from '../stock/common';
import { rp } from '../finance/common';
import { EmployeeSelect, MonthField, PayrollTabs, ReasonDialog, SharedDeviceNotice, useActiveEmployees, useHrPerms } from './common';

/** Lembur & bonus per bulan (G23: nominal diketik Owner; tarif per jam hanya saran bila diisi). */
export function PayItemsPage() {
  const p = useHrPerms();
  const today = outletToday();
  const [period, setPeriod] = useState(periodOf(today));
  const data = useLoad(() => (p.shared ? Promise.resolve(null) : api.get<PayItemsView>(`/hr/pay-items?period=${period}`)), [period, p.shared]);
  const emps = useActiveEmployees(p.editPayroll);
  const [adding, setAdding] = useState<'overtime' | 'bonus' | null>(null);
  const [voiding, setVoiding] = useState<{ kind: 'overtime' | 'bonus'; row: OvertimeRow | BonusRow } | null>(null);
  const toast = useToast();
  const d = data.data;
  if (p.shared) return <><PageHeader title="Gaji & Kasbon" /><SharedDeviceNotice /></>;
  const otTotal = d?.overtime.filter((x) => x.status === 'ACTIVE').reduce((s, x) => s + x.amount, 0) ?? 0;
  const bTotal = d?.bonuses.filter((x) => x.status === 'ACTIVE').reduce((s, x) => s + x.amount, 0) ?? 0;

  return (
    <>
      <PageHeader
        title="Gaji & Kasbon"
        description="Lembur dan bonus yang dicatat di sini otomatis masuk slip gaji bulan itu."
        actions={
          d?.canEdit && (
            <>
              <Button icon="plus" onClick={() => setAdding('overtime')}>
                Catat lembur
              </Button>
              <Button icon="plus" onClick={() => setAdding('bonus')}>
                Catat bonus
              </Button>
            </>
          )
        }
      />
      <PayrollTabs refreshKey={d} />
      <div className="stack-lg">
        <div className="row filters">
          <MonthField value={period} max={shiftPeriod(periodOf(today), 1)} onChange={setPeriod} />
        </div>
        <LoadState loading={data.loading && !d} error={data.error} onRetry={data.reload} />
        {d && (
          <>
            <Card title={`Lembur ${periodLabel(period)}`} description={d.overtime.length ? `Total ${rp(otTotal)}` : undefined}>
              {d.overtime.length === 0 ? (
                <EmptyState icon="clock" title="Belum ada lembur" />
              ) : (
                <ul className="list">
                  {d.overtime.map((x) => (
                    <li key={x.id}>
                      <div className="list-row">
                        <span className="list-main">
                          <strong>
                            {x.employeeName} · {rp(x.amount)} {x.status === 'VOID' && <Badge tone="neutral">Dibatalkan</Badge>}
                          </strong>
                          <span className="muted small">
                            {formatDate(x.workDate)} · {formatDuration(x.minutes)}
                            {x.note && ` — ${x.note}`} · dicatat {x.recordedByName}, {formatDateTime(x.recordedAt)}
                          </span>
                          {x.voidReason && <span className="muted small">Dibatalkan: {x.voidReason}</span>}
                        </span>
                        <span className="list-end">
                          {x.locked && <Badge tone="info">Slip sudah disetujui</Badge>}
                          {d.canEdit && x.status === 'ACTIVE' && !x.locked && (
                            <Button variant="ghost" onClick={() => setVoiding({ kind: 'overtime', row: x })}>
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
            <Card title={`Bonus / insentif ${periodLabel(period)}`} description={d.bonuses.length ? `Total ${rp(bTotal)}` : undefined}>
              {d.bonuses.length === 0 ? (
                <EmptyState icon="sparkle" title="Belum ada bonus" />
              ) : (
                <ul className="list">
                  {d.bonuses.map((x) => (
                    <li key={x.id}>
                      <div className="list-row">
                        <span className="list-main">
                          <strong>
                            {x.employeeName} · {rp(x.amount)} {x.status === 'VOID' && <Badge tone="neutral">Dibatalkan</Badge>}
                          </strong>
                          <span className="muted small">
                            {x.reason} · dicatat {x.recordedByName}, {formatDateTime(x.recordedAt)}
                          </span>
                          {x.voidReason && <span className="muted small">Dibatalkan: {x.voidReason}</span>}
                        </span>
                        <span className="list-end">
                          {x.locked && <Badge tone="info">Slip sudah disetujui</Badge>}
                          {d.canEdit && x.status === 'ACTIVE' && !x.locked && (
                            <Button variant="ghost" onClick={() => setVoiding({ kind: 'bonus', row: x })}>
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
          </>
        )}
      </div>
      {adding === 'overtime' && d && (
        <OvertimeDialog employees={emps.data ?? []} rate={d.overtimeRatePerHour} today={today} onClose={() => setAdding(null)} onSaved={data.reload} />
      )}
      {adding === 'bonus' && <BonusDialog employees={emps.data ?? []} period={period} today={today} onClose={() => setAdding(null)} onSaved={data.reload} />}
      {voiding && (
        <ReasonDialog
          title={voiding.kind === 'overtime' ? 'Batalkan lembur?' : 'Batalkan bonus?'}
          message={`${voiding.row.employeeName} · ${rp(voiding.row.amount)}. Catatan tetap tersimpan sebagai dibatalkan.`}
          confirmLabel="Batalkan"
          tone="danger"
          onClose={() => setVoiding(null)}
          onConfirm={async (reason) => {
            await api.post(`/hr/${voiding.kind === 'overtime' ? 'overtime' : 'bonuses'}/${voiding.row.id}/void`, { reason });
            toast('Dibatalkan.');
            data.reload();
          }}
        />
      )}
    </>
  );
}

function OvertimeDialog({
  employees,
  rate,
  today,
  onClose,
  onSaved,
}: {
  employees: ReadonlyArray<{ id: string; fullName: string }>;
  rate: number | null;
  today: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const f = useFormErrors();
  const [clientId] = useState(newClientId);
  const [v, setV] = useState({ employeeId: '', date: today, hours: '', mins: '', note: '' });
  const [amount, setAmount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const minutes = (Number(v.hours || 0) || 0) * 60 + (Number(v.mins || 0) || 0);
  const suggestion = overtimeSuggestion(rate, minutes);

  async function save() {
    const input = f.check(overtimeSchema, { clientId, employeeId: v.employeeId, date: v.date, minutes: minutes || undefined, amount: amount ?? undefined, note: v.note || null });
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/hr/overtime', input);
      toast('Lembur dicatat.');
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
      title="Catat lembur"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan lembur
          </Button>
        </>
      }
    >
      <div className="stack">
        <EmployeeSelect value={v.employeeId} onChange={(employeeId) => setV({ ...v, employeeId })} employees={employees} error={f.fields.employeeId} />
        <TextField label="Tanggal lembur" type="date" value={v.date} max={today} onChange={(e) => setV({ ...v, date: e.target.value })} error={f.fields.date} />
        <div className="row wrap-fields">
          <TextField label="Durasi (jam)" inputMode="numeric" value={v.hours} onChange={(e) => setV({ ...v, hours: e.target.value.replace(/\D/g, '').slice(0, 2) })} error={f.fields.minutes} />
          <TextField label="Tambahan menit" inputMode="numeric" value={v.mins} onChange={(e) => setV({ ...v, mins: e.target.value.replace(/\D/g, '').slice(0, 2) })} />
        </div>
        <MoneyInput
          label="Nominal lembur"
          value={amount}
          onChange={setAmount}
          error={f.fields.amount}
          hint={suggestion !== null ? `Saran dari tarif ${rp(rate!)}/jam: ${rp(suggestion)}` : 'Tarif lembur belum diatur, ketik nominalnya.'}
        />
        {suggestion !== null && amount !== suggestion && (
          <div>
            <Button variant="ghost" onClick={() => setAmount(suggestion)}>
              Pakai saran {rp(suggestion)}
            </Button>
          </div>
        )}
        <TextField label="Catatan (opsional)" placeholder="mis. acara ulang tahun sampai jam 1 malam" value={v.note} maxLength={300} onChange={(e) => setV({ ...v, note: e.target.value })} />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function BonusDialog({
  employees,
  period: initialPeriod,
  today,
  onClose,
  onSaved,
}: {
  employees: ReadonlyArray<{ id: string; fullName: string }>;
  period: string;
  today: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const f = useFormErrors();
  const [clientId] = useState(newClientId);
  const [v, setV] = useState({ employeeId: '', period: initialPeriod, reason: '' });
  const [amount, setAmount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const input = f.check(bonusSchema, { clientId, employeeId: v.employeeId, period: v.period, amount: amount ?? undefined, reason: v.reason });
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/hr/bonuses', input);
      toast('Bonus dicatat.');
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
      title="Catat bonus / insentif"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan bonus
          </Button>
        </>
      }
    >
      <div className="stack">
        <EmployeeSelect value={v.employeeId} onChange={(employeeId) => setV({ ...v, employeeId })} employees={employees} error={f.fields.employeeId} />
        <MonthField label="Masuk slip bulan" value={v.period} max={shiftPeriod(periodOf(today), 1)} onChange={(period) => setV({ ...v, period })} />
        <MoneyInput label="Nominal" value={amount} onChange={setAmount} error={f.fields.amount} />
        <TextField label="Alasan" placeholder="mis. target penjualan tercapai" value={v.reason} maxLength={300} onChange={(e) => setV({ ...v, reason: e.target.value })} error={f.fields.reason} />
        <SectionNote>Bonus untuk bulan yang slipnya sudah disetujui tidak bisa ditambahkan; masukkan ke bulan berikutnya.</SectionNote>
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}
