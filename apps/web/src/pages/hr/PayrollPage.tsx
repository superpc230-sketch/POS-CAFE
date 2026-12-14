import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  absenceKindLabel,
  formatDuration,
  PAY_METHODS,
  PAYSLIP_STATUS_LABEL,
  payMethodLabel,
  payslipPaySchema,
  payslipUpdateSchema,
  periodLabel,
  periodOf,
  type AdjustmentKind,
  type ApproveReadyResult,
  type PayMethod,
  type PayrollRunList,
  type PayrollRunView,
  type PayslipDetail,
  type PayslipSummary,
} from '@pos/shared';
import { api } from '../../lib/api';
import { formatDate, formatDateTime, outletToday } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { Icon } from '../../components/icons';
import { Alert, Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, LoadState, Modal, MoneyInput, PageHeader, SelectField, TextField, useLoad, useToast } from '../../components/ui';
import { FormError, PhotoField, PhotoThumb, SectionNote, type PickedPhoto } from '../stock/common';
import { rp, SumRow } from '../finance/common';
import { MonthField, PAYSLIP_TONE, PayrollTabs, SharedDeviceNotice, useHrPerms } from './common';

const PAGE_DESC = 'Data gaji bersifat privat: hanya Owner, yang diberi wewenang, dan karyawan pemilik slip yang bisa melihat.';

/** Daftar payroll per bulan. Periode = satu bulan kalender (PROPOSED). */
export function PayrollRunsPage() {
  const p = useHrPerms();
  const navigate = useNavigate();
  const toast = useToast();
  const list = useLoad(() => (p.shared ? Promise.resolve(null) : api.get<PayrollRunList>('/payroll/runs')), [p.shared]);
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const l = list.data;
  if (p.shared) return <><PageHeader title="Gaji & Kasbon" /><SharedDeviceNotice /></>;

  async function create(period: string) {
    setBusy(true);
    setError(null);
    try {
      await api.post('/payroll/runs', { period });
      toast(`Payroll ${periodLabel(period)} siap diperiksa.`);
      navigate(`/gaji/bulan/${period}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal.');
    } finally {
      setBusy(false);
    }
  }

  const suggested = l?.runs.find((r) => r.period === l.suggestedPeriod);
  return (
    <>
      <PageHeader title="Gaji & Kasbon" description={PAGE_DESC} />
      <PayrollTabs refreshKey={l} />
      <div className="stack-lg">
        <LoadState loading={list.loading && !l} error={list.error} onRetry={list.reload} />
        {l?.canEdit && (
          <Card title="Buat payroll" description="Sistem membuat slip Draft untuk setiap karyawan aktif. Slip baru dikunci setelah Anda setujui satu per satu.">
            <div className="stack">
              {!suggested?.created && (
                <div>
                  <Button variant="primary" icon="plus" busy={busy} onClick={() => void create(l.suggestedPeriod)}>
                    Buat payroll {periodLabel(l.suggestedPeriod)}
                  </Button>
                </div>
              )}
              <div className="row filters">
                <MonthField label="Bulan lain" value={other} max={l.suggestedPeriod} onChange={setOther} />
                <Button disabled={!other || busy} onClick={() => void create(other)}>
                  Buka / buat
                </Button>
              </div>
              {error && <Alert tone="danger">{error}</Alert>}
            </div>
          </Card>
        )}
        {l &&
          (l.runs.filter((r) => r.created).length === 0 ? (
            <EmptyState icon="wallet" title="Belum ada payroll">
              {l.canEdit ? 'Buat payroll bulan ini untuk mulai menghitung gaji.' : 'Owner belum membuat payroll.'}
            </EmptyState>
          ) : (
            <section className="card">
              <ul className="list">
                {l.runs
                  .filter((r) => r.created)
                  .map((r) => (
                    <li key={r.period}>
                      <Link to={`/gaji/bulan/${r.period}`} className="list-row">
                        <span className="list-main">
                          <strong>{r.label}</strong>
                          <span className="muted small">
                            {r.draft > 0 && `${r.draft} draft · `}
                            {r.approved > 0 && `${r.approved} disetujui belum dibayar · `}
                            {r.paid} dibayar{r.excluded > 0 && ` · ${r.excluded} tidak dibayar bulan ini`}
                            {r.payday && ` · gajian ${formatDate(r.payday)}`}
                          </span>
                        </span>
                        <span className="list-end">
                          <span className="num">{rp(r.totalNet)}</span>
                          <Icon name="move" />
                        </span>
                      </Link>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
      </div>
    </>
  );
}

/** Semua slip satu bulan. */
export function PayrollRunPage() {
  const { period = '' } = useParams();
  const p = useHrPerms();
  const toast = useToast();
  const run = useLoad(() => (p.shared ? Promise.resolve(null) : api.get<PayrollRunView>(`/payroll/runs/${period}`)), [period, p.shared]);
  const [approving, setApproving] = useState(false);
  const [adding, setAdding] = useState(false);
  const r = run.data;
  const back = (
    <Link to="/gaji" className="back-link">
      <Icon name="back" /> Semua bulan
    </Link>
  );
  if (p.shared) return <><PageHeader title="Gaji & Kasbon" /><SharedDeviceNotice /></>;
  const readyCount = r?.rows.filter((x) => x.status === 'DRAFT' && !x.excluded && x.issues === 0).length ?? 0;

  return (
    <>
      <PageHeader title={`Payroll ${periodLabel(period)}`} description={PAGE_DESC} back={back} />
      <PayrollTabs refreshKey={r} />
      <div className="stack-lg">
        <LoadState loading={run.loading && !r} error={run.error} onRetry={run.reload} />
        {r && (
          <>
            {!r.periodEnded && (
              <Alert tone="info">
                Bulan ini belum selesai. Angka di bawah dihitung sampai hari ini; absensi berikutnya ikut masuk selama slip masih Draft.
              </Alert>
            )}
            <div className="kpi-row">
              <div className="kpi hero">
                <span className="kpi-label">Total gaji bersih</span>
                <span className="kpi-value num">{rp(r.totals.net)}</span>
                <span className="kpi-sub">{r.payday ? `Gajian ${formatDate(r.payday)}` : 'Tanggal gajian belum diatur'}</span>
              </div>
              <div className="kpi">
                <span className="kpi-label">Disetujui, belum dibayar</span>
                <span className="kpi-value num">{rp(r.totals.approvedUnpaid)}</span>
              </div>
              <div className="kpi">
                <span className="kpi-label">Sudah dibayar</span>
                <span className="kpi-value num">{rp(r.totals.paid)}</span>
              </div>
            </div>
            {r.canEdit && (readyCount > 0 || r.missingEmployees.length > 0) && (
              <div className="row">
                {readyCount > 0 && (
                  <Button variant="primary" icon="check" onClick={() => setApproving(true)}>
                    Setujui {readyCount} slip yang siap
                  </Button>
                )}
                {r.missingEmployees.length > 0 && (
                  <Button icon="plus" onClick={() => setAdding(true)}>
                    Tambahkan {r.missingEmployees.length} karyawan
                  </Button>
                )}
              </div>
            )}
            <section className="card">
              {r.rows.length === 0 ? (
                <EmptyState icon="users" title="Belum ada slip" />
              ) : (
                <div className="table-scroll">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Karyawan</th>
                        <th>Status</th>
                        <th className="num-col">Pendapatan</th>
                        <th className="num-col">Potongan</th>
                        <th className="num-col">Kasbon</th>
                        <th className="num-col">Gaji bersih</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.rows.map((x) => (
                        <tr key={x.id}>
                          <td>
                            <Link to={`/gaji/slip/${x.id}`}>{x.fullName}</Link>
                            {x.position && <div className="muted small">{x.position}</div>}
                          </td>
                          <td>
                            {x.excluded ? <Badge tone="neutral">Tidak dibayar bulan ini</Badge> : <Badge tone={PAYSLIP_TONE[x.status]}>{PAYSLIP_STATUS_LABEL[x.status]}</Badge>}
                            {x.status === 'DRAFT' && !x.excluded && x.issues > 0 && <div className="small text-warning">{x.issues} hal perlu diisi</div>}
                            {x.paidOn && <div className="muted small">{payMethodLabel(x.paidMethod)}, {formatDate(x.paidOn)}</div>}
                          </td>
                          <td className="num-col">{rp(x.earnings)}</td>
                          <td className="num-col">{rp(x.salaryDeductions)}</td>
                          <td className="num-col">{rp(x.kasbon)}</td>
                          <td className="num-col">
                            <strong>{rp(x.net)}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
      <ConfirmDialog
        open={approving}
        title={`Setujui ${readyCount} slip?`}
        message={
          <>
            Slip yang sudah tidak ada kekurangan akan dikunci dan dicatat sebagai beban gaji. Setelah disetujui, angka tidak bisa diubah; koreksi lewat tambahan/potongan bulan
            berikutnya.
            {r && !r.periodEnded && <strong> Bulan ini belum selesai: absensi setelah hari ini tidak ikut dihitung.</strong>}
          </>
        }
        confirmLabel="Setujui"
        onClose={() => setApproving(false)}
        onConfirm={async () => {
          const res = await api.post<ApproveReadyResult>(`/payroll/runs/${period}/approve-ready`);
          toast(res.skipped ? `${res.approved} slip disetujui, ${res.skipped} dilewati karena masih ada yang harus diisi.` : `${res.approved} slip disetujui.`);
          run.reload();
        }}
      />
      <ConfirmDialog
        open={adding}
        title="Tambahkan karyawan ke payroll?"
        message={r ? `Slip Draft dibuat untuk: ${r.missingEmployees.map((e) => e.fullName).join(', ')}.` : ''}
        confirmLabel="Tambahkan"
        onClose={() => setAdding(false)}
        onConfirm={async () => {
          await api.post('/payroll/runs', { period });
          toast('Slip ditambahkan.');
          run.reload();
        }}
      />
    </>
  );
}

/** Satu slip: periksa, isi nominal manual (G22–G24), setujui, bayar, unduh PDF. */
export function PayslipPage() {
  const { id = '' } = useParams();
  const p = useHrPerms();
  const slip = useLoad(() => (p.shared ? Promise.resolve(null) : api.get<PayslipDetail>(`/payroll/payslips/${id}`)), [id, p.shared]);
  const [approving, setApproving] = useState(false);
  const [paying, setPaying] = useState(false);
  const [dirty, setDirty] = useState(false);
  const toast = useToast();
  const s = slip.data;
  const back = (
    <Link to={s ? `/gaji/bulan/${s.period}` : '/gaji'} className="back-link">
      <Icon name="back" /> {s ? `Payroll ${s.periodLabel}` : 'Gaji'}
    </Link>
  );
  if (p.shared) return <><PageHeader title="Slip gaji" /><SharedDeviceNotice /></>;
  if (!s) return <><PageHeader title="Slip gaji" back={back} /><LoadState loading={slip.loading} error={slip.error} onRetry={slip.reload} /></>;

  return (
    <>
      <PageHeader
        title={`Slip gaji ${s.employee.fullName}`}
        description={`${s.periodLabel}${s.employee.position ? ` · ${s.employee.position}` : ''}`}
        back={back}
        actions={
          <>
            {s.excluded ? <Badge tone="neutral">Tidak dibayar bulan ini</Badge> : <Badge tone={PAYSLIP_TONE[s.status]}>{PAYSLIP_STATUS_LABEL[s.status]}</Badge>}
            {s.status !== 'DRAFT' && (
              <a className="btn btn-secondary" href={`/api/payroll/payslips/${s.id}/pdf`} target="_blank" rel="noopener">
                <Icon name="print" /> Unduh slip PDF
              </a>
            )}
            {s.canPay && (
              <Button variant="primary" icon="cash" onClick={() => setPaying(true)}>
                Bayar gaji
              </Button>
            )}
          </>
        }
      />
      <div className="stack-lg">
        {s.issues.length > 0 && (
          <Alert tone="danger" title="Belum bisa disetujui">
            <ul className="plain-list">
              {s.issues.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Alert>
        )}
        {s.warnings.length > 0 && (
          <Alert tone="warning">
            <ul className="plain-list">
              {s.warnings.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Alert>
        )}
        <div className="two-col">
          <div className="stack-lg">
            <SlipLinesCard s={s} />
            {s.canEdit && (
              <Card>
                <div className="stack">
                  {dirty && <Alert tone="info">Simpan perubahan dulu sebelum menyetujui.</Alert>}
                  <Button variant="primary" icon="check" block disabled={!s.canApprove || dirty} onClick={() => setApproving(true)}>
                    Setujui slip
                  </Button>
                  <span className="muted small">Setelah disetujui, angka dikunci dan dicatat sebagai beban gaji. Slip PDF bisa diunduh karyawan di Akun Saya.</span>
                </div>
              </Card>
            )}
            {s.status !== 'DRAFT' && (
              <Card title="Persetujuan & pembayaran">
                <dl className="kv">
                  <dt>Disetujui</dt>
                  <dd>
                    {s.approvedByName ?? '—'}, {formatDateTime(s.approvedAt)}
                  </dd>
                  {s.paid ? (
                    <>
                      <dt>Dibayar</dt>
                      <dd>
                        {rp(s.paid.amount)} · {payMethodLabel(s.paid.method).toLowerCase()} · {formatDate(s.paid.on)} oleh {s.paid.byName}
                        {s.paid.note && ` — ${s.paid.note}`}
                      </dd>
                    </>
                  ) : (
                    <>
                      <dt>Dibayar</dt>
                      <dd>Belum</dd>
                    </>
                  )}
                </dl>
                {s.paid?.proofFileId && <PhotoThumb fileId={s.paid.proofFileId} label="Bukti pembayaran gaji" />}
              </Card>
            )}
          </div>
          <div className="stack-lg">
            {s.canEdit && <SlipForm s={s} onDirty={setDirty} onSaved={slip.reload} />}
            <SummaryCard summary={s.summary} />
            <DetailCard s={s} />
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={approving}
        title="Setujui slip gaji?"
        message={
          <>
            Gaji bersih {s.employee.fullName} bulan {s.periodLabel}: <strong>{rp(s.totals.net)}</strong>. Setelah disetujui angka dikunci; koreksi lewat tambahan/potongan bulan
            berikutnya.
            {s.warnings.length > 0 && <strong> {s.warnings[0]}</strong>}
          </>
        }
        confirmLabel="Setujui slip"
        onClose={() => setApproving(false)}
        onConfirm={async () => {
          await api.post(`/payroll/payslips/${s.id}/approve`);
          toast('Slip disetujui.');
          slip.reload();
        }}
      />
      {paying && <PayDialog s={s} onClose={() => setPaying(false)} onSaved={slip.reload} />}
    </>
  );
}

/** Rincian slip: baris pendapatan & potongan, lalu gaji bersih. Dipakai juga di Akun Saya. */
export function SlipLinesCard({ s }: { s: Pick<PayslipDetail, 'lines' | 'totals' | 'status'> }) {
  const earn = s.lines.filter((l) => !['LATE_DEDUCTION', 'ABSENCE_DEDUCTION', 'OTHER_DEDUCTION', 'KASBON_DEDUCTION'].includes(l.kind));
  const ded = s.lines.filter((l) => !earn.includes(l));
  return (
    <Card title={s.status === 'DRAFT' ? 'Hitungan sementara' : 'Rincian slip'}>
      <div className="sum-list">
        <h3 className="group-title">Pendapatan</h3>
        {earn.map((l, i) => (
          <SumRow key={i} label={l.label} value={rp(l.amount)} />
        ))}
        <SumRow label="Total pendapatan" value={rp(s.totals.earnings)} strong />
        {ded.length > 0 && <h3 className="group-title">Potongan</h3>}
        {ded.map((l, i) => (
          <SumRow key={i} label={l.label} value={`−${rp(l.amount)}`} />
        ))}
        <SumRow label="Gaji bersih diterima" value={rp(s.totals.net)} strong />
      </div>
    </Card>
  );
}

export function SummaryCard({ summary }: { summary: PayslipSummary }) {
  return (
    <Card title="Ringkasan absensi" description={`Dihitung sampai ${formatDate(summary.countedThrough)}`}>
      <dl className="kv">
        <dt>Hari kerja terjadwal</dt>
        <dd>{summary.daysScheduled}</dd>
        <dt>Hadir</dt>
        <dd>{summary.daysPresent}</dd>
        <dt>Telat</dt>
        <dd>
          {summary.lateDays} hari{summary.lateMinutes > 0 && ` (${formatDuration(summary.lateMinutes)})`}
        </dd>
        <dt>Tidak masuk, dibayar</dt>
        <dd>{summary.paidAbsenceDays} hari</dd>
        <dt>Tidak masuk, dipotong</dt>
        <dd>{summary.unpaidAbsenceDays} hari</dd>
        {summary.unclassifiedDays > 0 && (
          <>
            <dt>Tanpa keterangan</dt>
            <dd className="text-danger">{summary.unclassifiedDays} hari</dd>
          </>
        )}
        <dt>Lembur</dt>
        <dd>{summary.overtimeMinutes > 0 ? formatDuration(summary.overtimeMinutes) : '—'}</dd>
      </dl>
    </Card>
  );
}

function DetailCard({ s }: { s: PayslipDetail }) {
  const d = s.detail;
  if (d.late.length + d.absences.length + d.overtime.length + d.bonuses.length + d.unclassified.length === 0) return null;
  return (
    <Card title="Catatan bulan ini">
      <ul className="plain-list">
        {d.unclassified.map((x) => (
          <li key={`u${x}`} className="text-danger">
            {formatDate(x)}: terjadwal kerja, tanpa absensi & keterangan — <Link to="/absensi">bereskan di Absensi</Link>
          </li>
        ))}
        {d.late.map((x) => (
          <li key={`l${x.date}`}>
            {formatDate(x.date)}: telat {formatDuration(x.minutes)}
            {x.excused ? ' · ada keterangan (tidak dipotong)' : x.amount === null ? ' · tidak masuk aturan potongan' : ` · potongan ${rp(x.amount)}`}
          </li>
        ))}
        {d.absences.map((x) => (
          <li key={x.id}>
            {formatDate(x.date)}: {absenceKindLabel(x.kind)} · {x.paid ? 'tetap dibayar' : 'dipotong'}
            {x.note && ` — ${x.note}`}
          </li>
        ))}
        {d.overtime.map((x) => (
          <li key={x.id}>
            {formatDate(x.workDate)}: lembur {formatDuration(x.minutes)} · {rp(x.amount)}
            {x.note && ` — ${x.note}`}
          </li>
        ))}
        {d.bonuses.map((x) => (
          <li key={x.id}>
            Bonus {rp(x.amount)} — {x.reason}
          </li>
        ))}
      </ul>
    </Card>
  );
}

interface Adj {
  kind: AdjustmentKind;
  label: string;
  amount: number | null;
}

function SlipForm({ s, onDirty, onSaved }: { s: PayslipDetail; onDirty: (v: boolean) => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const init = () => ({
    baseOverride: s.inputs.baseOverride,
    lateOverride: s.inputs.lateOverride,
    absenceOverride: s.inputs.absenceOverride,
    kasbonDeduction: s.inputs.kasbonDeduction,
    adjustments: s.inputs.adjustments.map((a): Adj => ({ ...a })),
    overrideNote: s.inputs.overrideNote ?? '',
    excluded: s.excluded,
  });
  const [v, setV] = useState(init);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(v) !== JSON.stringify(init());
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useEffect(() => setV(init()), [s]); // eslint-disable-line react-hooks/exhaustive-deps
  const calc = s.calc;
  const hasLate = s.detail.late.some((x) => !x.excused);
  const hasUnpaid = s.summary.unpaidAbsenceDays > 0;
  const hasKasbon = s.kasbonBalance > 0 || v.kasbonDeduction !== null;
  const setAdj = (i: number, patch: Partial<Adj>) => setV({ ...v, adjustments: v.adjustments.map((a, j) => (j === i ? { ...a, ...patch } : a)) });

  async function save() {
    const input = f.check(payslipUpdateSchema, {
      ...v,
      adjustments: v.adjustments.map((a) => ({ ...a, amount: a.amount ?? undefined })),
      overrideNote: v.overrideNote || null,
    });
    if (!input) return;
    setBusy(true);
    try {
      await api.patch(`/payroll/payslips/${s.id}`, input);
      toast('Slip disimpan.');
      onSaved();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Isi & sesuaikan" description="Kosongkan nominal untuk memakai angka dari profil atau aturan di Pengaturan.">
      <div className="stack">
        <MoneyInput
          label={s.baseSalary === null ? 'Gaji pokok bulan ini (wajib, belum ada di profil)' : 'Gaji pokok bulan ini (isi hanya bila berbeda)'}
          value={v.baseOverride}
          onChange={(x) => setV({ ...v, baseOverride: x })}
          error={f.fields.baseOverride}
          hint={s.baseSalary !== null ? `Dari profil: ${rp(s.baseSalary)}` : <Link to={`/karyawan/${s.employee.id}`}>Isi gaji pokok di profil karyawan</Link>}
        />
        {hasLate && (
          <MoneyInput
            label={calc?.lateSource === 'MISSING' ? 'Potongan telat bulan ini (wajib, boleh 0)' : 'Potongan telat bulan ini (isi hanya bila berbeda)'}
            value={v.lateOverride}
            onChange={(x) => setV({ ...v, lateOverride: x })}
            error={f.fields.lateOverride}
            hint={calc?.lateSource === 'RULES' ? `Dari aturan telat: ${rp(calc.late)}` : `${s.summary.lateDays} hari telat. Aturan telat di Pengaturan belum mencakup semuanya.`}
          />
        )}
        {hasUnpaid && (
          <MoneyInput
            label={calc?.absenceSource === 'MISSING' ? 'Potongan tidak hadir bulan ini (wajib, boleh 0)' : 'Potongan tidak hadir (isi hanya bila berbeda)'}
            value={v.absenceOverride}
            onChange={(x) => setV({ ...v, absenceOverride: x })}
            error={f.fields.absenceOverride}
            hint={calc?.absenceSource === 'RULES' ? `Dari pengaturan: ${rp(calc.absence)}` : `${s.summary.unpaidAbsenceDays} hari tidak hadir yang dipotong.`}
          />
        )}
        {hasKasbon && (
          <MoneyInput
            label="Potongan kasbon bulan ini (wajib, boleh 0)"
            value={v.kasbonDeduction}
            onChange={(x) => setV({ ...v, kasbonDeduction: x })}
            error={f.fields.kasbonDeduction}
            hint={`Sisa kasbon: ${rp(s.kasbonBalance)}`}
          />
        )}
        <div className="stack">
          <h3 className="group-title">Tambahan / potongan lain</h3>
          {v.adjustments.map((a, i) => (
            <div key={i} className="row wrap-fields adj-row">
              <SelectField label="Jenis" value={a.kind} onChange={(e) => setAdj(i, { kind: e.target.value as AdjustmentKind })}>
                <option value="ADDITION">Tambahan</option>
                <option value="DEDUCTION">Potongan</option>
              </SelectField>
              <TextField label="Keterangan" placeholder="mis. koreksi bulan lalu" value={a.label} maxLength={60} onChange={(e) => setAdj(i, { label: e.target.value })} error={f.fields[`adjustments.${i}.label`]} />
              <MoneyInput label="Nominal" value={a.amount} onChange={(x) => setAdj(i, { amount: x })} error={f.fields[`adjustments.${i}.amount`]} />
              <Button variant="ghost" icon="close" aria-label={`Hapus baris ${i + 1}`} onClick={() => setV({ ...v, adjustments: v.adjustments.filter((_, j) => j !== i) })} />
            </div>
          ))}
          {v.adjustments.length < 10 && (
            <div>
              <Button icon="plus" onClick={() => setV({ ...v, adjustments: [...v.adjustments, { kind: 'ADDITION', label: '', amount: null }] })}>
                Tambah baris
              </Button>
            </div>
          )}
        </div>
        <TextField
          label={v.baseOverride !== null ? 'Alasan (wajib karena gaji pokok diubah)' : 'Catatan (opsional)'}
          value={v.overrideNote}
          maxLength={300}
          onChange={(e) => setV({ ...v, overrideNote: e.target.value })}
          error={f.fields.overrideNote}
          hint="Tercatat di Catatan Aktivitas."
        />
        <Checkbox
          label="Tidak dibayar bulan ini"
          hint="Mis. karyawan sudah keluar dan tidak ada gaji yang harus dibayar. Slip tetap tersimpan."
          checked={v.excluded}
          onChange={(e) => setV({ ...v, excluded: e.target.checked })}
        />
        <FormError message={f.formError} />
        <div className="row">
          <Button variant="primary" busy={busy} disabled={!dirty} onClick={() => void save()}>
            Simpan perubahan
          </Button>
          {dirty && (
            <Button variant="ghost" disabled={busy} onClick={() => setV(init())}>
              Batalkan perubahan
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}

function PayDialog({ s, onClose, onSaved }: { s: PayslipDetail; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [method, setMethod] = useState<PayMethod | ''>('');
  const [paidOn, setPaidOn] = useState(outletToday());
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const input = f.check(payslipPaySchema, { method: method || undefined, paidOn, proofFileId: photo?.id ?? null, note: note || null });
    if (!input) return;
    setBusy(true);
    try {
      await api.post(`/payroll/payslips/${s.id}/pay`, input);
      toast('Pembayaran gaji dicatat.');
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
      title="Bayar gaji"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Catat pembayaran
          </Button>
        </>
      }
    >
      <div className="stack">
        <dl className="kv">
          <dt>Karyawan</dt>
          <dd>{s.employee.fullName}</dd>
          <dt>Dibayar penuh</dt>
          <dd>
            <strong>{rp(s.totals.net)}</strong>
          </dd>
        </dl>
        <SelectField label="Cara bayar" value={method} onChange={(e) => setMethod(e.target.value as PayMethod)} error={f.fields.method}>
          <option value="">— Pilih —</option>
          {PAY_METHODS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </SelectField>
        {method === 'CASH_DRAWER' && (
          <SectionNote>
            Uang diambil dari laci sekarang. Buku kas mencatat “Pembayaran gaji karyawan” tanpa nama, tetapi nominalnya terlihat oleh yang boleh melihat kas laci. Transfer lebih menjaga
            privasi.
          </SectionNote>
        )}
        <TextField label="Tanggal bayar" type="date" value={paidOn} max={outletToday()} onChange={(e) => setPaidOn(e.target.value)} error={f.fields.paidOn} />
        <PhotoField purpose="PAYROLL_PROOF" label="Bukti bayar (opsional)" hint="Mis. foto bukti transfer." value={photo} onChange={setPhoto} error={f.fields.proofFileId} />
        <TextField label="Catatan (opsional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

