/**
 * Lembur, bonus, kasbon, dan payroll (Fase 6, Blueprint §10.3–§10.5, §16).
 *
 * - Lembur & bonus dicatat Owner (nominal diketik manual, G23).
 * - Kasbon = piutang karyawan; hanya berkurang lewat potongan slip yang disetujui.
 * - Payroll per bulan: Draft (dihitung langsung) → Disetujui (angka dibekukan, jurnal dibuat) → Dibayar (penuh).
 * - Semua data di sini privat (§2.5): Owner, wewenang payroll.view_all, karyawan pemilik slip. Tidak di tablet bersama.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import {
  bonusSchema,
  kasbonSchema,
  kasbonWarning,
  localParts,
  overtimeSchema,
  paydayIn,
  payrollCreateSchema,
  payslipLines,
  payslipPaySchema,
  payslipUpdateSchema,
  periodLabel,
  periodOf,
  periodRange,
  shiftPeriod,
  totalsFromLines,
  voidSchema,
  type ApproveReadyResult,
  type BonusRow,
  type KasbonCreateResult,
  type KasbonRow,
  type KasbonView,
  type OvertimeRow,
  type PayItemsView,
  type PayrollRunList,
  type PayrollRunView,
  type PayslipAdjustment,
  type PayslipDetail,
  type PayslipLine,
  type PayslipSummary,
  type PayslipSummaryRow,
} from '@pos/shared';
import type { Deps } from '../app';
import type { DbOrTx, Tx } from '../db/client';
import { bonuses, cashAdvances, cashMovements, employees, outlets, overtimeEntries, payrollRuns, payslipLines as payslipLinesTable, payslips } from '../db/schema';
import { writeAudit } from '../lib/audit';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { localDateOf, openPeriod } from '../lib/finance';
import { newId } from '../lib/ids';
import { hasScope } from '../lib/inventory';
import { outletTimezone, userNames } from '../lib/pos';
import { parse } from '../lib/validate';
import {
  assertPeriodOpen,
  draftCalc,
  getEmployee,
  kasbonBalance,
  kasbonBalances,
  lockedPeriods,
  lockEmployee,
  nextDocNo,
  onSharedDevice,
  payslipContext,
  payslipWarnings,
  PRIVATE_ON_SHARED_DEVICE,
  readHrSettings,
  requirePayrollEdit,
  requirePayrollView,
  salaryOn,
  toAbsenceRow,
  toBonusRow,
  toKasbonRow,
  toOvertimeRow,
  type EmployeeRecord,
  type PayslipRecord,
} from '../lib/hr';
import { payslipPdf } from '../lib/payslip-pdf';
import { checkAttachablePhoto } from './files';

type IdParams = { Params: { id: string } };
type PeriodParams = { Params: { period: string } };
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function periodParam(p: string | undefined, fallback: string): string {
  if (p === undefined) return fallback;
  if (!PERIOD_RE.test(p)) throw badRequest('VALIDATION_ERROR', 'Bulan tidak valid.');
  return p;
}

/** Catat siapa (selain Owner) yang membuka data gaji orang lain. */
async function auditView(db: DbOrTx, req: FastifyRequest, what: string, entityId: string | null): Promise<void> {
  if (!req.auth!.isOwner) await writeAudit(db, req, { action: `payroll.${what}.viewed`, entityType: 'payroll', entityId });
}

export const payrollRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  const ctx = async (req: FastifyRequest) => {
    const outletId = req.auth!.outletId;
    const tz = await outletTimezone(db, outletId);
    const now = new Date();
    return { outletId, tz, now, today: localDateOf(now, tz), s: await readHrSettings(db, outletId) };
  };

  const empNames = async (ids: string[]) => {
    const u = [...new Set(ids)];
    if (u.length === 0) return new Map<string, string>();
    const rows = await db.select({ id: employees.id, n: employees.fullName }).from(employees).where(inArray(employees.id, u));
    return new Map(rows.map((r) => [r.id, r.n]));
  };

  // ---------------- Lembur & bonus ----------------

  app.get<{ Querystring: { period?: string } }>('/hr/pay-items', async (req): Promise<PayItemsView> => {
    requirePayrollView(req);
    const { outletId, today, s } = await ctx(req);
    const period = periodParam(req.query.period, periodOf(today));
    const { from, to } = periodRange(period);
    const ot = await db
      .select()
      .from(overtimeEntries)
      .where(and(eq(overtimeEntries.outletId, outletId), gte(overtimeEntries.workDate, from), lte(overtimeEntries.workDate, to)))
      .orderBy(desc(overtimeEntries.workDate), desc(overtimeEntries.recordedAt));
    const bs = await db.select().from(bonuses).where(and(eq(bonuses.outletId, outletId), eq(bonuses.period, period))).orderBy(desc(bonuses.recordedAt));
    const en = await empNames([...ot.map((o) => o.employeeId), ...bs.map((b) => b.employeeId)]);
    const names = await userNames(db, [...ot, ...bs].flatMap((r) => [r.recordedBy, r.voidedBy]));
    const locked = await lockedPeriods(db, [...ot.map((o) => o.employeeId), ...bs.map((b) => b.employeeId)]);
    await auditView(db, req, 'pay_items', null);
    return {
      period,
      overtime: ot.map((o) => toOvertimeRow(o, en.get(o.employeeId) ?? '', names, locked.has(`${o.employeeId}:${period}`))),
      bonuses: bs.map((b) => toBonusRow(b, en.get(b.employeeId) ?? '', names, locked.has(`${b.employeeId}:${period}`))),
      overtimeRatePerHour: s.overtimeRatePerHour,
      canEdit: req.auth!.isOwner,
    };
  });

  const overtimeRow = async (id: string): Promise<OvertimeRow> => {
    const [o] = await db.select().from(overtimeEntries).where(eq(overtimeEntries.id, id));
    const e = await getEmployee(db, o!.outletId, o!.employeeId);
    return toOvertimeRow(o!, e.fullName, await userNames(db, [o!.recordedBy]), false);
  };
  const bonusRow = async (id: string): Promise<BonusRow> => {
    const [b] = await db.select().from(bonuses).where(eq(bonuses.id, id));
    const e = await getEmployee(db, b!.outletId, b!.employeeId);
    return toBonusRow(b!, e.fullName, await userNames(db, [b!.recordedBy]), false);
  };

  app.post('/hr/overtime', async (req, reply): Promise<OvertimeRow> => {
    requirePayrollEdit(req);
    const input = parse(overtimeSchema, req.body);
    const { outletId, today } = await ctx(req);
    const [dup] = await db.select({ id: overtimeEntries.id }).from(overtimeEntries).where(and(eq(overtimeEntries.outletId, outletId), eq(overtimeEntries.clientId, input.clientId)));
    if (dup) return overtimeRow(dup.id);
    if (input.date > today) throw badRequest('VALIDATION_ERROR', 'Tanggal lembur tidak boleh di masa depan.', { date: 'Tidak boleh di masa depan.' });
    const id = newId();
    await db.transaction(async (tx) => {
      const e = await lockEmployee(tx, outletId, input.employeeId);
      await assertPeriodOpen(tx, e.id, periodOf(input.date));
      await tx.insert(overtimeEntries).values({ id, outletId, employeeId: e.id, clientId: input.clientId, workDate: input.date, minutes: input.minutes, amount: input.amount, note: input.note, recordedBy: req.auth!.userId });
      await writeAudit(tx, req, { action: 'payroll.overtime.recorded', entityType: 'employee_compensation', entityId: id, after: { employeeId: e.id, date: input.date, minutes: input.minutes, amount: input.amount, note: input.note } });
    });
    reply.status(201);
    return overtimeRow(id);
  });

  app.post<IdParams>('/hr/overtime/:id/void', async (req): Promise<OvertimeRow> => {
    requirePayrollEdit(req);
    const { reason } = parse(voidSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const [o0] = await tx.select().from(overtimeEntries).where(and(eq(overtimeEntries.id, req.params.id), eq(overtimeEntries.outletId, outletId)));
      if (!o0) throw notFound('Catatan lembur tidak ditemukan.');
      await lockEmployee(tx, outletId, o0.employeeId);
      await assertPeriodOpen(tx, o0.employeeId, periodOf(o0.workDate));
      const [o] = await tx.select().from(overtimeEntries).where(eq(overtimeEntries.id, o0.id)).for('update');
      if (o!.status !== 'ACTIVE') throw conflict('ALREADY_VOID', 'Catatan lembur ini sudah dibatalkan.');
      await tx.update(overtimeEntries).set({ status: 'VOID', voidedBy: req.auth!.userId, voidedAt: new Date(), voidReason: reason }).where(eq(overtimeEntries.id, o!.id));
      await writeAudit(tx, req, { action: 'payroll.overtime.voided', entityType: 'employee_compensation', entityId: o!.id, before: { amount: o!.amount, minutes: o!.minutes }, reason });
    });
    return overtimeRow(req.params.id);
  });

  app.post('/hr/bonuses', async (req, reply): Promise<BonusRow> => {
    requirePayrollEdit(req);
    const input = parse(bonusSchema, req.body);
    const { outletId, today } = await ctx(req);
    const [dup] = await db.select({ id: bonuses.id }).from(bonuses).where(and(eq(bonuses.outletId, outletId), eq(bonuses.clientId, input.clientId)));
    if (dup) return bonusRow(dup.id);
    if (input.period > shiftPeriod(periodOf(today), 1)) throw badRequest('VALIDATION_ERROR', 'Bonus paling jauh untuk bulan depan.', { period: 'Terlalu jauh.' });
    const id = newId();
    await db.transaction(async (tx) => {
      const e = await lockEmployee(tx, outletId, input.employeeId);
      await assertPeriodOpen(tx, e.id, input.period);
      await tx.insert(bonuses).values({ id, outletId, employeeId: e.id, clientId: input.clientId, period: input.period, amount: input.amount, reason: input.reason, recordedBy: req.auth!.userId });
      await writeAudit(tx, req, { action: 'payroll.bonus.recorded', entityType: 'employee_compensation', entityId: id, after: { employeeId: e.id, period: input.period, amount: input.amount, reason: input.reason } });
    });
    reply.status(201);
    return bonusRow(id);
  });

  app.post<IdParams>('/hr/bonuses/:id/void', async (req): Promise<BonusRow> => {
    requirePayrollEdit(req);
    const { reason } = parse(voidSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const [b0] = await tx.select().from(bonuses).where(and(eq(bonuses.id, req.params.id), eq(bonuses.outletId, outletId)));
      if (!b0) throw notFound('Catatan bonus tidak ditemukan.');
      await lockEmployee(tx, outletId, b0.employeeId);
      await assertPeriodOpen(tx, b0.employeeId, b0.period);
      const [b] = await tx.select().from(bonuses).where(eq(bonuses.id, b0.id)).for('update');
      if (b!.status !== 'ACTIVE') throw conflict('ALREADY_VOID', 'Bonus ini sudah dibatalkan.');
      await tx.update(bonuses).set({ status: 'VOID', voidedBy: req.auth!.userId, voidedAt: new Date(), voidReason: reason }).where(eq(bonuses.id, b!.id));
      await writeAudit(tx, req, { action: 'payroll.bonus.voided', entityType: 'employee_compensation', entityId: b!.id, before: { amount: b!.amount, period: b!.period }, reason });
    });
    return bonusRow(req.params.id);
  });

  // ---------------- Kasbon ----------------

  const kasbonRowById = async (req: FastifyRequest, id: string): Promise<KasbonRow> => {
    const [r] = await db.select().from(cashAdvances).where(eq(cashAdvances.id, id));
    const e = await getEmployee(db, r!.outletId, r!.employeeId);
    return toKasbonRow(r!, e.fullName, await userNames(db, [r!.givenBy]), req.auth!.isOwner);
  };

  app.get('/hr/kasbon', async (req): Promise<KasbonView> => {
    requirePayrollView(req);
    const outletId = req.auth!.outletId;
    const rows = await db.select().from(cashAdvances).where(eq(cashAdvances.outletId, outletId)).orderBy(desc(cashAdvances.givenAt)).limit(300);
    const bal = await kasbonBalances(db, outletId);
    const ded = await db
      .select()
      .from(payslips)
      .where(and(eq(payslips.outletId, outletId), inArray(payslips.status, ['APPROVED', 'PAID']), sql`${payslips.kasbonAmount} > 0`))
      .orderBy(desc(payslips.approvedAt))
      .limit(300);
    const en = await empNames([...rows.map((r) => r.employeeId), ...bal.keys()]);
    const names = await userNames(db, rows.map((r) => r.givenBy));
    await auditView(db, req, 'kasbon', null);
    return {
      balances: [...bal.entries()]
        .map(([employeeId, b]) => ({ employeeId, fullName: en.get(employeeId) ?? '', ...b }))
        .filter((b) => b.given > 0 || b.deducted > 0)
        .sort((x, y) => y.balance - x.balance || x.fullName.localeCompare(y.fullName)),
      rows: rows.map((r) => toKasbonRow(r, en.get(r.employeeId) ?? '', names, req.auth!.isOwner)),
      deductions: ded.map((p) => ({ payslipId: p.id, employeeId: p.employeeId, period: p.period, amount: p.kasbonAmount!, approvedAt: p.approvedAt!.toISOString() })),
      canEdit: req.auth!.isOwner,
    };
  });

  app.post('/hr/kasbon', async (req, reply): Promise<KasbonCreateResult> => {
    requirePayrollEdit(req);
    const input = parse(kasbonSchema, req.body);
    const { outletId, tz, today } = await ctx(req);
    const [dup] = await db.select({ id: cashAdvances.id }).from(cashAdvances).where(and(eq(cashAdvances.outletId, outletId), eq(cashAdvances.clientId, input.clientId)));
    if (dup) return { row: await kasbonRowById(req, dup.id), warning: null };
    const id = newId();
    let warning: string | null = null;
    await db.transaction(async (tx) => {
      const e = await lockEmployee(tx, outletId, input.employeeId);
      if (e.status !== 'ACTIVE') throw conflict('EMPLOYEE_INACTIVE', 'Karyawan ini nonaktif.');
      const balanceBefore = await kasbonBalance(tx, outletId, e.id);
      warning = kasbonWarning(balanceBefore, input.amount, await salaryOn(tx, e.id, today));
      const no = await nextDocNo(tx, outletId, 'KB', tz);
      const now = new Date();
      await tx.insert(cashAdvances).values({ id, outletId, employeeId: e.id, no, clientId: input.clientId, amount: input.amount, method: input.method, note: input.note, givenBy: req.auth!.userId, givenAt: now });
      if (input.method === 'CASH_DRAWER') {
        const p = await openPeriod(tx, outletId, true);
        if (!p) throw conflict('CASH_NOT_STARTED', 'Buku kas laci belum dimulai, jadi kasbon tidak bisa diambil dari laci. Pilih transfer.');
        // Catatan di buku kas tanpa nama karyawan (kasbon privat, §2.5).
        await tx.insert(cashMovements).values({ id: newId(), outletId, periodId: p.id, kind: 'CASH_ADVANCE', amount: -input.amount, refType: 'cash_advance', refId: id, note: `Kasbon karyawan ${no}`, recordedBy: req.auth!.userId, at: now });
      }
      await writeAudit(tx, req, { action: 'kasbon.given', entityType: 'cash_advance', entityId: id, after: { employeeId: e.id, no, amount: input.amount, method: input.method, note: input.note, balanceBefore } });
    });
    reply.status(201);
    return { row: await kasbonRowById(req, id), warning };
  });

  app.post<IdParams>('/hr/kasbon/:id/void', async (req): Promise<KasbonRow> => {
    requirePayrollEdit(req);
    const { reason } = parse(voidSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const [r0] = await tx.select().from(cashAdvances).where(and(eq(cashAdvances.id, req.params.id), eq(cashAdvances.outletId, outletId)));
      if (!r0) throw notFound('Kasbon tidak ditemukan.');
      const e = await lockEmployee(tx, outletId, r0.employeeId);
      const [r] = await tx.select().from(cashAdvances).where(eq(cashAdvances.id, r0.id)).for('update');
      if (r!.status !== 'ACTIVE') throw conflict('ALREADY_VOID', 'Kasbon ini sudah dibatalkan.');
      if ((await kasbonBalance(tx, outletId, e.id)) - r!.amount < 0) {
        throw conflict('KASBON_DEDUCTED', 'Kasbon ini sudah dipotong di slip gaji, jadi tidak bisa dibatalkan.');
      }
      const now = new Date();
      if (r!.method === 'CASH_DRAWER') {
        const [mv] = await tx
          .select()
          .from(cashMovements)
          .where(and(eq(cashMovements.refType, 'cash_advance'), eq(cashMovements.refId, r!.id), eq(cashMovements.kind, 'CASH_ADVANCE')));
        const p = await openPeriod(tx, outletId, true);
        if (!mv || !p || p.id !== mv.periodId) {
          throw conflict('CASH_PERIOD_CLOSED', 'Kas laci saat kasbon ini diberikan sudah ditutup (closing). Kasbon tunai hanya bisa dibatalkan sebelum closing.');
        }
        await tx.insert(cashMovements).values({ id: newId(), outletId, periodId: p.id, kind: 'CASH_ADVANCE_VOID', amount: r!.amount, refType: 'cash_advance', refId: r!.id, note: `Batal kasbon ${r!.no} (uang kembali ke laci)`, recordedBy: req.auth!.userId, at: now });
      }
      await tx.update(cashAdvances).set({ status: 'VOID', voidedBy: req.auth!.userId, voidedAt: now, voidReason: reason }).where(eq(cashAdvances.id, r!.id));
      await writeAudit(tx, req, { action: 'kasbon.voided', entityType: 'cash_advance', entityId: r!.id, before: { no: r!.no, amount: r!.amount, method: r!.method }, reason });
    });
    return kasbonRowById(req, req.params.id);
  });

  // ---------------- Payroll ----------------

  const runList = async (req: FastifyRequest): Promise<PayrollRunList> => {
    const { outletId, today, s } = await ctx(req);
    const runs = await db.select().from(payrollRuns).where(eq(payrollRuns.outletId, outletId)).orderBy(desc(payrollRuns.period));
    const counts = await db
      .select({
        runId: payslips.runId,
        status: payslips.status,
        excluded: payslips.excluded,
        n: sql<string>`count(*)`,
        net: sql<string>`coalesce(sum(${payslips.netPay}), 0)`,
      })
      .from(payslips)
      .where(eq(payslips.outletId, outletId))
      .groupBy(payslips.runId, payslips.status, payslips.excluded);
    return {
      suggestedPeriod: periodOf(today),
      canEdit: req.auth!.isOwner,
      runs: runs.map((r) => {
        const c = counts.filter((x) => x.runId === r.id);
        const n = (f: (x: (typeof c)[number]) => boolean) => c.filter(f).reduce((t, x) => t + Number(x.n), 0);
        return {
          period: r.period,
          label: periodLabel(r.period),
          created: true,
          draft: n((x) => x.status === 'DRAFT' && !x.excluded),
          approved: n((x) => x.status === 'APPROVED'),
          paid: n((x) => x.status === 'PAID'),
          excluded: n((x) => x.excluded),
          totalNet: c.filter((x) => x.status !== 'DRAFT').reduce((t, x) => t + Number(x.net), 0),
          payday: s.paydayDayOfMonth !== null ? paydayIn(r.period, s.paydayDayOfMonth) : null,
        };
      }),
    };
  };

  app.get('/payroll/runs', async (req): Promise<PayrollRunList> => {
    requirePayrollView(req);
    return runList(req);
  });

  /** Karyawan yang masuk payroll bulan ini: aktif, atau nonaktif tetapi punya absensi/lembur/bonus di bulan itu. */
  async function payrollEmployees(tx: DbOrTx, outletId: string, period: string): Promise<EmployeeRecord[]> {
    const { from, to } = periodRange(period);
    const rows = await tx.execute<{ id: string }>(sql`
      select e.id from employees e where e.outlet_id = ${outletId} and (
        e.status = 'ACTIVE'
        or exists (select 1 from attendances a where a.employee_id = e.id and a.work_date between ${from} and ${to})
        or exists (select 1 from overtime_entries o where o.employee_id = e.id and o.status = 'ACTIVE' and o.work_date between ${from} and ${to})
        or exists (select 1 from bonuses b where b.employee_id = e.id and b.status = 'ACTIVE' and b.period = ${period}))`);
    const ids = [...rows].map((r) => r.id);
    if (ids.length === 0) return [];
    return tx.select().from(employees).where(inArray(employees.id, ids)).orderBy(asc(employees.fullName));
  }

  const runView = async (req: FastifyRequest, period: string): Promise<PayrollRunView> => {
    const { outletId, tz, now, today, s } = await ctx(req);
    const [run] = await db.select().from(payrollRuns).where(and(eq(payrollRuns.outletId, outletId), eq(payrollRuns.period, period)));
    if (!run) throw notFound('Payroll bulan ini belum dibuat.');
    const slips = await db.select().from(payslips).where(eq(payslips.runId, run.id));
    const emps = slips.length ? await db.select().from(employees).where(inArray(employees.id, slips.map((p) => p.employeeId))) : [];
    const byId = new Map(emps.map((e) => [e.id, e]));
    const rows: PayslipSummaryRow[] = [];
    for (const p of slips) {
      const e = byId.get(p.employeeId)!;
      if (p.status === 'DRAFT') {
        const c = await payslipContext(db, outletId, e, period, s, tz, now, today);
        const calc = draftCalc(c, p);
        rows.push({ id: p.id, employeeId: e.id, fullName: e.fullName, position: e.position, status: p.status, excluded: p.excluded, earnings: calc.earnings, salaryDeductions: calc.salaryDeductions, kasbon: calc.kasbon, net: calc.net, issues: p.excluded ? 0 : calc.issues.length, paidMethod: null, paidOn: null });
      } else {
        rows.push({ id: p.id, employeeId: e.id, fullName: e.fullName, position: e.position, status: p.status, excluded: false, earnings: p.earnings!, salaryDeductions: p.salaryDeductions!, kasbon: p.kasbonAmount!, net: p.netPay!, issues: 0, paidMethod: p.paidMethod, paidOn: p.paidOn });
      }
    }
    rows.sort((a, b) => a.fullName.localeCompare(b.fullName));
    const present = new Set(slips.map((p) => p.employeeId));
    const missing = (await payrollEmployees(db, outletId, period)).filter((e) => !present.has(e.id));
    const counted = rows.filter((r) => !r.excluded);
    return {
      period,
      label: periodLabel(period),
      periodEnded: periodRange(period).to < today,
      payday: s.paydayDayOfMonth !== null ? paydayIn(period, s.paydayDayOfMonth) : null,
      rows,
      totals: {
        net: counted.reduce((t, r) => t + r.net, 0),
        approvedUnpaid: counted.filter((r) => r.status === 'APPROVED').reduce((t, r) => t + r.net, 0),
        paid: counted.filter((r) => r.status === 'PAID').reduce((t, r) => t + r.net, 0),
      },
      missingEmployees: missing.map((e) => ({ id: e.id, fullName: e.fullName })),
      canEdit: req.auth!.isOwner,
    };
  };

  /** Buat payroll bulan ini, atau tambahkan karyawan yang belum punya slip. Aman diulang. */
  app.post('/payroll/runs', async (req, reply): Promise<PayrollRunView> => {
    requirePayrollEdit(req);
    const { period } = parse(payrollCreateSchema, req.body);
    const { outletId, today } = await ctx(req);
    if (period > periodOf(today)) throw badRequest('VALIDATION_ERROR', 'Payroll hanya untuk bulan ini atau bulan yang sudah lewat.', { period: 'Bulan belum berjalan.' });
    let created = false;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`payroll:${outletId}:${period}`}))`);
      let [run] = await tx.select().from(payrollRuns).where(and(eq(payrollRuns.outletId, outletId), eq(payrollRuns.period, period)));
      if (!run) {
        [run] = await tx.insert(payrollRuns).values({ id: newId(), outletId, period, createdBy: req.auth!.userId }).returning();
        created = true;
      }
      const have = new Set((await tx.select({ e: payslips.employeeId }).from(payslips).where(eq(payslips.runId, run!.id))).map((r) => r.e));
      const add = (await payrollEmployees(tx, outletId, period)).filter((e) => !have.has(e.id));
      if (add.length) {
        await tx.insert(payslips).values(add.map((e) => ({ id: newId(), outletId, runId: run!.id, employeeId: e.id, period, updatedBy: req.auth!.userId })));
      }
      await writeAudit(tx, req, { action: created ? 'payroll.run.created' : 'payroll.run.extended', entityType: 'payroll', entityId: run!.id, after: { period, added: add.length } });
    });
    reply.status(created ? 201 : 200);
    return runView(req, period);
  });

  app.get<PeriodParams>('/payroll/runs/:period', async (req): Promise<PayrollRunView> => {
    requirePayrollView(req);
    const period = periodParam(req.params.period, '');
    await auditView(db, req, 'run', period);
    return runView(req, period);
  });

  // ---------------- Slip ----------------

  const getPayslip = async (tx: DbOrTx, outletId: string, id: string, lock = false): Promise<PayslipRecord> => {
    const q = tx.select().from(payslips).where(and(eq(payslips.id, id), eq(payslips.outletId, outletId)));
    const [p] = lock ? await q.for('update') : await q;
    if (!p) throw notFound('Slip gaji tidak ditemukan.');
    return p;
  };

  /** Pemilik slip boleh melihat slipnya sendiri setelah disetujui; selain itu butuh wewenang payroll. */
  const requireSlipAccess = (req: FastifyRequest, p: PayslipRecord) => {
    if (onSharedDevice(req)) throw forbidden(PRIVATE_ON_SHARED_DEVICE);
    const own = req.auth!.employeeId === p.employeeId;
    if (own && p.status !== 'DRAFT') return;
    if (!hasScope(req, 'payroll.view_all')) throw forbidden(own ? 'Slip gaji bisa dilihat setelah disetujui Owner.' : 'Anda tidak punya wewenang melihat slip gaji karyawan lain.');
  };

  const slipDetail = async (req: FastifyRequest, id: string): Promise<PayslipDetail> => {
    const { outletId, tz, now, today, s } = await ctx(req);
    const p = await getPayslip(db, outletId, id);
    const e = await getEmployee(db, outletId, p.employeeId);
    const c = await payslipContext(db, outletId, e, p.period, s, tz, now, today);
    const names = await userNames(db, [p.approvedBy, p.paidBy, ...c.absences.map((a) => a.recordedBy), ...c.overtime.map((o) => o.recordedBy), ...c.bonuses.map((b) => b.recordedBy)]);
    const adjustments = (p.adjustments as PayslipAdjustment[]) ?? [];
    const isDraft = p.status === 'DRAFT';
    const owner = req.auth!.isOwner && !onSharedDevice(req);
    const calc = isDraft ? draftCalc(c, p) : null;
    let lines: PayslipLine[];
    if (calc) {
      lines = payslipLines(calc, adjustments, { overtimeMinutes: c.summary.overtimeMinutes, lateDays: c.summary.lateDays, unpaidAbsenceDays: c.summary.unpaidAbsenceDays });
    } else {
      const ls = await db.select().from(payslipLinesTable).where(eq(payslipLinesTable.payslipId, p.id)).orderBy(asc(payslipLinesTable.lineNo));
      lines = ls.map((l) => ({ kind: l.kind, label: l.label, amount: l.amount }));
    }
    const totals = calc
      ? { earnings: calc.earnings, salaryDeductions: calc.salaryDeductions, kasbon: calc.kasbon, net: calc.net }
      : { earnings: p.earnings!, salaryDeductions: p.salaryDeductions!, kasbon: p.kasbonAmount!, net: p.netPay! };
    const summary = (isDraft ? c.summary : (p.summary as PayslipSummary | null)) ?? c.summary;
    const lateRules = s.lateRules;
    return {
      id: p.id,
      period: p.period,
      periodLabel: periodLabel(p.period),
      employee: { id: e.id, fullName: e.fullName, position: e.position },
      status: p.status,
      excluded: p.excluded,
      calc,
      lines,
      totals,
      inputs: {
        baseOverride: p.baseOverride,
        lateOverride: p.lateOverride,
        absenceOverride: p.absenceOverride,
        kasbonDeduction: p.kasbonDeduction,
        adjustments,
        overrideNote: p.overrideNote,
      },
      baseSalary: c.baseSalary,
      kasbonBalance: c.kasbonBalance,
      summary,
      detail: {
        late: calc ? calc.lateDetail : c.inputs.lateDays.map((d) => ({ ...d, amount: d.excused ? 0 : (lateRules.find((r) => d.minutes >= r.fromMinutes && (r.toMinutes === null || d.minutes <= r.toMinutes))?.amount ?? null) })),
        absences: c.absences.map((a) => toAbsenceRow(a, e.fullName, names)),
        overtime: c.overtime.map((o) => toOvertimeRow(o, e.fullName, names, !isDraft)),
        bonuses: c.bonuses.map((b) => toBonusRow(b, e.fullName, names, !isDraft)),
        unclassified: c.unclassified,
      },
      issues: calc && !p.excluded ? calc.issues : [],
      warnings: isDraft ? payslipWarnings(c, today) : [],
      approvedByName: p.approvedBy ? (names.get(p.approvedBy) ?? null) : null,
      approvedAt: p.approvedAt?.toISOString() ?? null,
      paid:
        p.status === 'PAID'
          ? { amount: p.paidAmount!, method: p.paidMethod!, on: p.paidOn!, byName: names.get(p.paidBy!) ?? '', at: p.paidAt!.toISOString(), proofFileId: p.paidProofFileId, note: p.payNote }
          : null,
      canEdit: owner && isDraft,
      canApprove: owner && isDraft && !p.excluded && !!calc && calc.issues.length === 0,
      canPay: owner && p.status === 'APPROVED',
    };
  };

  app.get<IdParams>('/payroll/payslips/:id', async (req): Promise<PayslipDetail> => {
    const p = await getPayslip(db, req.auth!.outletId, req.params.id);
    requireSlipAccess(req, p);
    if (req.auth!.employeeId !== p.employeeId) await auditView(db, req, 'payslip', p.id);
    return slipDetail(req, p.id);
  });

  app.patch<IdParams>('/payroll/payslips/:id', async (req): Promise<PayslipDetail> => {
    requirePayrollEdit(req);
    const input = parse(payslipUpdateSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const p0 = await getPayslip(tx, outletId, req.params.id);
      await lockEmployee(tx, outletId, p0.employeeId);
      const p = await getPayslip(tx, outletId, p0.id, true);
      if (p.status !== 'DRAFT') throw conflict('PAYSLIP_LOCKED', 'Slip yang sudah disetujui tidak bisa diubah. Koreksi lewat tambahan/potongan bulan berikutnya.');
      const after = { ...input, updatedBy: req.auth!.userId, updatedAt: new Date() };
      await tx.update(payslips).set(after).where(eq(payslips.id, p.id));
      await writeAudit(tx, req, {
        action: 'payslip.updated',
        entityType: 'payslip',
        entityId: p.id,
        before: { baseOverride: p.baseOverride, lateOverride: p.lateOverride, absenceOverride: p.absenceOverride, kasbonDeduction: p.kasbonDeduction, adjustments: p.adjustments, excluded: p.excluded },
        after: input,
        reason: input.overrideNote,
      });
    });
    return slipDetail(req, req.params.id);
  });

  /** Setujui satu slip: hitung ulang, bekukan baris & total. Ditolak bila masih ada hal yang harus dibereskan. */
  async function approveOne(tx: Tx, req: FastifyRequest, id: string): Promise<void> {
    const { outletId, tz, now, today, s } = await ctx(req);
    const p0 = await getPayslip(tx, outletId, id);
    const e = await lockEmployee(tx, outletId, p0.employeeId);
    const p = await getPayslip(tx, outletId, id, true);
    if (p.status !== 'DRAFT') throw conflict('ALREADY_APPROVED', 'Slip ini sudah disetujui.');
    if (p.excluded) throw conflict('PAYSLIP_EXCLUDED', 'Slip ini ditandai tidak dibayar bulan ini.');
    const c = await payslipContext(tx, outletId, e, p.period, s, tz, now, today);
    const calc = draftCalc(c, p);
    if (calc.issues.length) throw conflict('PAYSLIP_NOT_READY', calc.issues[0]!);
    const lines = payslipLines(calc, (p.adjustments as PayslipAdjustment[]) ?? [], { overtimeMinutes: c.summary.overtimeMinutes, lateDays: c.summary.lateDays, unpaidAbsenceDays: c.summary.unpaidAbsenceDays });
    const t = totalsFromLines(lines);
    if (t.net !== calc.net || t.net < 0) throw conflict('PAYSLIP_NOT_READY', 'Hitungan slip tidak cocok. Muat ulang lalu coba lagi.');
    await tx.insert(payslipLinesTable).values(lines.map((l, i) => ({ id: newId(), payslipId: p.id, lineNo: i + 1, kind: l.kind, label: l.label, amount: l.amount })));
    await tx
      .update(payslips)
      .set({
        status: 'APPROVED',
        earnings: t.earnings,
        salaryDeductions: t.salaryDeductions,
        kasbonAmount: t.kasbon,
        netPay: t.net,
        summary: c.summary,
        approvedBy: req.auth!.userId,
        approvedAt: now,
        updatedBy: req.auth!.userId,
        updatedAt: now,
      })
      .where(eq(payslips.id, p.id));
    await writeAudit(tx, req, { action: 'payslip.approved', entityType: 'payslip', entityId: p.id, after: { employeeId: e.id, period: p.period, ...t } });
  }

  app.post<IdParams>('/payroll/payslips/:id/approve', async (req): Promise<PayslipDetail> => {
    requirePayrollEdit(req);
    await db.transaction((tx) => approveOne(tx, req, req.params.id));
    return slipDetail(req, req.params.id);
  });

  app.post<PeriodParams>('/payroll/runs/:period/approve-ready', async (req): Promise<ApproveReadyResult> => {
    requirePayrollEdit(req);
    const period = periodParam(req.params.period, '');
    const outletId = req.auth!.outletId;
    const [run] = await db.select().from(payrollRuns).where(and(eq(payrollRuns.outletId, outletId), eq(payrollRuns.period, period)));
    if (!run) throw notFound('Payroll bulan ini belum dibuat.');
    const drafts = await db.select({ id: payslips.id }).from(payslips).where(and(eq(payslips.runId, run.id), eq(payslips.status, 'DRAFT'), eq(payslips.excluded, false)));
    let approved = 0;
    let skipped = 0;
    for (const d of drafts) {
      try {
        // Satu transaksi per slip: slip yang belum siap dilewati, yang lain tetap disetujui.
        await db.transaction((tx) => approveOne(tx, req, d.id));
        approved += 1;
      } catch (err) {
        if ((err as { code?: string }).code === 'PAYSLIP_NOT_READY') skipped += 1;
        else throw err;
      }
    }
    return { approved, skipped };
  });

  app.post<IdParams>('/payroll/payslips/:id/pay', async (req): Promise<PayslipDetail> => {
    requirePayrollEdit(req);
    const input = parse(payslipPaySchema, req.body);
    const { outletId, today } = await ctx(req);
    if (input.paidOn > today) throw badRequest('VALIDATION_ERROR', 'Tanggal bayar tidak boleh di masa depan.', { paidOn: 'Tidak boleh di masa depan.' });
    if (input.proofFileId) await checkAttachablePhoto(db, req, input.proofFileId, 'PAYROLL_PROOF');
    await db.transaction(async (tx) => {
      const p0 = await getPayslip(tx, outletId, req.params.id);
      await lockEmployee(tx, outletId, p0.employeeId);
      const p = await getPayslip(tx, outletId, p0.id, true);
      if (p.status === 'PAID') throw conflict('ALREADY_PAID', 'Slip ini sudah dibayar.');
      if (p.status !== 'APPROVED') throw conflict('NOT_APPROVED', 'Slip harus disetujui dulu sebelum dibayar.');
      const now = new Date();
      if (input.method === 'CASH_DRAWER' && p.netPay! > 0) {
        const cp = await openPeriod(tx, outletId, true);
        if (!cp) throw conflict('CASH_NOT_STARTED', 'Buku kas laci belum dimulai, jadi tidak bisa bayar dari kas laci. Pilih transfer.');
        // Catatan di buku kas tanpa nama karyawan (gaji privat, §2.5).
        await tx.insert(cashMovements).values({ id: newId(), outletId, periodId: cp.id, kind: 'PAYROLL_PAY', amount: -p.netPay!, refType: 'payslip', refId: p.id, note: `Pembayaran gaji karyawan ${periodLabel(p.period)}`, recordedBy: req.auth!.userId, at: now });
      }
      // Dibayar penuh sebesar gaji bersih (dicek juga oleh database).
      await tx
        .update(payslips)
        .set({ status: 'PAID', paidAmount: p.netPay, paidMethod: input.method, paidOn: input.paidOn, paidBy: req.auth!.userId, paidAt: now, paidProofFileId: input.proofFileId, payNote: input.note, updatedBy: req.auth!.userId, updatedAt: now })
        .where(eq(payslips.id, p.id));
      await writeAudit(tx, req, { action: 'payslip.paid', entityType: 'payslip', entityId: p.id, after: { amount: p.netPay, method: input.method, paidOn: input.paidOn } });
    });
    return slipDetail(req, req.params.id);
  });

  app.get<IdParams>('/payroll/payslips/:id/pdf', async (req, reply) => {
    const outletId = req.auth!.outletId;
    const p = await getPayslip(db, outletId, req.params.id);
    requireSlipAccess(req, p);
    if (p.status === 'DRAFT') throw conflict('NOT_APPROVED', 'Slip PDF tersedia setelah disetujui Owner.');
    const e = await getEmployee(db, outletId, p.employeeId);
    const [o] = await db.select({ name: outlets.name }).from(outlets).where(eq(outlets.id, outletId));
    const tz = await outletTimezone(db, outletId);
    const ls = await db.select().from(payslipLinesTable).where(eq(payslipLinesTable.payslipId, p.id)).orderBy(asc(payslipLinesTable.lineNo));
    const now = new Date();
    const pdf = await payslipPdf({
      cafeName: o?.name || 'The Five',
      periodLabel: periodLabel(p.period),
      employeeName: e.fullName,
      position: e.position,
      status: p.status as 'APPROVED' | 'PAID',
      approvedAt: localDateOf(p.approvedAt!, tz),
      paidOn: p.paidOn,
      paidMethod: p.paidMethod,
      lines: ls.map((l) => ({ kind: l.kind, label: l.label, amount: l.amount })),
      totals: { earnings: p.earnings!, salaryDeductions: p.salaryDeductions!, kasbon: p.kasbonAmount!, net: p.netPay! },
      summary: (p.summary as PayslipSummary | null) ?? null,
      printedAt: `${localParts(now, tz).date} ${localParts(now, tz).time}`,
      documentId: p.id.slice(0, 8).toUpperCase(),
    });
    if (req.auth!.employeeId !== p.employeeId) await writeAudit(db, req, { action: 'payroll.payslip.pdf_downloaded', entityType: 'payroll', entityId: p.id });
    const safeName = e.fullName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'karyawan';
    reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `attachment; filename="slip-gaji-${p.period}-${safeName}.pdf"`)
      .header('Cache-Control', 'no-store');
    return reply.send(Buffer.from(pdf));
  });
};

