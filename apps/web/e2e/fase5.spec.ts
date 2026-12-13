import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { loginHome, OWNER, samplePhoto, shot, STAFF, watchConsole } from './helpers';

/**
 * Alur Fase 5 (booking, DP, karaoke, aset) di browser, melanjutkan data fase0–fase4.
 * Kas laci awal fase ini Rp120.000 (hasil closing fase4). Nominal & tarif di sini hanya data uji:
 * DP tunai 50.000 → kas 170.000; DP dipakai 22.000 (Es Kopi Susu); sisa 28.000 dikembalikan tunai → kas 142.000.
 * Tarif ekstensi karaoke 60.000/jam (uji) → 30 menit = 30.000.
 */
test.describe.configure({ mode: 'serial' });

const nav = (page: Page) => page.getByRole('navigation', { name: 'Menu utama' });
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Booking & karaoke' });

async function as(browser: Browser, user: typeof OWNER) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const problems = watchConsole(page);
  await loginHome(page, user);
  return { ctx, page, problems };
}

/** Tanggal & jam lokal cafe (WIB) untuk "sekarang + menit". */
function wib(offsetMin: number) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(Date.now() + offsetMin * 60_000)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

async function selectByText(select: Locator, text: string) {
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value!);
}

const start = wib(20); // kunci slot (mulai − 30 menit persiapan) sudah berlaku sekarang
const end = wib(140);
let code = '';

test('Owner: isi pengaturan booking & karaoke, lalu daftar aset awal', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, OWNER);
  await page.goto('/pengaturan');
  const card = page.locator('.card', { hasText: 'Booking & karaoke' });
  await expect(card.getByLabel('Waktu persiapan (menit)')).toHaveValue('30');
  await expect(card.getByLabel('DP standar (%)')).toHaveValue('50');
  await expect(card.getByLabel('Minimum order karaoke (sebelum pajak)')).toHaveValue('200.000');
  await expect(card.getByLabel('Tarif ekstensi karaoke per jam')).toHaveValue('');
  await card.getByLabel('Tarif ekstensi karaoke per jam').fill('60000');
  await card.getByRole('button', { name: 'Simpan aturan booking & karaoke' }).click();
  await expect(page.getByText('Pengaturan booking & karaoke disimpan.')).toBeVisible();

  await nav(page).getByRole('link', { name: 'Booking & Karaoke' }).click();
  await expect(page.getByRole('heading', { name: 'Booking & Karaoke' })).toBeVisible();
  await tabs(page).getByRole('link', { name: 'Aset & kerusakan' }).click();
  await page.getByRole('button', { name: 'Isi daftar aset awal' }).click();
  await expect(page.locator('.list-row', { hasText: 'Mikrofon 4' })).toContainText('Tersedia');
  await expect(page.locator('.kpi', { hasText: 'Mikrofon siap pakai' })).toContainText('4 / 4');
  await expect(nav(page).getByRole('link', { name: 'Booking & Karaoke' })).toHaveClass(/active/);
  expect(problems).toEqual([]);
});

test('kasir: booking meja jadi Draft, DP tunai masuk kas laci; kasir tidak bisa memverifikasi', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, STAFF);
  await nav(page).getByRole('link', { name: 'Booking & Karaoke' }).click();
  await page.getByRole('button', { name: 'Booking baru' }).click();
  const f = page.getByRole('dialog', { name: 'Booking baru' });
  await f.getByLabel('Meja').selectOption({ label: 'Meja 2' });
  await f.getByLabel('Tanggal').fill(start.date);
  await f.getByLabel('Jam mulai').fill(start.time);
  await f.getByLabel('Jam selesai').fill(end.time);
  await f.getByLabel('Nama pemesan').fill('Bu Sari');
  await f.getByLabel('No. HP / WA (opsional)').fill('0812 3456 7890');
  await f.getByLabel('Estimasi tagihan (opsional)').fill('100000');
  await expect(f.getByText('DP standar 50% = Rp50.000')).toBeVisible();
  await shot(page, '70-booking-baru');
  await f.getByRole('button', { name: 'Simpan sebagai Draft' }).click();
  await expect(f).toBeHidden();

  const det = page.getByRole('dialog', { name: /^Booking BK-/ });
  await expect(det).toContainText('Belum Confirmed — slot belum dikunci');
  code = ((await det.getByRole('heading').first().textContent()) ?? '').replace('Booking ', '').trim();
  expect(code).toMatch(/^BK-\d{6}-\d{2}$/);
  await det.getByRole('button', { name: 'Catat DP' }).click();
  const dp = page.getByRole('dialog', { name: `Catat DP · ${code}` });
  await dp.getByRole('radio', { name: 'Tunai di cafe' }).click();
  await expect(dp.getByLabel('Nominal DP')).toHaveValue('50.000');
  await dp.getByRole('button', { name: 'Simpan DP' }).click();
  await expect(dp).toBeHidden();
  const row = det.getByRole('region', { name: 'Uang muka (DP)' }).locator('.list-row', { hasText: 'Tunai di cafe' });
  await expect(row).toContainText('Belum diverifikasi');
  await expect(row.getByRole('button', { name: 'Verifikasi' })).toHaveCount(0);
  await shot(page, '71-booking-draft-dp');
  await det.getByRole('button', { name: 'Tutup' }).click();
  await expect(page.locator('.list-row', { hasText: 'Bu Sari' })).toContainText('Draft');

  await page.goto('/kas');
  await expect(page.getByTestId('cash-expected')).toHaveText('Rp170.000');
  await expect(page.locator('.sum-row', { hasText: '+ DP booking tunai' })).toContainText('+Rp50.000');
  expect(problems).toEqual([]);
});

test('Owner memverifikasi DP → Confirmed; meja Dipesan di Kasir dan tidak bisa dibuka biasa', async ({ browser }) => {
  const owner = await as(browser, OWNER);
  const page = owner.page;
  await page.getByRole('link', { name: '1 DP booking menunggu verifikasi' }).click();
  await expect(page).toHaveURL(/\/booking\/perlu-tindakan$/);
  await page.locator('.list-row', { hasText: 'Bu Sari' }).click();
  const det = page.getByRole('dialog', { name: `Booking ${code}` });
  await det.getByRole('region', { name: 'Uang muka (DP)' }).locator('.list-row', { hasText: 'Tunai di cafe' }).getByRole('button', { name: 'Verifikasi' }).click();
  const v = page.getByRole('dialog', { name: /^Verifikasi DP DP-/ });
  await expect(v).toContainText('uang tunai ada di kas laci');
  await v.getByRole('button', { name: 'Uang sudah masuk' }).click();
  await expect(page.getByText(`DP terverifikasi. Booking ${code} Confirmed, slot dikunci.`)).toBeVisible();
  await expect(det).toContainText('Confirmed');
  await expect(det).toContainText('Slot terkunci mulai');
  await shot(page, '72-booking-confirmed');
  expect(owner.problems).toEqual([]);
  await owner.ctx.close();

  const staff = await as(browser, STAFF);
  await staff.page.goto('/kasir');
  const tile = staff.page.getByRole('button', { name: new RegExp(`^Meja 2, Dipesan, booking jam ${start.time.replace(':', '.')}`) });
  await expect(tile).toBeVisible();
  await tile.click();
  await expect(staff.page.getByText('Meja ini sedang dipesan')).toBeVisible();
  await expect(staff.page.getByRole('button', { name: 'Buka meja & pesan' })).toHaveCount(0);
  await shot(staff.page, '73-kasir-meja-dipesan');
  expect(staff.problems).toEqual([]);
  await staff.ctx.close();
});

test('pelanggan datang → tagihan di meja booking; DP dipakai sebagai pembayaran (bukan diskon) → lunas & booking Selesai', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, STAFF);
  await page.goto('/booking');
  await page.locator('.list-row', { hasText: 'Bu Sari' }).click();
  const det = page.getByRole('dialog', { name: `Booking ${code}` });
  await det.getByRole('radio', { name: 'Siap', exact: true }).click();
  await expect(page.getByText('Status persiapan disimpan.')).toBeVisible();
  await det.getByRole('button', { name: 'Pelanggan datang' }).click();
  const arrive = page.getByRole('dialog', { name: `Pelanggan datang · ${code}` });
  await expect(arrive.getByLabel('Meja')).toHaveValue(/.+/);
  await arrive.getByRole('button', { name: 'Buka tagihan' }).click();
  await expect(page.getByText('Pelanggan datang. Tagihan terhubung ke booking.')).toBeVisible();
  await det.getByRole('button', { name: 'Buka di Kasir' }).click();

  await expect(page).toHaveURL(/\/kasir$/);
  await page.getByRole('button', { name: /^Meja 2, Terisi/ }).click();
  await expect(page.locator('.bill-view')).toContainText(`Booking ${code}`);
  await expect(page.locator('.bill-view')).toContainText('Rp50.000');
  await page.getByRole('button', { name: 'Tambah pesanan' }).click();
  const order = page.getByRole('dialog', { name: 'Pesanan · Meja 2' });
  await order.locator('.menu-tile', { hasText: 'Es Kopi Susu' }).click();
  await order.getByRole('button', { name: 'Kirim ke dapur/bar' }).click();
  await expect(page.getByTestId('bill-total')).toHaveText('Rp22.000');
  await page.getByRole('button', { name: 'Pakai DP booking Rp22.000' }).click();
  const use = page.getByRole('dialog', { name: 'Pakai DP booking?' });
  await expect(use).toContainText('bukan diskon');
  await use.getByRole('button', { name: 'Pakai DP' }).click();
  await expect(page.getByText('DP dipakai. Tagihan lunas.')).toBeVisible();
  await expect(page.locator('.bill-head')).toContainText('Lunas');
  await expect(page.locator('.bill-view .pay')).toContainText('DP booking');
  await expect(page.getByTestId('bill-total')).toHaveText('Rp22.000'); // total tidak berkurang: DP bukan diskon
  await shot(page, '74-kasir-pakai-dp');

  await page.goto('/booking');
  await expect(page.locator('.list-row', { hasText: 'Bu Sari' })).toContainText('Selesai');
  expect(problems).toEqual([]);
});

test('Owner memutuskan sisa DP: dikembalikan tunai dari laci', async ({ page }) => {
  const problems = watchConsole(page);
  await loginHome(page, OWNER);
  await page.getByRole('link', { name: /booking menunggu keputusan Owner/ }).click();
  const row = page.locator('.list-row', { hasText: 'Bu Sari' });
  await expect(row).toContainText('Sisa DP menunggu keputusan Owner');
  await row.click();
  const det = page.getByRole('dialog', { name: `Booking ${code}` });
  await expect(det).toContainText('Sisa DP Rp28.000 belum diputuskan');
  await det.getByRole('button', { name: 'Putuskan sisa DP' }).click();
  const s = page.getByRole('dialog', { name: `Sisa DP · ${code}` });
  await expect(s.getByLabel('Dikembalikan ke pelanggan')).toHaveValue('28.000');
  await s.getByLabel('Alasan').fill('pelanggan minta sisa DP dikembalikan');
  await s.getByRole('button', { name: 'Simpan keputusan' }).click();
  await expect(s).toBeHidden();
  await expect(det).toContainText('Dikembalikan Rp28.000');
  await det.getByRole('button', { name: 'Tutup' }).click();
  await expect(page.getByText('Tidak ada yang perlu ditindaklanjuti')).toBeVisible();

  await page.goto('/kas');
  await expect(page.getByTestId('cash-expected')).toHaveText('Rp142.000');
  await expect(page.locator('.sum-row', { hasText: '− Pengembalian DP tunai' })).toContainText('−Rp28.000');
  expect(problems).toEqual([]);
});

test('karaoke: di bawah minimum order hanya Owner dengan alasan; ekstensi masuk tagihan tanpa diskon/pajak', async ({ browser }) => {
  const staff = await as(browser, STAFF);
  await staff.page.goto('/kasir');
  await staff.page.getByRole('button', { name: 'Takeaway baru' }).click();
  const order = staff.page.getByRole('dialog', { name: 'Pesanan · Takeaway baru' });
  await order.getByLabel('Nama pelanggan (opsional)').fill('Tim Karaoke');
  await order.locator('.menu-tile', { hasText: 'Es Kopi Susu' }).click();
  await order.getByRole('button', { name: 'Kirim ke dapur/bar' }).click();
  await expect(staff.page.locator('.bill-head')).toContainText('Takeaway · Tim Karaoke');

  await staff.page.goto('/booking/karaoke');
  await expect(staff.page.getByText('Tidak ada karaoke yang berjalan')).toBeVisible();
  await selectByText(staff.page.getByLabel('Tagihan'), 'Tim Karaoke');
  await expect(staff.page.getByText('Minimum order belum terpenuhi.')).toBeVisible();
  await expect(staff.page.getByRole('button', { name: 'Mulai karaoke' })).toBeDisabled();
  expect(staff.problems).toEqual([]);
  await staff.ctx.close();

  const owner = await as(browser, OWNER);
  const page = owner.page;
  await page.goto('/booking/karaoke');
  await selectByText(page.getByLabel('Tagihan'), 'Tim Karaoke');
  await page.getByLabel('Alasan mengizinkan').fill('pelanggan tetap, uji coba karaoke');
  await page.getByRole('button', { name: 'Mulai karaoke' }).click();
  const card = page.locator('.karaoke-card');
  await expect(card).toContainText('Takeaway · Tim Karaoke');
  await expect(card.getByRole('timer')).toHaveText(/^(1:00:00|59:\d\d|58:\d\d)$/);
  await expect(card).toContainText('Di bawah minimum order');
  await card.getByRole('button', { name: 'Catat ekstensi' }).click();
  const ext = page.getByRole('dialog', { name: 'Catat ekstensi · Takeaway · Tim Karaoke' });
  await ext.getByRole('radio', { name: '30 menit' }).click();
  await ext.getByRole('button', { name: 'Catat Rp30.000' }).click();
  await expect(page.getByText('Ekstensi dicatat dan masuk ke tagihan.')).toBeVisible();
  await expect(card).toContainText('Ekstensi 1 · 30 menit · Rp30.000');
  await shot(page, '75-karaoke-berjalan');

  await page.goto('/kasir');
  await page.locator('.tile', { hasText: 'Tim Karaoke' }).click();
  await expect(page.locator('.bill-sum')).toContainText('Ekstensi karaoke 1 · 30 menit');
  await expect(page.getByTestId('bill-total')).toHaveText('Rp52.000');

  await page.goto('/booking/karaoke');
  await page.locator('.karaoke-card').getByRole('button', { name: 'Akhiri karaoke' }).click();
  await page.getByRole('dialog', { name: 'Akhiri karaoke?' }).getByRole('button', { name: 'Akhiri karaoke' }).click();
  await expect(page.getByText('Karaoke selesai.')).toBeVisible();
  await expect(page.locator('.card', { hasText: 'Karaoke selesai (terbaru)' })).toContainText('Rp30.000');
  expect(owner.problems).toEqual([]);
  await owner.ctx.close();
});

test('aset: karyawan lapor kerusakan dengan foto; Owner menandai tidak bisa dipakai', async ({ browser }) => {
  const staff = await as(browser, STAFF);
  await staff.page.goto('/booking/aset');
  await staff.page.getByRole('button', { name: 'Lapor kerusakan' }).click();
  const d = staff.page.getByRole('dialog', { name: 'Lapor kerusakan aset' });
  await d.getByLabel('Aset').selectOption({ label: 'Mikrofon 2' });
  await d.getByLabel('Kerusakannya').fill('mic tidak bunyi, kabel putus');
  await d.locator('input[type=file]').setInputFiles({ name: 'mic.jpg', mimeType: 'image/jpeg', buffer: await samplePhoto(staff.page) });
  await expect(d.getByRole('img', { name: 'Pratinjau foto' })).toBeVisible();
  await d.getByRole('button', { name: 'Kirim laporan' }).click();
  await expect(d).toBeHidden();
  await expect(staff.page.locator('.list-row', { hasText: 'mic tidak bunyi' })).toContainText('Baru dilaporkan');
  // Biaya perbaikan & tindak lanjut hanya untuk Owner
  await expect(staff.page.getByRole('button', { name: 'Tindak lanjut' })).toHaveCount(0);
  expect(staff.problems).toEqual([]);
  await staff.ctx.close();

  const owner = await as(browser, OWNER);
  const page = owner.page;
  await page.getByRole('link', { name: '1 laporan kerusakan aset belum selesai' }).click();
  await page.locator('.list-row', { hasText: 'mic tidak bunyi' }).getByRole('button', { name: 'Tindak lanjut' }).click();
  const r = page.getByRole('dialog', { name: 'Tindak lanjut · Mikrofon 2' });
  await r.getByLabel('Status sekarang').selectOption({ label: 'Tidak bisa dipakai' });
  await r.getByLabel('Tindakan').fill('disimpan, menunggu servis');
  await r.getByRole('button', { name: 'Simpan' }).click();
  await expect(r).toBeHidden();
  await expect(page.locator('.list-row', { hasText: 'Mikrofon 2' }).first()).toContainText('Tidak bisa dipakai');
  await expect(page.locator('.kpi', { hasText: 'Mikrofon siap pakai' })).toContainText('3 / 4');
  await shot(page, '76-aset-kerusakan');
  expect(owner.problems).toEqual([]);
  await owner.ctx.close();
});

test('tampilan ponsel: halaman booking, karaoke, aset tidak scroll ke samping', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await loginHome(page, OWNER);
  for (const path of ['/booking', '/booking/perlu-tindakan', '/booking/karaoke', '/booking/aset']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Booking & Karaoke' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await page.goto('/booking');
  await shot(page, '77-ponsel-booking');
  await ctx.close();
});
