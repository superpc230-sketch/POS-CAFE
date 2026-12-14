/**
 * Bagian bersama layar Absensi & Jadwal dan Gaji & Kasbon (Fase 6): izin tampilan, tab, label.
 * Izin di sini hanya untuk tampilan; server tetap memeriksa ulang setiap permintaan.
 * Data gaji tidak pernah dibuka di tablet bersama (Blueprint §2.5).
 */
import { useState, type ReactNode } from 'react';
import { NavLink } from 'react-router';
import { DAY_STATE_LABEL, type DayState, type EmployeeRow, type HrHomeSummary, type MeResponse, type PayslipStatus, type PlannedShift } from '@pos/shared';
import { api, errorMessage } from '../../lib/api';
import { can, useAuth, useMe } from '../../lib/auth';
import { Alert, Badge, Button, Modal, SelectField, TextField, useLoad } from '../../components/ui';

export interface HrPerms {
  owner: boolean;
  /** Dibuka di tablet bersama: data gaji/kasbon disembunyikan. */
  shared: boolean;
  manageSchedule: boolean;
  verify: boolean;
  recordAbsence: boolean;
  /** Boleh melihat gaji/slip/kasbon karyawan lain (bukan dari tablet bersama). */
  viewPayroll: boolean;
  /** Ubah data gaji (hanya Owner, bukan dari tablet bersama). */
  editPayroll: boolean;
  attendancePage: boolean;
  payrollPage: boolean;
}

export function hrPerms(me: MeResponse, shared: boolean): HrPerms {
  const owner = me.user.isOwner;
  const scope = (s: string) => owner || me.approvalScopes.includes(s);
  const manageSchedule = can(me, 'schedule.manage');
  const verify = scope('attendance.verify');
  const recordAbsence = scope('absence.record');
  const viewPayroll = !shared && scope('payroll.view_all');
  return {
    owner,
    shared,
    manageSchedule,
    verify,
    recordAbsence,
    viewPayroll,
    editPayroll: owner && !shared,
    attendancePage: owner || manageSchedule || verify || recordAbsence,
    payrollPage: viewPayroll,
  };
}

/** Perangkat ini tablet bersama (terdaftar sebagai Tablet POS). */
export function useSharedDevice(): boolean {
  const { quick, tablet } = useAuth();
  return !!quick?.device || !!tablet;
}

export function useHrPerms(): HrPerms {
  return hrPerms(useMe(), useSharedDevice());
}

interface HrTab {
  to: string;
  label: string;
  count?: (s: HrHomeSummary) => number;
}

function Tabs({ label, tabs, refreshKey }: { label: string; tabs: HrTab[]; refreshKey?: unknown }) {
  const summary = useLoad(() => api.get<HrHomeSummary>('/hr/summary'), [refreshKey]);
  if (tabs.length < 2) return null;
  return (
    <nav className="tabs" aria-label={label}>
      {tabs.map((t) => {
        const n = summary.data && t.count ? t.count(summary.data) : 0;
        return (
          <NavLink key={t.to} to={t.to} end={t.to === '/absensi' || t.to === '/gaji'} className="tab">
            {t.label}
            {n > 0 && (
              <span className="tab-count" aria-label={`${n} perlu perhatian`}>
                {n}
              </span>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}

export function AttendanceTabs({ refreshKey }: { refreshKey?: unknown }) {
  return (
    <Tabs
      label="Absensi & jadwal"
      refreshKey={refreshKey}
      tabs={[
        { to: '/absensi', label: 'Absensi', count: (s) => s.openCheckouts + s.unclassified },
        { to: '/absensi/jadwal', label: 'Jadwal kerja' },
      ]}
    />
  );
}

export function PayrollTabs({ refreshKey }: { refreshKey?: unknown }) {
  return (
    <Tabs
      label="Gaji & kasbon"
      refreshKey={refreshKey}
      tabs={[
        { to: '/gaji', label: 'Slip gaji', count: (s) => s.approvedUnpaid ?? 0 },
        { to: '/gaji/lembur-bonus', label: 'Lembur & bonus' },
        { to: '/gaji/kasbon', label: 'Kasbon' },
      ]}
    />
  );
}

/** Pesan bila halaman gaji dibuka dari tablet bersama. */
export function SharedDeviceNotice() {
  return (
    <Alert tone="warning" title="Data gaji tidak dibuka di tablet bersama">
      Gaji, slip, dan kasbon hanya bisa dilihat dari HP atau komputer pribadi, supaya tidak terlihat orang lain.
    </Alert>
  );
}

export const DAY_STATE_TONE: Record<DayState, 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = {
  HADIR: 'success',
  BEKERJA: 'info',
  BELUM_ABSEN_PULANG: 'warning',
  TIDAK_MASUK: 'neutral',
  LIBUR: 'neutral',
  BELUM_DATANG: 'neutral',
  TANPA_KETERANGAN: 'danger',
  TANPA_JADWAL: 'neutral',
};

export function DayStateBadge({ state }: { state: DayState }) {
  return <Badge tone={DAY_STATE_TONE[state]}>{DAY_STATE_LABEL[state]}</Badge>;
}

export const PAYSLIP_TONE: Record<PayslipStatus, 'neutral' | 'info' | 'success'> = { DRAFT: 'neutral', APPROVED: 'info', PAID: 'success' };

/** "08:00–16:00", "Libur", atau "Belum ada jadwal". */
export function shiftLabel(s: Pick<PlannedShift, 'work' | 'start' | 'end' | 'source'>): string {
  if (s.source === 'NONE') return 'Belum ada jadwal';
  if (!s.work) return 'Libur';
  return `${s.start ?? '?'}–${s.end ?? '?'}`;
}

/** "Sen, 14 Des" untuk judul kolom jadwal. */
export function shortDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y!, m! - 1, d!)));
}

/** Pilihan karyawan dari daftar yang sudah dimuat. */
export function EmployeeSelect({
  value,
  onChange,
  employees,
  error,
  label = 'Karyawan',
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  employees: ReadonlyArray<{ id: string; fullName: string }>;
  error?: string | undefined;
  label?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <SelectField label={label} value={value} onChange={(e) => onChange(e.target.value)} error={error} disabled={disabled}>
      <option value="">— Pilih karyawan —</option>
      {employees.map((e) => (
        <option key={e.id} value={e.id}>
          {e.fullName}
        </option>
      ))}
    </SelectField>
  );
}

/** Karyawan aktif (hanya Owner). */
export function useActiveEmployees(enabled: boolean) {
  return useLoad(() => (enabled ? api.get<EmployeeRow[]>('/employees').then((xs) => xs.filter((e) => e.status === 'ACTIVE')) : Promise.resolve([])), [enabled]);
}

/** Pilihan bulan: input type=month (YYYY-MM). */
export function MonthField({ value, onChange, max, label = 'Bulan' }: { value: string; onChange: (v: string) => void; max?: string; label?: string }) {
  return <TextField label={label} type="month" value={value} max={max} onChange={(e) => e.target.value && onChange(e.target.value)} />;
}

/** Dialog yang wajib diisi alasan (min. 3 huruf) — untuk batal, beri keterangan, dll. */
export function ReasonDialog({
  title,
  message,
  label = 'Alasan',
  confirmLabel,
  tone = 'primary',
  onConfirm,
  onClose,
}: {
  title: ReactNode;
  message?: ReactNode;
  label?: string;
  confirmLabel: string;
  tone?: 'primary' | 'danger';
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button
            variant={tone}
            busy={busy}
            onClick={async () => {
              if (reason.trim().length < 3) {
                setError('Tulis alasannya (minimal 3 huruf).');
                return;
              }
              setBusy(true);
              setError(null);
              try {
                await onConfirm(reason.trim());
                onClose();
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="stack">
        {message && <div>{message}</div>}
        <TextField label={label} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} error={error ?? undefined} />
      </div>
    </Modal>
  );
}
