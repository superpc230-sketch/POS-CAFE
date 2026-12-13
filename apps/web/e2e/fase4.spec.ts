import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginHome, OWNER, samplePhoto, shot, STAFF, watchConsole } from './helpers';

/**
 * Alur Fase 4 (kas & keuangan) di browser, melanjutkan data fase0–fase3 (menu "Es Kopi Susu" Rp22.000).
 * Kas laci yang diharapkan di tiap langkah (data uji, bukan nominal sungguhan):
 * mulai 200.000 → +22.000 penjualan tunai = 222.000 → uang belanja 50.000 (terpakai 45.000) = 177.000
 * → bayar galon 20.000 = 157.000 → bayar penggantian gas 24.000 = 133.000 → penarikan Owner 10.000 = 123.000
 * → closing dihitung 120.000 (kurang 3.000) → saldo awal berikutnya 120.000.
 */
test.describe.configure({ mode: 'serial' });

const nav = (page: Page) => page.getByRole('navigation', { name: 'Menu utama' });
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Kas & keuangan' });
const expected = (page: Page) => page.getByTestId('cash-expected');

async function as(browser: Browser, user: typeof OWNER) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const problems = watchConsole(page);
  await loginHome(page, user);
  return { ctx, page, problems };
}

test('Owner memulai buku kas dengan menghitung uang di laci', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, OWNER);
  const task = page.getByRole('link', { name: 'Buku kas belum dimulai — hitung uang laci lalu isi saldo awal' });
  await expect(task).toBeVisible();
  await task.click();
  await expect(page.getByRole('heading', { name: 'Mulai buku kas' })).toBeVisible();
  await page.getByRole('button', { name: 'Mulai buku kas' }).click();
  await expect(page.getByText('Periksa kembali isian yang ditandai merah.')).toBeVisible();
  await page.getByLabel('Uang di laci sekarang (hasil hitung)').fill('200000');
  await shot(page, '60-mulai-buku-kas');
  await page.getByRole('button', { name: 'Mulai buku kas' }).click();
  await expect(expected(page)).toHaveText('Rp200.000');
  await expect(nav(page).getByRole('link', { name: 'Kas & Keuangan' })).toHaveClass(/active/);
  expect(problems).toEqual([]);
});

test('kasir: penjualan tunai menambah kas; uang belanja diambil lalu diselesaikan; bayar galon langsung', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, STAFF);
  // Penjualan tunai
  await page.goto('/kasir');
  await page.getByRole('button', { name: 'Takeaway baru' }).click();
  const order = page.getByRole('dialog', { name: 'Pesanan · Takeaway baru' });
  await order.getByLabel('Nama pelanggan (opsional)').fill('Tono');
  await order.locator('.menu-tile', { hasText: 'Es Kopi Susu' }).click();
  await order.getByRole('button', { name: 'Kirim ke dapur/bar' }).click();
  await expect(page.locator('.bill-head')).toContainText('Takeaway · Tono');
  await page.getByRole('button', { name: 'Bayar Rp22.000' }).click();
  const pay = page.getByRole('dialog', { name: 'Bayar · Takeaway · Tono' });
  await pay.getByLabel('Uang diterima', { exact: true }).fill('22000');
  await pay.getByRole('button', { name: 'Terima tunai Rp22.000' }).click();
  await page.getByRole('dialog', { name: 'Lunas · Takeaway · Tono' }).getByRole('button', { name: 'Selesai' }).click();

  await page.goto('/');
  await nav(page).getByRole('link', { name: 'Kas & Keuangan' }).click();
  await expect(expected(page)).toHaveText('Rp222.000');
  // Kasir tidak melihat laporan keuangan dan tidak bisa mencatat penarikan Owner
  await expect(tabs(page).getByRole('link', { name: 'Laporan keuangan' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Penarikan Owner' })).toHaveCount(0);

  // Uang belanja bahan: ambil 50.000, terpakai 45.000 → sisa 5.000 kembali
  await page.getByRole('button', { name: 'Ambil uang belanja' }).click();
  let d = page.getByRole('dialog', { name: 'Ambil uang dari laci' });
  await expect(d.getByLabel('Diambil oleh')).toHaveValue(/.+/);
  await d.getByLabel('Uang yang diambil').fill('50000');
  await d.getByLabel('Untuk apa').fill('beli gula di pasar');
  await shot(page, '61-ambil-uang-belanja');
  await d.getByRole('button', { name: 'Simpan' }).click();
  await expect(d).toBeHidden();
  await expect(expected(page)).toHaveText('Rp172.000');
  const open = page.locator('.list-row', { hasText: 'beli gula di pasar' });
  await expect(open).toContainText('Rp50.000');
  await open.getByRole('button', { name: 'Selesaikan' }).click();
  d = page.getByRole('dialog', { name: 'Selesaikan uang belanja' });
  await d.getByLabel('Jumlah yang terpakai').fill('45000');
  await expect(d.getByText('Sisa Rp5.000 dikembalikan ke laci.')).toBeVisible();
  await d.locator('input[type=file]').setInputFiles({ name: 'nota.jpg', mimeType: 'image/jpeg', buffer: await samplePhoto(page) });
  await expect(d.getByRole('img', { name: 'Pratinjau foto' })).toBeVisible();
  await d.getByRole('button', { name: 'Simpan' }).click();
  await expect(d).toBeHidden();
  await expect(expected(page)).toHaveText('Rp177.000');
  await expect(page.locator('.list-row', { hasText: 'beli gula di pasar' })).toHaveCount(0);

  // Bayar galon langsung (jumlah pasti), kategori wajib
  await page.getByRole('button', { name: 'Ambil uang belanja' }).click();
  d = page.getByRole('dialog', { name: 'Ambil uang dari laci' });
  await d.getByRole('radio', { name: 'Keperluan operasional' }).click();
  await d.getByLabel('Uang yang diambil').fill('20000');
  await d.getByLabel('Untuk apa').fill('galon 2 buah');
  await d.getByRole('checkbox', { name: /Langsung dibayar/ }).check();
  await d.getByRole('button', { name: 'Simpan' }).click();
  await expect(d.getByText('Pilih kategori.')).toBeVisible();
  await d.getByLabel('Kategori pengeluaran').selectOption({ label: 'Air galon & es' });
  await d.getByRole('button', { name: 'Simpan' }).click();
  await expect(d).toBeHidden();
  await expect(expected(page)).toHaveText('Rp157.000');
  await expect(page.locator('.sum-list')).toContainText('−Rp65.000');
  await shot(page, '62-kas-laci');
  expect(problems).toEqual([]);
});

test('penggantian uang: karyawan mengajukan + foto; Owner ubah nominal dengan alasan lalu bayar dari laci', async ({ browser }) => {
  const staff = await as(browser, STAFF);
  await staff.page.goto('/kas/penggantian');
  await staff.page.getByRole('button', { name: 'Ajukan penggantian' }).click();
  const d = staff.page.getByRole('dialog', { name: 'Ajukan penggantian uang' });
  await d.getByLabel('Kategori pengeluaran').selectOption({ label: 'Gas & bahan bakar' });
  await d.getByLabel('Untuk apa').fill('beli gas 3 kg');
  await d.getByLabel('Uang yang Anda keluarkan').fill('25000');
  await d.locator('input[type=file]').setInputFiles({ name: 'nota.jpg', mimeType: 'image/jpeg', buffer: await samplePhoto(staff.page) });
  await expect(d.getByRole('img', { name: 'Pratinjau foto' })).toBeVisible();
  await shot(staff.page, '63-ajukan-penggantian');
  await d.getByRole('button', { name: 'Kirim pengajuan' }).click();
  await expect(d).toBeHidden();
  const mine = staff.page.locator('.list-row', { hasText: 'beli gas 3 kg' });
  await expect(mine).toContainText('Menunggu persetujuan');
  await expect(mine.getByRole('button', { name: 'Periksa' })).toHaveCount(0);
  expect(staff.problems).toEqual([]);
  await staff.ctx.close();

  const owner = await as(browser, OWNER);
  const page = owner.page;
  await page.getByRole('link', { name: '1 pengajuan penggantian uang menunggu persetujuan' }).click();
  await page.locator('.list-row', { hasText: 'beli gas 3 kg' }).getByRole('button', { name: 'Periksa' }).click();
  const r = page.getByRole('dialog', { name: 'Periksa pengajuan penggantian' });
  await expect(r.getByRole('button', { name: 'Lihat Bukti: beli gas 3 kg' })).toBeVisible();
  await r.getByLabel('Nominal disetujui').fill('24000');
  await r.getByRole('button', { name: 'Setujui' }).click();
  await expect(r.getByText('Nominal diubah. Tulis alasannya.')).toBeVisible();
  await r.getByLabel('Alasan nominal diubah (wajib)').fill('harga di nota Rp24.000');
  await r.getByRole('button', { name: 'Setujui' }).click();
  await expect(r).toBeHidden();

  await page.getByRole('radio', { name: 'Belum dibayar' }).click();
  const row = page.locator('.list-row', { hasText: 'beli gas 3 kg' });
  await expect(row).toContainText('Rp24.000');
  await expect(row).toContainText('Nominal diubah Rp25.000 → Rp24.000');
  await row.getByRole('button', { name: 'Bayar' }).click();
  const p = page.getByRole('dialog', { name: 'Bayar penggantian' });
  await p.getByLabel('Cara bayar').selectOption({ label: 'Dari kas laci' });
  await shot(page, '64-bayar-penggantian');
  await p.getByRole('button', { name: 'Catat pembayaran' }).click();
  await expect(p).toBeHidden();
  await page.getByRole('radio', { name: 'Selesai' }).click();
  await expect(page.locator('.list-row', { hasText: 'beli gas 3 kg' })).toContainText('Sudah dibayar');

  // Penarikan Owner
  await tabs(page).getByRole('link', { name: 'Kas laci' }).click();
  await expect(expected(page)).toHaveText('Rp133.000');
  await page.getByRole('button', { name: 'Penarikan Owner' }).click();
  const w = page.getByRole('dialog', { name: 'Penarikan Owner' });
  await w.getByLabel('Jumlah').fill('10000');
  await w.getByRole('button', { name: 'Simpan' }).click();
  await expect(w).toBeHidden();
  await expect(expected(page)).toHaveText('Rp123.000');
  expect(owner.problems).toEqual([]);
  await owner.ctx.close();
});

test('closing: kasir menghitung uang, selisih wajib alasan; Owner me-review; laporan keuangan & CSV', async ({ browser }) => {
  const staff = await as(browser, STAFF);
  await staff.page.goto('/kas');
  await staff.page.getByRole('button', { name: 'Closing kas' }).click();
  const c = staff.page.getByRole('dialog', { name: 'Closing kas' });
  await expect(c.getByTestId('closing-expected')).toHaveText('Rp123.000');
  await c.getByLabel('Uang dihitung di laci').fill('120000');
  await expect(c.getByText('Kurang Rp3.000')).toBeVisible();
  await c.getByRole('button', { name: 'Simpan closing' }).click();
  await expect(c.getByText('Ada selisih. Tulis alasannya (minimal 3 karakter).')).toBeVisible();
  await c.getByLabel('Alasan selisih (wajib)').fill('kembalian salah hitung');
  await shot(staff.page, '65-closing');
  await c.getByRole('button', { name: 'Simpan closing' }).click();
  const done = staff.page.getByRole('dialog', { name: 'Closing tersimpan' });
  await expect(done.getByTestId('next-opening')).toHaveText('Rp120.000');
  await done.getByRole('button', { name: 'Selesai' }).click();
  await expect(expected(staff.page)).toHaveText('Rp120.000');
  // Kasir tidak bisa me-review selisih
  await tabs(staff.page).getByRole('link', { name: 'Riwayat closing' }).click();
  const mine = staff.page.locator('.list-row', { hasText: 'kembalian salah hitung' });
  await expect(mine).toContainText('Perlu review');
  await expect(mine.getByRole('button', { name: 'Review' })).toHaveCount(0);
  expect(staff.problems).toEqual([]);
  await staff.ctx.close();

  const owner = await as(browser, OWNER);
  const page = owner.page;
  await page.getByRole('link', { name: '1 selisih closing perlu di-review' }).click();
  await page.locator('.list-row', { hasText: 'kembalian salah hitung' }).getByRole('button', { name: 'Review' }).click();
  const r = page.getByRole('dialog', { name: 'Review selisih closing' });
  await expect(r).toContainText('Kurang Rp3.000');
  await r.getByLabel('Catatan review').fill('sudah dicek, kembalian kurang');
  await r.getByRole('button', { name: 'Simpan review' }).click();
  await expect(r).toBeHidden();
  await expect(page.getByText('Tidak ada selisih yang perlu di-review')).toBeVisible();
  await page.getByRole('radio', { name: 'Semua closing' }).click();
  await page.locator('.list-row', { hasText: 'kembalian salah hitung' }).getByRole('button', { name: 'Rincian' }).click();
  const detail = page.getByRole('dialog', { name: /^Rincian periode kas/ });
  await expect(detail).toContainText('Penarikan Owner');
  await detail.getByRole('button', { name: 'Tutup' }).click();

  // Laporan keuangan: biaya operasional = galon 20.000 + gas 24.000; selisih kas 3.000
  await tabs(page).getByRole('link', { name: 'Laporan keuangan' }).click();
  const pl = page.locator('[aria-label="Laba rugi"]');
  await expect(pl).toContainText('Biaya operasional');
  await expect(pl.locator('.sum-row', { hasText: 'Biaya operasional' })).toContainText('−Rp44.000');
  await expect(pl.locator('.sum-row', { hasText: 'Air galon & es' })).toContainText('Rp20.000');
  await expect(pl.locator('.sum-row', { hasText: 'Selisih kas' })).toContainText('−Rp3.000');
  await expect(page.locator('.sum-row', { hasText: '1101 Kas laci' })).toContainText('Rp120.000');
  await page.getByRole('button', { name: 'Tampilkan' }).click();
  await expect(page.locator('table')).toContainText('Kas laci');
  await shot(page, '66-laporan-keuangan');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Unduh jurnal (CSV)' }).click()]);
  const csv = await (await download.createReadStream()).toArray();
  const text = Buffer.concat(csv).toString('utf8');
  expect(text).toContain('Tanggal,Waktu,Keterangan,Kode akun,Nama akun,Kategori,Debit,Kredit');
  expect(text).toContain('Penarikan Owner');
  expect(owner.problems).toEqual([]);
  await owner.ctx.close();
});

test('tampilan ponsel: halaman kas & keuangan tidak scroll ke samping', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await loginHome(page, OWNER);
  for (const path of ['/kas', '/kas/closing', '/kas/penggantian', '/kas/laporan']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Kas & Keuangan' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await page.goto('/kas');
  await shot(page, '67-ponsel-kas');
  await ctx.close();
});
