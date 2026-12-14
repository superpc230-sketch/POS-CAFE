/** Bentuk data Karyawan, Absensi, Payroll & Kasbon yang dikirim API ke tampilan (Fase 6). */
import type {
  AbsenceKind,
  AttendanceStatus,
  CheckMethod,
  DayState,
  HrSettings,
  PayMethod,
  PayslipAdjustment,
  PayslipCalc,
  PayslipLine,
  PayslipStatus,
  PayslipSummary,
  PlannedShift,
  ScheduleDay,
} from './hr';

export type { HrSettings };

// ---------------------------------------------------------------------------------------------
// Gaji pokok (privat: Owner, payroll.view_all, karyawan itu sendiri)
// ---------------------------------------------------------------------------------------------

export interface SalaryRow {
  id: string;
  amount: number;
  effectiveFrom: string;
  note: string | null;
  setByName: string;
  setAt: string;
}

export interface SalaryView {
  employeeId: string;
  /** Gaji yang berlaku hari ini. */
  current: SalaryRow | null;
  /** Perubahan yang berlaku nanti. */
  upcoming: SalaryRow | null;
  history: SalaryRow[];
  canEdit: boolean;
}

// ---------------------------------------------------------------------------------------------
// Jadwal
// ---------------------------------------------------------------------------------------------

export interface ScheduleVersionView {
  effectiveFrom: string;
  days: ScheduleDay[];
}

export interface ScheduleBoardRow {
  employeeId: string;
  fullName: string;
  position: string | null;
  /** Jadwal 7 hari yang ditampilkan (sudah termasuk jadwal khusus). */
  week: PlannedShift[];
  /** Jadwal mingguan yang berlaku di hari pertama minggu ini. */
  version: ScheduleVersionView | null;
  /** Perubahan jadwal mingguan yang berlaku sesudahnya. */
  nextVersion: ScheduleVersionView | null;
}

export interface ScheduleBoard {
  from: string;
  to: string;
  dates: string[];
  rows: ScheduleBoardRow[];
  canManage: boolean;
}

// ---------------------------------------------------------------------------------------------
// Absensi
// ---------------------------------------------------------------------------------------------

export interface AttendanceRow {
  id: string;
  employeeId: string;
  employeeName: string;
  workDate: string;
  plannedStart: string | null;
  plannedEnd: string | null;
  checkInAt: string;
  checkInMethod: CheckMethod;
  /** Jarak dari titik cafe saat absen lewat HP (meter). */
  checkInDistance: number | null;
  /** Diisi orang lain (Owner/penanggung jawab). */
  checkInByName: string | null;
  checkOutAt: string | null;
  checkOutMethod: CheckMethod | null;
  checkOutByName: string | null;
  checkOutNote: string | null;
  note: string | null;
  lateMinutes: number;
  lateExcused: boolean;
  lateExcuseNote: string | null;
  lateExcusedByName: string | null;
  status: AttendanceStatus;
  /** Batas absen pulang sendiri. */
  deadline: string;
}

export interface AbsenceRow {
  id: string;
  employeeId: string;
  employeeName: string;
  date: string;
  kind: AbsenceKind;
  paid: boolean;
  note: string | null;
  recordedByName: string;
  recordedAt: string;
  status: 'ACTIVE' | 'VOID';
  voidedByName: string | null;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface AttendanceDayRow {
  employeeId: string;
  fullName: string;
  position: string | null;
  planned: PlannedShift;
  attendance: AttendanceRow | null;
  absence: AbsenceRow | null;
  state: DayState;
}

export interface UnclassifiedDay {
  employeeId: string;
  fullName: string;
  date: string;
  plannedStart: string | null;
  plannedEnd: string | null;
}

export interface AttendanceBoard {
  date: string;
  today: string;
  rows: AttendanceDayRow[];
  /** Absensi yang lewat batas tanpa jam pulang (semua tanggal). */
  openCheckouts: AttendanceRow[];
  /** Hari kerja terjadwal yang sudah lewat tanpa absensi & tanpa keterangan (bulan ini & bulan lalu). */
  unclassified: UnclassifiedDay[];
  canVerify: boolean;
  canRecordAbsence: boolean;
}

export interface CheckInState {
  /** Tombol absen bisa dipakai di perangkat ini. */
  allowed: boolean;
  /** TABLET = tablet cafe terdaftar, GPS = HP dengan lokasi. */
  mode: 'TABLET' | 'GPS' | null;
  /** Alasan bila tidak bisa absen di perangkat ini. */
  message: string | null;
}

// ---------------------------------------------------------------------------------------------
// Lembur, bonus, kasbon (privat)
// ---------------------------------------------------------------------------------------------

export interface OvertimeRow {
  id: string;
  employeeId: string;
  employeeName: string;
  workDate: string;
  minutes: number;
  amount: number;
  note: string | null;
  recordedByName: string;
  recordedAt: string;
  status: 'ACTIVE' | 'VOID';
  voidReason: string | null;
  /** Bulan ini sudah dikunci (slip disetujui). */
  locked: boolean;
}

export interface BonusRow {
  id: string;
  employeeId: string;
  employeeName: string;
  period: string;
  amount: number;
  reason: string;
  recordedByName: string;
  recordedAt: string;
  status: 'ACTIVE' | 'VOID';
  voidReason: string | null;
  locked: boolean;
}

export interface PayItemsView {
  period: string;
  overtime: OvertimeRow[];
  bonuses: BonusRow[];
  /** Saran tarif lembur per jam dari pengaturan (boleh kosong). */
  overtimeRatePerHour: number | null;
  canEdit: boolean;
}

export interface KasbonRow {
  id: string;
  no: string;
  employeeId: string;
  employeeName: string;
  amount: number;
  method: PayMethod;
  note: string | null;
  givenByName: string;
  givenAt: string;
  status: 'ACTIVE' | 'VOID';
  voidReason: string | null;
  voidedAt: string | null;
  canVoid: boolean;
}

export interface KasbonDeductionRow {
  payslipId: string;
  employeeId: string;
  period: string;
  amount: number;
  approvedAt: string;
}

export interface KasbonBalanceRow {
  employeeId: string;
  fullName: string;
  given: number;
  deducted: number;
  balance: number;
}

export interface KasbonView {
  balances: KasbonBalanceRow[];
  rows: KasbonRow[];
  deductions: KasbonDeductionRow[];
  canEdit: boolean;
}

export interface KasbonCreateResult {
  row: KasbonRow;
  warning: string | null;
}

// ---------------------------------------------------------------------------------------------
// Payroll
// ---------------------------------------------------------------------------------------------

export interface PayrollRunListItem {
  period: string;
  label: string;
  created: boolean;
  draft: number;
  approved: number;
  paid: number;
  excluded: number;
  /** Total gaji bersih slip yang sudah disetujui/dibayar. */
  totalNet: number;
  payday: string | null;
}

export interface PayrollRunList {
  runs: PayrollRunListItem[];
  /** Bulan yang disarankan untuk dibuat (bulan berjalan). */
  suggestedPeriod: string;
  canEdit: boolean;
}

export interface PayslipSummaryRow {
  id: string;
  employeeId: string;
  fullName: string;
  position: string | null;
  status: PayslipStatus;
  excluded: boolean;
  earnings: number;
  salaryDeductions: number;
  kasbon: number;
  net: number;
  /** Jumlah hal yang harus dibereskan sebelum disetujui (Draft). */
  issues: number;
  paidMethod: PayMethod | null;
  paidOn: string | null;
}

export interface PayrollRunView {
  period: string;
  label: string;
  /** Bulan sudah lewat; false = data setelah hari ini belum ada. */
  periodEnded: boolean;
  payday: string | null;
  rows: PayslipSummaryRow[];
  totals: { net: number; approvedUnpaid: number; paid: number };
  /** Karyawan aktif yang belum punya slip di bulan ini (bisa ditambahkan). */
  missingEmployees: Array<{ id: string; fullName: string }>;
  canEdit: boolean;
}

export interface PayslipPaidInfo {
  amount: number;
  method: PayMethod;
  on: string;
  byName: string;
  at: string;
  proofFileId: string | null;
  note: string | null;
}

export interface PayslipDetail {
  id: string;
  period: string;
  periodLabel: string;
  employee: { id: string; fullName: string; position: string | null };
  status: PayslipStatus;
  excluded: boolean;
  /** Hitungan langsung (hanya Draft). */
  calc: PayslipCalc | null;
  /** Baris slip: langsung (Draft) atau yang dibekukan (setelah disetujui). */
  lines: PayslipLine[];
  totals: { earnings: number; salaryDeductions: number; kasbon: number; net: number };
  inputs: {
    baseOverride: number | null;
    lateOverride: number | null;
    absenceOverride: number | null;
    kasbonDeduction: number | null;
    adjustments: PayslipAdjustment[];
    overrideNote: string | null;
  };
  /** Gaji pokok dari profil yang berlaku di akhir bulan. */
  baseSalary: number | null;
  /** Sisa kasbon sebelum slip ini (Draft) . */
  kasbonBalance: number;
  summary: PayslipSummary;
  detail: {
    late: Array<{ date: string; minutes: number; amount: number | null; excused: boolean }>;
    absences: AbsenceRow[];
    overtime: OvertimeRow[];
    bonuses: BonusRow[];
    unclassified: string[];
  };
  issues: string[];
  warnings: string[];
  approvedByName: string | null;
  approvedAt: string | null;
  paid: PayslipPaidInfo | null;
  canEdit: boolean;
  canApprove: boolean;
  canPay: boolean;
}

export interface ApproveReadyResult {
  approved: number;
  skipped: number;
}

// ---------------------------------------------------------------------------------------------
// Akun Saya
// ---------------------------------------------------------------------------------------------

export interface MyPayslipRow {
  id: string;
  period: string;
  label: string;
  status: PayslipStatus;
  net: number;
  paidOn: string | null;
  paidMethod: PayMethod | null;
}

export interface MyHrPrivate {
  salary: number | null;
  payslips: MyPayslipRow[];
  kasbon: { balance: number; rows: KasbonRow[]; deductions: KasbonDeductionRow[] };
}

export interface MyHr {
  employee: { id: string; fullName: string; position: string | null } | null;
  /** Dibuka di tablet bersama: data gaji & kasbon disembunyikan. */
  sharedDevice: boolean;
  checkIn: CheckInState;
  today: { date: string; planned: PlannedShift; attendance: AttendanceRow | null; absence: AbsenceRow | null };
  /** Absensi hari sebelumnya yang belum absen pulang. */
  openPrevious: AttendanceRow | null;
  /** Jadwal 7 hari ke depan, mulai hari ini. */
  week: PlannedShift[];
  month: { period: string; label: string; attendances: AttendanceRow[]; absences: AbsenceRow[]; lateDays: number; lateMinutes: number };
  /** null bila dibuka di tablet bersama atau akun tanpa data karyawan. */
  private: MyHrPrivate | null;
}

// ---------------------------------------------------------------------------------------------
// Beranda
// ---------------------------------------------------------------------------------------------

export interface HrHomeSummary {
  /** Absensi lewat batas tanpa jam pulang. */
  openCheckouts: number;
  /** Hari kerja tanpa absensi & tanpa keterangan. */
  unclassified: number;
  /** Hanya Owner: slip yang sudah disetujui tetapi belum dibayar. */
  approvedUnpaid: number | null;
  /** Hanya Owner: gajian berikutnya bila tanggal gajian sudah diatur. */
  payday: { date: string; daysLeft: number; remind: boolean } | null;
  /** Hanya Owner: tanggal gajian belum diatur. */
  paydayNotSet: boolean;
}
