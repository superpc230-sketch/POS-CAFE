/**
 * Karyawan: pengaturan, gaji pokok, jadwal, absensi, izin/sakit/cuti/alpa, Akun Saya (Fase 6, Blueprint §10).
 *
 * - Absen hanya di lokasi cafe (G26): tablet cafe terdaftar, atau HP dengan GPS dalam radius titik cafe.
 * - Telat dihitung dari jadwal yang berlaku saat absen masuk (disalin ke baris absensi).
 * - Lupa absen pulang → BELUM ABSEN PULANG; hanya Owner/penanggung jawab yang mengisi jam pulangnya.
 * - Hari kerja tanpa absensi dan tanpa keterangan tidak otomatis alpa: penanggung jawab yang memilih.
 * - Gaji pokok privat (§2.5): Owner, wewenang payroll.view_all, dan karyawan itu sendiri; tidak di tablet bersama.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import {
  absenceSchema,
  addDaysTo,
  attendanceCheckoutFixSchema,
  attendanceManualSchema,
  checkInSchema,
  checkLocation,
  hrSettingsSchema,
  lateExcuseSchema,
  lateMinutes,
  localParts,
  nextPayday,
  periodLabel,
  periodOf,
  periodRange,
  salarySetSchema,
  scheduleOverrideSchema,
  scheduleVersionSchema,
  voidSchema,
  weekdayIndex,
  zonedTimeToUtc,
  type AbsenceRow,
  type AttendanceBoard,
  type AttendanceRow,
  type CheckInState,
  type HrHomeSummary,
  type HrSettings,
  type MyHr,
  type MyHrPrivate,
  type SalaryRow,
  type SalaryView,
  type ScheduleBoard,
  type ScheduleDay,
  type UnclassifiedDay,
} from '@pos/shared';
import type { Deps } from '../app';
import type { Db, DbOrTx } from '../db/client';
import { absences, attendances, cashAdvances, employeeSalaries, employees, payslips, scheduleOverrides, scheduleVersions } from '../db/schema';
import { writeAudit } from '../lib/audit';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { localDateOf } from '../lib/finance';
import { newId } from '../lib/ids';
import { hasScope } from '../lib/inventory';
import { outletTimezone, userNames } from '../lib/pos';
import { writeSetting } from '../lib/settings';
import { parse } from '../lib/validate';
import {
  absenceLabel,
  assertPeriodOpen,
  attendanceDeadline,
  attentionRange,
  canManageSchedule,
  canSeeAttendanceBoard,
  dayGrid,
  forbidSelf,
  getEmployee,
  HR_SETTINGS_KEY,
  kasbonBalances,
  loadSchedules,
  lockEmployee,
  onSharedDevice,
  plannedFor,
  plannedWindow,
  readHrSettings,
  requirePayrollEdit,
  requirePayrollView,
  salaryOn,
  toAbsenceRow,
  toAttendanceRow,
  toKasbonRow,
  type AttendanceRecord,
  type EmployeeRecord,
} from '../lib/hr';

const OWNER = { config: { access: 'owner' as const } };
type IdParams = { Params: { id: string } };

const hhmm = (d: Date, tz: string) => localParts(d, tz).time;

function requireBoard(req: FastifyRequest): void {
  if (!canSeeAttendanceBoard(req)) throw forbidden('Anda tidak punya izin melihat absensi karyawan.');
}

/** Cara absen di perangkat ini (tanpa memeriksa lokasi). */
function checkInState(req: FastifyRequest, s: HrSettings): CheckInState {
  const a = req.auth!;
  if (!a.employeeId) return { allowed: false, mode: null, message: 'Akun ini tidak terhubung ke data karyawan, jadi tidak perlu absen.' };
  if (!a.isOwner && !a.permissions.has('attendance.self')) return { allowed: false, mode: null, message: 'Akun ini tidak punya izin absen.' };
  if (req.device) {
    return s.allowTabletCheckIn ? { allowed: true, mode: 'TABLET', message: null } : { allowed: false, mode: null, message: 'Absen di tablet cafe dimatikan Owner. Absen dari HP di lokasi cafe.' };
  }
  if (!s.allowPhoneCheckIn) return { allowed: false, mode: null, message: 'Absen dari HP dimatikan Owner. Absen di tablet cafe.' };
  if (s.locationLat === null || s.locationLng === null) return { allowed: false, mode: null, message: 'Titik lokasi cafe belum dipasang Owner. Untuk sementara absen di tablet cafe.' };
  return { allowed: true, mode: 'GPS', message: null };
}

interface Place {
  method: 'TABLET' | 'GPS';
  deviceId: string | null;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  distance: number | null;
}

/** Pastikan absen dilakukan di lokasi cafe (G26). */
function resolvePlace(req: FastifyRequest, s: HrSettings, input: { lat: number | null; lng: number | null; accuracy: number | null }): Place {
  const st = checkInState(req, s);
  if (!st.allowed) throw forbidden(st.message ?? 'Tidak bisa absen di perangkat ini.');
  if (st.mode === 'TABLET') return { method: 'TABLET', deviceId: req.device!.id, lat: null, lng: null, accuracy: null, distance: null };
  if (input.lat === null || input.lng === null || input.accuracy === null) {
    throw badRequest('LOCATION_REQUIRED', 'Lokasi HP belum terbaca. Izinkan akses lokasi untuk aplikasi ini, lalu coba lagi.');
  }
  const r = checkLocation(s, { lat: input.lat, lng: input.lng, accuracy: input.accuracy });
  if (!r.ok) throw conflict('LOCATION_REJECTED', r.message);
  return { method: 'GPS', deviceId: null, lat: input.lat, lng: input.lng, accuracy: input.accuracy, distance: r.distance };
}

async function namesFor(db: Db, list: ReadonlyArray<Record<string, unknown>>, keys: string[]): Promise<Map<string, string>> {
  const ids: string[] = [];
  for (const r of list) for (const k of keys) if (typeof r[k] === 'string') ids.push(r[k] as string);
  return userNames(db, ids);
}

const ATT_USER_KEYS = ['checkInBy', 'checkOutBy', 'lateExcusedBy'];
const ABS_USER_KEYS = ['recordedBy', 'voidedBy'];

async function attendanceRows(db: Db, list: AttendanceRecord[], s: HrSettings, tz: string, now: Date): Promise<AttendanceRow[]> {
  if (list.length === 0) return [];
  const names = await namesFor(db, list, ATT_USER_KEYS);
  const emps = await db.select({ id: employees.id, n: employees.fullName }).from(employees).where(inArray(employees.id, [...new Set(list.map((a) => a.employeeId))]));
  const en = new Map(emps.map((e) => [e.id, e.n]));
  return list.map((a) => toAttendanceRow(a, en.get(a.employeeId) ?? '', names, s, tz, now));
}

async function attendanceById(db: DbOrTx, outletId: string, id: string): Promise<AttendanceRecord> {
  const [a] = await db.select().from(attendances).where(and(eq(attendances.id, id), eq(attendances.outletId, outletId)));
  if (!a) throw notFound('Absensi tidak ditemukan.');
  return a;
}

/** Absensi lewat batas tanpa jam pulang + hari tanpa keterangan (bulan ini & bulan lalu). */
async function attention(db: Db, outletId: string, s: HrSettings, tz: string, now: Date, today: string) {
  const emps = await db.select().from(employees).where(and(eq(employees.outletId, outletId), eq(employees.status, 'ACTIVE'))).orderBy(asc(employees.fullName));
  const { from, to } = attentionRange(today);
  const open = await db
    .select()
    .from(attendances)
    .where(and(eq(attendances.outletId, outletId), isNull(attendances.checkOutAt)))
    .orderBy(asc(attendances.workDate));
  const openPast = open.filter((a) => now.getTime() > attendanceDeadline(a, s, tz).getTime());
  const grid = await dayGrid(db, emps, from, to, s, tz, now);
  const unclassified: UnclassifiedDay[] = [];
  for (const e of emps) {
    for (const c of grid.get(e.id) ?? []) {
      if (c.state === 'TANPA_KETERANGAN') unclassified.push({ employeeId: e.id, fullName: e.fullName, date: c.date, plannedStart: c.planned.start, plannedEnd: c.planned.end });
    }
  }
  unclassified.sort((x, y) => (x.date === y.date ? x.fullName.localeCompare(y.fullName) : x.date < y.date ? -1 : 1));
  return { emps, openPast, unclassified };
}

function salaryRow(r: typeof employeeSalaries.$inferSelect, names: Map<string, string>): SalaryRow {
  return { id: r.id, amount: r.amount, effectiveFrom: r.effectiveFrom, note: r.note, setByName: names.get(r.setBy) ?? '', setAt: r.setAt.toISOString() };
}

export const hrRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  const ctx = async (req: FastifyRequest) => {
    const outletId = req.auth!.outletId;
    const tz = await outletTimezone(db, outletId);
    const now = new Date();
    return { outletId, tz, now, today: localDateOf(now, tz), s: await readHrSettings(db, outletId) };
  };

  // ---------------- Pengaturan (Owner) ----------------

  app.get('/hr/settings', OWNER, async (req): Promise<HrSettings> => readHrSettings(db, req.auth!.outletId));

  app.put('/hr/settings', OWNER, async (req): Promise<HrSettings> => {
    const input = parse(hrSettingsSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const before = await readHrSettings(tx, outletId);
      await writeSetting(tx, outletId, HR_SETTINGS_KEY, input, req.auth!.userId);
      await writeAudit(tx, req, { action: 'hr.settings.updated', entityType: 'payroll', entityId: outletId, before, after: input });
    });
    return readHrSettings(db, outletId);
  });

  // ---------------- Gaji pokok (privat) ----------------

  const salaryView = async (req: FastifyRequest, employeeId: string, today: string): Promise<SalaryView> => {
    const rows = await db.select().from(employeeSalaries).where(eq(employeeSalaries.employeeId, employeeId)).orderBy(desc(employeeSalaries.effectiveFrom), desc(employeeSalaries.setAt));
    const names = await namesFor(db, rows, ['setBy']);
    const current = rows.find((r) => r.effectiveFrom <= today) ?? null;
    const upcoming = [...rows].reverse().find((r) => r.effectiveFrom > today) ?? null;
    return {
      employeeId,
      current: current ? salaryRow(current, names) : null,
      upcoming: upcoming ? salaryRow(upcoming, names) : null,
      history: rows.map((r) => salaryRow(r, names)),
      canEdit: req.auth!.isOwner && !onSharedDevice(req),
    };
  };

  app.get<IdParams>('/employees/:id/salary', async (req): Promise<SalaryView> => {
    requirePayrollView(req);
    const { outletId, today } = await ctx(req);
    const e = await getEmployee(db, outletId, req.params.id);
    if (!req.auth!.isOwner) await writeAudit(db, req, { action: 'payroll.salary.viewed', entityType: 'employee_compensation', entityId: e.id });
    return salaryView(req, e.id, today);
  });

  app.post<IdParams>('/employees/:id/salary', async (req): Promise<SalaryView> => {
    requirePayrollEdit(req);
    const input = parse(salarySetSchema, req.body);
    const { outletId, today } = await ctx(req);
    await db.transaction(async (tx) => {
      const e = await lockEmployee(tx, outletId, req.params.id);
      const before = await salaryOn(tx, e.id, input.effectiveFrom);
      const id = newId();
      await tx.insert(employeeSalaries).values({ id, outletId, employeeId: e.id, amount: input.amount, effectiveFrom: input.effectiveFrom, note: input.note, setBy: req.auth!.userId });
      await writeAudit(tx, req, { action: 'payroll.salary.set', entityType: 'employee_compensation', entityId: e.id, before: { amount: before }, after: input });
    });
    return salaryView(req, req.params.id, today);
  });

  // ---------------- Jadwal ----------------

  app.get<{ Querystring: { from?: string } }>('/hr/schedules', async (req): Promise<ScheduleBoard> => {
    requireBoard(req);
    const { outletId, today } = await ctx(req);
    let from = req.query.from && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : today;
    from = addDaysTo(from, -weekdayIndex(from)); // mulai Senin
    const to = addDaysTo(from, 6);
    const emps = await db.select().from(employees).where(and(eq(employees.outletId, outletId), eq(employees.status, 'ACTIVE'))).orderBy(asc(employees.fullName));
    const sched = await loadSchedules(db, emps.map((e) => e.id), from, to);
    const later = emps.length
      ? await db.select().from(scheduleVersions).where(and(inArray(scheduleVersions.employeeId, emps.map((e) => e.id)), gte(scheduleVersions.effectiveFrom, addDaysTo(from, 1)))).orderBy(asc(scheduleVersions.effectiveFrom))
      : [];
    const dates = Array.from({ length: 7 }, (_, i) => addDaysTo(from, i));
    return {
      from,
      to,
      dates,
      canManage: canManageSchedule(req),
      rows: emps.map((e) => {
        const s = sched.get(e.id);
        const version = [...(s?.versions ?? [])].filter((v) => v.effectiveFrom <= from).pop() ?? null;
        const next = later.find((v) => v.employeeId === e.id) ?? null;
        return {
          employeeId: e.id,
          fullName: e.fullName,
          position: e.position,
          week: dates.map((d) => plannedFor(s, d)),
          version,
          nextVersion: next ? { effectiveFrom: next.effectiveFrom, days: next.days as ScheduleDay[] } : null,
        };
      }),
    };
  });

  app.put<IdParams>('/hr/schedules/:id', async (req) => {
    if (!canManageSchedule(req)) throw forbidden('Anda tidak punya izin mengatur jadwal.');
    const input = parse(scheduleVersionSchema, req.body);
    const { outletId, today } = await ctx(req);
    // Jadwal mingguan tidak berlaku mundur, supaya riwayat telat & kehadiran tidak berubah diam-diam.
    if (input.effectiveFrom < today) throw badRequest('VALIDATION_ERROR', 'Jadwal mingguan berlaku mulai hari ini atau nanti.', { effectiveFrom: 'Paling cepat hari ini.' });
    await db.transaction(async (tx) => {
      const e = await getEmployee(tx, outletId, req.params.id);
      const [before] = await tx.select().from(scheduleVersions).where(and(eq(scheduleVersions.employeeId, e.id), eq(scheduleVersions.effectiveFrom, input.effectiveFrom)));
      await tx
        .insert(scheduleVersions)
        .values({ id: newId(), outletId, employeeId: e.id, effectiveFrom: input.effectiveFrom, days: input.days, updatedBy: req.auth!.userId })
        .onConflictDoUpdate({ target: [scheduleVersions.employeeId, scheduleVersions.effectiveFrom], set: { days: input.days, updatedBy: req.auth!.userId, updatedAt: new Date() } });
      await writeAudit(tx, req, { action: 'schedule.week.set', entityType: 'employee', entityId: e.id, before: before ? { effectiveFrom: before.effectiveFrom, days: before.days } : undefined, after: input });
    });
    return { ok: true };
  });

  app.put<IdParams>('/hr/schedules/:id/override', async (req) => {
    if (!canManageSchedule(req)) throw forbidden('Anda tidak punya izin mengatur jadwal.');
    const input = parse(scheduleOverrideSchema, req.body);
    const { outletId, today } = await ctx(req);
    if (input.date < attentionRange(today).from) throw badRequest('VALIDATION_ERROR', 'Jadwal khusus hanya untuk bulan lalu, bulan ini, atau nanti.', { date: 'Tanggal terlalu lama.' });
    if (input.date < today) forbidSelf(req, req.params.id, 'mengubah jadwal yang sudah lewat');
    await db.transaction(async (tx) => {
      const e = await lockEmployee(tx, outletId, req.params.id);
      if (input.date < today) await assertPeriodOpen(tx, e.id, periodOf(input.date));
      const [before] = await tx.select().from(scheduleOverrides).where(and(eq(scheduleOverrides.employeeId, e.id), eq(scheduleOverrides.date, input.date)));
      const vals = { work: input.work, startTime: input.start, endTime: input.end, note: input.note, updatedBy: req.auth!.userId, updatedAt: new Date() };
      await tx
        .insert(scheduleOverrides)
        .values({ id: newId(), outletId, employeeId: e.id, date: input.date, ...vals })
        .onConflictDoUpdate({ target: [scheduleOverrides.employeeId, scheduleOverrides.date], set: vals });
      await writeAudit(tx, req, { action: 'schedule.day.set', entityType: 'employee', entityId: e.id, before: before ?? undefined, after: input });
    });
    return { ok: true };
  });

  app.delete<{ Params: { id: string; date: string } }>('/hr/schedules/:id/override/:date', async (req) => {
    if (!canManageSchedule(req)) throw forbidden('Anda tidak punya izin mengatur jadwal.');
    const { outletId, today } = await ctx(req);
    const date = req.params.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw badRequest('VALIDATION_ERROR', 'Tanggal tidak valid.');
    if (date < today) forbidSelf(req, req.params.id, 'mengubah jadwal yang sudah lewat');
    await db.transaction(async (tx) => {
      const e = await lockEmployee(tx, outletId, req.params.id);
      if (date < today) await assertPeriodOpen(tx, e.id, periodOf(date));
      const [before] = await tx.select().from(scheduleOverrides).where(and(eq(scheduleOverrides.employeeId, e.id), eq(scheduleOverrides.date, date)));
      if (!before) throw notFound('Jadwal khusus tidak ditemukan.');
      await tx.delete(scheduleOverrides).where(eq(scheduleOverrides.id, before.id));
      await writeAudit(tx, req, { action: 'schedule.day.cleared', entityType: 'employee', entityId: e.id, before });
    });
    return { ok: true };
  });

  // ---------------- Papan absensi ----------------

  app.get<{ Querystring: { date?: string } }>('/hr/attendance', async (req): Promise<AttendanceBoard> => {
    requireBoard(req);
    const { outletId, tz, now, today, s } = await ctx(req);
    const date = req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) && req.query.date <= today ? req.query.date : today;
    const { emps, openPast, unclassified } = await attention(db, outletId, s, tz, now, today);
    // Karyawan nonaktif yang punya absensi di tanggal itu tetap ditampilkan.
    const dayAtts = await db.select().from(attendances).where(and(eq(attendances.outletId, outletId), eq(attendances.workDate, date)));
    const extraIds = dayAtts.map((a) => a.employeeId).filter((id) => !emps.some((e) => e.id === id));
    const extra = extraIds.length ? await db.select().from(employees).where(inArray(employees.id, extraIds)) : [];
    const all = [...emps, ...extra];
    const grid = await dayGrid(db, all, date, date, s, tz, now);
    const cells = all.map((e) => ({ e, c: grid.get(e.id)![0]! }));
    const attRows = await attendanceRows(db, cells.flatMap(({ c }) => (c.attendance ? [c.attendance] : [])), s, tz, now);
    const absNames = await namesFor(db, cells.flatMap(({ c }) => (c.absence ? [c.absence] : [])), ABS_USER_KEYS);
    return {
      date,
      today,
      canVerify: hasScope(req, 'attendance.verify'),
      canRecordAbsence: hasScope(req, 'absence.record'),
      rows: cells.map(({ e, c }) => ({
        employeeId: e.id,
        fullName: e.fullName,
        position: e.position,
        planned: c.planned,
        attendance: attRows.find((r) => r.id === c.attendance?.id) ?? null,
        absence: c.absence ? toAbsenceRow(c.absence, e.fullName, absNames) : null,
        state: c.state,
      })),
      openCheckouts: await attendanceRows(db, openPast, s, tz, now),
      unclassified,
    };
  });

  /** Riwayat absensi & keterangan satu karyawan dalam satu bulan (penanggung jawab). */
  app.get<{ Params: { id: string }; Querystring: { period?: string } }>('/hr/attendance/employee/:id', async (req): Promise<{ attendances: AttendanceRow[]; absences: AbsenceRow[] }> => {
    requireBoard(req);
    const { outletId, tz, now, today, s } = await ctx(req);
    const e = await getEmployee(db, outletId, req.params.id);
    const period = req.query.period && /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.period) ? req.query.period : periodOf(today);
    const { from, to } = periodRange(period);
    const atts = await db.select().from(attendances).where(and(eq(attendances.employeeId, e.id), gte(attendances.workDate, from), lte(attendances.workDate, to))).orderBy(desc(attendances.workDate));
    const abs = await db.select().from(absences).where(and(eq(absences.employeeId, e.id), gte(absences.date, from), lte(absences.date, to))).orderBy(desc(absences.date));
    const names = await namesFor(db, abs, ABS_USER_KEYS);
    return { attendances: await attendanceRows(db, atts, s, tz, now), absences: abs.map((a) => toAbsenceRow(a, e.fullName, names)) };
  });

  // ---------------- Absen sendiri ----------------

  app.post('/hr/attendance/check-in', async (req): Promise<MyHr> => {
    const a = req.auth!;
    const input = parse(checkInSchema, req.body);
    const { outletId, tz, now, today, s } = await ctx(req);
    if (!a.employeeId) throw conflict('NO_EMPLOYEE', 'Akun ini tidak terhubung ke data karyawan, jadi tidak bisa absen.');
    const place = resolvePlace(req, s, input);
    await db.transaction(async (tx) => {
      const e = await lockEmployee(tx, outletId, a.employeeId!);
      if (e.status !== 'ACTIVE') throw conflict('EMPLOYEE_INACTIVE', 'Data karyawan Anda nonaktif. Hubungi Owner.');
      const [dup] = await tx.select().from(attendances).where(and(eq(attendances.employeeId, e.id), eq(attendances.workDate, today)));
      if (dup) throw conflict('ALREADY_CHECKED_IN', `Anda sudah absen masuk hari ini pukul ${hhmm(dup.checkInAt, tz)}.`);
      const [ab] = await tx.select().from(absences).where(and(eq(absences.employeeId, e.id), eq(absences.date, today), eq(absences.status, 'ACTIVE')));
      if (ab) throw conflict('ABSENCE_RECORDED', `Hari ini Anda tercatat ${absenceLabel(ab)}. Minta penanggung jawab membatalkannya dulu bila Anda masuk kerja.`);
      const planned = plannedFor((await loadSchedules(tx, [e.id], today, today)).get(e.id), today);
      const win = plannedWindow(planned, tz);
      const id = newId();
      await tx.insert(attendances).values({
        id,
        outletId,
        employeeId: e.id,
        workDate: today,
        plannedStart: win ? planned.start : null,
        plannedEnd: win ? planned.end : null,
        plannedStartAt: win?.startAt ?? null,
        plannedEndAt: win?.endAt ?? null,
        checkInAt: now,
        checkInMethod: place.method,
        checkInLat: place.lat,
        checkInLng: place.lng,
        checkInAccuracy: place.accuracy,
        checkInDistance: place.distance,
        checkInDeviceId: place.deviceId,
        checkInBy: a.userId,
        lateMinutes: lateMinutes(now, win?.startAt ?? null),
      });
      await writeAudit(tx, req, { action: 'attendance.check_in', entityType: 'attendance', entityId: id, after: { workDate: today, method: place.method, distance: place.distance } });
    });
    return myHr(req);
  });

  app.post('/hr/attendance/check-out', async (req): Promise<MyHr> => {
    const a = req.auth!;
    const input = parse(checkInSchema, req.body);
    const { outletId, tz, now, s } = await ctx(req);
    if (!a.employeeId) throw conflict('NO_EMPLOYEE', 'Akun ini tidak terhubung ke data karyawan, jadi tidak bisa absen.');
    const place = resolvePlace(req, s, input);
    await db.transaction(async (tx) => {
      const e = await lockEmployee(tx, outletId, a.employeeId!);
      const [open] = await tx
        .select()
        .from(attendances)
        .where(and(eq(attendances.employeeId, e.id), isNull(attendances.checkOutAt)))
        .orderBy(desc(attendances.workDate))
        .limit(1);
      if (!open) throw conflict('NOT_CHECKED_IN', 'Belum ada absen masuk yang bisa ditutup.');
      if (now.getTime() > attendanceDeadline(open, s, tz).getTime()) {
        throw conflict('CHECKOUT_TOO_LATE', 'Batas absen pulang sudah lewat. Minta Owner atau penanggung jawab mengisi jam pulang Anda.');
      }
      await tx
        .update(attendances)
        .set({ checkOutAt: now, checkOutMethod: place.method, checkOutLat: place.lat, checkOutLng: place.lng, checkOutAccuracy: place.accuracy, checkOutDistance: place.distance, checkOutDeviceId: place.deviceId, checkOutBy: a.userId })
        .where(eq(attendances.id, open.id));
      await writeAudit(tx, req, { action: 'attendance.check_out', entityType: 'attendance', entityId: open.id, after: { method: place.method, distance: place.distance } });
    });
    return myHr(req);
  });

  // ---------------- Owner / penanggung jawab ----------------

  const requireVerify = (req: FastifyRequest) => {
    if (!hasScope(req, 'attendance.verify')) throw forbidden('Anda tidak punya wewenang membereskan absensi.');
  };

  app.post<IdParams>('/hr/attendance/:id/checkout', async (req): Promise<AttendanceRow> => {
    requireVerify(req);
    const input = parse(attendanceCheckoutFixSchema, req.body);
    const { outletId, tz, now, s } = await ctx(req);
    const at = zonedTimeToUtc(input.date, input.time, tz);
    await db.transaction(async (tx) => {
      const a0 = await attendanceById(tx, outletId, req.params.id);
      forbidSelf(req, a0.employeeId, 'mengisi jam pulang');
      await lockEmployee(tx, outletId, a0.employeeId);
      const [a] = await tx.select().from(attendances).where(eq(attendances.id, a0.id)).for('update');
      if (a!.checkOutAt) throw conflict('ALREADY_CHECKED_OUT', 'Jam pulang sudah tercatat.');
      if (at.getTime() < a!.checkInAt.getTime()) throw badRequest('VALIDATION_ERROR', 'Jam pulang tidak boleh sebelum jam masuk.', { time: `Jam masuk ${hhmm(a!.checkInAt, tz)}.` });
      if (at.getTime() > now.getTime()) throw badRequest('VALIDATION_ERROR', 'Jam pulang tidak boleh di masa depan.', { time: 'Tidak boleh di masa depan.' });
      await tx.update(attendances).set({ checkOutAt: at, checkOutMethod: 'OWNER', checkOutBy: req.auth!.userId, checkOutNote: input.note }).where(eq(attendances.id, a!.id));
      await writeAudit(tx, req, { action: 'attendance.checkout_filled', entityType: 'attendance', entityId: a!.id, after: { checkOutAt: at, note: input.note }, reason: input.note });
    });
    return (await attendanceRows(db, [await attendanceById(db, outletId, req.params.id)], s, tz, now))[0]!;
  });

  app.post('/hr/attendance/manual', async (req, reply): Promise<AttendanceRow> => {
    requireVerify(req);
    const input = parse(attendanceManualSchema, req.body);
    const { outletId, tz, now, today, s } = await ctx(req);
    forbidSelf(req, input.employeeId, 'mencatat absensi');
    const [dup] = await db.select().from(attendances).where(and(eq(attendances.outletId, outletId), eq(attendances.clientId, input.clientId)));
    if (dup) return (await attendanceRows(db, [dup], s, tz, now))[0]!;
    if (input.date > today) throw badRequest('VALIDATION_ERROR', 'Tanggal tidak boleh di masa depan.', { date: 'Tidak boleh di masa depan.' });
    const inAt = zonedTimeToUtc(input.date, input.checkInTime, tz);
    if (inAt.getTime() > now.getTime()) throw badRequest('VALIDATION_ERROR', 'Jam masuk tidak boleh di masa depan.', { checkInTime: 'Tidak boleh di masa depan.' });
    let outAt: Date | null = null;
    if (input.checkOutTime) {
      outAt = zonedTimeToUtc(input.checkOutDate ?? input.date, input.checkOutTime, tz);
      if (outAt.getTime() < inAt.getTime()) throw badRequest('VALIDATION_ERROR', 'Jam pulang tidak boleh sebelum jam masuk.', { checkOutTime: 'Sebelum jam masuk.' });
      if (outAt.getTime() > now.getTime()) throw badRequest('VALIDATION_ERROR', 'Jam pulang tidak boleh di masa depan.', { checkOutTime: 'Tidak boleh di masa depan.' });
    }
    const id = newId();
    await db.transaction(async (tx) => {
      const e = await lockEmployee(tx, outletId, input.employeeId);
      await assertPeriodOpen(tx, e.id, periodOf(input.date));
      const [exists] = await tx.select().from(attendances).where(and(eq(attendances.employeeId, e.id), eq(attendances.workDate, input.date)));
      if (exists) throw conflict('ALREADY_CHECKED_IN', 'Karyawan ini sudah punya absensi di tanggal tersebut.');
      const [ab] = await tx.select().from(absences).where(and(eq(absences.employeeId, e.id), eq(absences.date, input.date), eq(absences.status, 'ACTIVE')));
      if (ab) throw conflict('ABSENCE_RECORDED', `Tanggal ini tercatat ${absenceLabel(ab)}. Batalkan keterangannya dulu.`);
      const planned = plannedFor((await loadSchedules(tx, [e.id], input.date, input.date)).get(e.id), input.date);
      const win = plannedWindow(planned, tz);
      await tx.insert(attendances).values({
        id,
        outletId,
        employeeId: e.id,
        workDate: input.date,
        plannedStart: win ? planned.start : null,
        plannedEnd: win ? planned.end : null,
        plannedStartAt: win?.startAt ?? null,
        plannedEndAt: win?.endAt ?? null,
        checkInAt: inAt,
        checkInMethod: 'OWNER',
        checkInBy: req.auth!.userId,
        checkOutAt: outAt,
        checkOutMethod: outAt ? 'OWNER' : null,
        checkOutBy: outAt ? req.auth!.userId : null,
        note: input.note,
        lateMinutes: lateMinutes(inAt, win?.startAt ?? null),
        clientId: input.clientId,
      });
      await writeAudit(tx, req, { action: 'attendance.manual', entityType: 'attendance', entityId: id, after: { employeeId: e.id, date: input.date, checkIn: input.checkInTime, checkOut: input.checkOutTime }, reason: input.note });
    });
    reply.status(201);
    return (await attendanceRows(db, [await attendanceById(db, outletId, id)], s, tz, now))[0]!;
  });

  app.post<IdParams>('/hr/attendance/:id/excuse-late', async (req): Promise<AttendanceRow> => {
    requireVerify(req);
    const input = parse(lateExcuseSchema, req.body);
    const { outletId, tz, now, s } = await ctx(req);
    await db.transaction(async (tx) => {
      const a0 = await attendanceById(tx, outletId, req.params.id);
      forbidSelf(req, a0.employeeId, 'memaafkan telat');
      await lockEmployee(tx, outletId, a0.employeeId);
      await assertPeriodOpen(tx, a0.employeeId, periodOf(a0.workDate));
      const [a] = await tx.select().from(attendances).where(eq(attendances.id, a0.id)).for('update');
      if (a!.lateMinutes <= 0) throw conflict('NOT_LATE', 'Absensi ini tidak telat.');
      if (a!.lateExcusedAt) throw conflict('ALREADY_EXCUSED', 'Telat ini sudah diberi keterangan.');
      await tx.update(attendances).set({ lateExcusedAt: new Date(), lateExcusedBy: req.auth!.userId, lateExcuseNote: input.note }).where(eq(attendances.id, a!.id));
      await writeAudit(tx, req, { action: 'attendance.late_excused', entityType: 'attendance', entityId: a!.id, after: { lateMinutes: a!.lateMinutes }, reason: input.note });
    });
    return (await attendanceRows(db, [await attendanceById(db, outletId, req.params.id)], s, tz, now))[0]!;
  });

  // ---------------- Izin / sakit / cuti / alpa ----------------

  const requireAbsence = (req: FastifyRequest) => {
    if (!hasScope(req, 'absence.record')) throw forbidden('Anda tidak punya wewenang mencatat izin/sakit/cuti/alpa.');
  };

  const absenceById = async (id: string): Promise<AbsenceRow> => {
    const [r] = await db.select().from(absences).where(eq(absences.id, id));
    if (!r) throw notFound('Keterangan tidak ditemukan.');
    const e = await getEmployee(db, r.outletId, r.employeeId);
    return toAbsenceRow(r, e.fullName, await namesFor(db, [r], ABS_USER_KEYS));
  };

  app.post('/hr/absences', async (req, reply): Promise<AbsenceRow> => {
    requireAbsence(req);
    const input = parse(absenceSchema, req.body);
    const { outletId, today } = await ctx(req);
    forbidSelf(req, input.employeeId, 'mencatat keterangan tidak masuk');
    const [dup] = await db.select({ id: absences.id }).from(absences).where(and(eq(absences.outletId, outletId), eq(absences.clientId, input.clientId)));
    if (dup) return absenceById(dup.id);
    if (input.date > addDaysTo(today, 60)) throw badRequest('VALIDATION_ERROR', 'Paling jauh 60 hari ke depan.', { date: 'Terlalu jauh.' });
    if (input.date < attentionRange(today).from) throw badRequest('VALIDATION_ERROR', 'Hanya untuk bulan lalu, bulan ini, atau nanti.', { date: 'Tanggal terlalu lama.' });
    const id = newId();
    await db.transaction(async (tx) => {
      const e = await lockEmployee(tx, outletId, input.employeeId);
      await assertPeriodOpen(tx, e.id, periodOf(input.date));
      const [att] = await tx.select({ id: attendances.id }).from(attendances).where(and(eq(attendances.employeeId, e.id), eq(attendances.workDate, input.date)));
      if (att) throw conflict('HAS_ATTENDANCE', 'Karyawan ini sudah absen masuk di tanggal tersebut.');
      const [ab] = await tx.select().from(absences).where(and(eq(absences.employeeId, e.id), eq(absences.date, input.date), eq(absences.status, 'ACTIVE')));
      if (ab) throw conflict('ABSENCE_EXISTS', `Tanggal ini sudah tercatat ${absenceLabel(ab)}. Batalkan dulu bila salah.`);
      await tx.insert(absences).values({ id, outletId, employeeId: e.id, clientId: input.clientId, date: input.date, kind: input.kind, paid: input.paid, note: input.note, recordedBy: req.auth!.userId });
      await writeAudit(tx, req, { action: 'absence.recorded', entityType: 'absence', entityId: id, after: { employeeId: e.id, date: input.date, kind: input.kind, paid: input.paid, note: input.note } });
    });
    reply.status(201);
    return absenceById(id);
  });

  app.post<IdParams>('/hr/absences/:id/void', async (req): Promise<AbsenceRow> => {
    requireAbsence(req);
    const { reason } = parse(voidSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const [r0] = await tx.select().from(absences).where(and(eq(absences.id, req.params.id), eq(absences.outletId, outletId)));
      if (!r0) throw notFound('Keterangan tidak ditemukan.');
      forbidSelf(req, r0.employeeId, 'membatalkan keterangan tidak masuk');
      await lockEmployee(tx, outletId, r0.employeeId);
      await assertPeriodOpen(tx, r0.employeeId, periodOf(r0.date));
      const [r] = await tx.select().from(absences).where(eq(absences.id, r0.id)).for('update');
      if (r!.status !== 'ACTIVE') throw conflict('ALREADY_VOID', 'Keterangan ini sudah dibatalkan.');
      await tx.update(absences).set({ status: 'VOID', voidedBy: req.auth!.userId, voidedAt: new Date(), voidReason: reason }).where(eq(absences.id, r!.id));
      await writeAudit(tx, req, { action: 'absence.voided', entityType: 'absence', entityId: r!.id, before: { date: r!.date, kind: r!.kind, paid: r!.paid }, reason });
    });
    return absenceById(req.params.id);
  });

  // ---------------- Akun Saya ----------------

  async function myHr(req: FastifyRequest): Promise<MyHr> {
    const a = req.auth!;
    const { outletId, tz, now, today, s } = await ctx(req);
    const shared = onSharedDevice(req);
    const period = periodOf(today);
    const emptyPlan = { date: today, work: false, start: null, end: null, source: 'NONE' as const, note: null };
    let e: EmployeeRecord | null = null;
    if (a.employeeId) {
      const [row] = await db.select().from(employees).where(eq(employees.id, a.employeeId));
      e = row ?? null;
    }
    if (!e) {
      return {
        employee: null,
        sharedDevice: shared,
        checkIn: checkInState(req, s),
        today: { date: today, planned: emptyPlan, attendance: null, absence: null },
        openPrevious: null,
        week: [],
        month: { period, label: periodLabel(period), attendances: [], absences: [], lateDays: 0, lateMinutes: 0 },
        private: null,
      };
    }
    const sched = await loadSchedules(db, [e.id], today, addDaysTo(today, 6));
    const week = Array.from({ length: 7 }, (_, i) => plannedFor(sched.get(e!.id), addDaysTo(today, i)));
    const { from, to } = periodRange(period);
    const atts = await db.select().from(attendances).where(and(eq(attendances.employeeId, e.id), gte(attendances.workDate, from), lte(attendances.workDate, to))).orderBy(desc(attendances.workDate));
    const attRows = await attendanceRows(db, atts, s, tz, now);
    const [prevOpen] = await db
      .select()
      .from(attendances)
      .where(and(eq(attendances.employeeId, e.id), isNull(attendances.checkOutAt), lte(attendances.workDate, addDaysTo(today, -1))))
      .orderBy(desc(attendances.workDate))
      .limit(1);
    const abs = await db.select().from(absences).where(and(eq(absences.employeeId, e.id), eq(absences.status, 'ACTIVE'), gte(absences.date, from), lte(absences.date, to))).orderBy(desc(absences.date));
    const absNames = await namesFor(db, abs, ABS_USER_KEYS);
    const absRows = abs.map((r) => toAbsenceRow(r, e!.fullName, absNames));
    const counted = atts.filter((x) => x.lateMinutes > 0 && !x.lateExcusedAt);

    let priv: MyHrPrivate | null = null;
    if (!shared) {
      const slips = await db
        .select()
        .from(payslips)
        .where(and(eq(payslips.employeeId, e.id), inArray(payslips.status, ['APPROVED', 'PAID'])))
        .orderBy(desc(payslips.period));
      const adv = await db.select().from(cashAdvances).where(eq(cashAdvances.employeeId, e.id)).orderBy(desc(cashAdvances.givenAt)).limit(50);
      const advNames = await namesFor(db, adv, ['givenBy']);
      const bal = (await kasbonBalances(db, outletId, [e.id])).get(e.id);
      priv = {
        salary: await salaryOn(db, e.id, today),
        payslips: slips.map((p) => ({ id: p.id, period: p.period, label: periodLabel(p.period), status: p.status, net: p.netPay ?? 0, paidOn: p.paidOn, paidMethod: p.paidMethod })),
        kasbon: {
          balance: bal?.balance ?? 0,
          rows: adv.map((r) => toKasbonRow(r, e!.fullName, advNames, false)),
          deductions: slips.filter((p) => (p.kasbonAmount ?? 0) > 0).map((p) => ({ payslipId: p.id, employeeId: e!.id, period: p.period, amount: p.kasbonAmount!, approvedAt: p.approvedAt!.toISOString() })),
        },
      };
    }
    return {
      employee: { id: e.id, fullName: e.fullName, position: e.position },
      sharedDevice: shared,
      checkIn: checkInState(req, s),
      today: {
        date: today,
        planned: week[0]!,
        attendance: attRows.find((r) => r.workDate === today) ?? null,
        absence: absRows.find((r) => r.date === today) ?? null,
      },
      openPrevious: prevOpen ? ((await attendanceRows(db, [prevOpen], s, tz, now))[0] ?? null) : null,
      week,
      month: {
        period,
        label: periodLabel(period),
        attendances: attRows,
        absences: absRows,
        lateDays: counted.length,
        lateMinutes: counted.reduce((n, x) => n + x.lateMinutes, 0),
      },
      private: priv,
    };
  }

  app.get('/me/hr', async (req): Promise<MyHr> => myHr(req));

  // ---------------- Beranda ----------------

  app.get('/hr/summary', async (req): Promise<HrHomeSummary> => {
    const a = req.auth!;
    const { outletId, tz, now, today, s } = await ctx(req);
    let openCheckouts = 0;
    let unclassified = 0;
    if (canSeeAttendanceBoard(req)) {
      const att = await attention(db, outletId, s, tz, now, today);
      openCheckouts = att.openPast.length;
      unclassified = att.unclassified.length;
    }
    if (!a.isOwner) return { openCheckouts, unclassified, approvedUnpaid: null, payday: null, paydayNotSet: false };
    const unpaid = await db.select({ id: payslips.id }).from(payslips).where(and(eq(payslips.outletId, outletId), eq(payslips.status, 'APPROVED')));
    let payday: HrHomeSummary['payday'] = null;
    if (s.paydayDayOfMonth !== null) {
      const date = nextPayday(today, s.paydayDayOfMonth);
      const daysLeft = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
      payday = { date, daysLeft, remind: daysLeft <= s.paydayReminderDays };
    }
    return { openCheckouts, unclassified, approvedUnpaid: unpaid.length, payday, paydayNotSet: s.paydayDayOfMonth === null };
  });
};
