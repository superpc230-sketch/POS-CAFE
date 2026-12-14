import { useState } from 'react';
import { Link } from 'react-router';
import {
  ABSENCE_KINDS,
  absenceKindLabel,
  absenceSchema,
  attendanceCheckoutFixSchema,
  attendanceManualSchema,
  CHECK_METHOD_LABEL,
  formatDuration,
  periodLabel,
  periodOf,
  type AbsenceKind,
  type AbsenceRow,
  type AttendanceBoard,
  type AttendanceDayRow,
  type AttendanceRow,
} from '@pos/shared';
import { api } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { formatDate, formatDateTime, formatTime, outletToday } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { newClientId } from '../../lib/ids';
import { Alert, Badge, Button, Card, EmptyState, LoadState, Modal, PageHeader, Segmented, SelectField, TextField, useLoad, useToast } from '../../components/ui';
import { FormError, SectionNote } from '../stock/common';
import { AttendanceTabs, DayStateBadge, EmployeeSelect, MonthField, ReasonDialog, shiftLabel, useHrPerms } from './common';

type Target = { employeeId: string; date: string };

/** Absensi harian: siapa sudah masuk/pulang, yang lupa absen pulang, dan hari kerja tanpa keterangan (§10.2). */
export function AttendancePage() {
  const p = useHrPerms();
  const me = useMe();
  const today = outletToday();
  const [date, setDate] = useState(today);
  const board = useLoad(() => api.get<AttendanceBoard>(`/hr/attendance?date=${date}`), [date]);
  const [fixing, setFixing] = useState<AttendanceRow | null>(null);
  const [excusing, setExcusing] = useState<AttendanceRow | null>(null);
  const [absence, setAbsence] = useState<Target | 'new' | null>(null);
  const [manual, setManual] = useState<Target | 'new' | null>(null);
  const [voiding, setVoiding] = useState<AbsenceRow | null>(null);
  const [history, setHistory] = useState<{ id: string; name: string } | null>(null);
  const toast = useToast();
  const b = board.data;
  /** Penanggung jawab tidak membereskan absensinya sendiri (server juga menolak). */
  const other = (employeeId: string) => p.owner || employeeId !== me.user.employeeId;
  const employees = (b?.rows ?? []).map((r) => ({ id: r.employeeId, fullName: r.fullName })).filter((e) => other(e.id));

  return (
    <>
      <PageHeader
        title="Absensi & Jadwal"
        description="Absen masuk/pulang dilakukan karyawan sendiri di Akun Saya (tablet cafe atau HP di lokasi cafe)."
        actions={
          <>
            {b?.canRecordAbsence && (
              <Button icon="plus" onClick={() => setAbsence('new')}>
                Catat izin/sakit/cuti
              </Button>
            )}
            {b?.canVerify && (
              <Button icon="plus" onClick={() => setManual('new')}>
                Catat absensi manual
              </Button>
            )}
          </>
        }
      />
      <AttendanceTabs refreshKey={b} />
      <div className="stack-lg">
        <LoadState loading={board.loading && !b} error={board.error} onRetry={board.reload} />
        {b && b.openCheckouts.length > 0 && (
          <Card title={`Belum absen pulang (${b.openCheckouts.length})`} description="Sudah lewat batas absen pulang. Isi jam pulangnya supaya jam kerja & slip gaji benar.">
            <ul className="list">
              {b.openCheckouts.map((a) => (
                <li key={a.id}>
                  <div className="list-row">
                    <span className="list-main">
                      <strong>{a.employeeName}</strong>
                      <span className="muted small">
                        {formatDate(a.workDate)} · masuk {formatTime(a.checkInAt)} · jadwal pulang {a.plannedEnd ? formatTime(a.plannedEnd) : '—'}
                      </span>
                    </span>
                    <span className="list-end">
                      {b.canVerify && other(a.employeeId) && (
                        <Button variant="primary" onClick={() => setFixing(a)}>
                          Isi jam pulang
                        </Button>
                      )}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {b && b.unclassified.length > 0 && (
          <Card
            title={`Hari kerja tanpa keterangan (${b.unclassified.length})`}
            description="Terjadwal kerja, tidak absen, dan belum ada keterangan. Tidak otomatis dianggap alpa. Slip gaji karyawan itu belum bisa disetujui sebelum ini dibereskan."
          >
            <ul className="list">
              {b.unclassified.map((u) => (
                <li key={u.employeeId + u.date}>
                  <div className="list-row">
                    <span className="list-main">
                      <strong>{u.fullName}</strong>
                      <span className="muted small">
                        {formatDate(u.date)} · jadwal {u.plannedStart ? formatTime(u.plannedStart) : '?'}–{u.plannedEnd ? formatTime(u.plannedEnd) : '?'}
                      </span>
                    </span>
                    <span className="list-end">
                      {b.canRecordAbsence && other(u.employeeId) && <Button onClick={() => setAbsence({ employeeId: u.employeeId, date: u.date })}>Catat keterangan</Button>}
                      {b.canVerify && other(u.employeeId) && <Button onClick={() => setManual({ employeeId: u.employeeId, date: u.date })}>Ternyata masuk</Button>}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            {p.owner || p.manageSchedule ? (
              <SectionNote>
                Bila hari itu sebenarnya libur, ubah jadwalnya di <Link to="/absensi/jadwal">Jadwal kerja</Link>.
              </SectionNote>
            ) : null}
          </Card>
        )}
        {b && (
          <Card
            title={date === b.today ? 'Hari ini' : formatDate(date)}
            actions={
              <div className="row filters">
                <TextField label="Tanggal" type="date" value={date} max={b.today} onChange={(e) => e.target.value && setDate(e.target.value)} />
                {date !== b.today && <Button onClick={() => setDate(b.today)}>Hari ini</Button>}
              </div>
            }
          >
            {b.rows.length === 0 ? (
              <EmptyState icon="users" title="Belum ada karyawan aktif" />
            ) : (
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Karyawan</th>
                      <th>Jadwal</th>
                      <th>Masuk</th>
                      <th>Pulang</th>
                      <th>Telat</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r) => (
                      <DayRow
                        key={r.employeeId}
                        r={r}
                        canVerify={b.canVerify && other(r.employeeId)}
                        canRecord={b.canRecordAbsence && other(r.employeeId)}
                        onFix={setFixing}
                        onExcuse={setExcusing}
                        onAbsence={() => setAbsence({ employeeId: r.employeeId, date })}
                        onManual={() => setManual({ employeeId: r.employeeId, date })}
                        onVoid={setVoiding}
                        onHistory={() => setHistory({ id: r.employeeId, name: r.fullName })}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}
      </div>
      {fixing && <CheckoutDialog a={fixing} onClose={() => setFixing(null)} onSaved={board.reload} />}
      {excusing && (
        <ReasonDialog
          title="Keterangan telat"
          message={`${excusing.employeeName} telat ${formatDuration(excusing.lateMinutes)} pada ${formatDate(excusing.workDate)}. Dengan keterangan, telat ini tidak dipotong.`}
          label="Keterangan (mis. disuruh belanja dulu)"
          confirmLabel="Simpan keterangan"
          onClose={() => setExcusing(null)}
          onConfirm={async (note) => {
            await api.post(`/hr/attendance/${excusing.id}/excuse-late`, { note });
            toast('Keterangan telat disimpan.');
            board.reload();
          }}
        />
      )}
      {absence && b && (
        <AbsenceDialog
          target={absence === 'new' ? null : absence}
          employees={employees}
          today={b.today}
          onClose={() => setAbsence(null)}
          onSaved={board.reload}
        />
      )}
      {manual && b && (
        <ManualDialog target={manual === 'new' ? { employeeId: '', date } : manual} employees={employees} today={b.today} onClose={() => setManual(null)} onSaved={board.reload} />
      )}
      {voiding && (
        <ReasonDialog
          title="Batalkan keterangan?"
          message={`${voiding.employeeName}, ${formatDate(voiding.date)}: ${absenceKindLabel(voiding.kind)}. Catatan lama tetap tersimpan sebagai dibatalkan.`}
          confirmLabel="Batalkan keterangan"
          tone="danger"
          onClose={() => setVoiding(null)}
          onConfirm={async (reason) => {
            await api.post(`/hr/absences/${voiding.id}/void`, { reason });
            toast('Keterangan dibatalkan.');
            board.reload();
          }}
        />
      )}
      {history && <HistoryDialog employee={history} today={today} onClose={() => setHistory(null)} />}
    </>
  );
}

function DayRow({
  r,
  canVerify,
  canRecord,
  onFix,
  onExcuse,
  onAbsence,
  onManual,
  onVoid,
  onHistory,
}: {
  r: AttendanceDayRow;
  canVerify: boolean;
  canRecord: boolean;
  onFix: (a: AttendanceRow) => void;
  onExcuse: (a: AttendanceRow) => void;
  onAbsence: () => void;
  onManual: () => void;
  onVoid: (a: AbsenceRow) => void;
  onHistory: () => void;
}) {
  const a = r.attendance;
  const ab = r.absence;
  return (
    <tr>
      <td>
        <button type="button" className="link" onClick={onHistory} title="Lihat absensi sebulan">
          {r.fullName}
        </button>
        {r.position && <div className="muted small">{r.position}</div>}
      </td>
      <td className="nowrap">
        {shiftLabel(r.planned)}
        {r.planned.source === 'OVERRIDE' && <div className="muted small">jadwal khusus</div>}
      </td>
      <td className="nowrap">
        {a ? (
          <>
            {formatTime(a.checkInAt)}
            <div className="muted small">{a.checkInByName ? `diisi ${a.checkInByName}` : CHECK_METHOD_LABEL[a.checkInMethod]}</div>
          </>
        ) : (
          '—'
        )}
      </td>
      <td className="nowrap">
        {a?.checkOutAt ? (
          <>
            {formatTime(a.checkOutAt)}
            {a.checkOutByName && <div className="muted small">diisi {a.checkOutByName}</div>}
          </>
        ) : (
          '—'
        )}
      </td>
      <td className="nowrap">
        {a && a.lateMinutes > 0 ? (
          <>
            {formatDuration(a.lateMinutes)}
            {a.lateExcused && <div className="muted small">ada keterangan</div>}
          </>
        ) : (
          '—'
        )}
      </td>
      <td>
        <DayStateBadge state={r.state} />
        {ab && (
          <div className="muted small">
            {absenceKindLabel(ab.kind)} · {ab.paid ? 'dibayar' : 'dipotong'}
            {ab.note && ` — ${ab.note}`}
          </div>
        )}
      </td>
      <td>
        <div className="row">
          {a && r.state === 'BELUM_ABSEN_PULANG' && canVerify && (
            <Button variant="primary" onClick={() => onFix(a)}>
              Isi jam pulang
            </Button>
          )}
          {a && a.lateMinutes > 0 && !a.lateExcused && canVerify && <Button onClick={() => onExcuse(a)}>Keterangan telat</Button>}
          {ab && canRecord && (
            <Button variant="ghost" onClick={() => onVoid(ab)}>
              Batalkan keterangan
            </Button>
          )}
          {!a && !ab && canRecord && r.state !== 'LIBUR' && <Button onClick={onAbsence}>Catat keterangan</Button>}
          {!a && !ab && canVerify && <Button variant="ghost" onClick={onManual}>Catat absensi</Button>}
        </div>
      </td>
    </tr>
  );
}

function CheckoutDialog({ a, onClose, onSaved }: { a: AttendanceRow; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [v, setV] = useState({ date: a.workDate, time: '', note: '' });
  const [busy, setBusy] = useState(false);

  async function save() {
    const input = f.check(attendanceCheckoutFixSchema, v);
    if (!input) return;
    setBusy(true);
    try {
      await api.post(`/hr/attendance/${a.id}/checkout`, input);
      toast('Jam pulang disimpan.');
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
      title="Isi jam pulang"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan jam pulang
          </Button>
        </>
      }
    >
      <div className="stack">
        <dl className="kv">
          <dt>Karyawan</dt>
          <dd>{a.employeeName}</dd>
          <dt>Masuk</dt>
          <dd>{formatDateTime(a.checkInAt)}</dd>
          <dt>Jadwal pulang</dt>
          <dd>{a.plannedEnd ? formatDateTime(a.plannedEnd) : '—'}</dd>
        </dl>
        <div className="row wrap-fields">
          <TextField label="Tanggal pulang" type="date" value={v.date} min={a.workDate} max={outletToday()} onChange={(e) => setV({ ...v, date: e.target.value })} error={f.fields.date} />
          <TextField label="Jam pulang" type="time" value={v.time} onChange={(e) => setV({ ...v, time: e.target.value })} error={f.fields.time} />
        </div>
        <TextField label="Keterangan (wajib)" placeholder="mis. lupa absen, pulang jam 22.00 sesuai CCTV" value={v.note} maxLength={300} onChange={(e) => setV({ ...v, note: e.target.value })} error={f.fields.note} />
        <SectionNote>Tercatat atas nama Anda dan masuk Catatan Aktivitas.</SectionNote>
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function AbsenceDialog({
  target,
  employees,
  today,
  onClose,
  onSaved,
}: {
  target: Target | null;
  employees: ReadonlyArray<{ id: string; fullName: string }>;
  today: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const f = useFormErrors();
  const [clientId] = useState(newClientId);
  const [v, setV] = useState({ employeeId: target?.employeeId ?? '', date: target?.date ?? today, kind: '' as AbsenceKind | '', note: '' });
  const [paid, setPaid] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const input = f.check(absenceSchema, { clientId, employeeId: v.employeeId, date: v.date, kind: v.kind || undefined, paid: paid ?? undefined, note: v.note || null });
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/hr/absences', input);
      toast('Keterangan disimpan.');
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
      title="Catat izin / sakit / cuti / alpa"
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
        <EmployeeSelect value={v.employeeId} onChange={(employeeId) => setV({ ...v, employeeId })} employees={employees} error={f.fields.employeeId} disabled={!!target} />
        <TextField label="Tanggal" type="date" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} error={f.fields.date} disabled={!!target} hint="Bisa untuk tanggal yang akan datang (mis. cuti), paling jauh 60 hari." />
        <SelectField label="Jenis" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as AbsenceKind })} error={f.fields.kind}>
          <option value="">— Pilih —</option>
          {ABSENCE_KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </SelectField>
        <div className="field">
          <span className="label">Gaji hari itu</span>
          <Segmented
            label="Gaji hari itu"
            value={paid === null ? '' : paid ? 'paid' : 'unpaid'}
            onChange={(x) => setPaid(x === 'paid')}
            options={[
              { value: 'paid', label: 'Tetap dibayar' },
              { value: 'unpaid', label: 'Dipotong' },
            ]}
          />
          {f.fields.paid && <span className="help error">{f.fields.paid}</span>}
          <span className="help">Dipotong: nominal per hari mengikuti Pengaturan → Karyawan & gaji. Bila belum diatur, Owner mengisi nominalnya di slip gaji.</span>
        </div>
        <TextField label="Catatan (opsional)" placeholder="mis. surat dokter ada" value={v.note} maxLength={300} onChange={(e) => setV({ ...v, note: e.target.value })} />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function ManualDialog({
  target,
  employees,
  today,
  onClose,
  onSaved,
}: {
  target: Target;
  employees: ReadonlyArray<{ id: string; fullName: string }>;
  today: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const f = useFormErrors();
  const [clientId] = useState(newClientId);
  const fixed = !!target.employeeId;
  const [v, setV] = useState({ employeeId: target.employeeId, date: target.date, checkInTime: '', checkOutDate: target.date, checkOutTime: '', note: '' });
  const [busy, setBusy] = useState(false);

  async function save() {
    const input = f.check(attendanceManualSchema, {
      clientId,
      employeeId: v.employeeId,
      date: v.date,
      checkInTime: v.checkInTime,
      checkOutDate: v.checkOutTime ? v.checkOutDate : null,
      checkOutTime: v.checkOutTime || null,
      note: v.note,
    });
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/hr/attendance/manual', input);
      toast('Absensi disimpan.');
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
      title="Catat absensi manual"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan absensi
          </Button>
        </>
      }
    >
      <div className="stack">
        <SectionNote>Untuk karyawan yang tidak bisa absen sendiri (mis. HP rusak). Tercatat atas nama Anda dengan keterangan.</SectionNote>
        <EmployeeSelect value={v.employeeId} onChange={(employeeId) => setV({ ...v, employeeId })} employees={employees} error={f.fields.employeeId} disabled={fixed} />
        <div className="row wrap-fields">
          <TextField label="Tanggal kerja" type="date" value={v.date} max={today} onChange={(e) => setV({ ...v, date: e.target.value, checkOutDate: e.target.value })} error={f.fields.date} disabled={fixed} />
          <TextField label="Jam masuk" type="time" value={v.checkInTime} onChange={(e) => setV({ ...v, checkInTime: e.target.value })} error={f.fields.checkInTime} />
        </div>
        <div className="row wrap-fields">
          <TextField label="Tanggal pulang" type="date" value={v.checkOutDate} min={v.date} max={today} onChange={(e) => setV({ ...v, checkOutDate: e.target.value })} error={f.fields.checkOutDate} />
          <TextField label="Jam pulang (kosongkan bila belum pulang)" type="time" value={v.checkOutTime} onChange={(e) => setV({ ...v, checkOutTime: e.target.value })} error={f.fields.checkOutTime} />
        </div>
        <TextField label="Keterangan (wajib)" placeholder="mis. HP karyawan mati" value={v.note} maxLength={300} onChange={(e) => setV({ ...v, note: e.target.value })} error={f.fields.note} />
        <SectionNote>Telat dihitung otomatis dari jadwal hari itu.</SectionNote>
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function HistoryDialog({ employee, today, onClose }: { employee: { id: string; name: string }; today: string; onClose: () => void }) {
  const [period, setPeriod] = useState(periodOf(today));
  const data = useLoad(() => api.get<{ attendances: AttendanceRow[]; absences: AbsenceRow[] }>(`/hr/attendance/employee/${employee.id}?period=${period}`), [period]);
  const d = data.data;
  const late = d?.attendances.filter((a) => a.lateMinutes > 0 && !a.lateExcused) ?? [];
  return (
    <Modal open title={`Absensi ${employee.name}`} onClose={onClose} size="lg">
      <div className="stack">
        <div className="row filters">
          <MonthField value={period} max={periodOf(today)} onChange={setPeriod} />
        </div>
        <LoadState loading={data.loading && !d} error={data.error} onRetry={data.reload} />
        {d && (
          <>
            <p className="muted small">
              {periodLabel(period)}: {d.attendances.length} hari masuk · telat {late.length} kali ({formatDuration(late.reduce((s, a) => s + a.lateMinutes, 0))}) ·{' '}
              {d.absences.filter((x) => x.status === 'ACTIVE').length} keterangan tidak masuk
            </p>
            {d.attendances.length === 0 && d.absences.length === 0 ? (
              <EmptyState icon="calendar" title="Belum ada catatan di bulan ini" />
            ) : (
              <ul className="list">
                {d.attendances.map((a) => (
                  <li key={a.id}>
                    <div className="list-row">
                      <span className="list-main">
                        <strong>{formatDate(a.workDate)}</strong>
                        <span className="muted small">
                          Masuk {formatTime(a.checkInAt)} ({CHECK_METHOD_LABEL[a.checkInMethod]}
                          {a.checkInDistance !== null && `, ${a.checkInDistance} m dari cafe`}) · pulang {a.checkOutAt ? formatTime(a.checkOutAt) : '—'}
                          {a.lateMinutes > 0 && ` · telat ${formatDuration(a.lateMinutes)}${a.lateExcused ? ` (keterangan: ${a.lateExcuseNote ?? '—'})` : ''}`}
                        </span>
                        {a.note && <span className="muted small">Catatan: {a.note}</span>}
                        {a.checkOutNote && <span className="muted small">Jam pulang diisi {a.checkOutByName}: {a.checkOutNote}</span>}
                      </span>
                    </div>
                  </li>
                ))}
                {d.absences.map((x) => (
                  <li key={x.id}>
                    <div className="list-row">
                      <span className="list-main">
                        <strong>
                          {formatDate(x.date)} · {absenceKindLabel(x.kind)} {x.status === 'VOID' && <Badge tone="neutral">Dibatalkan</Badge>}
                        </strong>
                        <span className="muted small">
                          {x.paid ? 'Tetap dibayar' : 'Dipotong'} · dicatat {x.recordedByName}
                          {x.note && ` — ${x.note}`}
                          {x.voidReason && ` · dibatalkan: ${x.voidReason}`}
                        </span>
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {!d && !data.loading && !data.error && <Alert tone="info">Tidak ada data.</Alert>}
      </div>
    </Modal>
  );
}
