/**
 * Karyawan, absensi, payroll & kasbon (Fase 6, Blueprint §10, §2.5).
 *
 * Privasi (§2.5): gaji pokok, slip, lembur, bonus, potongan, kasbon hanya untuk karyawan pemilik data,
 * Owner, dan akun dengan wewenang `payroll.view_all`. Tidak pernah dibuka di tablet bersama (perangkat
 * terdaftar), walau yang login Owner.
 */
import type { FastifyRequest } from 'fastify';
import { and, asc, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import {
  absenceKindLabel,
  addDaysTo,
  checkoutDeadline,
  attendanceStatus,
  computePayslip,
  dayState,
  HR_DEFAULTS,
  hrSettingsSchema,
  periodLabel,
  periodOf,
  periodRange,
  plannedShift,
  shiftWindow,
  shiftPeriod,
  type AbsenceRow,
  type AttendanceRow,
  type BonusRow,
  type DayState,
  type HrSettings,
  type KasbonRow,
  type OvertimeRow,
  type PayslipAdjustment,
  type PayslipCalc,
  type PayslipInputs,
  type PayslipSummary,
  type PlannedShift,
  type ScheduleDay,
  type ScheduleOverride,
  type ScheduleVersion,
} from '@pos/shared';
import type { DbOrTx, Tx } from '../db/client';
import {
  absences,
  appSettings,
  attendances,
  bonuses,
  cashAdvances,
  employeeSalaries,
  employees,
  overtimeEntries,
  payslips,
  scheduleOverrides,
  scheduleVersions,
} from '../db/schema';
import { conflict, forbidden, notFound } from './errors';
import { hasScope } from './inventory';

export const HR_SETTINGS_KEY = 'hr';

export type EmployeeRecord = typeof employees.$inferSelect;
export type AttendanceRecord = typeof attendances.$inferSelect;
export type AbsenceRecord = typeof absences.$inferSelect;
export type OvertimeRecord = typeof overtimeEntries.$inferSelect;
export type BonusRecord = typeof bonuses.$inferSelect;
export type CashAdvanceRecord = typeof cashAdvances.$inferSelect;
export type PayslipRecord = typeof payslips.$inferSelect;

/** Pengaturan karyawan & payroll; nilai yang belum diisi Owner memakai bawaan (tanpa nominal). */
export async function readHrSettings(db: DbOrTx, outletId: string): Promise<HrSettings> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(and(eq(appSettings.outletId, outletId), eq(appSettings.key, HR_SETTINGS_KEY)));
  const merged = { ...HR_DEFAULTS, ...((row?.value as Partial<HrSettings> | undefined) ?? {}) };
  const parsed = hrSettingsSchema.safeParse(merged);
  return parsed.success ? (parsed.data as HrSettings) : HR_DEFAULTS;
}

// ---------------------------------------------------------------------------------------------
// Izin & privasi
// ---------------------------------------------------------------------------------------------

export const PRIVATE_ON_SHARED_DEVICE = 'Data gaji dan kasbon tidak dibuka di tablet bersama. Buka dari HP atau laptop pribadi.';

/** Dibuka di tablet cafe yang terdaftar (layar bersama). */
export const onSharedDevice = (req: FastifyRequest) => !!req.device;

/** Owner atau pemegang wewenang `payroll.view_all`, dan tidak di tablet bersama. */
export function canViewPayroll(req: FastifyRequest): boolean {
  return !onSharedDevice(req) && hasScope(req, 'payroll.view_all');
}

export function requirePayrollView(req: FastifyRequest): void {
  if (onSharedDevice(req)) throw forbidden(PRIVATE_ON_SHARED_DEVICE);
  if (!hasScope(req, 'payroll.view_all')) throw forbidden('Anda tidak punya wewenang melihat data gaji karyawan lain.');
}

/** Ubah data gaji/kasbon/payroll: hanya Owner, dan tidak dari tablet bersama. */
export function requirePayrollEdit(req: FastifyRequest): void {
  if (onSharedDevice(req)) throw forbidden(PRIVATE_ON_SHARED_DEVICE);
  if (!req.auth!.isOwner) throw forbidden('Hanya Owner yang dapat mengubah gaji, lembur, bonus, kasbon, dan payroll.');
}

/** Melihat papan absensi & jadwal (tidak berisi nominal). */
export function canSeeAttendanceBoard(req: FastifyRequest): boolean {
  const a = req.auth!;
  return (
    a.isOwner ||
    a.permissions.has('schedule.manage') ||
    a.approvalScopes.has('attendance.verify') ||
    a.approvalScopes.has('absence.record')
  );
}

export const canManageSchedule = (req: FastifyRequest) => req.auth!.isOwner || req.auth!.permissions.has('schedule.manage');

/** Penanggung jawab tidak boleh mengisi/membereskan absensinya sendiri (§10.2). */
export function forbidSelf(req: FastifyRequest, employeeId: string, what: string): void {
  const a = req.auth!;
  if (!a.isOwner && a.employeeId === employeeId) throw forbidden(`Tidak bisa ${what} untuk diri sendiri. Minta Owner atau penanggung jawab lain.`);
}

// ---------------------------------------------------------------------------------------------
// Karyawan & penguncian
// ---------------------------------------------------------------------------------------------

export async function getEmployee(db: DbOrTx, outletId: string, id: string): Promise<EmployeeRecord> {
  const [e] = await db.select().from(employees).where(and(eq(employees.id, id), eq(employees.outletId, outletId)));
  if (!e) throw notFound('Karyawan tidak ditemukan.');
  return e;
}

/**
 * Kunci baris karyawan sampai transaksi selesai. Semua perubahan yang memengaruhi gaji/kasbon satu karyawan
 * (izin, lembur, bonus, kasbon, persetujuan slip) mengantre di sini, jadi tidak ada yang lolos di tengah persetujuan.
 */
export async function lockEmployee(tx: Tx, outletId: string, id: string): Promise<EmployeeRecord> {
  const [e] = await tx
    .select()
    .from(employees)
    .where(and(eq(employees.id, id), eq(employees.outletId, outletId)))
    .for('update');
  if (!e) throw notFound('Karyawan tidak ditemukan.');
  return e;
}

/** Bulan yang slip gajinya sudah disetujui/dibayar tidak bisa diubah lagi (dijaga juga oleh database). */
export async function periodLocked(db: DbOrTx, employeeId: string, period: string): Promise<boolean> {
  const [p] = await db
    .select({ id: payslips.id })
    .from(payslips)
    .where(and(eq(payslips.employeeId, employeeId), eq(payslips.period, period), ne(payslips.status, 'DRAFT')))
    .limit(1);
  return !!p;
}

export async function assertPeriodOpen(db: DbOrTx, employeeId: string, period: string): Promise<void> {
  if (await periodLocked(db, employeeId, period)) {
    throw conflict('PERIOD_LOCKED', 'Slip gaji bulan ini untuk karyawan tersebut sudah disetujui. Koreksi lewat tambahan/potongan di slip bulan berikutnya.');
  }
}

export async function lockedPeriods(db: DbOrTx, employeeIds: readonly string[]): Promise<Set<string>> {
  if (employeeIds.length === 0) return new Set();
  const rows = await db
    .select({ e: payslips.employeeId, p: payslips.period })
    .from(payslips)
    .where(and(inArray(payslips.employeeId, [...new Set(employeeIds)]), ne(payslips.status, 'DRAFT')));
  return new Set(rows.map((r) => `${r.e}:${r.p}`));
}

// ---------------------------------------------------------------------------------------------
// Jadwal
// ---------------------------------------------------------------------------------------------

export interface EmployeeSchedule {
  versions: ScheduleVersion[];
  overrides: ScheduleOverride[];
}

/** Semua versi jadwal mingguan + jadwal khusus dalam rentang tanggal. */
export async function loadSchedules(db: DbOrTx, employeeIds: readonly string[], from: string, to: string): Promise<Map<string, EmployeeSchedule>> {
  const out = new Map<string, EmployeeSchedule>();
  for (const id of employeeIds) out.set(id, { versions: [], overrides: [] });
  if (employeeIds.length === 0) return out;
  const vs = await db
    .select()
    .from(scheduleVersions)
    .where(and(inArray(scheduleVersions.employeeId, [...employeeIds]), lte(scheduleVersions.effectiveFrom, to)))
    .orderBy(asc(scheduleVersions.effectiveFrom));
  for (const v of vs) out.get(v.employeeId)?.versions.push({ effectiveFrom: v.effectiveFrom, days: v.days as ScheduleDay[] });
  const os = await db
    .select()
    .from(scheduleOverrides)
    .where(and(inArray(scheduleOverrides.employeeId, [...employeeIds]), gte(scheduleOverrides.date, from), lte(scheduleOverrides.date, to)));
  for (const o of os) out.get(o.employeeId)?.overrides.push({ date: o.date, work: o.work, start: o.startTime, end: o.endTime, note: o.note });
  return out;
}

export function plannedFor(s: EmployeeSchedule | undefined, date: string): PlannedShift {
  return plannedShift(date, s?.versions ?? [], s?.overrides ?? []);
}

/** Jam masuk & pulang terjadwal (UTC), atau null bila tidak terjadwal kerja. */
export function plannedWindow(p: PlannedShift, tz: string): { startAt: Date; endAt: Date } | null {
  return p.work && p.start && p.end ? shiftWindow(p.date, p.start, p.end, tz) : null;
}

export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDaysTo(d, 1)) out.push(d);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Bentuk data untuk tampilan
// ---------------------------------------------------------------------------------------------

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function attendanceDeadline(a: AttendanceRecord, s: HrSettings, tz: string): Date {
  return checkoutDeadline(a.workDate, a.plannedEndAt, tz, s.checkoutGraceHours);
}

export function toAttendanceRow(a: AttendanceRecord, employeeName: string, names: Map<string, string>, s: HrSettings, tz: string, now: Date): AttendanceRow {
  const deadline = attendanceDeadline(a, s, tz);
  return {
    id: a.id,
    employeeId: a.employeeId,
    employeeName,
    workDate: a.workDate,
    plannedStart: a.plannedStart,
    plannedEnd: a.plannedEnd,
    checkInAt: a.checkInAt.toISOString(),
    checkInMethod: a.checkInMethod,
    checkInDistance: a.checkInDistance,
    checkInByName: a.checkInMethod === 'OWNER' ? (names.get(a.checkInBy) ?? null) : null,
    checkOutAt: iso(a.checkOutAt),
    checkOutMethod: a.checkOutMethod,
    checkOutByName: a.checkOutMethod === 'OWNER' && a.checkOutBy ? (names.get(a.checkOutBy) ?? null) : null,
    checkOutNote: a.checkOutNote,
    note: a.note,
    lateMinutes: a.lateMinutes,
    lateExcused: !!a.lateExcusedAt,
    lateExcuseNote: a.lateExcuseNote,
    lateExcusedByName: a.lateExcusedBy ? (names.get(a.lateExcusedBy) ?? null) : null,
    status: attendanceStatus({ checkOutAt: a.checkOutAt, deadline }, now),
    deadline: deadline.toISOString(),
  };
}

export function toAbsenceRow(r: AbsenceRecord, employeeName: string, names: Map<string, string>): AbsenceRow {
  return {
    id: r.id,
    employeeId: r.employeeId,
    employeeName,
    date: r.date,
    kind: r.kind,
    paid: r.paid,
    note: r.note,
    recordedByName: names.get(r.recordedBy) ?? '',
    recordedAt: r.recordedAt.toISOString(),
    status: r.status,
    voidedByName: r.voidedBy ? (names.get(r.voidedBy) ?? null) : null,
    voidedAt: iso(r.voidedAt),
    voidReason: r.voidReason,
  };
}

export function toOvertimeRow(r: OvertimeRecord, employeeName: string, names: Map<string, string>, locked: boolean): OvertimeRow {
  return {
    id: r.id,
    employeeId: r.employeeId,
    employeeName,
    workDate: r.workDate,
    minutes: r.minutes,
    amount: r.amount,
    note: r.note,
    recordedByName: names.get(r.recordedBy) ?? '',
    recordedAt: r.recordedAt.toISOString(),
    status: r.status,
    voidReason: r.voidReason,
    locked,
  };
}

export function toBonusRow(r: BonusRecord, employeeName: string, names: Map<string, string>, locked: boolean): BonusRow {
  return {
    id: r.id,
    employeeId: r.employeeId,
    employeeName,
    period: r.period,
    amount: r.amount,
    reason: r.reason,
    recordedByName: names.get(r.recordedBy) ?? '',
    recordedAt: r.recordedAt.toISOString(),
    status: r.status,
    voidReason: r.voidReason,
    locked,
  };
}

export function toKasbonRow(r: CashAdvanceRecord, employeeName: string, names: Map<string, string>, canVoid: boolean): KasbonRow {
  return {
    id: r.id,
    no: r.no,
    employeeId: r.employeeId,
    employeeName,
    amount: r.amount,
    method: r.method,
    note: r.note,
    givenByName: names.get(r.givenBy) ?? '',
    givenAt: r.givenAt.toISOString(),
    status: r.status,
    voidReason: r.voidReason,
    voidedAt: iso(r.voidedAt),
    canVoid: canVoid && r.status === 'ACTIVE',
  };
}

export const absenceLabel = (r: { kind: string; paid: boolean }) => `${absenceKindLabel(r.kind)} (${r.paid ? 'dibayar' : 'dipotong'})`;

// ---------------------------------------------------------------------------------------------
// Papan harian: jadwal + absensi + keterangan
// ---------------------------------------------------------------------------------------------

export interface DayCell {
  date: string;
  planned: PlannedShift;
  attendance: AttendanceRecord | null;
  absence: AbsenceRecord | null;
  state: DayState;
}

/** Keadaan tiap karyawan per tanggal dalam rentang (untuk papan absensi, hari tanpa keterangan, dan slip). */
export async function dayGrid(
  db: DbOrTx,
  emps: ReadonlyArray<Pick<EmployeeRecord, 'id' | 'startDate'>>,
  from: string,
  to: string,
  s: HrSettings,
  tz: string,
  now: Date,
): Promise<Map<string, DayCell[]>> {
  const ids = emps.map((e) => e.id);
  const out = new Map<string, DayCell[]>();
  if (ids.length === 0) return out;
  const schedules = await loadSchedules(db, ids, from, to);
  const atts = await db
    .select()
    .from(attendances)
    .where(and(inArray(attendances.employeeId, ids), gte(attendances.workDate, from), lte(attendances.workDate, to)));
  const abs = await db
    .select()
    .from(absences)
    .where(and(inArray(absences.employeeId, ids), eq(absences.status, 'ACTIVE'), gte(absences.date, from), lte(absences.date, to)));
  const attBy = new Map(atts.map((a) => [`${a.employeeId}:${a.workDate}`, a]));
  const absBy = new Map(abs.map((a) => [`${a.employeeId}:${a.date}`, a]));
  const dates = datesBetween(from, to);
  for (const e of emps) {
    const cells: DayCell[] = [];
    for (const date of dates) {
      const planned = e.startDate && date < e.startDate ? { date, work: false, start: null, end: null, source: 'NONE' as const, note: null } : plannedFor(schedules.get(e.id), date);
      const attendance = attBy.get(`${e.id}:${date}`) ?? null;
      const absence = absBy.get(`${e.id}:${date}`) ?? null;
      const win = plannedWindow(planned, tz);
      const state = dayState(
        {
          planned,
          attendance: attendance ? { checkOutAt: attendance.checkOutAt, deadline: attendanceDeadline(attendance, s, tz) } : null,
          hasAbsence: !!absence,
          plannedEndAt: win?.endAt ?? null,
        },
        now,
      );
      cells.push({ date, planned, attendance, absence, state });
    }
    out.set(e.id, cells);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Gaji pokok & kasbon
// ---------------------------------------------------------------------------------------------

/** Gaji pokok yang berlaku pada tanggal tertentu (versi terakhir yang sudah berlaku). */
export async function salaryOn(db: DbOrTx, employeeId: string, date: string): Promise<number | null> {
  const [r] = await db
    .select({ amount: employeeSalaries.amount })
    .from(employeeSalaries)
    .where(and(eq(employeeSalaries.employeeId, employeeId), lte(employeeSalaries.effectiveFrom, date)))
    .orderBy(desc(employeeSalaries.effectiveFrom), desc(employeeSalaries.setAt))
    .limit(1);
  return r ? r.amount : null;
}

/** Sisa kasbon = kasbon aktif − potongan pada slip yang sudah disetujui/dibayar. */
export async function kasbonBalances(db: DbOrTx, outletId: string, employeeIds?: readonly string[]): Promise<Map<string, { given: number; deducted: number; balance: number }>> {
  const out = new Map<string, { given: number; deducted: number; balance: number }>();
  if (employeeIds && employeeIds.length === 0) return out;
  const given = await db
    .select({ e: cashAdvances.employeeId, n: sql<string>`coalesce(sum(${cashAdvances.amount}), 0)` })
    .from(cashAdvances)
    .where(and(eq(cashAdvances.outletId, outletId), eq(cashAdvances.status, 'ACTIVE'), employeeIds ? inArray(cashAdvances.employeeId, [...employeeIds]) : undefined))
    .groupBy(cashAdvances.employeeId);
  const deducted = await db
    .select({ e: payslips.employeeId, n: sql<string>`coalesce(sum(${payslips.kasbonAmount}), 0)` })
    .from(payslips)
    .where(and(eq(payslips.outletId, outletId), inArray(payslips.status, ['APPROVED', 'PAID']), employeeIds ? inArray(payslips.employeeId, [...employeeIds]) : undefined))
    .groupBy(payslips.employeeId);
  for (const g of given) out.set(g.e, { given: Number(g.n), deducted: 0, balance: Number(g.n) });
  for (const d of deducted) {
    const cur = out.get(d.e) ?? { given: 0, deducted: 0, balance: 0 };
    cur.deducted = Number(d.n);
    cur.balance = cur.given - cur.deducted;
    out.set(d.e, cur);
  }
  return out;
}

export async function kasbonBalance(db: DbOrTx, outletId: string, employeeId: string): Promise<number> {
  return (await kasbonBalances(db, outletId, [employeeId])).get(employeeId)?.balance ?? 0;
}

// ---------------------------------------------------------------------------------------------
// Slip gaji (hitungan langsung selama Draft)
// ---------------------------------------------------------------------------------------------

export interface PayslipContext {
  baseSalary: number | null;
  kasbonBalance: number;
  summary: PayslipSummary;
  /** Masukan hitungan tanpa isian Owner (override). */
  inputs: Omit<PayslipInputs, 'baseOverride' | 'lateOverride' | 'absenceOverride' | 'kasbonDeduction' | 'adjustments'>;
  absences: AbsenceRecord[];
  overtime: OvertimeRecord[];
  bonuses: BonusRecord[];
  unclassified: string[];
  periodEnded: boolean;
}

/** Kumpulkan data satu karyawan untuk satu bulan: absensi, telat, izin, lembur, bonus, kasbon, gaji pokok. */
export async function payslipContext(db: DbOrTx, outletId: string, emp: EmployeeRecord, period: string, s: HrSettings, tz: string, now: Date, today: string): Promise<PayslipContext> {
  const { from, to } = periodRange(period);
  const through = to < today ? to : today < from ? addDaysTo(from, -1) : today;
  const grid = through >= from ? ((await dayGrid(db, [emp], from, through, s, tz, now)).get(emp.id) ?? []) : [];
  const atts = await db
    .select()
    .from(attendances)
    .where(and(eq(attendances.employeeId, emp.id), gte(attendances.workDate, from), lte(attendances.workDate, to)))
    .orderBy(asc(attendances.workDate));
  const abs = await db
    .select()
    .from(absences)
    .where(and(eq(absences.employeeId, emp.id), eq(absences.status, 'ACTIVE'), gte(absences.date, from), lte(absences.date, to)))
    .orderBy(asc(absences.date));
  const ot = await db
    .select()
    .from(overtimeEntries)
    .where(and(eq(overtimeEntries.employeeId, emp.id), eq(overtimeEntries.status, 'ACTIVE'), gte(overtimeEntries.workDate, from), lte(overtimeEntries.workDate, to)))
    .orderBy(asc(overtimeEntries.workDate));
  const bs = await db
    .select()
    .from(bonuses)
    .where(and(eq(bonuses.employeeId, emp.id), eq(bonuses.status, 'ACTIVE'), eq(bonuses.period, period)))
    .orderBy(asc(bonuses.recordedAt));

  // Sisa kasbon di luar slip ini sendiri (slip Draft belum mengurangi saldo).
  const balance = await kasbonBalance(db, outletId, emp.id);
  const baseSalary = await salaryOn(db, emp.id, to);

  const late = atts.filter((a) => a.lateMinutes > 0);
  const unclassified = grid.filter((c) => c.state === 'TANPA_KETERANGAN').map((c) => c.date);
  const summary: PayslipSummary = {
    daysScheduled: grid.filter((c) => c.planned.work).length,
    daysPresent: atts.length,
    lateDays: late.filter((a) => !a.lateExcusedAt).length,
    lateMinutes: late.filter((a) => !a.lateExcusedAt).reduce((n, a) => n + a.lateMinutes, 0),
    paidAbsenceDays: abs.filter((a) => a.paid).length,
    unpaidAbsenceDays: abs.filter((a) => !a.paid).length,
    unclassifiedDays: unclassified.length,
    overtimeMinutes: ot.reduce((n, o) => n + o.minutes, 0),
    openCheckouts: atts.filter((a) => !a.checkOutAt).length,
    countedThrough: through,
  };
  return {
    baseSalary,
    kasbonBalance: balance,
    summary,
    inputs: {
      baseSalary,
      overtime: ot.reduce((n, o) => n + o.amount, 0),
      bonus: bs.reduce((n, b) => n + b.amount, 0),
      lateDays: late.map((a) => ({ date: a.workDate, minutes: a.lateMinutes, excused: !!a.lateExcusedAt })),
      lateRules: s.lateRules,
      unpaidAbsenceDays: summary.unpaidAbsenceDays,
      absencePerDay: s.unpaidAbsenceDeductionPerDay,
      kasbonBalance: balance,
      unclassifiedDays: unclassified.length,
    },
    absences: abs,
    overtime: ot,
    bonuses: bs,
    unclassified,
    periodEnded: to < today,
  };
}

export function draftCalc(ctx: PayslipContext, p: PayslipRecord): PayslipCalc {
  return computePayslip({
    ...ctx.inputs,
    baseOverride: p.baseOverride,
    lateOverride: p.lateOverride,
    absenceOverride: p.absenceOverride,
    kasbonDeduction: p.kasbonDeduction,
    adjustments: (p.adjustments as PayslipAdjustment[]) ?? [],
  });
}

/** Peringatan yang tidak menahan persetujuan. */
export function payslipWarnings(ctx: PayslipContext, today: string): string[] {
  const w: string[] = [];
  if (!ctx.periodEnded) w.push(`Bulan ini belum selesai. Absensi setelah ${Number(today.slice(8, 10))} ${periodLabel(today.slice(0, 7))} belum ada dan tidak ikut dihitung bila slip disetujui sekarang.`);
  if (ctx.summary.openCheckouts > 0) w.push(`Ada ${ctx.summary.openCheckouts} absensi tanpa jam pulang. Ini tidak mengubah gaji, tetapi sebaiknya dibereskan di halaman Absensi.`);
  return w;
}

// ---------------------------------------------------------------------------------------------
// Nomor dokumen
// ---------------------------------------------------------------------------------------------

export async function nextDocNo(tx: Tx, outletId: string, kind: 'KB', tz: string): Promise<string> {
  const rows = await tx.execute<{ day: string; last_no: number }>(sql`
    insert into doc_counters (outlet_id, kind, day, last_no)
    values (${outletId}, ${kind}, (now() at time zone ${tz})::date, 1)
    on conflict (outlet_id, kind, day) do update set last_no = doc_counters.last_no + 1
    returning to_char(day, 'YYMMDD') as day, last_no`);
  const r = rows[0]!;
  return `${kind}-${r.day}-${String(r.last_no).padStart(2, '0')}`;
}

/** Bulan ini & bulan lalu: rentang pencarian hari tanpa keterangan dan absensi tanpa jam pulang. */
export function attentionRange(today: string): { from: string; to: string } {
  return { from: `${shiftPeriod(periodOf(today), -1)}-01`, to: today };
}
