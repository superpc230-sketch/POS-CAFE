import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import { can, canAny, useAuth, useMe } from '../lib/auth';
import { useConnection } from '../lib/connection';
import { initials, tzLabel } from '../lib/format';
import { Icon, type IconName } from './icons';

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  show: boolean;
}

export function Layout({ children }: { children: ReactNode }) {
  const me = useMe();
  const { logout, quick } = useAuth();
  const connected = useConnection();
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setMenuOpen(false), [location.pathname]);

  const owner = me.user.isOwner;
  const posMode = location.pathname === '/kasir';
  const sharedDevice = !!quick?.device;
  const nav: NavItem[] = [
    { to: '/', label: 'Beranda', icon: 'home', show: true },
    { to: '/kasir', label: 'Kasir', icon: 'table', show: canAny(me, ['pos.order.manage', 'pos.queue.check', 'pos.payment.take']) },
    { to: '/riwayat', label: 'Riwayat Transaksi', icon: 'receipt', show: can(me, 'pos.history.view') },
    { to: '/laporan', label: 'Laporan Penjualan', icon: 'chart', show: can(me, 'pos.reports.view') },
    { to: '/pengaturan/menu', label: 'Menu', icon: 'cup', show: owner },
    { to: '/pengaturan/meja', label: 'Meja & Lantai', icon: 'table', show: owner },
    { to: '/perangkat', label: 'Tablet POS', icon: 'device', show: owner },
    { to: '/karyawan', label: 'Karyawan & Akun', icon: 'users', show: owner },
    { to: '/akses', label: 'Hak Akses', icon: 'shield', show: owner },
    { to: '/sesi', label: 'Sesi Login', icon: 'device', show: owner },
    { to: '/aktivitas', label: 'Catatan Aktivitas', icon: 'list', show: can(me, 'audit.view') },
    { to: '/pengaturan', label: 'Pengaturan', icon: 'settings', show: owner },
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
        <div className="brand-mark" aria-hidden>
          <Icon name="cup" />
        </div>
        <div className="title">
          {me.outlet.name}
          <small>Zona waktu {tzLabel(me.outlet.timezone)}</small>
        </div>
        <div className="spacer" />
        <span className={`sync ${connected ? 'online' : 'offline'}`} title={connected ? 'Tersambung ke server' : 'Tidak tersambung ke server'}>
          <span className="dot" aria-hidden />
          <span className="sync-label">{connected ? 'Online' : 'Offline'}</span>
        </span>
        <NavLink to="/akun" className="user-chip" aria-label={`Akun saya: ${me.user.displayName}`}>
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
          <span>
            <b>Tidak tersambung ke server.</b> Perubahan di halaman ini belum bisa disimpan. Mode kasir offline tersedia mulai Fase 2.
          </span>
        </div>
      )}
      <div className="shell-body">
        <nav id="sidenav" className={`sidenav${menuOpen ? ' open' : ''}`} aria-label="Menu utama">
          {nav
            .filter((n) => n.show)
            .map((n) => (
              <NavLink key={n.to} to={n.to} end={n.to === '/' || n.to === '/pengaturan'} className="nav-item">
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
