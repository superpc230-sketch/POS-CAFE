import { expect, test, type Page } from '@playwright/test';
import { loginHome, OWNER, shot, STAFF, watchConsole } from './helpers';

/**
 * Alur Fase 3 (inventaris & pembelian) di browser, melanjutkan data fase0–fase2 (menu "Es Kopi Susu" Rp22.000).
 * Angka uji: Susu UHT 1 karton = 12.000 ml seharga Rp216.000 → modal Rp18/ml;
 * Kopi bubuk 1 kg = 1.000 g seharga Rp180.000 → modal Rp180/g. Resep Es Kopi Susu = 150 ml susu + 18 g kopi → HPP Rp5.940.
 * Nominal ini hanya data uji, bukan harga sungguhan.
 */
test.describe.configure({ mode: 'serial' });

const nav = (page: Page) => page.getByRole('navigation', { name: 'Menu utama' });
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Stok & pembelian' });

/** Foto JPEG kecil yang benar-benar bisa dibuka browser (dibuat dari canvas). */
async function samplePhoto(page: Page): Promise<Buffer> {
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

async function newStockItem(page: Page, name: string, category: string, baseUnit: string) {
  await page.getByRole('button', { name: 'Barang baru' }).click();
  const d = page.getByRole('dialog', { name: 'Barang stok baru' });
  await d.getByLabel('Nama barang').fill(name);
  await d.getByLabel('Kategori').fill(category);
  await d.getByLabel('Satuan dasar').fill(baseUnit);
  await d.getByRole('button', { name: 'Simpan' }).click();
  await expect(d).toBeHidden();
  // Owner langsung dibawa ke halaman barang untuk setup
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.getByText('Menunggu setup Owner').first()).toBeVisible();
}

test('Owner membuat barang stok, satuan beli, batas minimum, lalu resep menu', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, OWNER);
  await nav(page).getByRole('link', { name: 'Stok & Pembelian' }).click();
  await expect(page.getByText('Belum ada barang stok')).toBeVisible();

  await newStockItem(page, 'Susu UHT', 'Bahan minuman', 'ml');
  await page.getByRole('button', { name: 'Setup & aktifkan' }).click();
  let setup = page.getByRole('dialog', { name: 'Atur Susu UHT' });
  await setup.getByLabel('Batas minimum (ml)').fill('12000');
  await setup.getByRole('button', { name: 'Tambah satuan' }).click();
  await setup.getByLabel('Nama satuan').fill('karton');
  await setup.getByLabel('Isi 1 karton (ml)').fill('12000');
  await shot(page, '50-stok-setup');
  await setup.getByRole('button', { name: 'Simpan & aktifkan' }).click();
  await expect(setup).toBeHidden();
  await expect(page.getByText('1 karton')).toBeVisible();
  await expect(page.getByText('= 12.000 ml')).toBeVisible();

  await page.getByRole('link', { name: 'Stok', exact: true }).first().click();
  await newStockItem(page, 'Kopi bubuk', 'Bahan minuman', 'g');
  await page.getByRole('button', { name: 'Setup & aktifkan' }).click();
  setup = page.getByRole('dialog', { name: 'Atur Kopi bubuk' });
  await setup.getByRole('button', { name: '+ kg (= 1000 g)' }).click();
  await setup.getByRole('button', { name: 'Simpan & aktifkan' }).click();
  await expect(setup).toBeHidden();

  // Resep: bahan per porsi. Disimpan sebagai draf lalu disetujui menjadi versi 1.
  await page.getByRole('link', { name: 'Stok', exact: true }).first().click();
  await expect(page.locator('.list-row', { hasText: 'Kopi bubuk' })).toContainText('0 g');
  await shot(page, '51-stok-daftar');
  await tabs(page).getByRole('link', { name: 'Resep' }).click();
  await expect(page.getByText('menu aktif belum punya resep')).toBeVisible();
  await page.getByRole('link', { name: /Es Kopi Susu/ }).click();
  await page.getByRole('button', { name: 'Buat resep' }).click();
  await page.getByLabel('Bahan 1').selectOption({ label: 'Susu UHT' });
  await page.getByLabel('Per porsi (ml)').fill('150');
  await page.getByRole('button', { name: 'Tambah bahan' }).click();
  await page.getByLabel('Bahan 2').selectOption({ label: 'Kopi bubuk' });
  await page.getByLabel('Per porsi (g)').fill('18');
  await shot(page, '51b-resep-draf');
  await page.getByRole('button', { name: 'Simpan & setujui' }).click();
  await expect(page.getByRole('heading', { name: 'Resep berlaku (v1)' })).toBeVisible();
  await expect(page.locator('.card', { hasText: 'Resep berlaku (v1)' }).getByText('Susu UHT')).toBeVisible();

  // Stok susu 0 ≤ minimum → otomatis masuk daftar belanja
  await page.goto('/stok/belanja');
  await expect(page.locator('.list-row', { hasText: 'Susu UHT' }).getByText('Otomatis: stok menipis')).toBeVisible();
  expect(problems).toEqual([]);
});

test('karyawan mencatat barang datang + foto nota tanpa nominal; Owner mengisi nominal dari foto', async ({ browser }) => {
  const staffCtx = await browser.newContext();
  const staff = await staffCtx.newPage();
  const problems = watchConsole(staff);
  await loginHome(staff, STAFF);
  await nav(staff).getByRole('link', { name: 'Stok & Pembelian' }).click();
  // Karyawan melihat jumlah, tetapi tidak melihat nilai/modal
  await expect(staff.locator('.list-row', { hasText: 'Susu UHT' })).toContainText('0 ml');
  await expect(staff.getByText('Nilai stok (modal rata-rata)')).toHaveCount(0);

  await tabs(staff).getByRole('link', { name: 'Barang datang' }).click();
  await staff.getByRole('button', { name: 'Catat barang datang' }).click();
  const d = staff.getByRole('dialog', { name: 'Catat barang datang' });
  const rows = d.locator('.line-row');
  await rows.nth(0).getByLabel('Barang').selectOption({ label: 'Susu UHT' });
  await rows.nth(0).getByLabel('Satuan').selectOption({ label: 'karton (= 12.000 ml)' });
  await rows.nth(0).getByLabel('Jumlah (karton)').fill('1');
  await d.getByRole('button', { name: 'Tambah baris' }).click();
  await rows.nth(1).getByLabel('Barang').selectOption({ label: 'Kopi bubuk' });
  await rows.nth(1).getByLabel('Satuan').selectOption({ label: 'kg (= 1.000 g)' });
  await rows.nth(1).getByLabel('Jumlah (kg)').fill('1');
  await d.locator('input[type=file]').setInputFiles({ name: 'nota.jpg', mimeType: 'image/jpeg', buffer: await samplePhoto(staff) });
  await expect(d.getByRole('img', { name: 'Pratinjau foto' })).toBeVisible();
  await expect(d.getByText('Nominal (harga) tidak diisi di sini.')).toBeVisible();
  await shot(staff, '52-barang-datang');
  await d.getByRole('button', { name: 'Simpan & tambah stok' }).click();
  await expect(d).toBeHidden();
  const row = staff.locator('.list-row', { hasText: 'Susu UHT, Kopi bubuk' });
  await expect(row.getByText('Nominal belum diisi')).toBeVisible();
  await row.click();
  await expect(staff.getByRole('dialog').getByText('Nominal akan diisi Owner atau orang yang diberi izin.')).toBeVisible();
  await expect(staff.getByRole('dialog').getByRole('button', { name: 'Simpan nominal' })).toHaveCount(0);
  expect(problems).toEqual([]);
  await staffCtx.close();

  // Owner: nota yang belum bernominal tampil lebih dulu; isi dari foto
  const ownerCtx = await browser.newContext();
  const page = await ownerCtx.newPage();
  const ownerProblems = watchConsole(page);
  await loginHome(page, OWNER);
  await expect(page.getByRole('link', { name: '1 nota barang datang belum diisi nominalnya' })).toBeVisible();
  await page.getByRole('link', { name: '1 nota barang datang belum diisi nominalnya' }).click();
  await expect(page.getByRole('radio', { name: 'Nominal belum diisi (1)' })).toBeVisible();
  await page.locator('.list-row', { hasText: 'Susu UHT, Kopi bubuk' }).click();
  const r = page.getByRole('dialog', { name: /^Barang datang · / });
  await expect(r.getByRole('button', { name: 'Lihat Foto nota' })).toBeVisible();
  await r.getByLabel('Nominal Susu UHT').fill('216000');
  await r.getByLabel('Nominal Kopi bubuk').fill('180000');
  await expect(r.locator('tfoot')).toContainText('Rp396.000');
  await r.getByLabel('Dibayar dari').selectOption({ label: 'Kas kecil' });
  await shot(page, '53-isi-nominal');
  await r.getByRole('button', { name: 'Simpan nominal' }).click();
  await expect(r.getByText('Final')).toBeVisible();
  await expect(r.getByText('Kas kecil')).toBeVisible();
  await r.getByRole('button', { name: 'Selesai' }).click();

  // Modal rata-rata & HPP resep terhitung dari nominal nota
  await page.goto('/stok');
  await expect(page.locator('.list-row', { hasText: 'Susu UHT' })).toContainText('12.000 ml');
  await expect(page.getByText('Nilai stok (modal rata-rata)')).toBeVisible();
  await page.goto('/stok/resep');
  await expect(page.locator('.list-row', { hasText: 'Es Kopi Susu' })).toContainText('HPP Rp5.940');
  expect(ownerProblems).toEqual([]);
  await ownerCtx.close();
});

test('pesanan memotong stok sesuai resep; kasir diberi tahu stok menipis tanpa diblokir', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, STAFF);
  await page.goto('/kasir');
  await page.getByRole('button', { name: 'Takeaway baru' }).click();
  const d = page.getByRole('dialog', { name: 'Pesanan · Takeaway baru' });
  await d.getByLabel('Nama pelanggan (opsional)').fill('Sari');
  await d.locator('.menu-tile', { hasText: 'Es Kopi Susu' }).click();
  await d.getByRole('button', { name: 'Kirim ke dapur/bar' }).click();
  await expect(page.locator('.bill-head')).toContainText('Takeaway · Sari');
  await expect(page.getByText('Pesanan terkirim. Cek bahan: Susu UHT (menipis, sisa 11.850 ml).')).toBeVisible();
  await shot(page, '54-peringatan-stok');

  await page.goto('/stok');
  await expect(page.locator('.list-row', { hasText: 'Susu UHT' })).toContainText('11.850 ml');
  await expect(page.locator('.list-row', { hasText: 'Kopi bubuk' })).toContainText('982 g');
  await page.locator('.list-row', { hasText: 'Susu UHT' }).click();
  const ledger = page.locator('table').first();
  await expect(ledger).toContainText('Terpakai pesanan');
  await expect(ledger).toContainText('−150');
  await expect(ledger).toContainText('Barang datang');
  await expect(ledger).toContainText('+12.000');
  expect(problems).toEqual([]);
});

test('waste: karyawan melapor dengan kategori, Owner menyetujui, nilai masuk ringkasan', async ({ browser }) => {
  const staffCtx = await browser.newContext();
  const staff = await staffCtx.newPage();
  await loginHome(staff, STAFF);
  await staff.goto('/stok/waste');
  await staff.getByRole('button', { name: 'Laporkan waste' }).click();
  const d = staff.getByRole('dialog', { name: 'Laporkan waste / pemakaian internal' });
  await d.getByLabel('Barang').selectOption({ label: 'Susu UHT' });
  await d.getByLabel('Jumlah (ml)').fill('500');
  await d.getByLabel('Kategori').selectOption({ label: 'Tumpah / jatuh' });
  await expect(d.getByText('Dicatat sebagai: Kerugian (waste).')).toBeVisible();
  await d.getByRole('button', { name: 'Kirim laporan' }).click();
  await expect(d).toBeHidden();
  await expect(staff.locator('.list-row', { hasText: 'Susu UHT' }).getByText('Menunggu persetujuan')).toBeVisible();
  // Stok belum berubah sebelum disetujui
  await staff.goto('/stok');
  await expect(staff.locator('.list-row', { hasText: 'Susu UHT' })).toContainText('11.850 ml');
  await staffCtx.close();

  const ownerCtx = await browser.newContext();
  const page = await ownerCtx.newPage();
  const problems = watchConsole(page);
  await loginHome(page, OWNER);
  await page.getByRole('link', { name: '1 laporan waste menunggu persetujuan' }).click();
  await page.locator('.list-row', { hasText: 'Susu UHT' }).getByRole('button', { name: 'Periksa' }).click();
  const dec = page.getByRole('dialog', { name: 'Periksa laporan · Susu UHT' });
  await expect(dec.getByText('Rp9.000')).toBeVisible();
  await shot(page, '55-waste-periksa');
  await dec.getByRole('button', { name: 'Setujui', exact: true }).last().click();
  await expect(dec).toBeHidden();
  await expect(page.getByText('Tidak ada laporan yang menunggu')).toBeVisible();
  await page.getByRole('radio', { name: 'Ringkasan nilai' }).click();
  await expect(page.locator('.kpi', { hasText: 'Kerugian (waste)' })).toContainText('Rp9.000');
  await page.goto('/stok');
  await expect(page.locator('.list-row', { hasText: 'Susu UHT' })).toContainText('11.350 ml');
  expect(problems).toEqual([]);
  await ownerCtx.close();
});

test('belanja: daftar otomatis + manual → pengajuan → disetujui Owner → catat barang datang', async ({ browser }) => {
  const staffCtx = await browser.newContext();
  const staff = await staffCtx.newPage();
  const problems = watchConsole(staff);
  await loginHome(staff, STAFF);
  await staff.goto('/stok/belanja');
  await staff.getByRole('button', { name: 'Tambah barang' }).click();
  const add = staff.getByRole('dialog', { name: 'Tambah ke daftar belanja' });
  await add.getByRole('radio', { name: 'Barang lain' }).click();
  await add.getByLabel('Nama barang').fill('Gula aren');
  await add.getByLabel('Jumlah (opsional)').fill('2');
  await add.getByLabel('Satuan').fill('kg');
  await add.getByRole('button', { name: 'Tambahkan' }).click();
  await expect(add).toBeHidden();
  await staff.getByRole('checkbox', { name: 'Pilih Susu UHT' }).check();
  await staff.getByRole('checkbox', { name: 'Pilih Gula aren' }).check();
  await staff.getByRole('button', { name: 'Ajukan pembelian (2)' }).click();
  const req = staff.getByRole('dialog', { name: 'Ajukan pembelian' });
  const susu = req.locator('.line-row', { hasText: 'Susu UHT' });
  await susu.getByLabel('Jumlah').fill('2');
  await susu.getByLabel('Satuan').fill('karton');
  await req.getByRole('button', { name: 'Kirim pengajuan' }).click();
  await expect(req).toBeHidden();
  const pr = staff.locator('.list-row', { hasText: 'Gula aren 2 kg' });
  await expect(pr.getByText('Menunggu persetujuan')).toBeVisible();
  await expect(staff.getByText('Daftar belanja kosong.')).toBeVisible();
  await shot(staff, '56-pengajuan');

  const ownerCtx = await browser.newContext();
  const page = await ownerCtx.newPage();
  await loginHome(page, OWNER);
  await page.getByRole('link', { name: '1 pengajuan pembelian menunggu persetujuan' }).click();
  await page.locator('.list-row', { hasText: 'Gula aren' }).getByRole('button', { name: 'Periksa' }).click();
  const dec = page.getByRole('dialog', { name: /^Periksa PB-/ });
  await dec.getByRole('button', { name: 'Setujui', exact: true }).last().click();
  await expect(dec).toBeHidden();
  await ownerCtx.close();

  // Pengaju melihat pembelian disetujui lalu mencatat barang datang dari pengajuan itu
  await staff.reload();
  const approved = staff.locator('.list-row', { hasText: 'Gula aren 2 kg' });
  await expect(approved.getByText('Disetujui — silakan beli')).toBeVisible();
  await approved.getByRole('link', { name: 'Catat barang datang' }).click();
  const form = staff.getByRole('dialog', { name: 'Catat barang datang' });
  await expect(form.getByLabel('Dari pengajuan pembelian (opsional)')).toHaveValue(/.+/);
  await expect(form.locator('.line-row').first().getByLabel('Barang')).toHaveValue(/.+/);
  await form.getByRole('button', { name: 'Batal' }).click();
  expect(problems).toEqual([]);
  await staffCtx.close();
});

test('stock opname: hitung fisik (jumlah sistem terlihat), kirim, Owner setujui → stok disamakan', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, OWNER);
  await page.goto('/stok/opname');
  await page.getByRole('button', { name: 'Mulai stock opname' }).click();
  await page.getByRole('dialog', { name: 'Mulai stock opname' }).getByRole('button', { name: 'Mulai' }).click();
  await expect(page.getByText('0/2 dihitung')).toBeVisible();
  const line = page.locator('tr', { hasText: 'Susu UHT' });
  await expect(line).toContainText('11.350 ml');
  await line.getByLabel('Hitungan fisik Susu UHT').fill('11000');
  await expect(line).toContainText('−350');
  await line.getByLabel('Keterangan Susu UHT').fill('tumpah belum dilaporkan');
  await shot(page, '57-opname-hitung');
  await page.getByRole('button', { name: 'Kirim untuk disetujui' }).click();
  await expect(page.getByText('Periksa selisih sebelum menyetujui')).toBeVisible();
  await page.getByRole('button', { name: 'Setujui / tolak' }).click();
  const dec = page.getByRole('dialog', { name: 'Keputusan stock opname' });
  await expect(dec.getByText('1 barang berselisih akan disesuaikan.', { exact: false })).toBeVisible();
  await dec.getByRole('button', { name: 'Setujui', exact: true }).last().click();
  await expect(dec).toBeHidden();
  await expect(page.getByText(/^Disetujui oleh/)).toBeVisible();

  await page.goto('/stok');
  await expect(page.locator('.list-row', { hasText: 'Susu UHT' })).toContainText('11.000 ml');
  // Kopi tidak dihitung → tidak disesuaikan
  await expect(page.locator('.list-row', { hasText: 'Kopi bubuk' })).toContainText('982 g');
  await page.locator('.list-row', { hasText: 'Susu UHT' }).click();
  await expect(page.locator('table').first()).toContainText('Stock opname');
  await shot(page, '58-riwayat-stok');
  expect(problems).toEqual([]);
});

test('tampilan ponsel: halaman stok tidak scroll ke samping', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await loginHome(page, OWNER);
  for (const path of ['/stok', '/stok/barang-datang', '/stok/waste', '/stok/belanja', '/stok/opname', '/stok/resep']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Stok & Pembelian' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await page.goto('/stok');
  await page.locator('.list-row', { hasText: 'Susu UHT' }).click();
  await expect(page.getByRole('heading', { name: 'Susu UHT' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, '59-ponsel-stok');
  await ctx.close();
});
