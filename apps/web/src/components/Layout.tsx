import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import { can, canAny, canResolveSync, useAuth, useMe, useTabletStatus } from '../lib/auth';
import { useConnection } from '../lib/connection';
import { initials, tzLabel } from '../lib/format';
import { Icon, type IconName } from './icons';
import { TabletSyncChip } from './TabletSync';
import { firstInventoryPath, invPerms } from '../pages/stock/common';
import { finPerms, firstFinancePath } from '../pages/finance/common';
import { bkPerms, bookingMenuLabel, firstBookingPath } from '../pages/booking/common';
import { hrPerms } from '../pages/hr/common';

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  show: boolean;
}

export function Layout({ children }: { children: ReactNode }) {
  const me = useMe();
  const { logout, quick, tablet, state } = useAuth();
  const serverConnected = useConnection();
  const tabletStatus = useTabletStatus();
  const offlineMode = state.status === 'ready' && state.offline;
  const connected = tabletStatus ? tabletStatus.online && !offlineMode : serverConnected && !offlineMode;
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setMenuOpen(false), [location.pathname]);

  const owner = me.user.isOwner;
  const posMode = location.pathname === '/kasir';
  const sharedDevice = !!quick?.device || !!tablet;
  const inv = invPerms(me);
  const fin = finPerms(me);
  const bk = bkPerms(me);
  const hr = hrPerms(me, sharedDevice);
  const nav: NavItem[] = offlineMode
    ? [{ to: '/kasir', label: 'Kasir', icon: 'table', show: true }]
    : [
    { to: '/', label: 'Beranda', icon: 'home', show: true },
    { to: '/kasir', label: 'Kasir', icon: 'table', show: canAny(me, ['pos.order.manage', 'pos.queue.check', 'pos.payment.take']) },
    { to: '/riwayat', label: 'Riwayat Transaksi', icon: 'receipt', show: can(me, 'pos.history.view') },
    { to: '/laporan', label: 'Laporan Penjualan', icon: 'chart', show: can(me, 'pos.reports.view') },
    { to: firstBookingPath(bk), label: bookingMenuLabel(bk), icon: 'calendar', show: bk.any },
    { to: firstInventoryPath(inv), label: 'Stok & Pembelian', icon: 'box', show: inv.any },
    { to: firstFinancePath(fin), label: 'Kas & Keuangan', icon: 'wallet', show: fin.any },
    { to: '/absensi', label: 'Absensi & Jadwal', icon: 'clock', show: hr.attendancePage },
    { to: '/gaji', label: 'Gaji & Kasbon', icon: 'cash', show: hr.payrollPage },
    { to: '/pengaturan/menu', label: 'Menu', icon: 'cup', show: owner },
    { to: '/pengaturan/meja', label: 'Meja & Lantai', icon: 'table', show: owner },
    { to: '/perangkat', label: 'Tablet POS', icon: 'device', show: owner },
    { to: '/sinkron', label: 'Sinkron Tablet', icon: 'refresh', show: canResolveSync(me) },
    { to: '/cek-tablet', label: 'Cek Tablet', icon: 'check', show: owner || sharedDevice },
    { to: '/karyawan', label: 'Karyawan & Akun', icon: 'users', show: owner },
    { to: '/akses', label: 'Hak Akses', icon: 'shield', show: owner },
    { to: '/sesi', label: 'Sesi Login', icon: 'device', show: owner },
    { to: '/aktivitas', label: 'Catatan Aktivitas', icon: 'list', show: can(me, 'audit.view') },
    { to: '/cek-data', label: 'Cek Data', icon: 'check', show: owner },
    { to: '/pengaturan', label: 'Pengaturan', icon: 'settings', show: owner },
    { to: '/panduan', label: 'Panduan', icon: 'info', show: true },
    { to: '/akun', label: 'Akun Saya', icon: 'user', show: true },
  ];

  return (
    <div className={`shell${posMode ? ' pos-mode' : ''}`}>
      <a className="skip-link" href="#main">
        Lewati ke konten
      </a>
      <header className="appbar">
        <button type="button" className="btn btn-ghost icon-btn menu-btn" aria-label="Buka menu" aria-expanded={menuOpen} aria-controls="sidenav" onClick={() => setMenuOpen((v) => !v)}>
          <Icon name={menuOpen ? 'close' : 'menu'} />
        </button>
        <img className="brand-mark" src="/brand/mark.png" alt="" width={38} height={38} />
        <div className="title">
          {me.outlet.name}
          <small>Zona waktu {tzLabel(me.outlet.timezone)}</small>
        </div>
        <div className="spacer" />
        {tablet ? (
          <TabletSyncChip engine={tablet} />
        ) : (
          <span className={`sync ${connected ? 'online' : 'offline'}`} title={connected ? 'Tersambung ke server' : 'Tidak tersambung ke server'}>
            <span className="dot" aria-hidden />
            <span className="sync-label">{connected ? 'Online' : 'Offline'}</span>
          </span>
        )}
        <NavLink to={offlineMode ? '/kasir' : '/akun'} className="user-chip" aria-label={`Akun saya: ${me.user.displayName}`}>
          <span className="avatar" aria-hidden>
            {initials(me.user.displayName)}
          </span>
          <span className="user-chip-name">
            {me.user.displayName}
            <small>{owner ? 'Owner' : `@${me.user.username}`}</small>
          </span>
        </NavLink>
        {sharedDevice ? (
          <button type="button" className="btn btn-secondary switch-btn" onClick={() => void logout()} title="Keluar lalu pilih pengguna lain di tablet ini">
            <Icon name="swap" />
            <span className="switch-label">Ganti pengguna</span>
          </button>
        ) : (
          <button type="button" className="btn btn-ghost icon-btn" onClick={() => void logout()} aria-label="Keluar" title="Keluar">
            <Icon name="logout" />
          </button>
        )}
      </header>
      {!connected && (
        <div className="offline-strip" role="alert">
          <Icon name="wifiOff" />
          {tablet ? (
            <span>
              <b>Internet mati — kasir tetap bisa bekerja.</b> Aksi disimpan di tablet ini dan dikirim otomatis saat internet kembali. QRIS tidak tersedia sampai internet kembali.
              {offlineMode && ' Halaman selain Kasir dibuka lagi setelah tersambung.'}
            </span>
          ) : (
            <span>
              <b>Tidak tersambung ke server.</b> Perubahan di halaman ini belum bisa disimpan. Perangkat ini bukan Tablet POS offline, jadi kasir offline hanya ada di Tablet POS offline.
            </span>
          )}
        </div>
      )}
      <div className="shell-body">
        <nav id="sidenav" className={`sidenav${menuOpen ? ' open' : ''}`} aria-label="Menu utama">
          {nav
            .filter((n) => n.show)
            .map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.to === '/' || n.to === '/pengaturan'}
                className={({ isActive }) => `nav-item${isActive || (n.icon === 'box' && location.pathname.startsWith('/stok')) || (n.icon === 'wallet' && location.pathname.startsWith('/kas')) || (n.icon === 'calendar' && location.pathname.startsWith('/booking')) || (n.to === '/absensi' && location.pathname.startsWith('/absensi')) || (n.to === '/gaji' && location.pathname.startsWith('/gaji')) ? ' active' : ''}`}
              >
                <Icon name={n.icon} />
                {n.label}
              </NavLink>
            ))}
        </nav>
        {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} aria-hidden />}
        <main id="main" className="content" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
