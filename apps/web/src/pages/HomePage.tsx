import { Link } from 'react-router';
import type { FinanceHomeSummary, InventorySummaryResponse, SyncIssueRow } from '@pos/shared';
import { api } from '../lib/api';
import { can, canResolveSync, useAuth, useMe } from '../lib/auth';
import { Icon, type IconName } from '../components/icons';
import { Alert, Badge, PageHeader, useLoad } from '../components/ui';
import { firstInventoryPath, invPerms } from './stock/common';
import { finPerms, firstFinancePath, type FinPerms } from './finance/common';

const COMING: { icon: IconName; title: string; desc: string; phase: number }[] = [
  { icon: 'calendar', title: 'Booking & Karaoke', desc: 'Booking dengan DP, ruang karaoke, laporan kerusakan aset.', phase: 5 },
  { icon: 'clock', title: 'Karyawan & Gaji', desc: 'Absensi, jadwal, izin/cuti, slip gaji (data gaji bersifat privat).', phase: 6 },
];

interface Shortcut {
  to: string;
  icon: IconName;
  title: string;
  desc: string;
  show: boolean;
}

export function HomePage() {
  const me = useMe();
  const { quick } = useAuth();
  const owner = me.user.isOwner;
  const inv = invPerms(me);
  const fin = finPerms(me);
  const pos = can(me, 'pos.order.manage') || can(me, 'pos.queue.check') || can(me, 'pos.payment.take');
  const all: Shortcut[] = [
    { to: '/kasir', icon: 'table', title: 'Kasir', desc: 'Meja, pesanan, antrean dapur/bar, pembayaran', show: pos },
    { to: '/riwayat', icon: 'receipt', title: 'Riwayat Transaksi', desc: 'Lihat tagihan & cetak ulang struk', show: can(me, 'pos.history.view') },
    { to: '/laporan', icon: 'chart', title: 'Laporan Penjualan', desc: 'Penjualan harian, menu terlaris, pembatalan', show: can(me, 'pos.reports.view') },
    { to: firstInventoryPath(inv), icon: 'box', title: 'Stok & Pembelian', desc: 'Stok, barang datang, waste, belanja, stock opname, resep', show: inv.any },
    { to: firstFinancePath(fin), icon: 'wallet', title: 'Kas & Keuangan', desc: 'Kas laci, uang belanja, closing, penggantian uang, laporan', show: fin.any },
    { to: '/pengaturan/menu', icon: 'cup', title: 'Menu', desc: 'Kategori, menu, harga', show: owner },
    { to: '/pengaturan/meja', icon: 'table', title: 'Meja & Lantai', desc: 'Tambah dan atur meja', show: owner },
    { to: '/perangkat', icon: 'device', title: 'Tablet POS', desc: 'Tablet bersama, PIN, dan tablet untuk kasir saat internet mati', show: owner },
    { to: '/sinkron', icon: 'refresh', title: 'Sinkron Tablet', desc: 'Cek aksi tablet yang bermasalah saat dikirim', show: canResolveSync(me) },
    { to: '/karyawan', icon: 'users', title: 'Karyawan & Akun', desc: 'Tambah karyawan, buat akun, reset password', show: owner },
    { to: '/akses', icon: 'shield', title: 'Hak Akses', desc: 'Atur izin role dan wewenang approval', show: owner },
    { to: '/pengaturan', icon: 'settings', title: 'Pengaturan', desc: 'Nama cafe, pajak, kertas & tulisan struk', show: owner },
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

      <h2 className="section-title">Segera hadir</h2>
      <div className="module-grid">
        {COMING.map((m) => (
          <article key={m.title} className="module-card" aria-disabled="true">
            <div className="module-icon">
              <Icon name={m.icon} />
            </div>
            <div>
              <h3>{m.title}</h3>
              <p className="muted small">{m.desc}</p>
              <Badge tone="neutral">Fase {m.phase}</Badge>
            </div>
          </article>
        ))}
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
