/**
 * Bagian bersama layar Kas & Keuangan (Fase 4): izin, tab, tampilan rupiah.
 * Izin di sini hanya untuk tampilan; server tetap memeriksa ulang setiap permintaan.
 */
import type { ReactNode } from 'react';
import { NavLink } from 'react-router';
import { EXPENSE_CATEGORIES, formatRupiah, type FinanceHomeSummary, type MeResponse } from '@pos/shared';
import { api } from '../../lib/api';
import { can, useMe } from '../../lib/auth';
import { SelectField, useLoad } from '../../components/ui';

export interface FinPerms {
  owner: boolean;
  /** Boleh melihat nominal kas laci. */
  seeCash: boolean;
  close: boolean;
  petty: boolean;
  request: boolean;
  approve: boolean;
  review: boolean;
  reports: boolean;
  /** Halaman yang boleh dibuka. */
  cashPage: boolean;
  closingsPage: boolean;
  reimbPage: boolean;
  reportPage: boolean;
  any: boolean;
}

export function finPerms(me: MeResponse): FinPerms {
  const owner = me.user.isOwner;
  const scope = (s: string) => owner || me.approvalScopes.includes(s);
  const p = (code: string) => can(me, code);
  const base = {
    owner,
    seeCash: p('cash.view'),
    close: p('cash.closing'),
    petty: p('cash.petty.record'),
    request: p('reimbursement.request'),
    approve: scope('reimbursement.approve'),
    review: scope('cash.closing.review'),
    reports: p('finance.reports.view'),
  };
  const pages = {
    cashPage: base.seeCash || base.close || base.petty,
    closingsPage: base.seeCash || base.close || base.review,
    reimbPage: base.request || base.approve,
    reportPage: base.reports,
  };
  return { ...base, ...pages, any: Object.values(pages).some(Boolean) };
}

export const useFinPerms = () => finPerms(useMe());

interface FinTab {
  to: string;
  label: string;
  show: (p: FinPerms) => boolean;
  count?: (s: FinanceHomeSummary) => number;
}
const TABS: FinTab[] = [
  { to: '/kas', label: 'Kas laci', show: (p) => p.cashPage, count: (s) => s.openPetty },
  { to: '/kas/closing', label: 'Riwayat closing', show: (p) => p.closingsPage, count: (s) => s.pendingClosingReviews },
  {
    to: '/kas/penggantian',
    label: 'Penggantian uang',
    show: (p) => p.reimbPage,
    count: (s) => s.pendingReimbursements + s.unpaidReimbursements || s.myOpenReimbursements,
  },
  { to: '/kas/laporan', label: 'Laporan keuangan', show: (p) => p.reportPage },
];

export function firstFinancePath(p: FinPerms): string {
  return TABS.find((t) => t.show(p))?.to ?? '/kas';
}

/** Tab di atas setiap halaman Kas & Keuangan, dengan angka hal yang menunggu tindakan. */
export function FinanceTabs({ refreshKey }: { refreshKey?: unknown }) {
  const p = useFinPerms();
  const summary = useLoad(() => api.get<FinanceHomeSummary>('/cash/summary'), [refreshKey]);
  const tabs = TABS.filter((t) => t.show(p));
  if (tabs.length < 2) return null;
  return (
    <nav className="tabs" aria-label="Kas & keuangan">
      {tabs.map((t) => {
        const n = summary.data && t.count ? t.count(summary.data) : 0;
        return (
          <NavLink key={t.to} to={t.to} end className="tab">
            {t.label}
            {n > 0 && (
              <span className="tab-count" aria-label={`${n} perlu tindakan`}>
                {n}
              </span>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}

/** Rp50.000 */
export const rp = (n: number) => formatRupiah(n, true);
/** +Rp5.000 / −Rp5.000 */
export const signedRp = (n: number) => (n > 0 ? `+${rp(n)}` : n < 0 ? `−${rp(-n)}` : rp(0));

export function CategorySelect({ value, onChange, error, label = 'Kategori pengeluaran' }: { value: string; onChange: (v: string) => void; error?: string | undefined; label?: ReactNode }) {
  return (
    <SelectField label={label} value={value} onChange={(e) => onChange(e.target.value)} error={error}>
      <option value="">— Pilih kategori —</option>
      {EXPENSE_CATEGORIES.map((c) => (
        <option key={c.code} value={c.code}>
          {c.label}
        </option>
      ))}
    </SelectField>
  );
}

/** Satu baris "label ........ angka" untuk rincian hitungan. */
export function SumRow({ label, value, strong, sub }: { label: ReactNode; value: string; strong?: boolean; sub?: ReactNode }) {
  return (
    <div className={`r sum-row${strong ? ' sum-total' : ''}`}>
      <span>
        {label}
        {sub && <small className="muted"> · {sub}</small>}
      </span>
      <span className="num">{value}</span>
    </div>
  );
}
