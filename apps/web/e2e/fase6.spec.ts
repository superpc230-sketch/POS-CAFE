import { expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { loginHome, OWNER, shot, STAFF, watchConsole } from './helpers';

/**
 * Alur Fase 6 (karyawan, absensi, gaji, kasbon) di browser, melanjutkan data fase0–fase5.
 * Semua nominal di sini hanya data uji, bukan aturan cafe:
 * gaji pokok 3.000.000; telat (≥1 menit) dipotong 10.000; lembur 2 jam 50.000; kasbon 200.000, dipotong 100.000.
 * Gaji bersih = 3.000.000 + 50.000 − 10.000 − 100.000 = 2.940.000.
 */
test.describe.configure({ mode: 'serial' });

const CAFE = { latitude: -6.2, longitude: 106.816666, accuracy: 15 };
const NEAR = { latitude: -6.2003, longitude: 106.816666, accuracy: 15 }; // ±33 m
const FAR = { latitude: -6.21, longitude: 106.816666, accuracy: 15 }; // ±1,1 km
const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

const nav = (page: Page) => page.getByRole('navigation', { name: 'Menu utama' });

async function as(browser: Browser, user: typeof OWNER, opts: BrowserContextOptions = {}) {
  const ctx = await browser.newContext({ permissions: ['geolocation'], geolocation: CAFE, ...opts });
  const page = await ctx.newPage();
  const problems = watchConsole(page);
  await loginHome(page, user);
  return { ctx, page, problems };
}

/** Permintaan dari dalam halaman (memakai cookie login browser itu). */
async function fetchIn(page: Page, path: string): Promise<{ status: number; type: string; head: string }> {
  return page.evaluate(async (u) => {
    const r = await fetch(u, { credentials: 'same-origin' });
    const b = new Uint8Array(await r.arrayBuffer());
    return { status: r.status, type: r.headers.get('content-type') ?? '', head: String.fromCharCode(...b.slice(0, 4)) };
  }, path);
}

/** Jam lokal cafe (WIB) "sekarang + menit". */
function wib(offsetMin: number) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(Date.now() + offsetMin * 60_000)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
const today = wib(0).date;
// Jadwal masuk 30 menit lalu supaya absen masuk pasti telat (kecuali tepat lewat tengah malam).
const startAt = wib(-30).date === today ? wib(-30).time : '00:00';
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const MONTH_LABEL = `${MONTHS[Number(today.slice(5, 7)) - 1]} ${today.slice(0, 4)}`;

test('Owner: pengaturan karyawan & gaji — titik lokasi dari GPS, aturan telat, tanggal gajian', async ({ browser }) => {
  const { ctx, page, problems } = await as(browser, OWNER);
  await page.goto('/pengaturan');
  const card = page.locator('section.card', { has: page.getByRole('heading', { name: 'Karyawan & gaji' }) });
  await expect(card.getByText('Titik lokasi cafe belum dipasang')).toBeVisible();
  await card.getByRole('button', { name: 'Pakai lokasi saya sekarang' }).click();
  await expect(card.getByLabel('Lintang (latitude)')).toHaveValue('-6.200000');
  await expect(card.getByLabel('Bujur (longitude)')).toHaveValue('106.816666');

  await card.getByRole('button', { name: 'Tambah rentang telat' }).click();
  await expect(card.getByLabel('Telat dari menit ke-')).toHaveValue('1');
  await card.getByLabel('Potongan', { exact: true }).fill('10000');
  await card.getByLabel('Tanggal gajian tiap bulan (1–31)').fill('25');
  await card.getByRole('button', { name: 'Simpan aturan karyawan & gaji' }).click();
  await expect(page.getByText('Pengaturan karyawan & gaji disimpan.')).toBeVisible();
  await shot(page, '60-pengaturan-karyawan-gaji');
  expect(problems).toEqual([]);
  await ctx.close();
});

test('Owner: isi gaji pokok (privat) dan jadwal mingguan karyawan', async ({ browser }) => {
  const { ctx, page, problems } = await as(browser, OWNER);
  await nav(page).getByRole('link', { name: 'Karyawan & Akun' }).click();
  await page.getByRole('link', { name: new RegExp(STAFF.name) }).click();
  const salary = page.locator('section.card', { has: page.getByRole('heading', { name: 'Gaji pokok' }) });
  await salary.getByRole('button', { name: 'Isi gaji pokok' }).click();
  const dlg = page.getByRole('dialog', { name: 'Gaji pokok' });
  await dlg.getByLabel('Gaji pokok per bulan').fill('3000000');
  await dlg.getByRole('button', { name: 'Simpan' }).click();
  await expect(page.getByText('Gaji pokok disimpan.')).toBeVisible();
  await expect(salary.getByText(/Rp3\.000\.000 sejak/)).toBeVisible();

  await nav(page).getByRole('link', { name: 'Absensi & Jadwal' }).click();
  await expect(page.getByRole('heading', { name: 'Absensi & Jadwal' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Absensi & jadwal' }).getByRole('link', { name: 'Jadwal kerja' }).click();
  await page.getByRole('button', { name: STAFF.name, exact: true }).click();
  const week = page.getByRole('dialog', { name: `Jadwal mingguan ${STAFF.name}` });
  const boxes = week.getByRole('checkbox');
  for (let i = 0; i < 7; i++) await boxes.nth(i).check();
  await week.getByLabel('Jam masuk Senin').fill(startAt);
  await week.getByLabel('Jam pulang Senin').fill('23:59');
  await week.getByRole('button', { name: 'Samakan jam semua hari kerja dengan Senin' }).click();
  await expect(week.getByLabel('Jam masuk Minggu')).toHaveValue(startAt);
  await shot(page, '61-jadwal-mingguan');
  await week.getByRole('button', { name: 'Simpan jadwal' }).click();
  await expect(page.getByText('Jadwal mingguan disimpan.')).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`${STAFF.name}, .*: ${startAt}–23:59`) }).first()).toBeVisible();
  await shot(page, '62-jadwal-minggu-ini');
  expect(problems).toEqual([]);
  await ctx.close();
});

test('karyawan absen dari HP: ditolak di luar lokasi, diterima di cafe (telat tercatat), lalu absen pulang', async ({ browser }) => {
  const { ctx, page, problems } = await as(browser, STAFF, { ...PHONE, geolocation: FAR });
  await page.goto('/akun');
  const today_ = page.locator('section.card', { has: page.getByRole('heading', { name: 'Absensi hari ini' }) });
  await expect(today_.getByText(`jadwal: ${startAt}–23:59`)).toBeVisible();
  await today_.getByRole('button', { name: 'Absen masuk' }).click();
  await expect(today_.getByText(/m dari cafe \(batas 100 m\)\. Absen hanya bisa di lokasi cafe\./)).toBeVisible();

  await ctx.setGeolocation(NEAR);
  await today_.getByRole('button', { name: 'Absen masuk' }).click();
  await expect(page.getByText(/Absen masuk tercatat \(telat/)).toBeVisible();
  await expect(today_.getByText(/telat \d/)).toBeVisible();
  await shot(page, '63-hp-absen-masuk');
  await today_.getByRole('button', { name: 'Absen pulang' }).click();
  await expect(page.getByText('Absen pulang tercatat. Hati-hati di jalan!')).toBeVisible();
  await expect(today_.getByRole('button', { name: /Absen/ })).toHaveCount(0);
  // Belum ada slip: bagian gaji hanya berisi gaji pokok & kasbon miliknya sendiri.
  await expect(page.getByText('Rp3.000.000')).toBeVisible();
  await shot(page, '64-hp-akun-saya');
  expect(problems).toEqual([]);
  await ctx.close();
});

test('Owner: absensi harian, lembur, kasbon transfer, payroll → slip wajib isi potongan kasbon → setujui → bayar → PDF', async ({ browser }) => {
  const { ctx, page, problems } = await as(browser, OWNER);
  await nav(page).getByRole('link', { name: 'Absensi & Jadwal' }).click();
  const row = page.locator('tr', { hasText: STAFF.name });
  await expect(row.getByText('Hadir', { exact: true })).toBeVisible();
  await expect(row.getByText('HP (GPS)')).toBeVisible();
  await shot(page, '65-absensi-hari-ini');

  await nav(page).getByRole('link', { name: 'Gaji & Kasbon' }).click();
  const tabs = page.getByRole('navigation', { name: 'Gaji & kasbon' });
  await tabs.getByRole('link', { name: 'Lembur & bonus' }).click();
  await page.getByRole('button', { name: 'Catat lembur' }).click();
  let dlg = page.getByRole('dialog', { name: 'Catat lembur' });
  await dlg.getByLabel('Karyawan').selectOption({ label: STAFF.name });
  await dlg.getByLabel('Durasi (jam)').fill('2');
  await expect(dlg.getByText('Tarif lembur belum diatur, ketik nominalnya.')).toBeVisible();
  await dlg.getByLabel('Nominal lembur').fill('50000');
  await dlg.getByRole('button', { name: 'Simpan lembur' }).click();
  await expect(page.getByText('Lembur dicatat.')).toBeVisible();
  await expect(page.getByText(`${STAFF.name} · Rp50.000`)).toBeVisible();

  await tabs.getByRole('link', { name: 'Kasbon' }).click();
  await page.getByRole('button', { name: 'Beri kasbon' }).click();
  dlg = page.getByRole('dialog', { name: 'Beri kasbon' });
  await dlg.getByLabel('Karyawan').selectOption({ label: STAFF.name });
  await dlg.getByLabel('Nominal kasbon').fill('200000');
  await dlg.getByLabel('Diberikan dari').selectOption('TRANSFER');
  await dlg.getByRole('button', { name: 'Catat kasbon' }).click();
  await expect(page.getByText(/Kasbon KB-\d{6}-\d{2} dicatat\./)).toBeVisible();
  await expect(page.locator('tr', { hasText: STAFF.name }).getByText('Rp200.000').first()).toBeVisible();
  await shot(page, '66-kasbon');

  await tabs.getByRole('link', { name: 'Slip gaji' }).click();
  await page.getByRole('button', { name: `Buat payroll ${MONTH_LABEL}` }).click();
  await expect(page.getByRole('heading', { name: `Payroll ${MONTH_LABEL}` })).toBeVisible();
  await expect(page.getByText('Bulan ini belum selesai.')).toBeVisible();
  await shot(page, '67-payroll-bulan');
  await page.getByRole('link', { name: STAFF.name }).click();

  await expect(page.getByRole('heading', { name: `Slip gaji ${STAFF.name}` })).toBeVisible();
  await expect(page.getByText('Karyawan masih punya kasbon. Isi potongan kasbon bulan ini (boleh 0).')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Setujui slip' })).toBeDisabled();
  await page.getByLabel('Potongan kasbon bulan ini (wajib, boleh 0)').fill('100000');
  await page.getByRole('button', { name: 'Simpan perubahan' }).click();
  await expect(page.getByText('Slip disimpan.')).toBeVisible();
  const lines = page.locator('section.card', { has: page.getByRole('heading', { name: 'Hitungan sementara' }) });
  await expect(lines.getByText('Potongan telat (1 hari)')).toBeVisible();
  await expect(lines.locator('.sum-total', { hasText: 'Gaji bersih diterima' })).toContainText('Rp2.940.000');
  await shot(page, '68-slip-draft');

  await page.getByRole('button', { name: 'Setujui slip' }).click();
  const confirm = page.getByRole('dialog', { name: 'Setujui slip gaji?' });
  await expect(confirm.getByText(/Bulan ini belum selesai/)).toBeVisible();
  await confirm.getByRole('button', { name: 'Setujui slip' }).click();
  await expect(page.getByText('Slip disetujui.')).toBeVisible();
  await expect(page.getByText('Disetujui, belum dibayar')).toBeVisible();

  await page.getByRole('button', { name: 'Bayar gaji' }).click();
  const pay = page.getByRole('dialog', { name: 'Bayar gaji' });
  await expect(pay.getByText('Rp2.940.000')).toBeVisible();
  await pay.getByLabel('Cara bayar').selectOption('TRANSFER');
  await pay.getByRole('button', { name: 'Catat pembayaran' }).click();
  await expect(page.getByText('Pembayaran gaji dicatat.')).toBeVisible();
  await expect(page.getByText('Sudah dibayar').first()).toBeVisible();
  const href = await page.getByRole('link', { name: /Unduh slip PDF/ }).getAttribute('href');
  const pdf = await fetchIn(page, href!);
  expect(pdf.status).toBe(200);
  expect(pdf.type).toContain('application/pdf');
  expect(pdf.head).toBe('%PDF');
  await shot(page, '69-slip-dibayar');
  expect(problems).toEqual([]);
  await ctx.close();
});

test('karyawan melihat slip & kasbon miliknya di HP; halaman gaji karyawan lain tertutup', async ({ browser }) => {
  const { ctx, page, problems } = await as(browser, STAFF, PHONE);
  await page.goto('/akun');
  const mine = page.locator('section.card', { has: page.getByRole('heading', { name: 'Gaji & kasbon saya' }) });
  await expect(mine.getByText(`${MONTH_LABEL} · Rp2.940.000`).first()).toBeVisible();
  await expect(mine.getByText('Sudah dibayar')).toBeVisible();
  await expect(mine.locator('dd', { hasText: 'Rp100.000' })).toBeVisible(); // sisa kasbon
  await mine.getByRole('button', { name: 'Lihat' }).click();
  const dlg = page.getByRole('dialog', { name: `Slip gaji ${MONTH_LABEL}` });
  await expect(dlg.getByText('Potongan kasbon')).toBeVisible();
  await expect(dlg.locator('.sum-total', { hasText: 'Gaji bersih diterima' })).toContainText('Rp2.940.000');
  await shot(page, '70-hp-slip-saya');
  await dlg.getByRole('button', { name: 'Tutup' }).click();
  const href = await mine.getByRole('link', { name: 'PDF' }).getAttribute('href');
  expect((await fetchIn(page, href!)).status).toBe(200);

  await expect(nav(page).getByRole('link', { name: 'Gaji & Kasbon' })).toHaveCount(0);
  await page.goto('/gaji');
  await expect(page.getByText('Anda tidak punya akses ke halaman ini')).toBeVisible();
  expect((await fetchIn(page, '/api/payroll/runs')).status).toBe(403);
  expect((await fetchIn(page, '/api/hr/kasbon')).status).toBe(403);
  expect(problems).toEqual([]);
  await ctx.close();
});

test('tablet bersama: data gaji tidak dibuka, bahkan untuk Owner; karyawan tidak melihat gaji di Akun Saya', async ({ browser }) => {
  const { ctx, page } = await as(browser, OWNER);
  await nav(page).getByRole('link', { name: 'Tablet POS' }).click();
  await page.getByLabel('Nama perangkat').fill('Tablet Absen');
  await page.getByRole('button', { name: 'Jadikan perangkat ini Tablet POS' }).click();
  await expect(page.getByText('Terdaftar sebagai "Tablet Absen"')).toBeVisible();
  await expect(nav(page).getByRole('link', { name: 'Gaji & Kasbon' })).toHaveCount(0);
  await page.goto('/gaji');
  await expect(page.getByText('Data gaji tidak dibuka di tablet bersama')).toBeVisible();
  expect((await fetchIn(page, '/api/payroll/runs')).status).toBe(403);

  await page.getByRole('button', { name: /Ganti pengguna/ }).click();
  const byPassword = page.getByRole('button', { name: 'Masuk dengan username & password' });
  await expect(page.getByLabel('Username').or(byPassword)).toBeVisible();
  if (await byPassword.isVisible()) await byPassword.click();
  await page.getByLabel('Username').fill(STAFF.username);
  await page.getByLabel('Password').fill(STAFF.password);
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page.getByRole('heading', { name: `Halo, ${STAFF.name}` })).toBeVisible();
  await page.goto('/akun');
  await expect(page.getByText('Gaji & kasbon disembunyikan')).toBeVisible();
  await expect(page.getByText('Rp2.940.000')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Absensi hari ini' })).toBeVisible();
  await shot(page, '71-tablet-akun-saya');
  await ctx.close();
});

test('tampilan ponsel: halaman absensi, jadwal, dan gaji tidak scroll ke samping', async ({ browser }) => {
  const { ctx, page, problems } = await as(browser, OWNER, PHONE);
  for (const path of ['/absensi', '/absensi/jadwal', '/gaji', '/gaji/lembur-bonus', '/gaji/kasbon', '/pengaturan']) {
    await page.goto(path);
    await expect(page.locator('main h1')).toBeVisible();
    await page.waitForLoadState('networkidle');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await page.goto('/absensi/jadwal');
  await shot(page, '72-ponsel-jadwal');
  expect(problems).toEqual([]);
  await ctx.close();
});
