/**
 * Bagian bersama layar Booking, Karaoke & Aset (Fase 5): izin tampilan, tab, label status.
 * Izin di sini hanya untuk tampilan; server tetap memeriksa ulang setiap permintaan.
 */
import { NavLink } from 'react-router';
import type { BookingStatus, BookingSummary, DamageStatus, DepositStatus, MeResponse, PrepDisplay } from '@pos/shared';
import { api } from '../../lib/api';
import { can, canAny, useMe } from '../../lib/auth';
import { useLoad } from '../../components/ui';

export const BOOKING_ANY = ['booking.manage', 'booking.deposit.verify_own_cash', 'karaoke.operate'] as const;
export const KARAOKE_ANY = ['karaoke.operate', 'booking.manage'] as const;
export const ASSET_ANY = ['asset.damage.report', 'booking.manage', 'karaoke.operate'] as const;

export interface BkPerms {
  owner: boolean;
  manage: boolean;
  karaoke: boolean;
  /** Halaman yang boleh dibuka. */
  bookingPage: boolean;
  karaokePage: boolean;
  assetPage: boolean;
  any: boolean;
}

export function bkPerms(me: MeResponse): BkPerms {
  const pages = {
    bookingPage: canAny(me, BOOKING_ANY),
    karaokePage: canAny(me, KARAOKE_ANY),
    assetPage: canAny(me, ASSET_ANY),
  };
  return {
    owner: me.user.isOwner,
    manage: can(me, 'booking.manage'),
    karaoke: can(me, 'karaoke.operate'),
    ...pages,
    any: Object.values(pages).some(Boolean),
  };
}
export const useBkPerms = () => bkPerms(useMe());

interface BkTab {
  to: string;
  label: string;
  show: (p: BkPerms) => boolean;
  count?: (s: BookingSummary) => number;
}
const TABS: BkTab[] = [
  { to: '/booking', label: 'Jadwal booking', show: (p) => p.bookingPage, count: (s) => s.todayNotReady },
  { to: '/booking/perlu-tindakan', label: 'Perlu tindakan', show: (p) => p.bookingPage, count: (s) => s.pendingDeposits + s.awaitingOwner },
  { to: '/booking/karaoke', label: 'Karaoke', show: (p) => p.karaokePage, count: (s) => s.karaokeWarning },
  { to: '/booking/aset', label: 'Aset & kerusakan', show: (p) => p.assetPage, count: (s) => s.openDamages },
];

export function firstBookingPath(p: BkPerms): string {
  return TABS.find((t) => t.show(p))?.to ?? '/booking';
}

/** Nama menu: karyawan yang hanya boleh lapor kerusakan melihat "Lapor kerusakan aset". */
export function bookingMenuLabel(p: BkPerms): string {
  return p.bookingPage || p.karaokePage ? 'Booking & Karaoke' : 'Lapor kerusakan aset';
}

/** Tab di atas setiap halaman Booking & Karaoke, dengan angka hal yang perlu perhatian. */
export function BookingTabs({ refreshKey }: { refreshKey?: unknown }) {
  const p = useBkPerms();
  const summary = useLoad(() => api.get<BookingSummary>('/bookings/summary'), [refreshKey]);
  const tabs = TABS.filter((t) => t.show(p));
  if (tabs.length < 2) return null;
  return (
    <nav className="tabs" aria-label="Booking & karaoke">
      {tabs.map((t) => {
        const n = summary.data && t.count ? t.count(summary.data) : 0;
        return (
          <NavLink key={t.to} to={t.to} end className="tab">
            {t.label}
            {n > 0 && (
              <span className="tab-count" aria-label={`${n} perlu perhatian`}>
                {n}
              </span>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'new';

export const STATUS_TONE: Record<BookingStatus, Tone> = {
  DRAFT: 'warning',
  CONFIRMED: 'success',
  COMPLETED: 'neutral',
  CANCELLED: 'neutral',
};
export const PREP_TONE: Record<PrepDisplay, Tone> = {
  BELUM: 'neutral',
  SEDANG: 'info',
  SIAP: 'success',
  TERLAMBAT: 'danger',
};
export const DEPOSIT_TONE: Record<DepositStatus, Tone> = {
  UNVERIFIED: 'warning',
  VERIFIED: 'success',
  VOID: 'neutral',
};
export const DAMAGE_TONE: Record<DamageStatus, Tone> = {
  REPORTED: 'warning',
  OUT_OF_SERVICE: 'danger',
  IN_REPAIR: 'info',
  DONE: 'success',
  NO_ACTION: 'neutral',
};

/** Tambah n hari ke tanggal YYYY-MM-DD. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1) + n * 86_400_000);
  return t.toISOString().slice(0, 10);
}

/** "Sabtu, 14 Des" untuk judul kelompok tanggal. */
export function dayLabel(date: string, today: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const s = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1)));
  if (date === today) return `Hari ini · ${s}`;
  if (date === addDays(today, 1)) return `Besok · ${s}`;
  return s;
}

/** Sisa waktu "12:05" atau "-03:10" (lewat). */
export function clock(seconds: number): string {
  const neg = seconds < 0;
  const s = Math.abs(Math.trunc(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const body = h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  return neg ? `−${body}` : body;
}
