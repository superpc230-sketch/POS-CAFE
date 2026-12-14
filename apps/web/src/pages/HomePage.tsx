import { Link } from 'react-router';
import { formatDate } from '../lib/format';
import type { BookingSummary, FinanceHomeSummary, HrHomeSummary, InventorySummaryResponse, SyncIssueRow } from '@pos/shared';
import { api } from '../lib/api';
import { can, canResolveSync, useAuth, useMe } from '../lib/auth';
import { Icon, type IconName } from '../components/icons';
import { Alert, PageHeader, useLoad } from '../components/ui';
import { firstInventoryPath, invPerms } from './stock/common';
import { finPerms, firstFinancePath, type FinPerms } from './finance/common';
import { bkPerms, bookingMenuLabel, firstBookingPath, type BkPerms } from './booking/common';
import { hrPerms, type HrPerms } from './hr/common';

interface Shortcut {
  to: string;
  icon: IconName;
  title: string;
  desc: string;
  show: boolean;
}

export function HomePage() {
  const me = useMe();
  const { quick, tablet } = useAuth();
  const owner = me.user.isOwner;
  const inv = invPerms(me);
  const fin = finPerms(me);
  const bk = bkPerms(me);
  const hr = hrPerms(me, !!quick?.device || !!tablet);
  const pos = can(me, 'pos.order.manage') || can(me, 'pos.queue.check') || can(me, 'pos.payment.take');
  const all: Shortcut[] = [
    { to: '/kasir', icon: 'table', title: 'Kasir', desc: 'Meja, pesanan, antrean dapur/bar, pembayaran', show: pos },
    { to: '/riwayat', icon: 'receipt', title: 'Riwayat Transaksi', desc: 'Lihat tagihan & cetak ulang struk', show: can(me, 'pos.history.view') },
    { to: '/laporan', icon: 'chart', title: 'Laporan Penjualan', desc: 'Penjualan harian, menu terlaris, pembatalan', show: can(me, 'pos.reports.view') },
    { to: firstInventoryPath(inv), icon: 'box', title: 'Stok & Pembelian', desc: 'Stok, barang datang, waste, belanja, stock opname, resep', show: inv.any },
    { to: firstFinancePath(fin), icon: 'wallet', title: 'Kas & Keuangan', desc: 'Kas laci, uang belanja, closing, penggantian uang, laporan', show: fin.any },
    {
      to: firstBookingPath(bk),
      icon: 'calendar',
      title: bookingMenuLabel(bk),
      desc: bk.bookingPage ? 'Booking meja/acara dengan DP, karaoke, aset & kerusakan' : 'Laporkan aset yang rusak dengan foto',
      show: bk.any,
    },
    { to: '/akun', icon: 'clock', title: 'Absen masuk/pulang', desc: 'Absen, jadwal saya, slip gaji (di HP pribadi)', show: !!me.user.employeeId },
    { to: '/absensi', icon: 'clock', title: 'Absensi & Jadwal', desc: 'Absensi harian, jadwal kerja, izin/sakit/cuti', show: hr.attendancePage },
    { to: '/gaji', icon: 'cash', title: 'Gaji & Kasbon', desc: 'Slip gaji, lembur, bonus, kasbon (privat)', show: hr.payrollPage },
    { to: '/pengaturan/menu', icon: 'cup', title: 'Menu', desc: 'Kategori, menu, harga', show: owner },
    { to: '/pengaturan/meja', icon: 'table', title: 'Meja & Lantai', desc: 'Tambah dan atur meja', show: owner },
    { to: '/perangkat', icon: 'device', title: 'Tablet POS', desc: 'Tablet bersama, PIN, dan tablet untuk kasir saat internet mati', show: owner },
    { to: '/sinkron', icon: 'refresh', title: 'Sinkron Tablet', desc: 'Cek aksi tablet yang bermasalah saat dikirim', show: canResolveSync(me) },
    { to: '/karyawan', icon: 'users', title: 'Karyawan & Akun', desc: 'Tambah karyawan, buat akun, reset password', show: owner },
    { to: '/akses', icon: 'shield', title: 'Hak Akses', desc: 'Atur izin role dan wewenang approval', show: owner },
    { to: '/pengaturan', icon: 'settings', title: 'Pengaturan', desc: 'Nama cafe, pajak, struk, booking, karyawan & gaji', show: owner },
    { to: '/aktivitas', icon: 'list', title: 'Catatan Aktivitas', desc: 'Siapa melakukan apa dan kapan', show: can(me, 'audit.view') },
  ];
  const shortcuts = all.filter((s) => s.show);
  const needsPin = !!quick?.device && !!quick.me?.canUsePin && !quick.me.hasPin;
  const resolver = canResolveSync(me);
  const issues = useLoad(() => (resolver ? api.get<SyncIssueRow[]>('/pos/sync/issues?state=open') : Promise.resolve([])), [resolver]);
  const openIssues = issues.data?.length ?? 0;
  const stock = useLoad(() => (inv.any ? api.get<InventorySummaryResponse>('/inventory/summary') : Promise.resolve(null)), [inv.any]);
  const tasks = stock.data ? inventoryTasks(stock.data, inv) : [];
  const finance = useLoad(() => (fin.any ? api.get<FinanceHomeSummary>('/cash/summary') : Promise.resolve(null)), [fin.any]);
  const finTasks = finance.data ? financeTasks(finance.data, fin) : [];
  const booking = useLoad(() => (bk.any ? api.get<BookingSummary>('/bookings/summary') : Promise.resolve(null)), [bk.any]);
  const bkTasks = booking.data ? bookingTasks(booking.data, bk) : [];
  const hrSummary = useLoad(() => (hr.attendancePage || owner ? api.get<HrHomeSummary>('/hr/summary') : Promise.resolve(null)), [hr.attendancePage, owner]);
  const hrTaskList = hrSummary.data ? hrTasks(hrSummary.data, hr) : [];

  return (
    <>
      <PageHeader title={`Halo, ${me.user.displayName}`} description="Pilih menu kerja Anda." />
      <div className="stack-lg">
        {openIssues > 0 && (
          <Alert tone="danger" title={`${openIssues} aksi tablet perlu dicek`}>
            Ada aksi dari Tablet POS offline yang tidak bisa diterapkan otomatis (tidak ada data yang ditimpa). <Link to="/sinkron">Buka Sinkron Tablet</Link>
          </Alert>
        )}
        {tasks.length > 0 && (
          <Alert tone="warning" title="Perlu tindakan di Stok & Pembelian">
            <ul className="plain-list">
              {tasks.map((t) => (
                <li key={t.to + t.text}>
                  <Link to={t.to}>{t.text}</Link>
                </li>
              ))}
            </ul>
          </Alert>
        )}
        {finTasks.length > 0 && (
          <Alert tone="warning" title="Perlu tindakan di Kas & Keuangan">
            <ul className="plain-list">
              {finTasks.map((t) => (
                <li key={t.to + t.text}>
                  <Link to={t.to}>{t.text}</Link>
                </li>
              ))}
            </ul>
          </Alert>
        )}
        {bkTasks.length > 0 && (
          <Alert tone="warning" title="Perlu perhatian di Booking & Karaoke">
            <ul className="plain-list">
              {bkTasks.map((t) => (
                <li key={t.to + t.text}>
                  <Link to={t.to}>{t.text}</Link>
                </li>
              ))}
            </ul>
          </Alert>
        )}
        {hrTaskList.length > 0 && (
          <Alert tone="warning" title="Perlu perhatian di Karyawan & Gaji">
            <ul className="plain-list">
              {hrTaskList.map((t) => (
                <li key={t.to + t.text}>
                  <Link to={t.to}>{t.text}</Link>
                </li>
              ))}
            </ul>
          </Alert>
        )}
        {needsPin && (
          <Alert tone="info" title="Buat PIN untuk tablet ini">
            Dengan PIN, Anda bisa ganti pengguna di tablet kasir tanpa mengetik password{quick?.device?.isOfflinePos ? ', dan tetap bisa masuk saat internet mati' : ''}. <Link to="/akun">Buat PIN di Akun Saya</Link>
          </Alert>
        )}
        {shortcuts.length > 0 ? (
          <section className="quick-grid" aria-label="Menu kerja">
            {shortcuts.map((s) => (
              <Link key={s.to} to={s.to} className="quick-card">
                <Icon name={s.icon} />
                <span>
                  <strong>{s.title}</strong>
                  <small>{s.desc}</small>
                </span>
              </Link>
            ))}
          </section>
        ) : (
          <Alert tone="info" title="Belum ada menu kerja untuk akun Anda">
            Minta Owner menambahkan izin sesuai tugas Anda.
          </Alert>
        )}
      </div>

    </>
  );
}

/** Daftar hal stok yang menunggu tindakan, sesuai izin masing-masing (angka dari server). */
function inventoryTasks(s: InventorySummaryResponse, p: ReturnType<typeof invPerms>): { to: string; text: string }[] {
  const out: { to: string; text: string }[] = [];
  if (s.pendingWaste) out.push({ to: '/stok/waste', text: `${s.pendingWaste} laporan waste menunggu persetujuan` });
  if (s.pendingPurchase) out.push({ to: '/stok/belanja', text: `${s.pendingPurchase} pengajuan pembelian menunggu persetujuan` });
  if (s.pendingOpname) out.push({ to: '/stok/opname', text: `${s.pendingOpname} stock opname menunggu persetujuan` });
  if (s.pendingAmount) out.push({ to: '/stok/barang-datang', text: `${s.pendingAmount} nota barang datang belum diisi nominalnya` });
  if (p.owner && s.needsSetup) out.push({ to: '/stok', text: `${s.needsSetup} barang stok baru menunggu setup Owner` });
  if (p.receive && s.approvedPurchase) out.push({ to: '/stok/belanja', text: `${s.approvedPurchase} pembelian sudah disetujui — catat saat barang datang` });
  if (p.stockList && s.lowStock) out.push({ to: '/stok', text: `${s.lowStock} barang stoknya menipis` });
  if (p.stockList && s.unavailable) out.push({ to: '/stok', text: `${s.unavailable} barang ditandai tidak tersedia` });
  return out;
}

/** Hal kas & keuangan yang menunggu tindakan (angka dari server, sesuai izin). */
function financeTasks(s: FinanceHomeSummary, p: FinPerms): { to: string; text: string }[] {
  const out: { to: string; text: string }[] = [];
  if (p.owner && !s.cashStarted) out.push({ to: '/kas', text: 'Buku kas belum dimulai — hitung uang laci lalu isi saldo awal' });
  if (s.pendingClosingReviews) out.push({ to: '/kas/closing', text: `${s.pendingClosingReviews} selisih closing perlu di-review` });
  if (s.pendingReimbursements) out.push({ to: '/kas/penggantian', text: `${s.pendingReimbursements} pengajuan penggantian uang menunggu persetujuan` });
  if (s.unpaidReimbursements) out.push({ to: '/kas/penggantian', text: `${s.unpaidReimbursements} penggantian uang disetujui, belum dibayar` });
  if (s.openPetty && p.cashPage) out.push({ to: '/kas', text: `${s.openPetty} uang belanja belum diselesaikan` });
  if (s.myOpenReimbursements && !p.approve) out.push({ to: '/kas/penggantian', text: `${s.myOpenReimbursements} pengajuan penggantian Anda masih diproses` });
  return out;
}

/** Hal booking, karaoke & aset yang perlu perhatian (angka dari server, sesuai izin). */
function bookingTasks(s: BookingSummary, p: BkPerms): { to: string; text: string }[] {
  const out: { to: string; text: string }[] = [];
  if (p.bookingPage && s.today) out.push({ to: '/booking', text: `${s.today} booking hari ini${s.todayNotReady ? `, ${s.todayNotReady} belum siap` : ''}` });
  if (p.bookingPage && s.pendingDeposits) out.push({ to: '/booking/perlu-tindakan', text: `${s.pendingDeposits} DP booking menunggu verifikasi` });
  if (p.owner && s.awaitingOwner) out.push({ to: '/booking/perlu-tindakan', text: `${s.awaitingOwner} booking menunggu keputusan Owner (sisa DP / kompensasi)` });
  if (p.karaokePage && s.karaokeWarning) out.push({ to: '/booking/karaoke', text: 'Waktu karaoke hampir/sudah habis — tawarkan ekstensi' });
  if (p.assetPage && s.openDamages && (p.owner || p.manage)) out.push({ to: '/booking/aset', text: `${s.openDamages} laporan kerusakan aset belum selesai` });
  return out;
}

/** Hal absensi & gaji yang perlu perhatian. Angka gaji tidak ditampilkan di Beranda (§2.5). */
function hrTasks(s: HrHomeSummary, p: HrPerms): { to: string; text: string }[] {
  const out: { to: string; text: string }[] = [];
  if (p.attendancePage && s.openCheckouts) out.push({ to: '/absensi', text: `${s.openCheckouts} absensi belum ada jam pulang` });
  if (p.attendancePage && s.unclassified) out.push({ to: '/absensi', text: `${s.unclassified} hari kerja tanpa absensi & tanpa keterangan` });
  if (p.owner && s.paydayNotSet) out.push({ to: '/pengaturan', text: 'Tanggal gajian belum diatur' });
  if (p.owner && s.payday?.remind) {
    const when = s.payday.daysLeft === 0 ? 'hari ini' : `${s.payday.daysLeft} hari lagi (${formatDate(s.payday.date)})`;
    out.push({ to: p.payrollPage ? '/gaji' : '/akun', text: `Gajian ${when}` });
  }
  if (p.payrollPage && s.approvedUnpaid) out.push({ to: '/gaji', text: `${s.approvedUnpaid} slip gaji disetujui, belum dibayar` });
  return out;
}
