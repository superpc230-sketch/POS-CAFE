import { expect, test, type Page } from '@playwright/test';

const SETUP_TOKEN = 'kode-e2e-lokal';
const OWNER = { name: 'Rina Owner', username: 'rina', password: 'KopiSusuGulaAren-2026' };
const STAFF = { name: 'Dewi Lestari', username: 'dewi', password: 'TehManisHangat-77' };
const shots = process.env.E2E_SCREENSHOTS;

test.describe.configure({ mode: 'serial' });

/** Gagal jika ada error di console browser atau pelanggaran CSP. */
function watchConsole(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/status of 40[0-9]/.test(m.text())) problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  return problems;
}

async function shot(page: Page, name: string) {
  if (!shots) return;
  await page.waitForTimeout(400); // tunggu animasi menu/dialog selesai
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

async function login(page: Page, username: string, password: string) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/masuk$/);
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Masuk' }).click();
}

async function logout(page: Page) {
  await page.getByRole('button', { name: 'Keluar' }).click();
  await expect(page.getByRole('heading', { name: 'Masuk' })).toBeVisible();
}

let tempPassword = '';

test('setup Owner pertama: kode salah ditolak, kode benar berhasil', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/');
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole('heading', { name: 'Selamat datang' })).toBeVisible();
  await shot(page, '01-setup');

  // Validasi di perangkat (sama dengan server)
  await page.getByRole('button', { name: 'Daftarkan cafe dan Owner' }).click();
  await expect(page.getByText('Periksa kembali isian yang ditandai merah.')).toBeVisible();

  await page.getByLabel('Kode setup').fill('kode-salah');
  await page.getByLabel('Nama cafe').fill('Kopi Teras');
  await page.getByLabel('Zona waktu').selectOption('Asia/Jakarta');
  await page.getByLabel('Nama Anda').fill(OWNER.name);
  await page.getByLabel('Username').fill(OWNER.username);
  await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
  await page.getByLabel('Ulangi password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Daftarkan cafe dan Owner' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /kode setup/i })).toBeVisible();

  await page.getByLabel('Kode setup').fill(SETUP_TOKEN);
  await page.getByRole('button', { name: 'Daftarkan cafe dan Owner' }).click();
  await expect(page.getByRole('heading', { name: `Halo, ${OWNER.name}` })).toBeVisible();
  await expect(page.locator('.appbar')).toContainText('Kopi Teras');
  await expect(page.locator('.sync')).toHaveText(/Online/);
  await shot(page, '02-beranda-owner');

  // PWA: service worker terpasang
  const sw = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return !!reg.active;
  });
  expect(sw).toBe(true);
  expect(problems).toEqual([]);
});

test('Owner menambah karyawan dan membuat akun dengan password sementara', async ({ page }) => {
  const problems = watchConsole(page);
  await login(page, OWNER.username, OWNER.password);
  await page.getByRole('link', { name: 'Karyawan & Akun' }).first().click();
  await expect(page.getByText('Belum ada karyawan')).toBeVisible();

  await page.getByRole('button', { name: 'Tambah karyawan' }).click();
  const dialog = page.getByRole('dialog', { name: 'Tambah karyawan' });
  await dialog.getByLabel('Nama lengkap').fill(STAFF.name);
  await dialog.getByLabel('Posisi (opsional)').fill('Kasir');
  await dialog.getByRole('button', { name: 'Simpan' }).click();
  await expect(page.getByRole('link', { name: new RegExp(STAFF.name) })).toBeVisible();
  await shot(page, '03-karyawan');

  await page.getByRole('link', { name: new RegExp(STAFF.name) }).click();
  await expect(page.getByRole('heading', { name: 'Buat akun login' })).toBeVisible();
  await page.getByLabel('Username').fill(STAFF.username);
  await page.getByRole('checkbox', { name: /Kasir \/ Operasional/ }).check();
  await page.getByRole('button', { name: 'Buat akun' }).click();

  const cred = page.getByRole('dialog', { name: 'Password sementara' });
  await expect(cred).toBeVisible();
  tempPassword = (await cred.locator('.cred-secret').textContent())!.trim();
  expect(tempPassword).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  await shot(page, '04-password-sementara');
  // Tidak bisa ditutup dengan Esc: Owner harus menekan tombol konfirmasi
  await page.keyboard.press('Escape');
  await expect(cred).toBeVisible();
  await cred.getByRole('button', { name: 'Sudah saya catat' }).click();
  await expect(cred).toBeHidden();
  await expect(page.getByText('Menunggu ganti password').first()).toBeVisible();
  await shot(page, '05-detail-karyawan');
  expect(problems).toEqual([]);
});

test('Owner mengubah pengaturan pajak dan kertas; tercatat di Catatan Aktivitas', async ({ page }) => {
  const problems = watchConsole(page);
  await login(page, OWNER.username, OWNER.password);
  await page.getByRole('link', { name: 'Pengaturan' }).first().click();
  const tax = page.getByRole('checkbox', { name: /Tambahkan pajak ke tagihan/ });
  await expect(tax).not.toBeChecked(); // bawaan: pajak nonaktif (keputusan Owner)
  await expect(page.getByLabel('Tarif (%)')).toBeDisabled();
  await tax.check();
  await page.getByLabel('Tarif (%)').fill('10,555');
  await page.getByRole('button', { name: 'Simpan pengaturan' }).click();
  await expect(page.getByText('Maksimal 2 angka di belakang koma.', { exact: true })).toBeVisible();
  await page.getByLabel('Tarif (%)').fill('0');
  await page.getByRole('radio', { name: '80 mm' }).click();
  await page.getByRole('button', { name: 'Simpan pengaturan' }).click();
  await expect(page.getByText('Pengaturan disimpan.')).toBeVisible();
  await shot(page, '06-pengaturan');

  await page.reload();
  await expect(page.getByRole('checkbox', { name: /Tambahkan pajak ke tagihan/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: '80 mm' })).toHaveAttribute('aria-checked', 'true');

  await page.getByRole('link', { name: 'Catatan Aktivitas' }).first().click();
  const log = page.locator('.audit-list');
  await expect(log.getByText('Ubah pengaturan').first()).toBeVisible();
  await expect(log.getByText('Buat akun karyawan').first()).toBeVisible();
  await expect(log.getByText('Setup Owner pertama').first()).toBeVisible();
  await shot(page, '07-aktivitas');
  expect(problems).toEqual([]);
});

test('karyawan wajib membuat password sendiri dan tidak bisa membuka menu Owner', async ({ page }) => {
  const problems = watchConsole(page);
  await login(page, STAFF.username, tempPassword);
  await expect(page).toHaveURL(/\/ganti-password$/);
  await shot(page, '08-wajib-ganti-password');
  await page.getByLabel('Password sementara dari Owner').fill(tempPassword);
  await page.getByLabel('Password baru', { exact: true }).fill(`${STAFF.username}-rahasia-123`);
  await page.getByLabel('Ulangi password baru').fill(`${STAFF.username}-rahasia-123`);
  await page.getByRole('button', { name: 'Simpan password baru' }).click();
  await expect(page.getByText('Password tidak boleh memuat username.')).toBeVisible();

  await page.getByLabel('Password baru', { exact: true }).fill(STAFF.password);
  await page.getByLabel('Ulangi password baru').fill(STAFF.password);
  await page.getByRole('button', { name: 'Simpan password baru' }).click();
  await expect(page.getByRole('heading', { name: `Halo, ${STAFF.name}` })).toBeVisible();
  await expect(page.getByText('Modul kerja belum tersedia')).toBeVisible();

  const nav = page.getByRole('navigation', { name: 'Menu utama' });
  await expect(nav.getByRole('link', { name: 'Karyawan & Akun' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Pengaturan' })).toHaveCount(0);
  await page.goto('/karyawan');
  await expect(page.getByText('Anda tidak punya akses ke halaman ini')).toBeVisible();
  await shot(page, '09-tanpa-akses');

  await page.goto('/akun');
  await expect(page.getByText('Beri diskon/promo')).toBeVisible(); // izin bawaan kasir (keputusan Owner G9)
  await shot(page, '10-akun-saya');
  await logout(page);
  expect(problems).toEqual([]);
});

test('password salah ditolak dengan pesan yang jelas', async ({ page }) => {
  await login(page, STAFF.username, 'password-yang-salah');
  await expect(page.getByText('Username atau password salah.')).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveValue('');
});

test('Owner mencabut sesi karyawan; karyawan langsung keluar', async ({ browser }) => {
  const staffCtx = await browser.newContext();
  const staff = await staffCtx.newPage();
  await login(staff, STAFF.username, STAFF.password);
  await expect(staff.getByRole('heading', { name: `Halo, ${STAFF.name}` })).toBeVisible();

  const ownerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  await login(owner, OWNER.username, OWNER.password);
  await owner.getByRole('link', { name: 'Sesi Login' }).click();
  const row = owner.locator('.list-row').filter({ hasText: STAFF.name }).first();
  await expect(row).toBeVisible();
  await shot(owner, '11-sesi');
  await row.getByRole('button', { name: 'Cabut' }).click();
  await owner.getByRole('dialog').getByRole('button', { name: 'Cabut sesi' }).click();
  await expect(owner.getByText('Sesi dicabut.')).toBeVisible();

  // Permintaan berikutnya dari tablet karyawan ditolak → kembali ke halaman masuk
  await staff.getByRole('link', { name: 'Akun Saya' }).first().click();
  await expect(staff.getByRole('heading', { name: 'Masuk' })).toBeVisible();
  await staffCtx.close();
  await ownerCtx.close();
});

test('tampilan ponsel: menu bisa dibuka dan tidak ada scroll ke samping', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, OWNER.username, OWNER.password);
  await expect(page.getByRole('heading', { name: `Halo, ${OWNER.name}` })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Buka menu' }).click();
  await shot(page, '12-ponsel-menu');
  await page.getByRole('navigation', { name: 'Menu utama' }).getByRole('link', { name: 'Hak Akses' }).click();
  await expect(page.getByRole('heading', { name: 'Hak Akses' })).toBeVisible();
  const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow2).toBeLessThanOrEqual(0);
  await shot(page, '13-ponsel-akses');
  await ctx.close();
});
