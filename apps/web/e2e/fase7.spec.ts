import { expect, test } from '@playwright/test';
import { loginHome, OWNER, shot, STAFF, watchConsole } from './helpers';

/**
 * Fase 7 (go-live): Cek Data dijalankan atas semua data yang dibuat oleh alur fase0–fase6
 * (penjualan online & offline, stok, kas, closing, booking/DP, karaoke, absensi, gaji, kasbon).
 * Semua rekonsiliasi harus cocok: tidak boleh ada yang "Tidak cocok".
 */
test.describe.configure({ mode: 'serial' });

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
