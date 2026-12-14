import { describe, expect, it } from 'vitest';
import {
  addDaysTo,
  checkLocation,
  checkoutDeadline,
  computePayslip,
  dayState,
  distanceMeters,
  HR_DEFAULTS,
  hrSettingsSchema,
  kasbonWarning,
  lateDeductionFor,
  lateMinutes,
  lateRulesIssue,
  nextPayday,
  overtimeSuggestion,
  paydayIn,
  payslipLines,
  payslipUpdateSchema,
  periodLabel,
  periodRange,
  plannedShift,
  scheduleVersionSchema,
  shiftPeriod,
  shiftWindow,
  totalsFromLines,
  weekdayIndex,
  type PayslipInputs,
  type ScheduleDay,
} from '../src';

const TZ = 'Asia/Jakarta';
const CAFE = { ...HR_DEFAULTS, locationLat: -6.2, locationLng: 106.816666 };

const base: PayslipInputs = {
  baseSalary: 3_000_000,
  baseOverride: null,
  overtime: 0,
  bonus: 0,
  lateDays: [],
  lateRules: [],
  lateOverride: null,
  unpaidAbsenceDays: 0,
  absencePerDay: null,
  absenceOverride: null,
  kasbonBalance: 0,
  kasbonDeduction: null,
  adjustments: [],
};

describe('lokasi absen (G26)', () => {
  it('jarak haversine kira-kira benar', () => {
    // 0,001 derajat lintang ≈ 111 m.
    expect(Math.round(distanceMeters({ lat: -6.2, lng: 106.8 }, { lat: -6.201, lng: 106.8 }))).toBe(111);
  });
  it('titik cafe belum dipasang → tidak bisa absen dari HP', () => {
    const r = checkLocation(HR_DEFAULTS, { lat: -6.2, lng: 106.8, accuracy: 10 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('NOT_SET');
  });
  it('dalam radius dan akurat → boleh', () => {
    const r = checkLocation(CAFE, { lat: -6.2003, lng: 106.816666, accuracy: 20 });
    expect(r).toEqual({ ok: true, distance: 33 });
  });
  it('terlalu jauh → ditolak dengan jarak', () => {
    const r = checkLocation(CAFE, { lat: -6.21, lng: 106.816666, accuracy: 20 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('FAR');
      expect(r.message).toContain('1112 m');
    }
  });
  it('GPS kurang akurat → ditolak walau dekat', () => {
    const r = checkLocation(CAFE, { lat: -6.2, lng: 106.816666, accuracy: 250 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('ACCURACY');
  });
});

describe('pengaturan', () => {
  it('lintang & bujur harus diisi berpasangan', () => {
    const r = hrSettingsSchema.safeParse({ ...HR_DEFAULTS, locationLat: -6.2 });
    expect(r.success).toBe(false);
  });
  it('rentang telat harus urut dan tidak bertumpuk', () => {
    expect(lateRulesIssue([{ fromMinutes: 1, toMinutes: 15, amount: 0 }, { fromMinutes: 16, toMinutes: null, amount: 0 }])).toBeNull();
    expect(lateRulesIssue([{ fromMinutes: 1, toMinutes: 15, amount: 0 }, { fromMinutes: 10, toMinutes: 30, amount: 0 }])).toContain('bertumpuk');
    expect(lateRulesIssue([{ fromMinutes: 1, toMinutes: null, amount: 0 }, { fromMinutes: 61, toMinutes: 90, amount: 0 }])).toContain('terakhir');
    expect(lateRulesIssue([{ fromMinutes: 30, toMinutes: 10, amount: 0 }])).toContain('sampai');
  });
  it('bawaan tanpa nominal: aturan telat kosong, potongan tidak hadir & tarif lembur kosong', () => {
    expect(HR_DEFAULTS.lateRules).toEqual([]);
    expect(HR_DEFAULTS.unpaidAbsenceDeductionPerDay).toBeNull();
    expect(HR_DEFAULTS.overtimeRatePerHour).toBeNull();
    expect(HR_DEFAULTS.paydayDayOfMonth).toBeNull();
    expect(hrSettingsSchema.safeParse(HR_DEFAULTS).success).toBe(true);
  });
});

describe('jadwal', () => {
  const week = (start: string | null, end: string | null): ScheduleDay[] =>
    Array.from({ length: 7 }, (_, i) => (i === 6 ? { work: false, start: null, end: null } : { work: true, start, end }));

  it('indeks hari: Senin = 0, Minggu = 6', () => {
    expect(weekdayIndex('2026-12-14')).toBe(0); // Senin
    expect(weekdayIndex('2026-12-13')).toBe(6); // Minggu
    expect(addDaysTo('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('jadwal khusus menang atas jadwal mingguan; versi terbaru yang sudah berlaku dipakai', () => {
    const versions = [
      { effectiveFrom: '2026-12-01', days: week('08:00', '16:00') },
      { effectiveFrom: '2026-12-15', days: week('10:00', '18:00') },
    ];
    expect(plannedShift('2026-12-14', versions, [])).toMatchObject({ work: true, start: '08:00', source: 'WEEKLY' });
    expect(plannedShift('2026-12-15', versions, [])).toMatchObject({ work: true, start: '10:00' });
    expect(plannedShift('2026-12-13', versions, [])).toMatchObject({ work: false, source: 'WEEKLY' }); // Minggu libur
    expect(plannedShift('2026-11-30', versions, [])).toMatchObject({ work: false, source: 'NONE' });
    const o = [{ date: '2026-12-14', work: false, start: null, end: null, note: 'Tukar libur' }];
    expect(plannedShift('2026-12-14', versions, o)).toMatchObject({ work: false, source: 'OVERRIDE', note: 'Tukar libur' });
  });
  it('shift lewat tengah malam berakhir besoknya', () => {
    const w = shiftWindow('2026-12-14', '18:00', '02:00', TZ);
    expect(w.startAt.toISOString()).toBe('2026-12-14T11:00:00.000Z');
    expect(w.endAt.toISOString()).toBe('2026-12-14T19:00:00.000Z');
  });
  it('validasi jadwal: hari kerja wajib punya jam; hari libur dikosongkan', () => {
    const days = week('08:00', '16:00');
    days[0] = { work: true, start: null, end: '16:00' };
    expect(scheduleVersionSchema.safeParse({ effectiveFrom: '2026-12-14', days }).success).toBe(false);
    const ok = scheduleVersionSchema.parse({ effectiveFrom: '2026-12-14', days: week('08:00', '16:00').map((d, i) => (i === 6 ? { work: false, start: '09:00', end: '10:00' } : d)) });
    expect(ok.days[6]).toEqual({ work: false, start: null, end: null });
  });
});

describe('absensi', () => {
  const start = new Date('2026-12-14T01:00:00Z'); // 08:00 WIB
  it('menit telat dibulatkan ke bawah; tanpa jadwal = 0', () => {
    expect(lateMinutes(new Date('2026-12-14T00:59:00Z'), start)).toBe(0);
    expect(lateMinutes(new Date('2026-12-14T01:05:59Z'), start)).toBe(5);
    expect(lateMinutes(new Date('2026-12-14T03:00:00Z'), null)).toBe(0);
  });
  it('batas absen pulang = jadwal pulang + toleransi; tanpa jadwal = akhir hari + toleransi', () => {
    expect(checkoutDeadline('2026-12-14', new Date('2026-12-14T09:00:00Z'), TZ, 4).toISOString()).toBe('2026-12-14T13:00:00.000Z');
    expect(checkoutDeadline('2026-12-14', null, TZ, 4).toISOString()).toBe('2026-12-14T21:00:00.000Z');
  });
  it('keadaan hari: tanpa absensi & tanpa keterangan TIDAK otomatis alpa', () => {
    const planned = { date: '2026-12-14', work: true, start: '08:00', end: '16:00', source: 'WEEKLY' as const, note: null };
    const end = new Date('2026-12-14T09:00:00Z');
    expect(dayState({ planned, attendance: null, hasAbsence: false, plannedEndAt: end }, new Date('2026-12-14T02:00:00Z'))).toBe('BELUM_DATANG');
    expect(dayState({ planned, attendance: null, hasAbsence: false, plannedEndAt: end }, new Date('2026-12-14T10:00:00Z'))).toBe('TANPA_KETERANGAN');
    expect(dayState({ planned, attendance: null, hasAbsence: true, plannedEndAt: end }, new Date('2026-12-14T10:00:00Z'))).toBe('TIDAK_MASUK');
    const att = { checkOutAt: null, deadline: new Date('2026-12-14T13:00:00Z') };
    expect(dayState({ planned, attendance: att, hasAbsence: false, plannedEndAt: end }, new Date('2026-12-14T10:00:00Z'))).toBe('BEKERJA');
    expect(dayState({ planned, attendance: att, hasAbsence: false, plannedEndAt: end }, new Date('2026-12-14T14:00:00Z'))).toBe('BELUM_ABSEN_PULANG');
    expect(dayState({ planned: { ...planned, work: false }, attendance: null, hasAbsence: false, plannedEndAt: null }, new Date())).toBe('LIBUR');
  });
});

describe('periode & gajian', () => {
  it('label, rentang, geser bulan', () => {
    expect(periodLabel('2026-12')).toBe('Desember 2026');
    expect(periodRange('2027-02')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(shiftPeriod('2026-12', 1)).toBe('2027-01');
    expect(shiftPeriod('2027-01', -1)).toBe('2026-12');
  });
  it('tanggal gajian 31 di bulan pendek = hari terakhir', () => {
    expect(paydayIn('2027-02', 31)).toBe('2027-02-28');
    expect(nextPayday('2026-12-13', 25)).toBe('2026-12-25');
    expect(nextPayday('2026-12-26', 25)).toBe('2027-01-25');
    expect(nextPayday('2026-12-25', 25)).toBe('2026-12-25');
  });
});

describe('slip gaji: nominal tidak dikarang (G22–G24)', () => {
  it('slip sederhana: gaji pokok saja', () => {
    const c = computePayslip(base);
    expect(c).toMatchObject({ base: 3_000_000, baseSource: 'PROFILE', net: 3_000_000, issues: [] });
  });
  it('gaji pokok belum diisi → harus diisi dulu', () => {
    const c = computePayslip({ ...base, baseSalary: null });
    expect(c.baseSource).toBe('MISSING');
    expect(c.issues[0]).toContain('Gaji pokok');
    expect(computePayslip({ ...base, baseSalary: null, baseOverride: 1_500_000 }).issues).toEqual([]);
  });
  it('telat tanpa aturan → Owner wajib mengisi nominal (boleh 0)', () => {
    const lateDays = [{ date: '2026-12-02', minutes: 12, excused: false }];
    const c = computePayslip({ ...base, lateDays });
    expect(c.lateSource).toBe('MISSING');
    expect(c.issues.join(' ')).toContain('aturan potongan telat belum diisi');
    const filled = computePayslip({ ...base, lateDays, lateOverride: 0 });
    expect(filled).toMatchObject({ late: 0, lateSource: 'OVERRIDE', issues: [] });
  });
  it('telat dengan aturan Owner: per kejadian sesuai rentang; yang dimaafkan tidak dipotong', () => {
    const rules = [
      { fromMinutes: 1, toMinutes: 15, amount: 10_000 },
      { fromMinutes: 16, toMinutes: null, amount: 25_000 },
    ];
    expect(lateDeductionFor(15, rules)).toEqual({ amount: 10_000, matched: true });
    expect(lateDeductionFor(40, rules)).toEqual({ amount: 25_000, matched: true });
    const c = computePayslip({
      ...base,
      lateRules: rules,
      lateDays: [
        { date: '2026-12-02', minutes: 5, excused: false },
        { date: '2026-12-03', minutes: 30, excused: false },
        { date: '2026-12-04', minutes: 50, excused: true },
      ],
    });
    expect(c).toMatchObject({ late: 35_000, lateSource: 'RULES', net: 2_965_000 });
    expect(c.lateDetail.map((d) => d.amount)).toEqual([10_000, 25_000, 0]);
  });
  it('telat di luar rentang aturan → harus diisi', () => {
    const c = computePayslip({ ...base, lateRules: [{ fromMinutes: 10, toMinutes: 30, amount: 5_000 }], lateDays: [{ date: '2026-12-02', minutes: 5, excused: false }] });
    expect(c.lateSource).toBe('MISSING');
    expect(c.issues.join(' ')).toContain('tidak masuk rentang');
  });
  it('tidak hadir dipotong: pakai nominal per hari bila diatur, kalau tidak Owner mengisi', () => {
    expect(computePayslip({ ...base, unpaidAbsenceDays: 2 }).absenceSource).toBe('MISSING');
    expect(computePayslip({ ...base, unpaidAbsenceDays: 2, absencePerDay: 100_000 })).toMatchObject({ absence: 200_000, net: 2_800_000 });
    expect(computePayslip({ ...base, unpaidAbsenceDays: 2, absencePerDay: 100_000, absenceOverride: 50_000 })).toMatchObject({ absence: 50_000, absenceSource: 'OVERRIDE' });
  });
  it('hari tanpa keterangan menahan persetujuan', () => {
    expect(computePayslip({ ...base, unclassifiedDays: 1 }).issues[0]).toContain('tanpa absensi dan tanpa keterangan');
  });
  it('kasbon: ada saldo → potongan wajib diisi (boleh 0) dan tidak boleh melebihi saldo', () => {
    expect(computePayslip({ ...base, kasbonBalance: 500_000 }).kasbonMissing).toBe(true);
    expect(computePayslip({ ...base, kasbonBalance: 500_000, kasbonDeduction: 0 }).issues).toEqual([]);
    expect(computePayslip({ ...base, kasbonBalance: 500_000, kasbonDeduction: 600_000 }).issues.join(' ')).toContain('melebihi sisa kasbon');
    expect(computePayslip({ ...base, kasbonBalance: 500_000, kasbonDeduction: 200_000 })).toMatchObject({ kasbon: 200_000, net: 2_800_000 });
  });
  it('gaji bersih minus ditolak', () => {
    const c = computePayslip({ ...base, adjustments: [{ kind: 'DEDUCTION', label: 'Ganti gelas pecah', amount: 3_500_000 }] });
    expect(c.issues.join(' ')).toContain('minus');
  });
  it('baris slip & total: lembur, bonus, tambahan, potongan, kasbon', () => {
    const adjustments = [
      { kind: 'ADDITION' as const, label: 'Uang transport', amount: 100_000 },
      { kind: 'DEDUCTION' as const, label: 'Ganti gelas pecah', amount: 20_000 },
    ];
    const c = computePayslip({ ...base, overtime: 150_000, bonus: 200_000, adjustments, kasbonBalance: 500_000, kasbonDeduction: 250_000, unpaidAbsenceDays: 1, absenceOverride: 100_000 });
    const lines = payslipLines(c, adjustments, { overtimeMinutes: 150, lateDays: 0, unpaidAbsenceDays: 1 });
    expect(lines.map((l) => [l.kind, l.label, l.amount])).toEqual([
      ['BASE', 'Gaji pokok', 3_000_000],
      ['OVERTIME', 'Lembur (2 jam 30 menit)', 150_000],
      ['BONUS', 'Bonus / insentif', 200_000],
      ['ADDITION', 'Uang transport', 100_000],
      ['ABSENCE_DEDUCTION', 'Potongan tidak hadir (1 hari)', 100_000],
      ['OTHER_DEDUCTION', 'Ganti gelas pecah', 20_000],
      ['KASBON_DEDUCTION', 'Potongan kasbon', 250_000],
    ]);
    expect(totalsFromLines(lines)).toEqual({ earnings: 3_450_000, salaryDeductions: 120_000, kasbon: 250_000, net: 3_080_000 });
    expect(c.net).toBe(3_080_000);
  });
  it('ubah gaji pokok bulan ini wajib dengan alasan', () => {
    const v = { baseOverride: 1_000_000, lateOverride: null, absenceOverride: null, kasbonDeduction: null, adjustments: [], overrideNote: null, excluded: false };
    expect(payslipUpdateSchema.safeParse(v).success).toBe(false);
    expect(payslipUpdateSchema.safeParse({ ...v, overrideNote: 'Masuk tanggal 15' }).success).toBe(true);
  });
});

describe('lembur & kasbon', () => {
  it('saran lembur hanya bila Owner mengisi tarif', () => {
    expect(overtimeSuggestion(null, 120)).toBeNull();
    expect(overtimeSuggestion(15_000, 90)).toBe(22_500);
  });
  it('peringatan kasbon menumpuk / melebihi gaji pokok (bukan larangan)', () => {
    expect(kasbonWarning(0, 200_000, 3_000_000)).toBeNull();
    expect(kasbonWarning(300_000, 200_000, 3_000_000)).toContain('belum lunas');
    expect(kasbonWarning(2_900_000, 200_000, 3_000_000)).toContain('gaji pokok');
  });
});
