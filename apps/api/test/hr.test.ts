/**
 * Acceptance test Fase 6: karyawan, absensi, payroll, kasbon (Blueprint §10, §2.5, §16).
 * Semua nominal di sini hanya contoh pengujian, bukan gaji/aturan cafe.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  addDaysTo,
  HR_DEFAULTS,
  localParts,
  periodOf,
  type AttendanceBoard,
  type CashBookResponse,
  type FinanceReportResponse,
  type HrHomeSummary,
  type JournalEntryRow,
  type KasbonCreateResult,
  type KasbonView,
  type MyHr,
  type PayrollRunView,
  type PayslipDetail,
  type SalaryView,
  type ScheduleBoard,
} from '@pos/shared';
import { newId } from '../src/lib/ids';
import { Agent, createStaff, dataCheckErrors, freshApp, OWNER_PASSWORD, setupOwner, type TestCtx } from './helpers';

const TZ = 'Asia/Jakarta';
const MIN = 60_000;
const CAFE = { lat: -6.2, lng: 106.816666 };
const NEAR = { lat: -6.2003, lng: 106.816666, accuracy: 15 };
const FAR = { lat: -6.21, lng: 106.816666, accuracy: 15 };

let ctx: TestCtx;
let owner: Agent;
let tablet: Agent; // browser tablet cafe terdaftar (Owner yang mendaftarkan)
type Staff = { agent: Agent; userId: string; employeeId: string; password: string };
const staff = {} as Record<'andi' | 'budi' | 'citra' | 'dina', Staff>;
let today: string;
let CUR: string;

const at = (minutes: number) => localParts(new Date(Date.now() + minutes * MIN), TZ);
const day = (offset: number) => addDaysTo(today, offset);

async function expectDbReject(p: Promise<unknown>, re: RegExp) {
  const err = await p.then(
    () => null,
    (e: { message: string; cause?: { message: string } }) => e,
  );
  expect(err, 'query seharusnya ditolak').not.toBeNull();
  expect(err!.cause?.message ?? err!.message).toMatch(re);
}
const report = async () => {
  const r = await owner.get<FinanceReportResponse>('/api/finance/report');
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(r.body.notes.postingProblems).toBe(0);
  return r.body;
};
const balance = (r: FinanceReportResponse, code: string) => Number(r.balances.find((b) => b.code === code)?.balance ?? 0);
const grant = async (userId: string, scope: string) => {
  const g = await owner.post('/api/approval-grants', { userId, scope });
  expect(g.status, JSON.stringify(g.body)).toBe(201);
  return g.body.id as string;
};
const slipOf = async (period: string, employeeId: string) => {
  const run = await owner.get<PayrollRunView>(`/api/payroll/runs/${period}`);
  expect(run.status, JSON.stringify(run.body)).toBe(200);
  return run.body.rows.find((r) => r.employeeId === employeeId)!;
};
const patchSlip = (id: string, over: Record<string, unknown>) =>
  owner.patch<PayslipDetail>(`/api/payroll/payslips/${id}`, { baseOverride: null, lateOverride: null, absenceOverride: null, kasbonDeduction: null, adjustments: [], overrideNote: null, excluded: false, ...over });

beforeAll(async () => {
  ctx = await freshApp();
  owner = await setupOwner(ctx.app);
  today = localParts(new Date(), TZ).date;
  CUR = periodOf(today);
  staff.andi = await createStaff(ctx.app, owner, { name: 'Andi Barista', username: 'andika', roleCodes: ['KARYAWAN'] });
  staff.budi = await createStaff(ctx.app, owner, { name: 'Budi Dapur', username: 'budi', roleCodes: ['KARYAWAN'] });
  staff.citra = await createStaff(ctx.app, owner, { name: 'Citra Kasir', username: 'citra', roleCodes: ['KASIR'] });
  staff.dina = await createStaff(ctx.app, owner, { name: 'Dina Supervisor', username: 'dina', roleCodes: ['SUPERVISOR'] });
  // Tablet cafe: Owner login di browser tablet lalu mendaftarkannya.
  tablet = new Agent(ctx.app);
  expect((await tablet.post('/api/auth/login', { username: 'owner', password: OWNER_PASSWORD })).status).toBe(200);
  expect((await tablet.post('/api/devices/this', { name: 'Tablet Kasir' })).status).toBe(201);
  expect((await owner.post('/api/cash/start', { openingBalance: 1_000_000 })).status).toBe(201);
});
afterAll(async () => ctx?.close());

describe('Pengaturan & gaji pokok (privat)', () => {
  it('bawaan tanpa nominal; hanya Owner yang membaca & mengubah', async () => {
    const s = await owner.get('/api/hr/settings');
    expect(s.body).toEqual(HR_DEFAULTS);
    expect((await staff.dina.agent.get('/api/hr/settings')).status).toBe(403);
    expect((await staff.dina.agent.put('/api/hr/settings', { ...HR_DEFAULTS })).status).toBe(403);
    const bad = await owner.put('/api/hr/settings', { ...HR_DEFAULTS, locationLat: -6.2 });
    expect(bad.status).toBe(400);
    const ok = await owner.put('/api/hr/settings', { ...HR_DEFAULTS, locationLat: null, locationLng: null });
    expect(ok.status).toBe(200);
  });

  it('gaji pokok: Owner mengisi; karyawan lain & kasir tidak bisa melihat; payroll.view_all bisa (dicatat)', async () => {
    const r = await owner.post<SalaryView>(`/api/employees/${staff.andi.employeeId}/salary`, { amount: 3_000_000, effectiveFrom: `${CUR}-01`, note: 'Gaji awal' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.current?.amount).toBe(3_000_000);
    await owner.post(`/api/employees/${staff.budi.employeeId}/salary`, { amount: 2_500_000, effectiveFrom: `${CUR}-01` });
    expect((await staff.budi.agent.get(`/api/employees/${staff.andi.employeeId}/salary`)).status).toBe(403);
    expect((await staff.citra.agent.get(`/api/employees/${staff.andi.employeeId}/salary`)).status).toBe(403);
    expect((await staff.dina.agent.post(`/api/employees/${staff.andi.employeeId}/salary`, { amount: 1, effectiveFrom: today })).status).toBe(403);
    await grant(staff.dina.userId, 'payroll.view_all');
    const seen = await staff.dina.agent.get<SalaryView>(`/api/employees/${staff.andi.employeeId}/salary`);
    expect(seen.status).toBe(200);
    expect(seen.body.canEdit).toBe(false);
    const logs = await ctx.db.execute<{ n: number }>(sql`select count(*)::int as n from audit_logs where action = 'payroll.salary.viewed'`);
    expect(logs[0]!.n).toBeGreaterThan(0);
  });

  it('di tablet bersama data gaji ditolak, walau yang login Owner', async () => {
    const r = await tablet.get(`/api/employees/${staff.andi.employeeId}/salary`);
    expect(r.status).toBe(403);
    expect(r.body.error.message).toContain('tablet bersama');
    expect((await tablet.get('/api/payroll/runs')).status).toBe(403);
    expect((await tablet.get('/api/hr/kasbon')).status).toBe(403);
  });
});

describe('Jadwal & absensi (G24–G26)', () => {
  it('jadwal mingguan tidak boleh berlaku mundur; jadwal khusus per tanggal', async () => {
    const days = Array.from({ length: 7 }, () => ({ work: true, start: '08:00', end: '16:00' }));
    expect((await owner.put(`/api/hr/schedules/${staff.budi.employeeId}`, { effectiveFrom: day(-1), days })).status).toBe(400);
    expect((await staff.andi.agent.put(`/api/hr/schedules/${staff.budi.employeeId}`, { effectiveFrom: day(1), days })).status).toBe(403);
    expect((await owner.put(`/api/hr/schedules/${staff.budi.employeeId}`, { effectiveFrom: day(1), days })).status).toBe(200);
    const board = await owner.get<ScheduleBoard>(`/api/hr/schedules?from=${day(7)}`);
    const row = board.body.rows.find((r) => r.employeeId === staff.budi.employeeId)!;
    expect(row.week.every((d) => d.work && d.start === '08:00')).toBe(true);
    // Andi: jadwal khusus hari ini, masuk 20 menit yang lalu.
    let start = at(-20);
    if (start.date !== today) start = { date: today, time: '00:00' };
    const end = at(240).date === today ? at(240).time : '23:59';
    const o = await owner.put(`/api/hr/schedules/${staff.andi.employeeId}/override`, { date: today, work: true, start: start.time, end, note: null });
    expect(o.status, JSON.stringify(o.body)).toBe(200);
  });

  it('absen dari HP: titik cafe belum dipasang → ditolak; jauh / GPS tidak akurat → ditolak', async () => {
    const r0 = await staff.andi.agent.post('/api/hr/attendance/check-in', NEAR);
    expect(r0.status).toBe(403);
    expect(r0.body.error.message).toContain('belum dipasang');
    expect((await owner.put('/api/hr/settings', { ...HR_DEFAULTS, locationLat: CAFE.lat, locationLng: CAFE.lng })).status).toBe(200);
    const far = await staff.andi.agent.post('/api/hr/attendance/check-in', FAR);
    expect(far.status).toBe(409);
    expect(far.body.error.code).toBe('LOCATION_REJECTED');
    const blurry = await staff.andi.agent.post('/api/hr/attendance/check-in', { ...NEAR, accuracy: 500 });
    expect(blurry.status).toBe(409);
    expect((await staff.andi.agent.post('/api/hr/attendance/check-in', {})).status).toBe(400);
  });

  it('absen dalam radius berhasil; telat dihitung dari jadwal; tidak bisa absen dua kali', async () => {
    const r = await staff.andi.agent.post<MyHr>('/api/hr/attendance/check-in', NEAR);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const a = r.body.today.attendance!;
    expect(a.checkInMethod).toBe('GPS');
    expect(a.checkInDistance).toBe(33);
    expect(a.lateMinutes).toBeGreaterThan(0);
    expect(a.status).toBe('BELUM_PULANG');
    expect((await staff.andi.agent.post('/api/hr/attendance/check-in', NEAR)).status).toBe(409);
    expect((await owner.post('/api/hr/attendance/check-in', NEAR)).body.error.code).toBe('NO_EMPLOYEE');
  });

  it('absen di tablet cafe tanpa GPS; data gaji disembunyikan di tablet', async () => {
    // Budi login di browser tablet yang sama (cookie perangkat ikut).
    const budi = new Agent(ctx.app).shareDeviceWith(tablet);
    expect((await budi.post('/api/auth/login', { username: 'budi', password: staff.budi.password })).status).toBe(200);
    const r = await budi.post<MyHr>('/api/hr/attendance/check-in', {});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.today.attendance?.checkInMethod).toBe('TABLET');
    expect(r.body.sharedDevice).toBe(true);
    expect(r.body.private).toBeNull();
    const me = await staff.budi.agent.get<MyHr>('/api/me/hr');
    expect(me.body.sharedDevice).toBe(false);
    expect(me.body.private?.salary).toBe(2_500_000);
    const out = await budi.post<MyHr>('/api/hr/attendance/check-out', {});
    expect(out.status).toBe(200);
    expect(out.body.today.attendance?.status).toBe('HADIR');
  });

  it('lupa absen pulang → BELUM ABSEN PULANG; hanya penanggung jawab (bukan diri sendiri) yang mengisi', async () => {
    // Citra tercatat masuk 2 hari lalu oleh Owner (manual), tanpa jam pulang.
    const m = await owner.post('/api/hr/attendance/manual', { clientId: newId(), employeeId: staff.citra.employeeId, date: day(-2), checkInTime: '09:00', note: 'HP rusak, dicatat Owner' });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    expect(m.body.status).toBe('BELUM_ABSEN_PULANG');
    const self = await staff.citra.agent.post('/api/hr/attendance/check-out', NEAR);
    expect(self.status).toBe(409);
    expect(self.body.error.code).toBe('CHECKOUT_TOO_LATE');
    const board = await owner.get<AttendanceBoard>('/api/hr/attendance');
    expect(board.body.openCheckouts.some((a) => a.id === m.body.id)).toBe(true);
    // Dina diberi wewenang verifikasi, tetapi tidak boleh membereskan absensinya sendiri.
    await grant(staff.dina.userId, 'attendance.verify');
    expect((await staff.citra.agent.post(`/api/hr/attendance/${m.body.id}/checkout`, { date: day(-2), time: '17:00', note: 'Lupa absen' })).status).toBe(403);
    const early = await staff.dina.agent.post(`/api/hr/attendance/${m.body.id}/checkout`, { date: day(-2), time: '08:00', note: 'Lupa absen' });
    expect(early.status).toBe(400);
    const fix = await staff.dina.agent.post(`/api/hr/attendance/${m.body.id}/checkout`, { date: day(-2), time: '17:00', note: 'Lupa absen, dikonfirmasi' });
    expect(fix.status, JSON.stringify(fix.body)).toBe(200);
    expect(fix.body.status).toBe('HADIR');
    expect(fix.body.checkOutMethod).toBe('OWNER');
    const dinaSelf = await staff.dina.agent.post('/api/hr/attendance/manual', { clientId: newId(), employeeId: staff.dina.employeeId, date: day(-1), checkInTime: '09:00', note: 'Absen sendiri' });
    expect(dinaSelf.status).toBe(403);
  });

  it('hari kerja tanpa absensi tidak otomatis alpa: muncul sebagai "belum ada keterangan" lalu dicatat', async () => {
    const d = day(-3);
    expect((await owner.put(`/api/hr/schedules/${staff.citra.employeeId}/override`, { date: d, work: true, start: '08:00', end: '16:00', note: null })).status).toBe(200);
    const board = await owner.get<AttendanceBoard>('/api/hr/attendance');
    expect(board.body.unclassified.some((u) => u.employeeId === staff.citra.employeeId && u.date === d)).toBe(true);
    expect((await staff.dina.agent.post('/api/hr/absences', { clientId: newId(), employeeId: staff.citra.employeeId, date: d, kind: 'SAKIT', paid: true })).status).toBe(403);
    await grant(staff.dina.userId, 'absence.record');
    expect((await staff.dina.agent.post('/api/hr/absences', { clientId: newId(), employeeId: staff.dina.employeeId, date: d, kind: 'IZIN', paid: true })).status).toBe(403);
    const ab = await staff.dina.agent.post('/api/hr/absences', { clientId: newId(), employeeId: staff.citra.employeeId, date: d, kind: 'SAKIT', paid: true, note: 'Surat dokter' });
    expect(ab.status, JSON.stringify(ab.body)).toBe(201);
    expect((await staff.dina.agent.post('/api/hr/absences', { clientId: newId(), employeeId: staff.citra.employeeId, date: d, kind: 'IZIN', paid: false })).status).toBe(409);
    const after = await owner.get<AttendanceBoard>(`/api/hr/attendance?date=${d}`);
    expect(after.body.unclassified.some((u) => u.employeeId === staff.citra.employeeId && u.date === d)).toBe(false);
    expect(after.body.rows.find((r) => r.employeeId === staff.citra.employeeId)?.state).toBe('TIDAK_MASUK');
  });

  it('karyawan biasa tidak bisa membuka papan absensi', async () => {
    expect((await staff.andi.agent.get('/api/hr/attendance')).status).toBe(403);
    expect((await staff.andi.agent.get('/api/hr/schedules')).status).toBe(403);
  });
});

describe('Kasbon, lembur, bonus, payroll (§16)', () => {
  let andiSlip: string;
  let budiSlip: string;
  let kasbonId: string;

  it('lembur & bonus hanya dicatat Owner', async () => {
    expect((await staff.dina.agent.post('/api/hr/overtime', { clientId: newId(), employeeId: staff.andi.employeeId, date: today, minutes: 120, amount: 50_000 })).status).toBe(403);
    const ot = await owner.post('/api/hr/overtime', { clientId: newId(), employeeId: staff.andi.employeeId, date: today, minutes: 120, amount: 50_000, note: 'Acara malam' });
    expect(ot.status, JSON.stringify(ot.body)).toBe(201);
    expect((await owner.post('/api/hr/overtime', { clientId: newId(), employeeId: staff.andi.employeeId, date: day(1), minutes: 60, amount: 1 })).status).toBe(400);
    const b = await owner.post('/api/hr/bonuses', { clientId: newId(), employeeId: staff.andi.employeeId, period: CUR, amount: 100_000, reason: 'Penjualan bagus' });
    expect(b.status).toBe(201);
    const wrong = await owner.post('/api/hr/bonuses', { clientId: newId(), employeeId: staff.andi.employeeId, period: CUR, amount: 70_000, reason: 'Salah ketik' });
    expect((await owner.post(`/api/hr/bonuses/${wrong.body.id}/void`, { reason: 'Salah ketik' })).body.status).toBe('VOID');
  });

  it('kasbon: hanya Owner; dari laci tercatat di buku kas tanpa nama karyawan', async () => {
    expect((await staff.dina.agent.post('/api/hr/kasbon', { clientId: newId(), employeeId: staff.andi.employeeId, amount: 500_000, method: 'CASH_DRAWER' })).status).toBe(403);
    const k = await owner.post<KasbonCreateResult>('/api/hr/kasbon', { clientId: newId(), employeeId: staff.andi.employeeId, amount: 500_000, method: 'CASH_DRAWER', note: 'Keperluan keluarga' });
    expect(k.status, JSON.stringify(k.body)).toBe(201);
    expect(k.body.row.no).toMatch(/^KB-\d{6}-01$/);
    kasbonId = k.body.row.id;
    const k2 = await owner.post<KasbonCreateResult>('/api/hr/kasbon', { clientId: newId(), employeeId: staff.andi.employeeId, amount: 100_000, method: 'TRANSFER' });
    expect(k2.body.warning).toContain('belum lunas');
    const json = JSON.stringify((await owner.get<CashBookResponse>('/api/cash/current')).body);
    expect(json).toContain('Kasbon karyawan KB-');
    expect(json).not.toContain('Andi');
    const view = await owner.get<KasbonView>('/api/hr/kasbon');
    expect(view.body.balances.find((b) => b.employeeId === staff.andi.employeeId)?.balance).toBe(600_000);
    // Batalkan kasbon transfer (salah catat).
    const v = await owner.post(`/api/hr/kasbon/${k2.body.row.id}/void`, { reason: 'Salah catat' });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
  });

  it('buat payroll bulan ini: slip Draft per karyawan aktif', async () => {
    expect((await staff.dina.agent.post('/api/payroll/runs', { period: CUR })).status).toBe(403);
    const future = (await owner.post('/api/payroll/runs', { period: periodOf(addDaysTo(`${CUR}-28`, 10)) })).status;
    expect(future).toBe(400);
    const r = await owner.post<PayrollRunView>('/api/payroll/runs', { period: CUR });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.rows.length).toBe(4);
    andiSlip = r.body.rows.find((x) => x.employeeId === staff.andi.employeeId)!.id;
    budiSlip = r.body.rows.find((x) => x.employeeId === staff.budi.employeeId)!.id;
    expect((await owner.post('/api/payroll/runs', { period: CUR })).status).toBe(200); // aman diulang
  });

  it('nominal tidak dikarang: telat tanpa aturan & kasbon wajib diisi Owner sebelum disetujui', async () => {
    const d = await owner.get<PayslipDetail>(`/api/payroll/payslips/${andiSlip}`);
    expect(d.body.status).toBe('DRAFT');
    expect(d.body.calc?.lateSource).toBe('MISSING');
    expect(d.body.calc?.kasbonMissing).toBe(true);
    expect(d.body.canApprove).toBe(false);
    const no = await owner.post(`/api/payroll/payslips/${andiSlip}/approve`);
    expect(no.status).toBe(409);
    expect(no.body.error.code).toBe('PAYSLIP_NOT_READY');
    const over = await patchSlip(andiSlip, { lateOverride: 25_000, kasbonDeduction: 600_000 });
    expect(over.body.issues.join(' ')).toContain('melebihi sisa kasbon');
    const ok = await patchSlip(andiSlip, { lateOverride: 25_000, kasbonDeduction: 200_000 });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.issues).toEqual([]);
    expect(ok.body.totals).toEqual({ earnings: 3_150_000, salaryDeductions: 25_000, kasbon: 200_000, net: 2_925_000 });
  });

  it('slip Draft tidak terlihat oleh karyawan; slip orang lain tidak pernah terlihat', async () => {
    expect((await staff.andi.agent.get(`/api/payroll/payslips/${andiSlip}`)).status).toBe(403);
    expect((await staff.andi.agent.get(`/api/payroll/payslips/${andiSlip}/pdf`)).status).toBe(403);
    expect((await staff.citra.agent.get(`/api/payroll/payslips/${andiSlip}`)).status).toBe(403);
    expect((await staff.citra.agent.get(`/api/payroll/runs/${CUR}`)).status).toBe(403);
  });

  it('disetujui: angka dibekukan, kasbon berkurang, bulan itu terkunci', async () => {
    const a = await owner.post<PayslipDetail>(`/api/payroll/payslips/${andiSlip}/approve`);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body.status).toBe('APPROVED');
    expect(a.body.totals.net).toBe(2_925_000);
    expect(a.body.lines.map((l) => l.kind)).toEqual(['BASE', 'OVERTIME', 'BONUS', 'LATE_DEDUCTION', 'KASBON_DEDUCTION']);
    const view = await owner.get<KasbonView>('/api/hr/kasbon');
    expect(view.body.balances.find((b) => b.employeeId === staff.andi.employeeId)?.balance).toBe(300_000);
    // Bulan terkunci untuk karyawan ini.
    const ot = await owner.post('/api/hr/overtime', { clientId: newId(), employeeId: staff.andi.employeeId, date: today, minutes: 30, amount: 10_000 });
    expect(ot.status).toBe(409);
    expect(ot.body.error.code).toBe('PERIOD_LOCKED');
    expect((await patchSlip(andiSlip, { lateOverride: 0 })).status).toBe(409);
    // Kasbon yang sudah dipotong tidak bisa dibatalkan (saldo akan minus).
    const v = await owner.post(`/api/hr/kasbon/${kasbonId}/void`, { reason: 'Coba batal' });
    expect(v.status).toBe(409);
    expect(v.body.error.code).toBe('KASBON_DEDUCTED');
    // Penjaga database.
    await expectDbReject(ctx.db.execute(sql`update payslips set net_pay = 1 where id = ${andiSlip}`), /tidak bisa diubah/);
    await expectDbReject(ctx.db.execute(sql`update payslips set status = 'DRAFT' where id = ${andiSlip}`), /kembali ke Draft/);
    await expectDbReject(ctx.db.execute(sql`delete from payslip_lines`), /tidak boleh dihapus/);
    await expectDbReject(ctx.db.execute(sql`insert into overtime_entries (id, outlet_id, employee_id, client_id, work_date, minutes, amount, recorded_by)
      select ${newId()}, p.outlet_id, p.employee_id, ${newId()}, ${today}, 10, 1000, r.created_by from payroll_runs r join payslips p on p.run_id = r.id where p.id = ${andiSlip}`), /sudah disetujui/);
  });

  it('karyawan melihat slipnya sendiri (setelah disetujui) dan mengunduh PDF; tidak di tablet bersama', async () => {
    const s = await staff.andi.agent.get<PayslipDetail>(`/api/payroll/payslips/${andiSlip}`);
    expect(s.status).toBe(200);
    expect(s.body.totals.net).toBe(2_925_000);
    expect(s.body.canPay).toBe(false);
    const pdf = await staff.andi.agent.get(`/api/payroll/payslips/${andiSlip}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(String(pdf.body).startsWith('%PDF')).toBe(true);
    const me = await staff.andi.agent.get<MyHr>('/api/me/hr');
    expect(me.body.private?.payslips[0]).toMatchObject({ id: andiSlip, status: 'APPROVED', net: 2_925_000 });
    expect(me.body.private?.kasbon.balance).toBe(300_000);
    const andiOnTablet = new Agent(ctx.app).shareDeviceWith(tablet);
    expect((await andiOnTablet.post('/api/auth/login', { username: 'andika', password: staff.andi.password })).status).toBe(200);
    expect((await andiOnTablet.get(`/api/payroll/payslips/${andiSlip}`)).status).toBe(403);
    expect((await andiOnTablet.get<MyHr>('/api/me/hr')).body.private).toBeNull();
    // Budi tidak bisa melihat slip Andi.
    expect((await staff.budi.agent.get(`/api/payroll/payslips/${andiSlip}`)).status).toBe(403);
    // Pemegang payroll.view_all bisa melihat, dan tercatat.
    expect((await staff.dina.agent.get(`/api/payroll/payslips/${andiSlip}`)).status).toBe(200);
    const logs = await ctx.db.execute<{ n: number }>(sql`select count(*)::int as n from audit_logs where action = 'payroll.payslip.viewed' and entity_id = ${andiSlip}`);
    expect(logs[0]!.n).toBe(1);
  });

  it('dibayar penuh (tidak parsial); jurnal: beban gaji, kasbon, utang gaji', async () => {
    expect((await staff.dina.agent.post(`/api/payroll/payslips/${andiSlip}/pay`, { method: 'TRANSFER', paidOn: today })).status).toBe(403);
    await expectDbReject(
      ctx.db.execute(sql`update payslips set status = 'PAID', paid_amount = net_pay - 1, paid_method = 'TRANSFER', paid_on = ${today}, paid_at = now(), paid_by = approved_by where id = ${andiSlip}`),
      /payslips_paid_full_check/,
    );
    const p = await owner.post<PayslipDetail>(`/api/payroll/payslips/${andiSlip}/pay`, { method: 'TRANSFER', paidOn: today, note: 'Transfer BCA' });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body.paid).toMatchObject({ amount: 2_925_000, method: 'TRANSFER' });
    expect((await owner.post(`/api/payroll/payslips/${andiSlip}/pay`, { method: 'TRANSFER', paidOn: today })).status).toBe(409);
    await expectDbReject(ctx.db.execute(sql`update payslips set pay_note = 'x' where id = ${andiSlip}`), /sudah dibayar/);
    const r = await report();
    expect(balance(r, '2106')).toBe(0);
    expect(balance(r, '1301')).toBe(300_000); // kasbon 500.000 − potongan 200.000 (kasbon transfer dibatalkan)
    expect(Number(r.pl.payroll)).toBe(3_125_000); // pendapatan 3.150.000 − potongan telat 25.000
  });

  it('slip ditandai tidak dibayar tidak bisa disetujui; "setujui yang siap" melewati yang belum siap', async () => {
    const citra = await slipOf(CUR, staff.citra.employeeId);
    expect((await patchSlip(citra.id, { excluded: true })).status).toBe(200);
    expect((await owner.post(`/api/payroll/payslips/${citra.id}/approve`)).body.error.code).toBe('PAYSLIP_EXCLUDED');
    // Dina belum punya gaji pokok → belum siap; Budi siap.
    const res = await owner.post(`/api/payroll/runs/${CUR}/approve-ready`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ approved: 1, skipped: 1 });
    expect((await slipOf(CUR, staff.budi.employeeId)).status).toBe('APPROVED');
  });

  it('bayar dari kas laci: buku kas berkurang, catatan tanpa nama', async () => {
    const before = (await owner.get<CashBookResponse>('/api/cash/current')).body;
    const p = await owner.post<PayslipDetail>(`/api/payroll/payslips/${budiSlip}/pay`, { method: 'CASH_DRAWER', paidOn: today });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    const after = (await owner.get<CashBookResponse>('/api/cash/current')).body;
    expect(JSON.stringify(after)).toContain('Pembayaran gaji karyawan');
    expect(JSON.stringify(after)).not.toContain('Budi');
    expect(before.period!.expected - after.period!.expected).toBe(p.body.totals.net);
    expect(balance(await report(), '2106')).toBe(0);
  });

  it('jurnal untuk pembaca laporan tanpa wewenang payroll: gaji digabung per hari, tanpa rincian per slip', async () => {
    const role = await owner.post('/api/roles', { name: 'Akuntan' });
    expect((await owner.put(`/api/roles/${role.body.id}/permissions`, { permissionCodes: ['finance.reports.view'] })).status).toBe(200);
    expect((await owner.put(`/api/users/${staff.citra.userId}/roles`, { roleIds: [role.body.id] })).status).toBe(200);
    const j = await staff.citra.agent.get<JournalEntryRow[]>(`/api/finance/journal?from=${today}&to=${today}`);
    expect(j.status, JSON.stringify(j.body)).toBe(200);
    expect(j.body.some((e) => e.sourceType === 'payslip' || e.sourceType === 'cash_advance')).toBe(false);
    expect(j.body.some((e) => e.sourceType === 'payroll')).toBe(true);
    const full = await owner.get<JournalEntryRow[]>(`/api/finance/journal?from=${today}&to=${today}`);
    expect(full.body.some((e) => e.sourceType === 'payslip')).toBe(true);
  });

  it('beranda Owner: slip disetujui belum dibayar & tanggal gajian belum diatur', async () => {
    const s = await owner.get<HrHomeSummary>('/api/hr/summary');
    expect(s.body.paydayNotSet).toBe(true);
    expect(s.body.approvedUnpaid).toBe(0);
    const k = await staff.andi.agent.get<HrHomeSummary>('/api/hr/summary');
    expect(k.body.approvedUnpaid).toBeNull();
  });
});

describe('Penjaga database absensi', () => {
  it('absensi tidak bisa dihapus; jam masuk tidak bisa diubah', async () => {
    await expectDbReject(ctx.db.execute(sql`delete from attendances`), /tidak boleh dihapus/);
    await expectDbReject(ctx.db.execute(sql`update attendances set check_in_at = check_in_at - interval '1 hour'`), /tidak bisa diubah/);
    await expectDbReject(ctx.db.execute(sql`update cash_advances set amount = 1`), /tidak bisa diubah/);
    await expectDbReject(ctx.db.execute(sql`delete from employee_salaries`), /tidak boleh dihapus/);
  });
});

describe('Cek data (Fase 7) setelah semua skenario di atas', () => {
  it('semua rekonsiliasi cocok (tidak ada yang "tidak cocok")', async () => {
    expect(await dataCheckErrors(ctx.db)).toEqual([]);
  });
});
