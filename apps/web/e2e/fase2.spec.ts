import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { loginHome, OWNER, shot, STAFF, watchConsole } from './helpers';

/**
 * Alur Fase 2 (Tablet POS offline) di browser, melanjutkan data fase0 + fase1.
 * Harga: Es Kopi Susu 22.000, Nasi Goreng 28.000, Kentang Goreng 20.000 (pajak 0%).
 *
 * Satu "tablet" (context browser yang sama: cookie perangkat, IndexedDB, service worker) dipakai
 * di semua langkah, supaya refresh / tutup tab / internet putus diuji pada perangkat yang sama.
 */
test.describe.configure({ mode: 'serial', timeout: 90_000 });

const CTX = { baseURL: 'http://127.0.0.1:3100', locale: 'id-ID', timezoneId: 'Asia/Jakarta', viewport: { width: 1280, height: 800 }, hasTouch: true };
const PIN = '258036';

let tablet: BrowserContext;
let page: Page;
let billNo = '';
let salesBefore = 0;

/** Error jaringan memang diharapkan saat internet dimatikan; error lain tetap dianggap masalah. */
const realProblems = (xs: string[]) => xs.filter((x) => !/ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_RESET|ERR_FAILED|Failed to fetch|NetworkError/.test(x));
const rupiah = (s: string | null) => Number((s ?? '').replace(/[^\d]/g, ''));
const chip = (p: Page, label: string) => p.getByRole('button', { name: new RegExp(`^Status sinkron: ${label}`) });

async function pick(p: Page, dialogName: string, items: [string, number][]) {
  const d = p.getByRole('dialog', { name: dialogName });
  for (const [name, qty] of items) for (let i = 0; i < qty; i++) await d.locator('.menu-tile', { hasText: name }).click();
  await d.getByRole('button', { name: 'Kirim ke dapur/bar' }).click();
  await expect(d).toBeHidden();
}

async function typePin(p: Page, pin: string) {
  for (const k of pin) await p.getByRole('button', { name: k, exact: true }).click();
}

async function ownerPage(browser: import('@playwright/test').Browser) {
  const ctx = await browser.newContext(CTX);
  const p = await ctx.newPage();
  await loginHome(p, OWNER);
  return { ctx, p };
}

test.beforeAll(async ({ browser }) => {
  tablet = await browser.newContext(CTX);
});
test.afterAll(async () => {
  await tablet.close();
});

test('Owner memilih Tablet POS offline; kasir membuat PIN di tablet itu', async () => {
  page = await tablet.newPage();
  const problems = watchConsole(page);
  await loginHome(page, OWNER);
  await page.getByRole('navigation', { name: 'Menu utama' }).getByRole('link', { name: 'Tablet POS' }).click();
  await page.getByLabel('Nama perangkat').fill('Tablet Offline');
  await page.getByRole('button', { name: 'Jadikan perangkat ini Tablet POS' }).click();
  await expect(page.getByText('Terdaftar sebagai "Tablet Offline"')).toBeVisible();
  // Tablet pertama (fase1) yang memegang peran offline → tablet ini butuh internet.
  await expect(page.getByText('Perangkat ini butuh internet untuk kasir')).toBeVisible();

  const row = page.locator('.list-row', { hasText: 'Tablet Offline' });
  await row.getByRole('button', { name: 'Jadikan Tablet POS offline' }).click();
  const dlg = page.getByRole('dialog', { name: 'Jadikan Tablet Offline Tablet POS offline?' });
  await expect(dlg).toContainText('"Tablet Kasir" tidak lagi bisa bekerja offline');
  await shot(page, '40-pilih-tablet-offline');
  await dlg.getByRole('button', { name: 'Jadikan Tablet POS offline' }).click();
  await expect(row.getByText('Tablet POS offline', { exact: true })).toBeVisible();
  await expect(row).toContainText('nomor tagihan berhuruf B');
  await expect(page.locator('.list-row', { hasText: 'Tablet Kasir' }).getByRole('button', { name: 'Jadikan Tablet POS offline' })).toBeVisible();
  await expect(chip(page, 'Online')).toBeVisible();

  // Kasir: masuk password → buat PIN di tablet ini → masuk dengan PIN (kunci offline tersimpan)
  await page.getByRole('button', { name: /Ganti pengguna/ }).click();
  await page.getByLabel('Username').fill(STAFF.username);
  await page.getByLabel('Password').fill(STAFF.password);
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await page.getByRole('link', { name: 'Buat PIN di Akun Saya' }).click();
  await page.getByLabel('Password Anda (konfirmasi)').fill(STAFF.password);
  await page.getByLabel('PIN baru').fill(PIN);
  await page.getByLabel('Ulangi PIN').fill(PIN);
  await page.getByRole('button', { name: 'Simpan PIN' }).click();
  await expect(page.getByText('PIN yang sama dipakai untuk masuk saat internet mati')).toBeVisible();
  await page.getByRole('button', { name: /Ganti pengguna/ }).click();
  await page.getByRole('button', { name: STAFF.name }).click();
  await typePin(page, PIN);
  await expect(page.getByRole('heading', { name: `Halo, ${STAFF.name}` })).toBeVisible();

  await page.getByRole('link', { name: /Kasir/ }).first().click();
  await expect(page.getByText('Pilih meja atau takeaway')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Meja 3, Terisi, Rp28\.000/ })).toBeVisible();
  // Service worker siap → aplikasi bisa dibuka tanpa internet.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  expect(problems).toEqual([]);
});

test('internet mati: kasir tetap bekerja, data bertahan setelah refresh dan tab ditutup, QRIS nonaktif', async ({ browser }) => {
  const owner = await ownerPage(browser);
  await owner.p.goto('/laporan');
  salesBefore = rupiah(await owner.p.getByTestId('kpi-sales').textContent());

  let problems = watchConsole(page);
  await tablet.setOffline(true);
  await expect(chip(page, 'Offline')).toBeVisible();
  await expect(page.getByText('Internet mati — kasir tetap bisa bekerja.')).toBeVisible();

  // Meja 5: pesan lalu bayar tunai, tanpa internet
  await page.getByRole('button', { name: /^Meja 5, Kosong/ }).click();
  await page.getByRole('button', { name: 'Buka meja & pesan' }).click();
  await pick(page, 'Pesanan · Meja 5', [
    ['Es Kopi Susu', 1],
    ['Nasi Goreng', 1],
  ]);
  await expect(page.getByTestId('bill-total')).toHaveText('Rp50.000');
  billNo = /\d{6}-B\d{3}/.exec((await page.locator('.bill-head').textContent()) ?? '')?.[0] ?? '';
  expect(billNo).not.toBe('');
  await expect(page.getByRole('region', { name: 'Antrean Makanan' }).locator('.qrow', { hasText: 'Meja 5' })).toContainText('Nasi Goreng');

  await page.getByRole('button', { name: 'Bayar Rp50.000' }).click();
  const pay = page.getByRole('dialog', { name: 'Bayar · Meja 5' });
  await expect(pay.getByRole('radio', { name: 'QRIS (perlu internet)' })).toBeDisabled();
  await expect(pay.getByText('Internet mati: QRIS tidak bisa dipakai.')).toBeVisible();
  await shot(page, '41-bayar-offline');
  await pay.getByRole('button', { name: 'Uang pas' }).click();
  await pay.getByRole('button', { name: 'Terima tunai Rp50.000' }).click();
  await page.getByRole('dialog', { name: 'Lunas · Meja 5' }).getByRole('button', { name: 'Selesai' }).click();
  await expect(page.locator('.bill-head')).toContainText('Lunas');

  // Meja 6: tagihan terbuka (belum bayar)
  await page.getByRole('button', { name: /^Meja 6, Kosong/ }).click();
  await page.getByRole('button', { name: 'Buka meja & pesan' }).click();
  await pick(page, 'Pesanan · Meja 6', [['Kentang Goreng', 1]]);
  await expect(page.getByTestId('bill-total')).toHaveText('Rp20.000');
  const pending = Number(await page.locator('.sync-count').textContent());
  expect(pending).toBeGreaterThanOrEqual(5);
  await shot(page, '42-kasir-offline');

  // Refresh tanpa internet: aplikasi tetap terbuka, data & antrean tetap ada
  await page.reload();
  await expect(page.getByRole('button', { name: /^Meja 6, Terisi, Rp20\.000/ })).toBeVisible();
  await expect(chip(page, 'Offline')).toBeVisible();
  await expect(page.locator('.sync-count')).toHaveText(String(pending));
  expect(realProblems(problems)).toEqual([]);

  // Tab ditutup lalu dibuka lagi (masih tanpa internet): masuk dengan PIN tanpa server
  await page.close();
  page = await tablet.newPage();
  problems = watchConsole(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Internet sedang mati' })).toBeVisible();
  await expect(page.getByRole('button', { name: OWNER.name })).toHaveCount(0); // Owner tidak bisa masuk offline
  await shot(page, '43-masuk-offline');
  await page.getByRole('button', { name: STAFF.name }).click();
  await typePin(page, '111111');
  await expect(page.getByText(/PIN salah\. Sisa percobaan: 4/)).toBeVisible();
  await typePin(page, PIN);
  await expect(page.getByRole('button', { name: /^Meja 6, Terisi, Rp20\.000/ })).toBeVisible();
  await expect(page.locator('.sync-count')).toHaveText(String(pending));
  // Saat offline hanya layar kasir yang tersedia
  await expect(page.getByRole('navigation', { name: 'Menu utama' }).getByRole('link')).toHaveCount(1);

  // Meja 4 dibuka di tablet (offline) dan juga oleh Owner (online) → nanti konflik, tidak menimpa
  await page.getByRole('button', { name: /^Meja 4, Kosong/ }).click();
  await page.getByRole('button', { name: 'Buka meja & pesan' }).click();
  await pick(page, 'Pesanan · Meja 4', [['Es Kopi Susu', 1]]);
  await expect(page.getByTestId('bill-total')).toHaveText('Rp22.000');
  await owner.p.goto('/kasir');
  await owner.p.getByRole('button', { name: /^Meja 4, Kosong/ }).click();
  await owner.p.getByRole('button', { name: 'Buka meja & pesan' }).click();
  await pick(owner.p, 'Pesanan · Meja 4', [['Nasi Goreng', 1]]);
  await expect(owner.p.getByTestId('bill-total')).toHaveText('Rp28.000');
  await owner.ctx.close();
  expect(realProblems(problems)).toEqual([]);
});

test('internet kembali: koneksi putus saat mengirim tidak menggandakan; konflik dicek Owner', async ({ browser }) => {
  const problems = watchConsole(page);
  // Kiriman pertama sampai ke server, tapi jawabannya hilang (koneksi putus di tengah upload).
  let calls = 0;
  await tablet.route('**/api/pos/sync', async (route) => {
    calls += 1;
    if (calls === 1) {
      await route.fetch();
      return route.abort('connectionreset');
    }
    return route.continue();
  });
  await tablet.setOffline(false);
  await expect.poll(() => calls, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await expect(page.locator('.sync-count')).toHaveCount(0, { timeout: 30_000 });
  await expect(chip(page, 'Online')).toBeVisible({ timeout: 30_000 });
  await tablet.unroute('**/api/pos/sync');

  // Konflik meja tidak menimpa data server: Meja 4 tetap milik tagihan Owner.
  await expect(page.getByRole('button', { name: /^Meja 4, Terisi, Rp28\.000/ })).toBeVisible({ timeout: 30_000 });
  // Panel tagihan pindah ke tagihan yang sekarang ada di meja (bukan tagihan tablet yang ditolak).
  await expect(page.getByTestId('bill-total')).toHaveText('Rp28.000');
  await chip(page, 'Online').click();
  const sync = page.getByRole('dialog', { name: 'Sinkron Tablet POS' });
  await expect(sync.getByText('2 aksi perlu dicek Owner')).toBeVisible();
  await shot(page, '44-tablet-konflik');
  await sync.getByRole('button', { name: 'Tutup' }).first().click();
  // Setelah online kembali, menu lain terbuka lagi
  await expect(page.getByRole('navigation', { name: 'Menu utama' }).getByRole('link', { name: 'Beranda' })).toBeVisible();

  const owner = await ownerPage(browser);
  const op = owner.p;
  await expect(op.getByText('2 aksi tablet perlu dicek')).toBeVisible();
  await op.getByRole('link', { name: 'Buka Sinkron Tablet' }).click();
  const conflict = op.locator('.card', { hasText: /Konflik\s*Buka tagihan/ });
  await expect(conflict).toContainText('TABLE_OCCUPIED');
  await expect(conflict).toContainText('1 aksi berikutnya pada tagihan/meja yang sama tertahan');
  await expect(op.locator('.card', { hasText: /Tertahan\s*Kirim pesanan/ })).toBeVisible();
  await shot(op, '45-sinkron-owner');
  await conflict.getByRole('button', { name: 'Buang' }).click();
  const dis = op.getByRole('dialog', { name: 'Buang aksi ini?' });
  await expect(dis.getByRole('button', { name: 'Buang' })).toBeDisabled();
  await dis.getByLabel('Alasan (wajib)').fill('Meja 4 sudah dipakai tagihan Owner');
  await dis.getByLabel(/Ikut buang 1 aksi berikutnya/).check();
  await dis.getByRole('button', { name: 'Buang' }).click();
  await expect(op.getByText('Tidak ada masalah sinkron')).toBeVisible();
  await op.getByRole('radio', { name: 'Sudah selesai (30 hari)' }).click();
  await expect(op.getByText('Meja 4 sudah dipakai tagihan Owner').first()).toBeVisible();

  // Tidak ada transaksi ganda: tagihan offline tercatat sekali, penjualan naik tepat Rp50.000.
  await op.getByRole('navigation', { name: 'Menu utama' }).getByRole('link', { name: 'Riwayat Transaksi' }).click();
  await expect(op.getByText(`No. ${billNo}`)).toHaveCount(1);
  await op.getByRole('navigation', { name: 'Menu utama' }).getByRole('link', { name: 'Laporan Penjualan' }).click();
  await expect.poll(async () => rupiah(await op.getByTestId('kpi-sales').textContent())).toBe(salesBefore + 50_000);
  const tablets = op.locator('.card', { hasText: 'Sinkron Tablet POS' });
  await expect(tablets.locator('.list-row', { hasText: 'Tablet Offline' })).toContainText('Sinkron terakhir');
  await owner.ctx.close();

  // Tablet: masalah hilang setelah Owner memutuskan
  await expect(page.getByRole('button', { name: /^Status sinkron: Online\. Tersinkron/ })).toBeVisible({ timeout: 30_000 });
  expect(realProblems(problems)).toEqual([]);
});

test('perangkat lain tidak ikut offline: tanpa internet hanya tampil pesan tidak tersambung', async ({ browser }) => {
  const ctx = await browser.newContext(CTX);
  const p = await ctx.newPage();
  await loginHome(p, OWNER);
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await ctx.setOffline(true);
  await p.goto('/kasir').catch(() => undefined);
  await expect(p.getByRole('heading', { name: 'Tidak tersambung' })).toBeVisible();
  await ctx.close();
});
