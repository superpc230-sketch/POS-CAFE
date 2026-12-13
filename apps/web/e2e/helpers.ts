import { expect, type Page } from '@playwright/test';

/** Data uji bersama. fase1 melanjutkan data yang dibuat fase0 (database e2e yang sama, berurutan). */
export const SETUP_TOKEN = 'kode-e2e-lokal';
export const OWNER = { name: 'Rina Owner', username: 'rina', password: 'KopiSusuGulaAren-2026' };
export const STAFF = { name: 'Dewi Lestari', username: 'dewi', password: 'TehManisHangat-77' };
const shots = process.env.E2E_SCREENSHOTS;

/** Kumpulkan error di console browser atau pelanggaran CSP (status 4xx yang memang diharapkan diabaikan). */
export function watchConsole(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/status of 4[0-9][0-9]/.test(m.text())) problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  return problems;
}

export async function shot(page: Page, name: string) {
  if (!shots) return;
  await page.waitForTimeout(400); // tunggu animasi menu/dialog selesai
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

export async function login(page: Page, username: string, password: string) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/masuk$/);
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
}

export async function logout(page: Page) {
  await page.getByRole('button', { name: 'Keluar' }).click();
  await expect(page.getByRole('heading', { name: 'Masuk' })).toBeVisible();
}

/** Masuk lalu tunggu Beranda tampil (sebelum pindah halaman lewat URL). */
export async function loginHome(page: Page, user: { username: string; password: string; name: string }) {
  await login(page, user.username, user.password);
  await expect(page.getByRole('heading', { name: `Halo, ${user.name}` })).toBeVisible();
}

/** Foto JPEG kecil yang benar-benar bisa dibuka browser (dibuat dari canvas). */
export async function samplePhoto(page: Page): Promise<Buffer> {
  const dataUrl = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 120;
    c.height = 160;
    const x = c.getContext('2d')!;
    x.fillStyle = '#fdeb9e';
    x.fillRect(0, 0, 120, 160);
    x.fillStyle = '#222';
    x.fillText('NOTA BELANJA', 10, 30);
    return c.toDataURL('image/jpeg', 0.9);
  });
  return Buffer.from(dataUrl.split(',')[1]!, 'base64');
}
