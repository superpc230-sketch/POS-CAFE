import { z } from 'zod';
import { zonedTimeToUtc } from './booking';
import { formatRupiah } from './money';
import { optionalTextSchema, rupiahSchema, textSchema } from './pos';

/**
 * Karyawan, absensi, payroll, kasbon (Fase 6). Sumber aturan: Blueprint §2.5, §10, §12, §16.
 *
 * CONFIRMED dari blueprint:
 * - Gaji pokok per karyawan. Absensi hanya di lokasi cafe. Lupa absen pulang → BELUM ABSEN PULANG, Owner mengisi.
 * - Telat dihitung dari durasi dan rentang yang diatur Owner, bukan potongan flat.
 * - Izin / sakit / cuti / alpa; hari libur terjadwal bukan alpa; tiap ketidakhadiran dibayar atau dipotong.
 * - Lembur hanya dicatat Owner. Bonus fleksibel per bulan dengan alasan.
 * - Payroll Draft → Approved → Paid, dibayar penuh per karyawan (tidak parsial). Slip setelah approve.
 * - Kasbon = piutang karyawan, hanya berkurang lewat potongan payroll. Boleh kasbon baru walau belum lunas.
 *
 * Jawaban Owner (G22–G26): rentang telat & potongan, lembur, jadwal, tanggal gajian DIISI MANUAL oleh Owner.
 * Tidak ada nominal bawaan: selama aturan kosong, Owner mengisi nominal langsung di slip.
 * Cara cek lokasi (G26, usulan teknis): tablet cafe terdaftar, atau GPS HP dalam radius titik cafe.
 */

const MINUTE = 60_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

// ---------------------------------------------------------------------------------------------
// Pengaturan
// ---------------------------------------------------------------------------------------------

export interface LateRule {
  /** Telat mulai dari menit ke- (termasuk). */
  fromMinutes: number;
  /** Sampai menit ke- (termasuk). null = dan seterusnya. */
  toMinutes: number | null;
  /** Potongan per kejadian telat. */
  amount: number;
}

export interface HrSettings {
  /** Titik lokasi cafe untuk absen dari HP. Kosong = absen hanya di tablet cafe. */
  locationLat: number | null;
  locationLng: number | null;
  /** Radius dari titik cafe (meter). PROPOSED 100. */
  locationRadiusMeters: number;
  /** Akurasi GPS terburuk yang masih diterima (meter). PROPOSED 100. */
  maxGpsAccuracyMeters: number;
  /** Absen di tablet cafe yang terdaftar. */
  allowTabletCheckIn: boolean;
  /** Absen dari HP (GPS). G25: Akun Saya boleh dari HP pribadi. */
  allowPhoneCheckIn: boolean;
  /** Jam setelah jadwal pulang sebelum absensi dianggap BELUM ABSEN PULANG. PROPOSED 4. */
  checkoutGraceHours: number;
  /** Rentang telat → potongan (G22: diisi Owner). Kosong = tidak ada potongan otomatis. */
  lateRules: LateRule[];
  /** Potongan per hari tidak hadir yang tidak dibayar. Kosong = Owner mengisi nominal di slip. */
  unpaidAbsenceDeductionPerDay: number | null;
  /** Tarif lembur per jam untuk saran nominal (G23). Kosong = nominal diketik manual. */
  overtimeRatePerHour: number | null;
  /** Tanggal gajian tiap bulan (G24). Kosong = belum diatur. */
  paydayDayOfMonth: number | null;
  /** Pengingat muncul sekian hari sebelum gajian. PROPOSED 3. */
  paydayReminderDays: number;
}

export const HR_DEFAULTS: HrSettings = {
  locationLat: null,
  locationLng: null,
  locationRadiusMeters: 100,
  maxGpsAccuracyMeters: 100,
  allowTabletCheckIn: true,
  allowPhoneCheckIn: true,
  checkoutGraceHours: 4,
  lateRules: [],
  unpaidAbsenceDeductionPerDay: null,
  overtimeRatePerHour: null,
  paydayDayOfMonth: null,
  paydayReminderDays: 3,
};

/** Masalah pada daftar rentang telat (urut, tidak tumpang tindih, hanya yang terakhir boleh terbuka). */
export function lateRulesIssue(rules: readonly LateRule[]): string | null {
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i]!;
    if (r.toMinutes !== null && r.toMinutes < r.fromMinutes) return `Baris ${i + 1}: "sampai" harus sama atau lebih besar dari "dari".`;
    if (r.toMinutes === null && i !== rules.length - 1) return `Baris ${i + 1}: hanya baris terakhir yang boleh tanpa batas atas.`;
    const prev = rules[i - 1];
    if (prev && prev.toMinutes !== null && r.fromMinutes <= prev.toMinutes) return `Baris ${i + 1}: rentang bertumpuk dengan baris ${i}. Urutkan dari menit kecil ke besar.`;
  }
  return null;
}

const lateRuleSchema = z.object({
  fromMinutes: z.number().int('Bilangan bulat.').min(1, 'Minimal 1 menit.').max(1440, 'Maksimal 1440 menit.'),
  toMinutes: z.number().int('Bilangan bulat.').min(1, 'Minimal 1 menit.').max(1440, 'Maksimal 1440 menit.').nullable(),
  amount: rupiahSchema,
});

export const hrSettingsSchema = z
  .object({
    locationLat: z.number().min(-90, 'Lintang tidak valid.').max(90, 'Lintang tidak valid.').nullable(),
    locationLng: z.number().min(-180, 'Bujur tidak valid.').max(180, 'Bujur tidak valid.').nullable(),
    locationRadiusMeters: z.number().int('Bilangan bulat.').min(20, 'Minimal 20 meter.').max(2000, 'Maksimal 2000 meter.'),
    maxGpsAccuracyMeters: z.number().int('Bilangan bulat.').min(10, 'Minimal 10 meter.').max(1000, 'Maksimal 1000 meter.'),
    allowTabletCheckIn: z.boolean(),
    allowPhoneCheckIn: z.boolean(),
    checkoutGraceHours: z.number().int('Bilangan bulat.').min(1, 'Minimal 1 jam.').max(12, 'Maksimal 12 jam.'),
    lateRules: z.array(lateRuleSchema).max(20, 'Maksimal 20 rentang.'),
    unpaidAbsenceDeductionPerDay: rupiahSchema.nullable(),
    overtimeRatePerHour: rupiahSchema.refine((n) => n > 0, 'Harus lebih dari 0.').nullable(),
    paydayDayOfMonth: z.number().int('Bilangan bulat.').min(1, 'Tanggal 1–31.').max(31, 'Tanggal 1–31.').nullable(),
    paydayReminderDays: z.number().int('Bilangan bulat.').min(0, 'Minimal 0.').max(10, 'Maksimal 10 hari.'),
  })
  .superRefine((v, ctx) => {
    if ((v.locationLat === null) !== (v.locationLng === null)) {
      ctx.addIssue({ code: 'custom', path: ['locationLat'], message: 'Isi lintang dan bujur, atau kosongkan keduanya.' });
    }
    const issue = lateRulesIssue(v.lateRules);
    if (issue) ctx.addIssue({ code: 'custom', path: ['lateRules'], message: issue });
  });
export type HrSettingsInput = z.input<typeof hrSettingsSchema>;

// ---------------------------------------------------------------------------------------------
// Lokasi absensi (G26)
// ---------------------------------------------------------------------------------------------

/** Jarak dua titik di permukaan bumi (meter, rumus haversine). */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type LocationCheck =
  | { ok: true; distance: number }
  | { ok: false; reason: 'NOT_SET' | 'ACCURACY' | 'FAR'; distance: number | null; message: string };

/** Absen dari HP: lokasi harus dalam radius titik cafe, dengan akurasi GPS yang cukup. */
export function checkLocation(s: HrSettings, pos: { lat: number; lng: number; accuracy: number }): LocationCheck {
  if (s.locationLat === null || s.locationLng === null) {
    return { ok: false, reason: 'NOT_SET', distance: null, message: 'Titik lokasi cafe belum dipasang Owner. Absen di tablet cafe.' };
  }
  const distance = Math.round(distanceMeters({ lat: s.locationLat, lng: s.locationLng }, pos));
  if (pos.accuracy > s.maxGpsAccuracyMeters) {
    return {
      ok: false,
      reason: 'ACCURACY',
      distance,
      message: `Sinyal GPS kurang akurat (±${Math.round(pos.accuracy)} m, batas ${s.maxGpsAccuracyMeters} m). Coba di dekat jendela/luar ruangan, atau absen di tablet cafe.`,
    };
  }
  if (distance > s.locationRadiusMeters) {
    return { ok: false, reason: 'FAR', distance, message: `Anda berada ${distance} m dari cafe (batas ${s.locationRadiusMeters} m). Absen hanya bisa di lokasi cafe.` };
  }
  return { ok: true, distance };
}

// ---------------------------------------------------------------------------------------------
// Jadwal kerja (G24: diisi Owner)
// ---------------------------------------------------------------------------------------------

/** Indeks 0 = Senin … 6 = Minggu. */
export const WEEKDAY_LABELS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'] as const;

export interface ScheduleDay {
  work: boolean;
  start: string | null;
  end: string | null;
}
export interface ScheduleVersion {
  effectiveFrom: string;
  days: ScheduleDay[];
}
export interface ScheduleOverride {
  date: string;
  work: boolean;
  start: string | null;
  end: string | null;
  note: string | null;
}
export interface PlannedShift {
  date: string;
  work: boolean;
  start: string | null;
  end: string | null;
  /** WEEKLY = jadwal mingguan, OVERRIDE = jadwal khusus tanggal itu, NONE = belum ada jadwal. */
  source: 'WEEKLY' | 'OVERRIDE' | 'NONE';
  note: string | null;
}

/** 0 = Senin … 6 = Minggu, dari tanggal YYYY-MM-DD. */
export function weekdayIndex(date: string): number {
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)));
  return (d.getUTCDay() + 6) % 7;
}

export function addDaysTo(date: string, n: number): string {
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + n));
  return d.toISOString().slice(0, 10);
}

/** Jadwal satu tanggal: jadwal khusus tanggal itu menang atas jadwal mingguan yang berlaku. */
export function plannedShift(date: string, versions: readonly ScheduleVersion[], overrides: readonly ScheduleOverride[]): PlannedShift {
  const o = overrides.find((x) => x.date === date);
  if (o) return { date, work: o.work, start: o.work ? o.start : null, end: o.work ? o.end : null, source: 'OVERRIDE', note: o.note };
  const v = [...versions].filter((x) => x.effectiveFrom <= date).sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
  if (!v) return { date, work: false, start: null, end: null, source: 'NONE', note: null };
  const d = v.days[weekdayIndex(date)];
  if (!d || !d.work) return { date, work: false, start: null, end: null, source: 'WEEKLY', note: null };
  return { date, work: true, start: d.start, end: d.end, source: 'WEEKLY', note: null };
}

/** Jam masuk & pulang dalam UTC. Jam pulang ≤ jam masuk = lewat tengah malam (besoknya). */
export function shiftWindow(date: string, start: string, end: string, tz: string): { startAt: Date; endAt: Date } {
  const startAt = zonedTimeToUtc(date, start, tz);
  let endAt = zonedTimeToUtc(date, end, tz);
  if (endAt.getTime() <= startAt.getTime()) endAt = zonedTimeToUtc(addDaysTo(date, 1), end, tz);
  return { startAt, endAt };
}

// ---------------------------------------------------------------------------------------------
// Absensi
// ---------------------------------------------------------------------------------------------

/** Menit telat = jam masuk − jadwal masuk, dibulatkan ke bawah (detik diabaikan). Tanpa jadwal = 0. */
export function lateMinutes(checkInAt: Date, plannedStartAt: Date | null): number {
  if (!plannedStartAt) return 0;
  return Math.max(0, Math.floor((checkInAt.getTime() - plannedStartAt.getTime()) / MINUTE));
}

/** Batas absen pulang sendiri: jadwal pulang (atau akhir hari kerja) + toleransi. Lewat dari itu → BELUM ABSEN PULANG. */
export function checkoutDeadline(workDate: string, plannedEndAt: Date | null, tz: string, graceHours: number): Date {
  const base = plannedEndAt ?? zonedTimeToUtc(addDaysTo(workDate, 1), '00:00', tz);
  return new Date(base.getTime() + graceHours * 60 * MINUTE);
}

export type AttendanceStatus = 'HADIR' | 'BELUM_PULANG' | 'BELUM_ABSEN_PULANG';
export const ATTENDANCE_STATUS_LABEL: Record<AttendanceStatus, string> = {
  HADIR: 'Hadir',
  BELUM_PULANG: 'Sedang bekerja',
  BELUM_ABSEN_PULANG: 'Belum absen pulang',
};

export function attendanceStatus(a: { checkOutAt: Date | null; deadline: Date }, now: Date): AttendanceStatus {
  if (a.checkOutAt) return 'HADIR';
  return now.getTime() > a.deadline.getTime() ? 'BELUM_ABSEN_PULANG' : 'BELUM_PULANG';
}

/**
 * Keadaan satu karyawan pada satu tanggal (papan absensi). Hari kerja terjadwal tanpa absensi dan tanpa
 * keterangan TIDAK otomatis dianggap alpa: Owner/penanggung jawab yang memilih izin/sakit/cuti/alpa.
 */
export type DayState = 'HADIR' | 'BEKERJA' | 'BELUM_ABSEN_PULANG' | 'TIDAK_MASUK' | 'LIBUR' | 'BELUM_DATANG' | 'TANPA_KETERANGAN' | 'TANPA_JADWAL';
export const DAY_STATE_LABEL: Record<DayState, string> = {
  HADIR: 'Hadir',
  BEKERJA: 'Sedang bekerja',
  BELUM_ABSEN_PULANG: 'Belum absen pulang',
  TIDAK_MASUK: 'Tidak masuk (ada keterangan)',
  LIBUR: 'Libur',
  BELUM_DATANG: 'Belum datang',
  TANPA_KETERANGAN: 'Tidak hadir, belum ada keterangan',
  TANPA_JADWAL: 'Belum ada jadwal',
};

export function dayState(
  x: {
    planned: PlannedShift;
    attendance: { checkOutAt: Date | null; deadline: Date } | null;
    hasAbsence: boolean;
    /** Jam pulang terjadwal (UTC). null bila tidak terjadwal kerja. */
    plannedEndAt: Date | null;
  },
  now: Date,
): DayState {
  if (x.attendance) {
    const st = attendanceStatus(x.attendance, now);
    return st === 'HADIR' ? 'HADIR' : st === 'BELUM_PULANG' ? 'BEKERJA' : 'BELUM_ABSEN_PULANG';
  }
  if (x.hasAbsence) return 'TIDAK_MASUK';
  if (x.planned.source === 'NONE') return 'TANPA_JADWAL';
  if (!x.planned.work) return 'LIBUR';
  if (x.plannedEndAt && now.getTime() < x.plannedEndAt.getTime()) return 'BELUM_DATANG';
  return 'TANPA_KETERANGAN';
}

export type CheckMethod = 'TABLET' | 'GPS' | 'OWNER';
export const CHECK_METHOD_LABEL: Record<CheckMethod, string> = { TABLET: 'Tablet cafe', GPS: 'HP (GPS)', OWNER: 'Diisi Owner/penanggung jawab' };

export const ABSENCE_KINDS = [
  { value: 'IZIN', label: 'Izin' },
  { value: 'SAKIT', label: 'Sakit' },
  { value: 'CUTI', label: 'Cuti' },
  { value: 'ALPA', label: 'Tanpa keterangan (alpa)' },
] as const;
export type AbsenceKind = (typeof ABSENCE_KINDS)[number]['value'];
export const absenceKindLabel = (v: string) => ABSENCE_KINDS.find((k) => k.value === v)?.label ?? v;

// ---------------------------------------------------------------------------------------------
// Periode & gajian
// ---------------------------------------------------------------------------------------------

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

/** Periode payroll = satu bulan kalender (PROPOSED). */
export const periodOf = (date: string) => date.slice(0, 7);
export function periodLabel(period: string): string {
  return `${MONTHS[+period.slice(5, 7) - 1] ?? period} ${period.slice(0, 4)}`;
}
export function daysInMonth(period: string): number {
  return new Date(Date.UTC(+period.slice(0, 4), +period.slice(5, 7), 0)).getUTCDate();
}
export function periodRange(period: string): { from: string; to: string } {
  return { from: `${period}-01`, to: `${period}-${String(daysInMonth(period)).padStart(2, '0')}` };
}
export function shiftPeriod(period: string, n: number): string {
  const d = new Date(Date.UTC(+period.slice(0, 4), +period.slice(5, 7) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

/** Tanggal gajian di bulan tertentu; tanggal 29–31 di bulan pendek = hari terakhir bulan itu. */
export function paydayIn(period: string, day: number): string {
  return `${period}-${String(Math.min(day, daysInMonth(period))).padStart(2, '0')}`;
}

/** Gajian berikutnya (hari ini termasuk). */
export function nextPayday(today: string, day: number): string {
  const thisMonth = paydayIn(periodOf(today), day);
  return thisMonth >= today ? thisMonth : paydayIn(shiftPeriod(periodOf(today), 1), day);
}

// ---------------------------------------------------------------------------------------------
// Slip gaji
// ---------------------------------------------------------------------------------------------

/** Potongan untuk satu kejadian telat. Tanpa aturan yang cocok → matched false (Owner mengisi manual). */
export function lateDeductionFor(minutes: number, rules: readonly LateRule[]): { amount: number; matched: boolean } {
  if (minutes <= 0) return { amount: 0, matched: true };
  const r = rules.find((x) => minutes >= x.fromMinutes && (x.toMinutes === null || minutes <= x.toMinutes));
  return r ? { amount: r.amount, matched: true } : { amount: 0, matched: false };
}

export type AdjustmentKind = 'ADDITION' | 'DEDUCTION';
export interface PayslipAdjustment {
  kind: AdjustmentKind;
  label: string;
  amount: number;
}

export interface PayslipInputs {
  /** Gaji pokok dari profil (berlaku di akhir periode). null = belum diisi. */
  baseSalary: number | null;
  baseOverride: number | null;
  overtime: number;
  bonus: number;
  lateDays: ReadonlyArray<{ date: string; minutes: number; excused: boolean }>;
  lateRules: readonly LateRule[];
  lateOverride: number | null;
  unpaidAbsenceDays: number;
  absencePerDay: number | null;
  absenceOverride: number | null;
  kasbonBalance: number;
  /** Diisi Owner. null = belum diisi. */
  kasbonDeduction: number | null;
  adjustments: readonly PayslipAdjustment[];
  /** Hari kerja terjadwal yang sudah lewat tanpa absensi dan tanpa keterangan. */
  unclassifiedDays?: number;
}

export type AmountSource = 'PROFILE' | 'RULES' | 'OVERRIDE' | 'NONE' | 'MISSING';

export interface PayslipCalc {
  base: number;
  baseSource: AmountSource;
  overtime: number;
  bonus: number;
  additions: number;
  late: number;
  lateSource: AmountSource;
  lateDetail: Array<{ date: string; minutes: number; amount: number | null; excused: boolean }>;
  absence: number;
  absenceSource: AmountSource;
  otherDeductions: number;
  kasbon: number;
  kasbonMissing: boolean;
  /** Pendapatan: gaji pokok + lembur + bonus + tambahan. */
  earnings: number;
  /** Potongan selain kasbon: telat + tidak hadir + potongan lain. */
  salaryDeductions: number;
  net: number;
  /** Hal yang harus dibereskan sebelum slip bisa disetujui. */
  issues: string[];
}

/**
 * Hitung slip gaji. Aturan "isi manual" (G22–G24): bila aturan Owner belum ada untuk suatu komponen yang
 * datanya ada, komponen itu ditandai MISSING dan Owner wajib mengisi nominalnya sebelum menyetujui.
 */
export function computePayslip(i: PayslipInputs): PayslipCalc {
  const issues: string[] = [];
  if ((i.unclassifiedDays ?? 0) > 0) {
    issues.push(`Ada ${i.unclassifiedDays} hari kerja terjadwal tanpa absensi dan tanpa keterangan. Catat dulu sebagai izin/sakit/cuti/alpa (dibayar atau dipotong), atau ubah jadwalnya bila memang libur.`);
  }

  let base = 0;
  let baseSource: AmountSource;
  if (i.baseOverride !== null) {
    base = i.baseOverride;
    baseSource = 'OVERRIDE';
  } else if (i.baseSalary !== null) {
    base = i.baseSalary;
    baseSource = 'PROFILE';
  } else {
    baseSource = 'MISSING';
    issues.push('Gaji pokok belum diisi di profil karyawan (atau isi gaji pokok bulan ini di slip).');
  }

  const lateDetail: PayslipCalc['lateDetail'] = [];
  let lateFromRules = 0;
  let uncovered = 0;
  for (const d of i.lateDays) {
    if (d.minutes <= 0) continue;
    if (d.excused) {
      lateDetail.push({ date: d.date, minutes: d.minutes, amount: 0, excused: true });
      continue;
    }
    const r = lateDeductionFor(d.minutes, i.lateRules);
    if (!r.matched) uncovered += 1;
    lateDetail.push({ date: d.date, minutes: d.minutes, amount: r.matched ? r.amount : null, excused: false });
    lateFromRules += r.amount;
  }
  let late = 0;
  let lateSource: AmountSource;
  if (i.lateOverride !== null) {
    late = i.lateOverride;
    lateSource = 'OVERRIDE';
  } else if (lateDetail.every((d) => d.excused)) {
    lateSource = 'NONE';
  } else if (uncovered > 0) {
    lateSource = 'MISSING';
    issues.push(
      i.lateRules.length === 0
        ? 'Ada hari telat, tetapi aturan potongan telat belum diisi. Isi nominal potongan telat bulan ini (boleh 0).'
        : `${uncovered} hari telat tidak masuk rentang aturan. Isi nominal potongan telat bulan ini (boleh 0).`,
    );
  } else {
    late = lateFromRules;
    lateSource = 'RULES';
  }

  let absence = 0;
  let absenceSource: AmountSource;
  if (i.absenceOverride !== null) {
    absence = i.absenceOverride;
    absenceSource = 'OVERRIDE';
  } else if (i.unpaidAbsenceDays === 0) {
    absenceSource = 'NONE';
  } else if (i.absencePerDay !== null) {
    absence = i.unpaidAbsenceDays * i.absencePerDay;
    absenceSource = 'RULES';
  } else {
    absenceSource = 'MISSING';
    issues.push(`Ada ${i.unpaidAbsenceDays} hari tidak hadir yang dipotong. Isi nominal potongan tidak hadir bulan ini (boleh 0).`);
  }

  const additions = i.adjustments.filter((a) => a.kind === 'ADDITION').reduce((s, a) => s + a.amount, 0);
  const otherDeductions = i.adjustments.filter((a) => a.kind === 'DEDUCTION').reduce((s, a) => s + a.amount, 0);

  let kasbon = 0;
  let kasbonMissing = false;
  if (i.kasbonDeduction !== null) {
    kasbon = i.kasbonDeduction;
    if (kasbon > i.kasbonBalance) issues.push('Potongan kasbon melebihi sisa kasbon.');
  } else if (i.kasbonBalance > 0) {
    kasbonMissing = true;
    issues.push('Karyawan masih punya kasbon. Isi potongan kasbon bulan ini (boleh 0).');
  }

  const earnings = base + i.overtime + i.bonus + additions;
  const salaryDeductions = late + absence + otherDeductions;
  const net = earnings - salaryDeductions - kasbon;
  if (net < 0) issues.push('Gaji bersih tidak boleh minus. Kurangi potongan.');

  return {
    base,
    baseSource,
    overtime: i.overtime,
    bonus: i.bonus,
    additions,
    late,
    lateSource,
    lateDetail,
    absence,
    absenceSource,
    otherDeductions,
    kasbon,
    kasbonMissing,
    earnings,
    salaryDeductions,
    net,
    issues,
  };
}

export type PayslipLineKind = 'BASE' | 'OVERTIME' | 'BONUS' | 'ADDITION' | 'LATE_DEDUCTION' | 'ABSENCE_DEDUCTION' | 'OTHER_DEDUCTION' | 'KASBON_DEDUCTION';
export const DEDUCTION_KINDS: readonly PayslipLineKind[] = ['LATE_DEDUCTION', 'ABSENCE_DEDUCTION', 'OTHER_DEDUCTION', 'KASBON_DEDUCTION'];
export interface PayslipLine {
  kind: PayslipLineKind;
  label: string;
  amount: number;
}

/** Baris slip yang dibekukan saat disetujui. Komponen 0 tidak ditampilkan, kecuali gaji pokok. */
export function payslipLines(c: PayslipCalc, adjustments: readonly PayslipAdjustment[], ctx: { overtimeMinutes: number; lateDays: number; unpaidAbsenceDays: number }): PayslipLine[] {
  const lines: PayslipLine[] = [{ kind: 'BASE', label: 'Gaji pokok', amount: c.base }];
  if (c.overtime > 0) lines.push({ kind: 'OVERTIME', label: `Lembur (${formatDuration(ctx.overtimeMinutes)})`, amount: c.overtime });
  if (c.bonus > 0) lines.push({ kind: 'BONUS', label: 'Bonus / insentif', amount: c.bonus });
  for (const a of adjustments) if (a.kind === 'ADDITION' && a.amount > 0) lines.push({ kind: 'ADDITION', label: a.label, amount: a.amount });
  if (c.late > 0) lines.push({ kind: 'LATE_DEDUCTION', label: `Potongan telat (${ctx.lateDays} hari)`, amount: c.late });
  if (c.absence > 0) lines.push({ kind: 'ABSENCE_DEDUCTION', label: `Potongan tidak hadir (${ctx.unpaidAbsenceDays} hari)`, amount: c.absence });
  for (const a of adjustments) if (a.kind === 'DEDUCTION' && a.amount > 0) lines.push({ kind: 'OTHER_DEDUCTION', label: a.label, amount: a.amount });
  if (c.kasbon > 0) lines.push({ kind: 'KASBON_DEDUCTION', label: 'Potongan kasbon', amount: c.kasbon });
  return lines;
}

/** Total dari baris slip yang sudah dibekukan. */
export function totalsFromLines(lines: readonly PayslipLine[]): { earnings: number; salaryDeductions: number; kasbon: number; net: number } {
  let earnings = 0;
  let salaryDeductions = 0;
  let kasbon = 0;
  for (const l of lines) {
    if (l.kind === 'KASBON_DEDUCTION') kasbon += l.amount;
    else if (DEDUCTION_KINDS.includes(l.kind)) salaryDeductions += l.amount;
    else earnings += l.amount;
  }
  return { earnings, salaryDeductions, kasbon, net: earnings - salaryDeductions - kasbon };
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} menit`;
  return m === 0 ? `${h} jam` : `${h} jam ${m} menit`;
}

/** Saran nominal lembur bila Owner mengisi tarif per jam (dibulatkan ke rupiah). */
export function overtimeSuggestion(ratePerHour: number | null, minutes: number): number | null {
  if (ratePerHour === null || minutes <= 0) return null;
  return Math.round((ratePerHour * minutes) / 60);
}

/** Ringkasan absensi satu bulan untuk slip (dibekukan saat disetujui). */
export interface PayslipSummary {
  /** Hari kerja terjadwal sampai hari ini (atau sampai akhir bulan bila bulan sudah lewat). */
  daysScheduled: number;
  daysPresent: number;
  lateDays: number;
  lateMinutes: number;
  paidAbsenceDays: number;
  unpaidAbsenceDays: number;
  unclassifiedDays: number;
  overtimeMinutes: number;
  /** Absensi yang belum ada jam pulangnya. */
  openCheckouts: number;
  /** Tanggal terakhir yang ikut dihitung. */
  countedThrough: string;
}

export type PayslipStatus = 'DRAFT' | 'APPROVED' | 'PAID';
export const PAYSLIP_STATUS_LABEL: Record<PayslipStatus, string> = { DRAFT: 'Draft', APPROVED: 'Disetujui, belum dibayar', PAID: 'Sudah dibayar' };

export const PAY_METHODS = [
  { value: 'CASH_DRAWER', label: 'Tunai dari kas laci' },
  { value: 'TRANSFER', label: 'Transfer dari rekening cafe' },
] as const;
export type PayMethod = (typeof PAY_METHODS)[number]['value'];
export const payMethodLabel = (v: string | null | undefined) => PAY_METHODS.find((m) => m.value === v)?.label ?? '';

// ---------------------------------------------------------------------------------------------
// Kasbon (§10.5)
// ---------------------------------------------------------------------------------------------

/** Peringatan kasbon baru: tidak ada batas tetap (blueprint), hanya peringatan bila menumpuk/tinggi. */
export function kasbonWarning(balanceBefore: number, newAmount: number, baseSalary: number | null): string | null {
  const after = balanceBefore + newAmount;
  if (baseSalary !== null && baseSalary > 0 && after >= baseSalary) {
    return `Total kasbon menjadi ${formatRupiah(after, true)}, sama dengan atau lebih dari gaji pokok. Pastikan rencana potongannya jelas.`;
  }
  if (balanceBefore > 0) return `Kasbon sebelumnya masih ${formatRupiah(balanceBefore, true)} belum lunas.`;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Validasi input
// ---------------------------------------------------------------------------------------------

const id = z.uuid();
const optionalId = z.uuid().optional().nullable().transform((v) => v ?? null);
const positiveRupiah = rupiahSchema.refine((n) => n > 0, 'Harus lebih dari 0.');
const reason = textSchema(3, 300, 'Tulis alasannya (minimal 3 huruf).');
const note = optionalTextSchema(300);
const dateSchema = z.string().regex(DATE_RE, 'Pilih tanggal.');
const timeSchema = z.string().regex(TIME_RE, 'Isi jam (JJ:MM).');
const periodSchema = z.string().regex(PERIOD_RE, 'Pilih bulan.');

export const salarySetSchema = z.object({
  amount: rupiahSchema,
  effectiveFrom: dateSchema,
  note,
});
export type SalarySetInput = z.input<typeof salarySetSchema>;

const scheduleDaySchema = z
  .object({ work: z.boolean(), start: timeSchema.nullable(), end: timeSchema.nullable() })
  .superRefine((d, ctx) => {
    if (!d.work) return;
    if (!d.start) ctx.addIssue({ code: 'custom', path: ['start'], message: 'Isi jam masuk.' });
    if (!d.end) ctx.addIssue({ code: 'custom', path: ['end'], message: 'Isi jam pulang.' });
    if (d.start && d.end && d.start === d.end) ctx.addIssue({ code: 'custom', path: ['end'], message: 'Jam pulang harus berbeda dari jam masuk.' });
  })
  .transform((d) => (d.work ? d : { work: false, start: null, end: null }));

export const scheduleVersionSchema = z.object({
  effectiveFrom: dateSchema,
  days: z.array(scheduleDaySchema).length(7, 'Isi jadwal 7 hari.'),
});
export type ScheduleVersionInput = z.input<typeof scheduleVersionSchema>;

export const scheduleOverrideSchema = z
  .object({ date: dateSchema, work: z.boolean(), start: timeSchema.nullable(), end: timeSchema.nullable(), note })
  .superRefine((d, ctx) => {
    if (!d.work) return;
    if (!d.start) ctx.addIssue({ code: 'custom', path: ['start'], message: 'Isi jam masuk.' });
    if (!d.end) ctx.addIssue({ code: 'custom', path: ['end'], message: 'Isi jam pulang.' });
    if (d.start && d.end && d.start === d.end) ctx.addIssue({ code: 'custom', path: ['end'], message: 'Jam pulang harus berbeda dari jam masuk.' });
  })
  .transform((d) => (d.work ? d : { ...d, start: null, end: null }));
export type ScheduleOverrideInput = z.input<typeof scheduleOverrideSchema>;

export const checkInSchema = z.object({
  lat: z.number().min(-90).max(90).optional().nullable().transform((v) => v ?? null),
  lng: z.number().min(-180).max(180).optional().nullable().transform((v) => v ?? null),
  accuracy: z.number().min(0).max(100_000).optional().nullable().transform((v) => v ?? null),
});
export type CheckInInput = z.input<typeof checkInSchema>;

/** Owner/penanggung jawab mengisi jam pulang yang terlupa (§10.2). */
export const attendanceCheckoutFixSchema = z.object({ date: dateSchema, time: timeSchema, note: reason });
export type AttendanceCheckoutFixInput = z.input<typeof attendanceCheckoutFixSchema>;

/** Owner/penanggung jawab mencatat absensi untuk karyawan (mis. tidak punya akun, HP/tablet bermasalah). */
export const attendanceManualSchema = z.object({
  clientId: id,
  employeeId: id,
  date: dateSchema,
  checkInTime: timeSchema,
  checkOutDate: dateSchema.optional().nullable().transform((v) => v ?? null),
  checkOutTime: timeSchema.optional().nullable().transform((v) => v ?? null),
  note: reason,
});
export type AttendanceManualInput = z.input<typeof attendanceManualSchema>;

export const lateExcuseSchema = z.object({ note: reason });
export const voidSchema = z.object({ reason });

export const absenceSchema = z.object({
  clientId: id,
  employeeId: id,
  date: dateSchema,
  kind: z.enum(['IZIN', 'SAKIT', 'CUTI', 'ALPA'], { error: 'Pilih jenis.' }),
  paid: z.boolean({ error: 'Pilih dibayar atau dipotong.' }),
  note,
});
export type AbsenceInput = z.input<typeof absenceSchema>;

export const overtimeSchema = z.object({
  clientId: id,
  employeeId: id,
  date: dateSchema,
  minutes: z.number({ error: 'Isi durasi.' }).int('Bilangan bulat.').min(1, 'Minimal 1 menit.').max(1440, 'Maksimal 24 jam.'),
  amount: positiveRupiah,
  note,
});
export type OvertimeInput = z.input<typeof overtimeSchema>;

export const bonusSchema = z.object({
  clientId: id,
  employeeId: id,
  period: periodSchema,
  amount: positiveRupiah,
  reason: textSchema(3, 300, 'Tulis alasan bonus (minimal 3 huruf).'),
});
export type BonusInput = z.input<typeof bonusSchema>;

export const kasbonSchema = z.object({
  clientId: id,
  employeeId: id,
  amount: positiveRupiah,
  method: z.enum(['CASH_DRAWER', 'TRANSFER'], { error: 'Pilih cara memberi kasbon.' }),
  note,
});
export type KasbonInput = z.input<typeof kasbonSchema>;

export const payrollCreateSchema = z.object({ period: periodSchema });

const adjustmentSchema = z.object({
  kind: z.enum(['ADDITION', 'DEDUCTION']),
  label: textSchema(2, 60, 'Tulis keterangan.'),
  amount: positiveRupiah,
});

/** Perubahan slip Draft oleh Owner. Nominal yang diisi manual wajib disertai catatan. */
export const payslipUpdateSchema = z
  .object({
    baseOverride: rupiahSchema.nullable(),
    lateOverride: rupiahSchema.nullable(),
    absenceOverride: rupiahSchema.nullable(),
    kasbonDeduction: rupiahSchema.nullable(),
    adjustments: z.array(adjustmentSchema).max(10, 'Maksimal 10 baris.'),
    overrideNote: optionalTextSchema(300),
    excluded: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.baseOverride !== null && !v.overrideNote) {
      ctx.addIssue({ code: 'custom', path: ['overrideNote'], message: 'Tulis alasan gaji pokok bulan ini berbeda dari profil.' });
    }
  });
export type PayslipUpdateInput = z.input<typeof payslipUpdateSchema>;

export const payslipPaySchema = z.object({
  method: z.enum(['CASH_DRAWER', 'TRANSFER'], { error: 'Pilih cara bayar.' }),
  paidOn: dateSchema,
  proofFileId: optionalId,
  note,
});
export type PayslipPayInput = z.input<typeof payslipPaySchema>;
