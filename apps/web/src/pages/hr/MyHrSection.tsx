import { useState } from 'react';
import {
  absenceKindLabel,
  ATTENDANCE_STATUS_LABEL,
  formatDuration,
  PAYSLIP_STATUS_LABEL,
  payMethodLabel,
  type AttendanceRow,
  type MyHr,
  type PayslipDetail,
} from '@pos/shared';
import { api, ApiError, errorMessage } from '../../lib/api';
import { formatDate, formatDateTime, formatTime } from '../../lib/format';
import { Icon } from '../../components/icons';
import { Alert, Badge, Button, Card, LoadState, Modal, useLoad, useToast } from '../../components/ui';
import { rp } from '../finance/common';
import { SlipLinesCard, SummaryCard } from './PayrollPage';
import { PAYSLIP_TONE, shiftLabel, shortDay } from './common';

/** Baca lokasi HP sekali, dengan akurasi tinggi. Pesan kesalahan siap tampil. */
function readPosition(): Promise<{ lat: number; lng: number; accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('HP/browser ini tidak bisa membaca lokasi. Absen di tablet cafe.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) reject(new Error('Izin lokasi ditolak. Buka pengaturan browser, izinkan lokasi untuk aplikasi ini, lalu coba lagi.'));
        else if (err.code === err.TIMEOUT) reject(new Error('Lokasi belum terbaca. Pastikan GPS menyala, coba dekat jendela, lalu ulangi.'));
        else reject(new Error('Lokasi tidak bisa dibaca. Pastikan GPS menyala lalu coba lagi.'));
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  });
}

/** Bagian Akun Saya untuk karyawan: absen, jadwal, absensi bulan ini, dan (hanya di perangkat pribadi) gaji & kasbon. */
export function MyHrSection() {
  const data = useLoad(() => api.get<MyHr>('/me/hr'));
  const [fresh, setFresh] = useState<MyHr | null>(null);
  const [busy, setBusy] = useState<'in' | 'out' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [slip, setSlip] = useState<string | null>(null);
  const toast = useToast();
  const d = fresh ?? data.data;
  if (!d) return <LoadState loading={data.loading} error={data.error} onRetry={data.reload} />;
  if (!d.employee) return null;

  const t = d.today;
  const att = t.attendance;
  const prev = d.openPrevious;
  const openAtt: AttendanceRow | null = att && !att.checkOutAt ? att : prev && prev.status === 'BELUM_PULANG' ? prev : null;
  const canIn = d.checkIn.allowed && !att && !t.absence;
  const canOut = d.checkIn.allowed && !!openAtt && openAtt.status === 'BELUM_PULANG';

  async function act(kind: 'in' | 'out') {
    setBusy(kind);
    setProblem(null);
    try {
      const body = d!.checkIn.mode === 'GPS' ? await readPosition() : {};
      const res = await api.post<MyHr>(kind === 'in' ? '/hr/attendance/check-in' : '/hr/attendance/check-out', body);
      setFresh(res);
      const a = kind === 'in' ? res.today.attendance : null;
      toast(kind === 'in' ? `Absen masuk tercatat${a && a.lateMinutes > 0 ? ` (telat ${formatDuration(a.lateMinutes)})` : ''}.` : 'Absen pulang tercatat. Hati-hati di jalan!');
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : err instanceof Error ? err.message : errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const m = d.month;
  return (
    <div className="stack-lg my-hr">
      <Card title="Absensi hari ini" description={`${formatDate(t.date)} · jadwal: ${shiftLabel(t.planned)}${t.planned.note ? ` (${t.planned.note})` : ''}`}>
        <div className="stack">
          {prev && prev.status === 'BELUM_ABSEN_PULANG' && (
            <Alert tone="warning">
              Absen pulang tanggal {formatDate(prev.workDate)} terlewat. Minta Owner atau penanggung jawab mengisi jam pulang Anda.
            </Alert>
          )}
          {t.absence && <Alert tone="info">Hari ini tercatat {absenceKindLabel(t.absence.kind).toLowerCase()}.</Alert>}
          {att && (
            <dl className="kv">
              <dt>Masuk</dt>
              <dd>
                {formatTime(att.checkInAt)}
                {att.lateMinutes > 0 && <span className="text-warning"> · telat {formatDuration(att.lateMinutes)}</span>}
              </dd>
              <dt>Pulang</dt>
              <dd>{att.checkOutAt ? formatTime(att.checkOutAt) : ATTENDANCE_STATUS_LABEL[att.status]}</dd>
            </dl>
          )}
          {openAtt && openAtt !== att && (
            <p className="muted small">
              Absen masuk {formatDate(openAtt.workDate)} pukul {formatTime(openAtt.checkInAt)} belum ditutup. Batas absen pulang {formatDateTime(openAtt.deadline)}.
            </p>
          )}
          {!d.checkIn.allowed && d.checkIn.message && <Alert tone="info">{d.checkIn.message}</Alert>}
          {(canIn || canOut) && (
            <div className="row">
              {canIn && (
                <Button variant="primary" icon="clock" busy={busy === 'in'} disabled={!!busy} onClick={() => void act('in')}>
                  {busy === 'in' && d.checkIn.mode === 'GPS' ? 'Membaca lokasi…' : 'Absen masuk'}
                </Button>
              )}
              {canOut && (
                <Button variant={canIn ? 'secondary' : 'primary'} icon="logout" busy={busy === 'out'} disabled={!!busy} onClick={() => void act('out')}>
                  {busy === 'out' && d.checkIn.mode === 'GPS' ? 'Membaca lokasi…' : 'Absen pulang'}
                </Button>
              )}
            </div>
          )}
          {d.checkIn.allowed && (canIn || canOut) && (
            <span className="muted small">
              <Icon name="info" /> {d.checkIn.mode === 'GPS' ? 'Absen dari HP memakai lokasi GPS; harus berada di cafe.' : 'Absen di tablet cafe.'}
            </span>
          )}
          {problem && <Alert tone="danger">{problem}</Alert>}
        </div>
      </Card>

      <div className="two-col">
        <Card title="Jadwal 7 hari">
          <ul className="plain-list">
            {d.week.map((s) => (
              <li key={s.date} className="r sum-row">
                <span>{shortDay(s.date)}</span>
                <span>
                  {shiftLabel(s)}
                  {s.source === 'OVERRIDE' && <small className="muted"> · khusus</small>}
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title={`Absensi ${m.label}`} description={`${m.attendances.length} hari masuk · telat ${m.lateDays} kali${m.lateMinutes ? ` (${formatDuration(m.lateMinutes)})` : ''}`}>
          {m.attendances.length === 0 && m.absences.length === 0 ? (
            <p className="muted">Belum ada catatan bulan ini.</p>
          ) : (
            <ul className="plain-list">
              {m.attendances.map((a) => (
                <li key={a.id} className="r sum-row">
                  <span>{shortDay(a.workDate)}</span>
                  <span>
                    {formatTime(a.checkInAt)}–{a.checkOutAt ? formatTime(a.checkOutAt) : '…'}
                    {a.lateMinutes > 0 && <small className={a.lateExcused ? 'muted' : 'text-warning'}> · telat {formatDuration(a.lateMinutes)}{a.lateExcused ? ' (ada keterangan)' : ''}</small>}
                  </span>
                </li>
              ))}
              {m.absences.map((x) => (
                <li key={x.id} className="r sum-row">
                  <span>{shortDay(x.date)}</span>
                  <span>{absenceKindLabel(x.kind)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {d.sharedDevice ? (
        <Alert tone="info" title="Gaji & kasbon disembunyikan">
          Ini tablet bersama, jadi gaji, slip, dan kasbon tidak ditampilkan. Buka Akun Saya dari HP Anda untuk melihatnya.
        </Alert>
      ) : (
        d.private && (
          <Card title="Gaji & kasbon saya" description="Hanya Anda dan Owner yang bisa melihat ini.">
            <div className="stack">
              <dl className="kv">
                <dt>Gaji pokok</dt>
                <dd>{d.private.salary === null ? 'Belum diisi Owner' : rp(d.private.salary)}</dd>
                <dt>Sisa kasbon</dt>
                <dd>{rp(d.private.kasbon.balance)}</dd>
              </dl>
              <h3 className="group-title">Slip gaji</h3>
              {d.private.payslips.length === 0 ? (
                <p className="muted">Belum ada slip yang disetujui.</p>
              ) : (
                <ul className="list">
                  {d.private.payslips.map((p) => (
                    <li key={p.id}>
                      <div className="list-row">
                        <span className="list-main">
                          <strong>
                            {p.label} · {rp(p.net)} <Badge tone={PAYSLIP_TONE[p.status]}>{PAYSLIP_STATUS_LABEL[p.status]}</Badge>
                          </strong>
                          {p.paidOn && (
                            <span className="muted small">
                              Dibayar {formatDate(p.paidOn)} · {payMethodLabel(p.paidMethod).toLowerCase()}
                            </span>
                          )}
                        </span>
                        <span className="list-end">
                          <Button variant="ghost" onClick={() => setSlip(p.id)}>
                            Lihat
                          </Button>
                          <a className="btn btn-secondary" href={`/api/payroll/payslips/${p.id}/pdf`} target="_blank" rel="noopener">
                            <Icon name="print" /> PDF
                          </a>
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {d.private.kasbon.rows.length > 0 && (
                <>
                  <h3 className="group-title">Kasbon</h3>
                  <ul className="plain-list">
                    {d.private.kasbon.rows.map((k) => (
                      <li key={k.id} className="r sum-row">
                        <span>
                          {formatDateTime(k.givenAt)} {k.status === 'VOID' && <Badge tone="neutral">Dibatalkan</Badge>}
                        </span>
                        <span className="num">{rp(k.amount)}</span>
                      </li>
                    ))}
                    {d.private.kasbon.deductions.map((x) => (
                      <li key={x.payslipId} className="r sum-row">
                        <span>Dipotong dari slip {x.period}</span>
                        <span className="num">−{rp(x.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </Card>
        )
      )}
      {slip && <MySlipDialog id={slip} onClose={() => setSlip(null)} />}
    </div>
  );
}

function MySlipDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const data = useLoad(() => api.get<PayslipDetail>(`/payroll/payslips/${id}`), [id]);
  const s = data.data;
  return (
    <Modal open title={s ? `Slip gaji ${s.periodLabel}` : 'Slip gaji'} onClose={onClose} size="lg">
      <LoadState loading={data.loading && !s} error={data.error} onRetry={data.reload} />
      {s && (
        <div className="stack">
          <SlipLinesCard s={s} />
          <SummaryCard summary={s.summary} />
        </div>
      )}
    </Modal>
  );
}
