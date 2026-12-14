import { useState } from 'react';
import {
  addDaysTo,
  scheduleOverrideSchema,
  scheduleVersionSchema,
  WEEKDAY_LABELS,
  type PlannedShift,
  type ScheduleBoard,
  type ScheduleBoardRow,
  type ScheduleDay,
} from '@pos/shared';
import { api } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { formatDate, outletToday } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { Button, Card, Checkbox, ConfirmDialog, EmptyState, LoadState, Modal, PageHeader, Segmented, TextField, useLoad, useToast } from '../../components/ui';
import { FormError, SectionNote } from '../stock/common';
import { AttendanceTabs, shiftLabel, shortDay, useHrPerms } from './common';

/** Jadwal kerja mingguan + jadwal khusus per tanggal (G24: diisi Owner/penanggung jawab jadwal). */
export function SchedulePage() {
  const p = useHrPerms();
  const me = useMe();
  const today = outletToday();
  const [from, setFrom] = useState(today);
  const board = useLoad(() => api.get<ScheduleBoard>(`/hr/schedules?from=${from}`), [from]);
  const [weekly, setWeekly] = useState<ScheduleBoardRow | null>(null);
  const [day, setDay] = useState<{ row: ScheduleBoardRow; shift: PlannedShift } | null>(null);
  const b = board.data;
  const canEdit = (employeeId: string, date?: string) => !!b?.canManage && (p.owner || !date || date >= today || employeeId !== me.user.employeeId);

  return (
    <>
      <PageHeader title="Absensi & Jadwal" description="Jadwal menentukan jam masuk (untuk hitung telat) dan hari kerja. Perubahan tercatat di Catatan Aktivitas." />
      <AttendanceTabs refreshKey={b} />
      <div className="stack-lg">
        <LoadState loading={board.loading && !b} error={board.error} onRetry={board.reload} />
        {b && (
          <Card
            title={`Minggu ${formatDate(b.from)} – ${formatDate(b.to)}`}
            actions={
              <>
                <Button icon="back" onClick={() => setFrom(addDaysTo(b.from, -7))} aria-label="Minggu sebelumnya">
                  Sebelumnya
                </Button>
                {!(today >= b.from && today <= b.to) && <Button onClick={() => setFrom(today)}>Minggu ini</Button>}
                <Button onClick={() => setFrom(addDaysTo(b.from, 7))}>Berikutnya</Button>
              </>
            }
          >
            {b.canManage && (
              <SectionNote>
                Ketuk nama karyawan untuk mengatur jadwal mingguan. Ketuk satu kotak untuk jadwal khusus tanggal itu (mis. tukar shift atau libur tambahan).
              </SectionNote>
            )}
            {b.rows.length === 0 ? (
              <EmptyState icon="users" title="Belum ada karyawan aktif" />
            ) : (
              <div className="table-scroll">
                <table className="table schedule-table">
                  <thead>
                    <tr>
                      <th>Karyawan</th>
                      {b.dates.map((d) => (
                        <th key={d} className={d === today ? 'is-today' : undefined}>
                          {shortDay(d)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r) => (
                      <tr key={r.employeeId}>
                        <td>
                          {canEdit(r.employeeId) ? (
                            <button type="button" className="link" onClick={() => setWeekly(r)}>
                              {r.fullName}
                            </button>
                          ) : (
                            r.fullName
                          )}
                          {r.version === null && r.nextVersion === null && <div className="muted small text-warning">Belum ada jadwal mingguan</div>}
                          {r.nextVersion && <div className="muted small">Jadwal baru mulai {formatDate(r.nextVersion.effectiveFrom)}</div>}
                        </td>
                        {r.week.map((s) => {
                          const label = shiftLabel(s);
                          const cls = `${s.source === 'OVERRIDE' ? 'shift-override ' : ''}${!s.work ? 'shift-off' : ''}`;
                          return (
                            <td key={s.date} className={`nowrap ${cls}`}>
                              {canEdit(r.employeeId, s.date) ? (
                                <button type="button" className="link" onClick={() => setDay({ row: r, shift: s })} aria-label={`${r.fullName}, ${shortDay(s.date)}: ${label}`}>
                                  {label}
                                </button>
                              ) : (
                                label
                              )}
                              {s.source === 'OVERRIDE' && <div className="muted small">khusus{s.note ? `: ${s.note}` : ''}</div>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}
      </div>
      {weekly && <WeeklyDialog row={weekly} today={today} onClose={() => setWeekly(null)} onSaved={board.reload} />}
      {day && <DayDialog row={day.row} shift={day.shift} onClose={() => setDay(null)} onSaved={board.reload} />}
    </>
  );
}

const EMPTY_WEEK: ScheduleDay[] = Array.from({ length: 7 }, () => ({ work: false, start: null, end: null }));

function WeeklyDialog({ row, today, onClose, onSaved }: { row: ScheduleBoardRow; today: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const base = row.nextVersion ?? row.version;
  const [days, setDays] = useState<ScheduleDay[]>(() => (base?.days ?? EMPTY_WEEK).map((d) => ({ ...d })));
  const [effectiveFrom, setEffectiveFrom] = useState(row.nextVersion?.effectiveFrom ?? today);
  const [busy, setBusy] = useState(false);
  const set = (i: number, patch: Partial<ScheduleDay>) => setDays(days.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  function copyMonday() {
    const m = days[0]!;
    setDays(days.map((d, i) => (i === 0 || !d.work ? d : { ...d, start: m.start, end: m.end })));
  }

  async function save() {
    const input = f.check(scheduleVersionSchema, { effectiveFrom, days });
    if (!input) return;
    setBusy(true);
    try {
      await api.put(`/hr/schedules/${row.employeeId}`, input);
      toast('Jadwal mingguan disimpan.');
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
      title={`Jadwal mingguan ${row.fullName}`}
      onClose={onClose}
      dismissable={!busy}
      size="lg"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan jadwal
          </Button>
        </>
      }
    >
      <div className="stack">
        {row.version && (
          <SectionNote>
            Jadwal sekarang berlaku sejak {formatDate(row.version.effectiveFrom)}. Jadwal baru tidak mengubah hari yang sudah lewat, supaya catatan telat lama tidak berubah.
          </SectionNote>
        )}
        <TextField label="Berlaku mulai" type="date" value={effectiveFrom} min={today} onChange={(e) => setEffectiveFrom(e.target.value)} error={f.fields.effectiveFrom} />
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Hari</th>
                <th>Masuk kerja?</th>
                <th>Jam masuk</th>
                <th>Jam pulang</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d, i) => (
                <tr key={i}>
                  <td>{WEEKDAY_LABELS[i]}</td>
                  <td>
                    <Checkbox label={d.work ? 'Kerja' : 'Libur'} checked={d.work} onChange={(e) => set(i, e.target.checked ? { work: true } : { work: false })} />
                  </td>
                  <td>
                    {d.work && (
                      <TextField label={`Jam masuk ${WEEKDAY_LABELS[i]}`} className="sr-label" type="time" value={d.start ?? ''} onChange={(e) => set(i, { start: e.target.value || null })} error={f.fields[`days.${i}.start`]} />
                    )}
                  </td>
                  <td>
                    {d.work && (
                      <TextField label={`Jam pulang ${WEEKDAY_LABELS[i]}`} className="sr-label" type="time" value={d.end ?? ''} onChange={(e) => set(i, { end: e.target.value || null })} error={f.fields[`days.${i}.end`]} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <Button variant="ghost" icon="copy" onClick={copyMonday} disabled={!days[0]!.work}>
            Samakan jam semua hari kerja dengan Senin
          </Button>
        </div>
        <SectionNote>Jam pulang lebih kecil dari jam masuk berarti pulang lewat tengah malam (shift malam).</SectionNote>
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function DayDialog({ row, shift, onClose, onSaved }: { row: ScheduleBoardRow; shift: PlannedShift; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [work, setWork] = useState(shift.source === 'NONE' ? true : shift.work);
  const [start, setStart] = useState(shift.start ?? '');
  const [end, setEnd] = useState(shift.end ?? '');
  const [note, setNote] = useState(shift.source === 'OVERRIDE' ? (shift.note ?? '') : '');
  const [busy, setBusy] = useState(false);
  const [clearing, setClearing] = useState(false);

  async function save() {
    const input = f.check(scheduleOverrideSchema, { date: shift.date, work, start: work ? start || null : null, end: work ? end || null : null, note: note || null });
    if (!input) return;
    setBusy(true);
    try {
      await api.put(`/hr/schedules/${row.employeeId}/override`, input);
      toast('Jadwal khusus disimpan.');
      onSaved();
      onClose();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Modal
        open
        title={`Jadwal ${row.fullName}, ${formatDate(shift.date)}`}
        onClose={onClose}
        dismissable={!busy}
        footer={
          <>
            {shift.source === 'OVERRIDE' && (
              <Button variant="ghost" disabled={busy} onClick={() => setClearing(true)}>
                Kembali ke jadwal mingguan
              </Button>
            )}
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
          <SectionNote>Hanya untuk tanggal ini. Jadwal mingguan tidak berubah.</SectionNote>
          <Segmented
            label="Hari ini"
            value={work ? 'work' : 'off'}
            onChange={(x) => setWork(x === 'work')}
            options={[
              { value: 'work', label: 'Masuk kerja' },
              { value: 'off', label: 'Libur' },
            ]}
          />
          {work && (
            <div className="row wrap-fields">
              <TextField label="Jam masuk" type="time" value={start} onChange={(e) => setStart(e.target.value)} error={f.fields.start} />
              <TextField label="Jam pulang" type="time" value={end} onChange={(e) => setEnd(e.target.value)} error={f.fields.end} />
            </div>
          )}
          <TextField label="Keterangan (opsional)" placeholder="mis. tukar shift dengan Budi" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          <FormError message={f.formError} />
        </div>
      </Modal>
      <ConfirmDialog
        open={clearing}
        title="Hapus jadwal khusus?"
        message="Tanggal ini kembali mengikuti jadwal mingguan."
        confirmLabel="Kembali ke jadwal mingguan"
        onClose={() => setClearing(false)}
        onConfirm={async () => {
          await api.del(`/hr/schedules/${row.employeeId}/override/${shift.date}`);
          toast('Jadwal khusus dihapus.');
          onSaved();
          onClose();
        }}
      />
    </>
  );
}
