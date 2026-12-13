import { expect, test, type Page } from '@playwright/test';
import { login, loginHome, OWNER, shot, STAFF, watchConsole } from './helpers';

/**
 * Alur Fase 1 (POS online) di browser, melanjutkan data dari fase0.spec.ts.
 * Pajak aktif 0% dan kertas 80 mm (diatur di fase0) → total tidak berubah oleh pajak.
 */
test.describe.configure({ mode: 'serial' });

/** Ganti dialog cetak browser: catat isi struk, lalu kirim afterprint seperti setelah mencetak. */
async function stubPrint(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __receipts: string[] };
    w.__receipts = [];
    window.print = () => {
      w.__receipts.push(document.querySelector('.print-root')?.textContent ?? '');
      window.dispatchEvent(new Event('afterprint'));
    };
  });
}
const receipts = (page: Page) => page.evaluate(() => (window as unknown as { __receipts: string[] }).__receipts);

async function addMenu(page: Page, category: string, name: string, price: string) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Menu baru' });
  await d.getByLabel('Nama menu').fill(name);
  await d.getByLabel('Kategori').selectOption({ label: category });
  await d.getByLabel('Harga (belum termasuk pajak)').fill(price);
  await d.getByRole('button', { name: 'Simpan' }).click();
  await expect(d).toBeHidden();
}

async function pick(page: Page, dialogName: string, items: [string, number][]) {
  const d = page.getByRole('dialog', { name: dialogName });
  for (const [name, qty] of items) for (let i = 0; i < qty; i++) await d.locator('.menu-tile', { hasText: name }).click();
  return d;
}

test('Owner menyiapkan lantai, meja, kategori, dan menu', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, OWNER);
  await page.getByRole('navigation', { name: 'Menu utama' }).getByRole('link', { name: 'Meja & Lantai' }).click();
  await expect(page.getByText('Belum ada lantai/area')).toBeVisible();
  await page.getByRole('button', { name: 'Lantai / area' }).click();
  await page.getByRole('dialog').getByLabel('Nama').fill('Lantai 1');
  await page.getByRole('dialog').getByRole('button', { name: 'Simpan' }).click();
  await page.getByRole('button', { name: 'Meja', exact: true }).click();
  const add = page.getByRole('dialog', { name: 'Tambah meja · Lantai 1' });
  await add.getByLabel('Kode meja').fill('1-6');
  await expect(add.getByText('Akan dibuat: 1, 2, 3, 4, 5, 6')).toBeVisible();
  await add.getByRole('button', { name: 'Tambah 6 meja' }).click();
  await expect(page.getByText('6 meja aktif')).toBeVisible();
  await shot(page, '20-meja');

  await page.getByRole('navigation', { name: 'Menu utama' }).getByRole('link', { name: 'Menu', exact: true }).click();
  for (const [name, station] of [
    ['Kopi', 'Minuman (bar)'],
    ['Makanan', 'Makanan (dapur)'],
  ] as const) {
    await page.getByRole('button', { name: 'Kategori', exact: true }).click();
    const d = page.getByRole('dialog', { name: 'Kategori baru' });
    await d.getByLabel('Nama kategori').fill(name);
    await d.getByLabel('Masuk antrean').selectOption({ label: station });
    await d.getByRole('button', { name: 'Simpan' }).click();
    await expect(d).toBeHidden();
  }
  await addMenu(page, 'Kopi', 'Es Kopi Susu', '22000');
  await addMenu(page, 'Makanan', 'Nasi Goreng', '28000');
  await addMenu(page, 'Makanan', 'Kentang Goreng', '18000');
  await expect(page.getByRole('button', { name: /Nasi Goreng.*Rp28\.000/ })).toBeVisible();

  // Harga berubah → tercatat di riwayat harga
  await page.getByRole('button', { name: /Kentang Goreng/ }).click();
  const edit = page.getByRole('dialog', { name: 'Ubah Kentang Goreng' });
  await edit.getByLabel('Harga (belum termasuk pajak)').fill('20000');
  await expect(edit.getByText('Harga baru hanya berlaku untuk pesanan berikutnya.')).toBeVisible();
  await edit.getByRole('button', { name: 'Simpan' }).click();
  await page.getByRole('button', { name: /Kentang Goreng/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Riwayat harga' }).click();
  const hist = page.getByRole('dialog', { name: 'Riwayat harga · Kentang Goreng' });
  await expect(hist.getByText('Rp20.000')).toBeVisible();
  await expect(hist.getByText('Rp18.000')).toBeVisible();
  await hist.getByRole('button', { name: 'Tutup' }).click();
  await shot(page, '21-menu');
  expect(problems).toEqual([]);
});

test('kasir: buka meja, pesan, antrean, tambah pesanan, batal item, diskon, bayar tunai, struk', async ({ page }) => {
  const problems = watchConsole(page);
  await stubPrint(page);
  await loginHome(page, OWNER);
  await page.getByRole('navigation', { name: 'Menu utama' }).getByRole('link', { name: 'Kasir' }).click();
  await expect(page.getByText('Pilih meja atau takeaway')).toBeVisible();
  await shot(page, '22-kasir-kosong');

  await page.getByRole('button', { name: /^Meja 1, Kosong/ }).click();
  await page.getByRole('button', { name: 'Buka meja & pesan' }).click();
  const d = await pick(page, 'Pesanan · Meja 1', [
    ['Es Kopi Susu', 2],
    ['Nasi Goreng', 1],
  ]);
  const nasi = d.locator('.cart-line', { hasText: 'Nasi Goreng' });
  await nasi.getByRole('button', { name: '+ Catatan' }).click();
  await nasi.getByLabel('Catatan untuk dapur/bar').fill('tidak pedas');
  await expect(d.locator('.cart-foot')).toContainText('3 item');
  await expect(d.locator('.cart-foot')).toContainText('Rp72.000');
  await shot(page, '23-pilih-menu');
  await d.getByRole('button', { name: 'Kirim ke dapur/bar' }).click();
  await expect(d).toBeHidden();
  await expect(page.getByTestId('bill-total')).toHaveText('Rp72.000');

  // Antrean: makanan & minuman terpisah, item baru bertanda BARU, catatan tampil
  const food = page.getByRole('region', { name: 'Antrean Makanan' });
  const drink = page.getByRole('region', { name: 'Antrean Minuman' });
  await expect(food.getByText('Nasi Goreng')).toBeVisible();
  await expect(food.getByText('“tidak pedas”')).toBeVisible();
  await expect(drink.getByText('Es Kopi Susu')).toBeVisible();
  await expect(drink.getByText('BARU', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Meja 1, Terisi, Rp72\.000/ })).toBeVisible();
  await shot(page, '24-kasir-meja-terisi');

  await drink.getByRole('checkbox', { name: /Tandai selesai: 2 Es Kopi Susu, Meja 1/ }).click();
  await expect(drink.getByRole('checkbox', { name: /Batalkan tanda selesai: 2 Es Kopi Susu/ })).toHaveAttribute('aria-checked', 'true');
  await expect(drink.getByText('0 menunggu')).toBeVisible();

  // Pesanan tambahan masuk ke tagihan yang sama
  await page.getByRole('button', { name: 'Tambah pesanan' }).click();
  const d2 = await pick(page, 'Pesanan · Meja 1', [['Kentang Goreng', 1]]);
  await d2.getByRole('button', { name: 'Kirim ke dapur/bar' }).click();
  await expect(d2).toBeHidden();
  await expect(page.getByText('Pesanan ke-2').first()).toBeVisible();
  await expect(page.getByTestId('bill-total')).toHaveText('Rp92.000');

  // Batal item dengan alasan
  await page.getByRole('button', { name: /1 Kentang Goreng\. Ketuk untuk batal/ }).click();
  const item = page.getByRole('dialog', { name: 'Kentang Goreng' });
  await item.getByRole('button', { name: 'Batalkan 1 item' }).click();
  await expect(item.getByText('Pilih alasan.')).toBeVisible();
  await item.getByRole('radio', { name: 'Stok habis' }).check();
  await shot(page, '25-batal-item');
  await item.getByRole('button', { name: 'Batalkan 1 item' }).click();
  await expect(item).toBeHidden();
  await expect(page.getByTestId('bill-total')).toHaveText('Rp72.000');
  await expect(page.locator('.bill-view').getByText(/1 dibatalkan \(Stok habis\)/)).toBeVisible();

  // Diskon tagihan 10% dengan alasan, ada pratinjau
  await page.locator('.bill-actions').getByRole('button', { name: 'Diskon' }).click();
  const disc = page.getByRole('dialog', { name: 'Diskon tagihan · Meja 1' });
  await disc.getByLabel('Diskon (%)').fill('10');
  await expect(disc.locator('.preview-box')).toContainText('Rp64.800');
  await disc.getByLabel('Alasan diskon').fill('Promo member');
  await disc.getByRole('button', { name: 'Terapkan diskon' }).click();
  await expect(page.getByTestId('bill-total')).toHaveText('Rp64.800');

  // Cetak tagihan (belum lunas)
  await page.getByRole('button', { name: 'Cetak tagihan' }).click();
  await expect.poll(async () => (await receipts(page)).length).toBe(1);
  expect((await receipts(page))[0]).toContain('TAGIHAN (BELUM LUNAS)');

  // Bayar tunai, uang 100.000, kembalian 35.200 (tanpa pembulatan)
  await page.getByRole('button', { name: 'Bayar Rp64.800' }).click();
  const pay = page.getByRole('dialog', { name: 'Bayar · Meja 1' });
  await pay.getByLabel('Uang diterima', { exact: true }).fill('50000');
  await expect(pay.locator('.change-line')).toContainText('Kurang Rp14.800');
  await expect(pay.getByRole('button', { name: 'Terima tunai Rp64.800' })).toBeDisabled();
  await pay.getByRole('button', { name: 'Rp100.000' }).click();
  await expect(pay.locator('.change-line')).toContainText('Kembalian Rp35.200');
  await shot(page, '26-bayar-tunai');
  await pay.getByRole('button', { name: 'Terima tunai Rp64.800' }).click();
  const done = page.getByRole('dialog', { name: 'Lunas · Meja 1' });
  await expect(done.getByTestId('change-amount')).toHaveText('Rp35.200');
  await shot(page, '27-lunas');
  await done.getByRole('button', { name: 'Cetak struk' }).click();
  await expect.poll(async () => (await receipts(page)).length).toBe(2);
  const receipt = (await receipts(page))[1]!;
  expect(receipt).toContain('STRUK PEMBAYARAN');
  expect(receipt).toContain('Kopi Teras');
  expect(receipt).toContain('Rp64.800');
  expect(receipt).not.toContain('CETAK ULANG');
  await done.getByRole('button', { name: 'Meja perlu dibersihkan' }).click();
  await expect(done.getByRole('button', { name: 'Ditandai perlu dibersihkan' })).toBeDisabled();
  await done.getByRole('button', { name: 'Selesai' }).click();

  // Tagihan lunas terkunci: tidak ada tombol ubah, meja kembali bisa dipakai
  await expect(page.locator('.bill-head')).toContainText('Lunas');
  await expect(page.getByRole('button', { name: 'Tambah pesanan' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Meja 1, Perlu dibersihkan/ })).toBeVisible();
  expect(problems).toEqual([]);
});

test('takeaway bayar QRIS (dicek manual) dan meja lain bayar split tunai + QRIS', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, OWNER);
  await page.goto('/kasir');

  await page.getByRole('button', { name: 'Takeaway baru' }).click();
  const d = page.getByRole('dialog', { name: 'Pesanan · Takeaway baru' });
  await d.getByLabel('Nama pelanggan (opsional)').fill('Budi');
  await pick(page, 'Pesanan · Takeaway baru', [['Es Kopi Susu', 1]]);
  await d.getByRole('button', { name: 'Kirim ke dapur/bar' }).click();
  await expect(page.locator('.bill-head')).toContainText('Takeaway · Budi');
  await page.getByRole('button', { name: 'Bayar Rp22.000' }).click();
  const pay = page.getByRole('dialog', { name: 'Bayar · Takeaway · Budi' });
  await pay.getByRole('radio', { name: 'QRIS' }).click();
  await pay.getByRole('button', { name: 'Catat QRIS Rp22.000' }).click();
  // QRIS belum dianggap lunas sampai dicek
  await expect(pay.getByText('QRIS menunggu dicek')).toBeVisible();
  await shot(page, '28-qris-menunggu');
  await pay.getByRole('button', { name: 'Sudah masuk' }).click();
  await expect(page.getByRole('dialog', { name: 'Lunas · Takeaway · Budi' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Lunas · Takeaway · Budi' }).getByRole('button', { name: 'Selesai' }).click();

  await page.getByRole('button', { name: /^Meja 2, Kosong/ }).click();
  await page.getByRole('button', { name: 'Buka meja & pesan' }).click();
  const d2 = await pick(page, 'Pesanan · Meja 2', [
    ['Nasi Goreng', 1],
    ['Es Kopi Susu', 1],
  ]);
  await d2.getByRole('button', { name: 'Kirim ke dapur/bar' }).click();
  await expect(page.getByTestId('bill-total')).toHaveText('Rp50.000');
  await page.getByRole('button', { name: 'Bayar Rp50.000' }).click();
  const split = page.getByRole('dialog', { name: 'Bayar · Meja 2' });
  await split.getByLabel('Nominal yang dibayar dengan metode ini').fill('20000');
  await split.getByRole('button', { name: 'Uang pas' }).click();
  await split.getByRole('button', { name: 'Terima tunai Rp20.000' }).click();
  await expect(split.getByTestId('pay-remaining')).toHaveText('Rp30.000');
  await split.getByRole('radio', { name: 'QRIS' }).click();
  await split.getByRole('button', { name: 'Catat QRIS Rp30.000' }).click();
  await split.getByRole('button', { name: 'Sudah masuk' }).click();
  await expect(page.getByRole('dialog', { name: 'Lunas · Meja 2' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Lunas · Meja 2' }).getByRole('button', { name: 'Selesai' }).click();
  await expect(page.locator('.bill-view')).toContainText('Tunai');
  await expect(page.locator('.bill-view')).toContainText('QRIS');
  expect(problems).toEqual([]);
});

test('riwayat (cetak ulang bertanda) dan laporan penjualan harian', async ({ page }) => {
  const problems = watchConsole(page);
  await stubPrint(page);
  await loginHome(page, OWNER);
  await page.getByRole('navigation', { name: 'Menu utama' }).getByRole('link', { name: 'Riwayat Transaksi' }).click();
  await expect(page.getByText('3 transaksi lunas · Rp136.800')).toBeVisible();
  await shot(page, '29-riwayat');
  await page.getByRole('button', { name: /^Meja 1 Lunas/ }).click();
  const det = page.getByRole('dialog', { name: /Meja 1 · / });
  await expect(det.getByText('Promo member')).toBeVisible();
  await det.getByRole('button', { name: 'Cetak ulang struk' }).click();
  await expect.poll(async () => (await receipts(page)).length).toBe(1);
  expect((await receipts(page))[0]).toContain('CETAK ULANG');
  await det.getByRole('button', { name: 'Tutup' }).click();

  await page.getByRole('navigation', { name: 'Menu utama' }).getByRole('link', { name: 'Laporan Penjualan' }).click();
  await expect(page.getByTestId('kpi-sales')).toHaveText('Rp136.800');
  const methods = page.locator('.card', { hasText: 'Per metode bayar' });
  await expect(methods).toContainText('Rp84.800'); // tunai 64.800 + 20.000
  await expect(methods).toContainText('Rp52.000'); // QRIS 22.000 + 30.000
  const cx = page.locator('.card', { hasText: 'Laporan pembatalan item' });
  await expect(cx.getByText('Stok habis')).toBeVisible();
  await shot(page, '30-laporan');
  expect(problems).toEqual([]);
});

test('tablet bersama: Owner mendaftarkan tablet, karyawan membuat PIN, lalu ganti pengguna dengan PIN', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, OWNER);
  await page.getByRole('navigation', { name: 'Menu utama' }).getByRole('link', { name: 'Tablet POS' }).click();
  await page.getByRole('button', { name: 'Jadikan perangkat ini Tablet POS' }).click();
  await expect(page.getByText('Terdaftar sebagai "Tablet Kasir"')).toBeVisible();
  await page.getByRole('button', { name: /Ganti pengguna/ }).click();

  // Belum ada yang punya PIN → form password + petunjuk
  await expect(page.getByText('Tablet POS: Tablet Kasir')).toBeVisible();
  await page.getByLabel('Username').fill(STAFF.username);
  await page.getByLabel('Password').fill(STAFF.password);
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page.getByText('Buat PIN untuk tablet ini')).toBeVisible();
  await page.getByRole('link', { name: 'Buat PIN di Akun Saya' }).click();
  await page.getByLabel('Password Anda (konfirmasi)').fill(STAFF.password);
  await page.getByLabel('PIN baru').fill('123456');
  await page.getByLabel('Ulangi PIN').fill('123456');
  await page.getByRole('button', { name: 'Simpan PIN' }).click();
  await expect(page.getByText('PIN tidak boleh angka berurutan.')).toBeVisible();
  await page.getByLabel('Password Anda (konfirmasi)').fill(STAFF.password);
  await page.getByLabel('PIN baru').fill('258036');
  await page.getByLabel('Ulangi PIN').fill('258036');
  await page.getByRole('button', { name: 'Simpan PIN' }).click();
  await expect(page.getByText('PIN aktif.')).toBeVisible();
  await page.getByRole('button', { name: /Ganti pengguna/ }).click();

  await expect(page.getByRole('heading', { name: 'Siapa yang bertugas?' })).toBeVisible();
  await shot(page, '31-pilih-pengguna');
  await page.getByRole('button', { name: STAFF.name }).click();
  for (const k of '111111') await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.getByText(/PIN salah\. Sisa percobaan: 4/)).toBeVisible();
  await shot(page, '32-pin-salah');
  await page.keyboard.type('258036');
  await expect(page.getByRole('heading', { name: `Halo, ${STAFF.name}` })).toBeVisible();

  // Kasir masuk ke layar kasir; tagihan lunas tetap hanya-baca
  await page.getByRole('link', { name: /Kasir/ }).first().click();
  await expect(page.getByRole('region', { name: 'Antrean Makanan' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('tampilan ponsel: layar kasir menjadi tab tanpa scroll ke samping', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const problems = watchConsole(page);
  await loginHome(page, OWNER);
  await page.goto('/kasir');
  await expect(page.getByRole('tab', { name: 'Meja' })).toBeVisible();
  await page.getByRole('button', { name: /^Meja 3, Kosong/ }).click();
  await expect(page.getByRole('button', { name: 'Buka meja & pesan' })).toBeVisible();
  await page.getByRole('button', { name: 'Buka meja & pesan' }).click();
  const d = await pick(page, 'Pesanan · Meja 3', [['Nasi Goreng', 1]]);
  await d.getByRole('radio', { name: /Pesanan \(1\)/ }).click();
  await expect(d.getByRole('button', { name: 'Kirim ke dapur/bar' })).toBeVisible();
  await shot(page, '33-ponsel-pesanan');
  await d.getByRole('button', { name: 'Kirim ke dapur/bar' }).click();
  await expect(page.getByTestId('bill-total')).toHaveText('Rp28.000');
  await page.getByRole('tab', { name: /Antrean/ }).click();
  // Pesanan lunas yang belum dimasak tetap di antrean; ambil baris Meja 3.
  await expect(page.getByRole('region', { name: 'Antrean Makanan' }).locator('.qrow', { hasText: 'Meja 3' })).toContainText('Nasi Goreng');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, '34-ponsel-antrean');
  expect(problems).toEqual([]);
  await ctx.close();
});
