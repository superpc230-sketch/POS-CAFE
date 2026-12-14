import { expect, test, type Page } from '@playwright/test';
import { loginHome, OWNER, shot, STAFF, watchConsole } from './helpers';

/**
 * Fase 7 (go-live): Cek Data dijalankan atas semua data yang dibuat oleh alur fase0–fase6
 * (penjualan online & offline, stok, kas, closing, booking/DP, karaoke, absensi, gaji, kasbon).
 * Semua rekonsiliasi harus cocok: tidak boleh ada yang "Tidak cocok".
 */
test.describe.configure({ mode: 'serial' });

const CTX = { baseURL: 'http://127.0.0.1:3100', locale: 'id-ID', timezoneId: 'Asia/Jakarta', viewport: { width: 1280, height: 800 }, hasTouch: true };
const PIN = '583014';
const nav = (p: Page) => p.getByRole('navigation', { name: 'Menu utama' });
const chip = (p: Page, label: string) => p.getByRole('button', { name: new RegExp(`^Status sinkron: ${label}`) });
const rupiah = (s: string | null) => Number((s ?? '').replace(/[^\d]/g, ''));
/** Error jaringan memang diharapkan saat internet dimatikan; error lain tetap dianggap masalah. */
const realProblems = (xs: string[]) => xs.filter((x) => !/ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_RESET|ERR_FAILED|Failed to fetch|NetworkError/.test(x));
async function typePin(p: Page, pin: string) {
  for (const k of pin) await p.getByRole('button', { name: k, exact: true }).click();
}
// Harga dari data fase1: Es Kopi Susu 22.000, Nasi Goreng 28.000, Kentang Goreng 20.000 (pajak 0%).
const MENU: [string, number][] = [['Es Kopi Susu', 22_000], ['Nasi Goreng', 28_000], ['Kentang Goreng', 20_000]];
const BILLS = 30;

test('simulasi sehari tanpa internet: 30 tagihan, refresh & buka ulang aplikasi, internet putus-sambung saat kirim → tidak ada yang ganda atau hilang', async ({ browser }) => {
  test.setTimeout(300_000);
  const tablet = await browser.newContext(CTX);
  let page = await tablet.newPage();
  let problems = watchConsole(page);

  // Owner menjadikan tablet ini Tablet POS offline (peran pindah dari tablet fase2), kasir membuat PIN di sini.
  await loginHome(page, OWNER);
  await nav(page).getByRole('link', { name: 'Tablet POS' }).click();
  await page.getByLabel('Nama perangkat').fill('Tablet Sehari');
  await page.getByRole('button', { name: 'Jadikan perangkat ini Tablet POS' }).click();
  await expect(page.getByText('Terdaftar sebagai "Tablet Sehari"')).toBeVisible();
  await page.locator('.list-row', { hasText: 'Tablet Sehari' }).getByRole('button', { name: 'Jadikan Tablet POS offline' }).click();
  await page.getByRole('dialog', { name: 'Jadikan Tablet Sehari Tablet POS offline?' }).getByRole('button', { name: 'Jadikan Tablet POS offline' }).click();
  await expect(page.locator('.list-row', { hasText: 'Tablet Sehari' }).getByText('Tablet POS offline', { exact: true })).toBeVisible();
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
  await page.getByRole('link', { name: /Kasir/ }).first().click();
  await expect(page.getByRole('button', { name: 'Takeaway baru' })).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));

  // Penjualan hari ini sebelum simulasi (dilihat Owner di perangkat lain yang online).
  const ownerCtx = await browser.newContext(CTX);
  const op = await ownerCtx.newPage();
  await loginHome(op, OWNER);
  await op.goto('/laporan');
  const salesBefore = rupiah(await op.getByTestId('kpi-sales').textContent());

  // Sehari tanpa internet: 30 takeaway tunai. Di tengah hari aplikasi di-refresh, lalu ditutup dan dibuka lagi.
  await tablet.setOffline(true);
  await expect(chip(page, 'Offline')).toBeVisible();
  let expected = 0;
  for (let i = 1; i <= BILLS; i++) {
    if (i === 11) {
      await page.reload();
      await expect(chip(page, 'Offline')).toBeVisible();
    }
    if (i === 21) {
      await page.close();
      page = await tablet.newPage();
      problems = [...problems, ...watchConsole(page)];
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Internet sedang mati' })).toBeVisible();
      await page.getByRole('button', { name: STAFF.name }).click();
      await typePin(page, PIN);
      await expect(page.getByRole('button', { name: 'Takeaway baru' })).toBeVisible();
    }
    const name = `Sehari ${i}`;
    await page.getByRole('button', { name: 'Takeaway baru' }).click();
    const d = page.getByRole('dialog', { name: 'Pesanan · Takeaway baru' });
    await d.getByLabel('Nama pelanggan (opsional)').fill(name);
    let total = 0;
    for (let k = 0; k < 1 + (i % 3); k++) {
      const [menu, price] = MENU[(i + k) % MENU.length]!;
      await d.locator('.menu-tile', { hasText: menu }).click();
      total += price;
    }
    await d.getByRole('button', { name: 'Kirim ke dapur/bar' }).click();
    await expect(d).toBeHidden();
    await expect(page.getByTestId('bill-total')).toHaveText(`Rp${total.toLocaleString('id-ID')}`);
    await page.getByRole('button', { name: `Bayar Rp${total.toLocaleString('id-ID')}` }).click();
    const pay = page.getByRole('dialog', { name: `Bayar · Takeaway · ${name}` });
    await pay.getByRole('button', { name: 'Uang pas' }).click();
    await pay.getByRole('button', { name: `Terima tunai Rp${total.toLocaleString('id-ID')}` }).click();
    await page.getByRole('dialog', { name: `Lunas · Takeaway · ${name}` }).getByRole('button', { name: 'Selesai' }).click();
    expected += total;
  }
  const pending = Number(await page.locator('.sync-count').textContent());
  expect(pending).toBeGreaterThanOrEqual(BILLS * 3); // buka + pesan + bayar per tagihan
  await shot(page, 'fase7-sehari-offline');

  // Internet kembali tapi tidak stabil: setiap kiriman ganjil sampai ke server, lalu jawabannya hilang.
  let calls = 0;
  await tablet.route('**/api/pos/sync', async (route) => {
    calls += 1;
    if (calls % 2 === 1) {
      await route.fetch();
      return route.abort('connectionreset');
    }
    return route.continue();
  });
  await tablet.setOffline(false);
  await expect(page.locator('.sync-count')).toHaveCount(0, { timeout: 120_000 });
  await expect(chip(page, 'Online')).toBeVisible({ timeout: 30_000 });
  await tablet.unroute('**/api/pos/sync');
  expect(calls).toBeGreaterThanOrEqual(4); // lebih dari satu kiriman (antrean dikirim bertahap) dan ada yang diulang

  // Server: setiap tagihan tercatat tepat sekali, total penjualan naik tepat sebesar penjualan offline.
  const rows = await op.evaluate(async () => {
    const r = await fetch('/api/pos/history', { credentials: 'same-origin' });
    return (await r.json()) as { place: string; total: number; status: string }[];
  });
  const sehari = rows.filter((r) => /Sehari \d+$/.test(r.place));
  expect(sehari).toHaveLength(BILLS);
  expect(new Set(sehari.map((r) => r.place)).size).toBe(BILLS);
  expect(sehari.every((r) => r.status === 'PAID')).toBe(true);
  expect(sehari.reduce((n, r) => n + r.total, 0)).toBe(expected);
  await op.reload();
  await expect.poll(async () => rupiah(await op.getByTestId('kpi-sales').textContent())).toBe(salesBefore + expected);
  await op.goto('/sinkron');
  await expect(op.getByText('Tidak ada masalah sinkron')).toBeVisible();

  // Cek Tablet di tablet yang sama: semua yang penting untuk kerja offline "Siap"; data offline terbaru & sudah terkirim.
  await page.goto('/cek-tablet');
  await expect(page.getByRole('heading', { name: 'Cek Tablet', level: 1 })).toBeVisible();
  await expect(page.getByTestId('tablet-check-summary')).toContainText('0 belum siap', { timeout: 30_000 });
  for (const id of ['storage', 'crypto', 'app_cache', 'clock', 'network', 'device', 'offline_data', 'screen']) {
    await expect(page.locator(`[data-check="${id}"] .badge`), id).toHaveText('Siap');
  }
  await expect(page.locator('[data-check="device"]')).toContainText('"Tablet Sehari" dan menjadi Tablet POS offline');
  await expect(page.locator('[data-check="speed"]')).toContainText('Skor');
  await shot(page, 'fase7-cek-tablet');
  await ownerCtx.close();
  await tablet.close();
  expect(realProblems(problems)).toEqual([]);
});

test('Owner: Cek Data atas seluruh data uji fase 0–6 → tidak ada yang tidak cocok', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, OWNER);
  await page.getByRole('navigation', { name: 'Menu utama' }).getByRole('link', { name: 'Cek Data' }).click();
  await expect(page.getByRole('heading', { name: 'Cek Data', level: 1 })).toBeVisible();
  const summary = page.getByTestId('data-check-summary');
  await expect(summary).toContainText('0 tidak cocok', { timeout: 30_000 });
  for (const group of ['Penjualan (kasir)', 'Stok', 'Kas & pembukuan', 'Booking & DP', 'Gaji & kasbon', 'Tablet POS & sinkron']) {
    await expect(page.getByRole('heading', { name: group })).toBeVisible();
  }
  // Rekonsiliasi kas laci & persediaan benar-benar dihitung (bukan dilewati).
  await expect(page.locator('[data-check="ledger_cash_drawer"]')).toContainText('Cocok');
  await expect(page.locator('[data-check="stock_balance"]')).toContainText('semua cocok dengan riwayatnya');
  await page.getByRole('button', { name: 'Cek ulang' }).click();
  await expect(summary).toContainText('0 tidak cocok');
  await shot(page, 'fase7-cek-data');
  expect(problems).toEqual([]);
});

test('Staf tidak melihat menu Cek Data dan tidak bisa membukanya', async ({ page }) => {
  await loginHome(page, STAFF);
  await expect(page.getByRole('navigation', { name: 'Menu utama' }).getByRole('link', { name: 'Cek Data' })).toHaveCount(0);
  await page.goto('/cek-data');
  await expect(page.getByRole('heading', { name: 'Cek Data', level: 1 })).toHaveCount(0);
});

test('Panduan: staf melihat bagian sesuai tugasnya dan gambarnya tampil', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, STAFF);
  await nav(page).getByRole('link', { name: 'Panduan' }).click();
  await expect(page.getByRole('heading', { name: 'Panduan', level: 1 })).toBeVisible();
  const tabs = page.getByRole('tablist', { name: 'Bagian panduan' });
  await expect(tabs.getByRole('tab', { name: 'Semua karyawan' })).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.getByRole('tab', { name: 'Kasir' })).toBeVisible();
  await expect(tabs.getByRole('tab', { name: 'Owner' })).toHaveCount(0);
  await tabs.getByRole('tab', { name: 'Kasir' }).click();
  await expect(page.getByRole('heading', { name: 'Menerima pembayaran' })).toBeVisible();
  // Gambar benar-benar termuat (bukan ikon gambar rusak).
  const img = page.locator('.guide-shot img').first();
  await img.scrollIntoViewIfNeeded();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  await shot(page, 'fase7-panduan-kasir');
  expect(problems).toEqual([]);
});

test('Panduan: Owner melihat semua bagian', async ({ page }) => {
  await loginHome(page, OWNER);
  await nav(page).getByRole('link', { name: 'Panduan' }).click();
  for (const name of ['Semua karyawan', 'Kasir', 'Dapur & bar', 'Stok & gudang', 'Supervisor', 'Owner']) {
    await expect(page.getByRole('tablist', { name: 'Bagian panduan' }).getByRole('tab', { name })).toBeVisible();
  }
});
