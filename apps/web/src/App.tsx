import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router';
import { can, canAny, canResolveSync, useAuth, useMe } from './lib/auth';
import { Layout } from './components/Layout';
import { UpdatePrompt } from './components/UpdatePrompt';
import { Alert, Button, EmptyState, Spinner } from './components/ui';
import { AuthLayout } from './pages/AuthLayout';
import { ForceChangePasswordPage } from './pages/ForceChangePasswordPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { PosPage } from './pages/pos/PosPage';
import { SetupPage } from './pages/SetupPage';
import { finPerms, type FinPerms } from './pages/finance/common';
import { invPerms, type InvPerms } from './pages/stock/common';
import { bkPerms, type BkPerms } from './pages/booking/common';
import { hrPerms, useSharedDevice, type HrPerms } from './pages/hr/common';

/**
 * Halaman selain Kasir dimuat saat dibuka (bundel awal lebih kecil → tablet lebih cepat terbuka).
 * Semua bagian tetap disimpan service worker, jadi tetap bisa dibuka offline.
 * Bila bagian halaman gagal dimuat (mis. versi baru baru saja dipasang), halaman dimuat ulang sekali.
 */
function lazyPage<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tipe props diambil dari komponen aslinya (M[K])
  return lazy<M[K] & ComponentType<any>>(async () => {
    try {
      const m = await load();
      sessionStorage.removeItem('pos-chunk-reload');
      return { default: m[name] as M[K] & ComponentType<any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
    } catch (e) {
      if (!sessionStorage.getItem('pos-chunk-reload')) {
        sessionStorage.setItem('pos-chunk-reload', '1');
        window.location.reload();
      }
      throw e;
    }
  });
}

const AccessPage = lazyPage(() => import('./pages/AccessPage'), 'AccessPage');
const AccountPage = lazyPage(() => import('./pages/AccountPage'), 'AccountPage');
const AuditPage = lazyPage(() => import('./pages/AuditPage'), 'AuditPage');
const DataCheckPage = lazyPage(() => import('./pages/DataCheckPage'), 'DataCheckPage');
const DevicesPage = lazyPage(() => import('./pages/DevicesPage'), 'DevicesPage');
const EmployeeDetailPage = lazyPage(() => import('./pages/EmployeeDetailPage'), 'EmployeeDetailPage');
const EmployeesPage = lazyPage(() => import('./pages/EmployeesPage'), 'EmployeesPage');
const HistoryPage = lazyPage(() => import('./pages/HistoryPage'), 'HistoryPage');
const MenuSettingsPage = lazyPage(() => import('./pages/MenuSettingsPage'), 'MenuSettingsPage');
const ReportsPage = lazyPage(() => import('./pages/ReportsPage'), 'ReportsPage');
const SessionsPage = lazyPage(() => import('./pages/SessionsPage'), 'SessionsPage');
const SettingsPage = lazyPage(() => import('./pages/SettingsPage'), 'SettingsPage');
const GuidePage = lazyPage(() => import('./pages/GuidePage'), 'GuidePage');
const TabletCheckPage = lazyPage(() => import('./pages/TabletCheckPage'), 'TabletCheckPage');
const SyncPage = lazyPage(() => import('./pages/SyncPage'), 'SyncPage');
const TableSettingsPage = lazyPage(() => import('./pages/TableSettingsPage'), 'TableSettingsPage');
const CashPage = lazyPage(() => import('./pages/finance/CashPage'), 'CashPage');
const ClosingsPage = lazyPage(() => import('./pages/finance/ClosingsPage'), 'ClosingsPage');
const FinanceReportPage = lazyPage(() => import('./pages/finance/FinanceReportPage'), 'FinanceReportPage');
const ReimbursementsPage = lazyPage(() => import('./pages/finance/ReimbursementsPage'), 'ReimbursementsPage');
const OpnameDetailPage = lazyPage(() => import('./pages/stock/OpnamePage'), 'OpnameDetailPage');
const OpnamePage = lazyPage(() => import('./pages/stock/OpnamePage'), 'OpnamePage');
const PurchasingPage = lazyPage(() => import('./pages/stock/PurchasingPage'), 'PurchasingPage');
const ReceiptsPage = lazyPage(() => import('./pages/stock/ReceiptsPage'), 'ReceiptsPage');
const RecipeEditorPage = lazyPage(() => import('./pages/stock/RecipesPage'), 'RecipeEditorPage');
const RecipesPage = lazyPage(() => import('./pages/stock/RecipesPage'), 'RecipesPage');
const StockItemPage = lazyPage(() => import('./pages/stock/StockItemPage'), 'StockItemPage');
const StockPage = lazyPage(() => import('./pages/stock/StockPage'), 'StockPage');
const WastePage = lazyPage(() => import('./pages/stock/WastePage'), 'WastePage');
const AssetsPage = lazyPage(() => import('./pages/booking/AssetsPage'), 'AssetsPage');
const BookingPage = lazyPage(() => import('./pages/booking/BookingPage'), 'BookingPage');
const KaraokePage = lazyPage(() => import('./pages/booking/KaraokePage'), 'KaraokePage');
const AttendancePage = lazyPage(() => import('./pages/hr/AttendancePage'), 'AttendancePage');
const KasbonPage = lazyPage(() => import('./pages/hr/KasbonPage'), 'KasbonPage');
const PayItemsPage = lazyPage(() => import('./pages/hr/PayItemsPage'), 'PayItemsPage');
const PayrollRunPage = lazyPage(() => import('./pages/hr/PayrollPage'), 'PayrollRunPage');
const PayrollRunsPage = lazyPage(() => import('./pages/hr/PayrollPage'), 'PayrollRunsPage');
const PayslipPage = lazyPage(() => import('./pages/hr/PayrollPage'), 'PayslipPage');
const SchedulePage = lazyPage(() => import('./pages/hr/SchedulePage'), 'SchedulePage');

function OwnerOnly({ children }: { children: ReactNode }) {
  const me = useMe();
  return me.user.isOwner ? <>{children}</> : <NoAccess />;
}

function RequirePermission({ permission, children }: { permission: string | readonly string[]; children: ReactNode }) {
  const me = useMe();
  const ok = typeof permission === 'string' ? can(me, permission) : canAny(me, permission);
  return ok ? <>{children}</> : <NoAccess />;
}

function SyncResolverOnly({ children }: { children: ReactNode }) {
  const me = useMe();
  return canResolveSync(me) ? <>{children}</> : <NoAccess />;
}

/** Halaman Stok & Pembelian: syarat sama dengan pemeriksaan di server. */
function RequireInv({ allow, children }: { allow: (p: InvPerms) => boolean; children: ReactNode }) {
  const me = useMe();
  return allow(invPerms(me)) ? <>{children}</> : <NoAccess />;
}

/** Halaman Kas & Keuangan: syarat sama dengan pemeriksaan di server. */
function RequireFin({ allow, children }: { allow: (p: FinPerms) => boolean; children: ReactNode }) {
  const me = useMe();
  return allow(finPerms(me)) ? <>{children}</> : <NoAccess />;
}

/** Halaman Booking, Karaoke & Aset: syarat sama dengan pemeriksaan di server. */
function RequireBk({ allow, children }: { allow: (p: BkPerms) => boolean; children: ReactNode }) {
  const me = useMe();
  return allow(bkPerms(me)) ? <>{children}</> : <NoAccess />;
}

/** Halaman Absensi & Gaji: syarat sama dengan pemeriksaan di server. */
function RequireHr({ allow, children }: { allow: (p: HrPerms) => boolean; children: ReactNode }) {
  const me = useMe();
  const shared = useSharedDevice();
  return allow(hrPerms(me, shared)) ? <>{children}</> : <NoAccess />;
}

const KASIR = ['pos.order.manage', 'pos.queue.check', 'pos.payment.take'] as const;

function NoAccess() {
  return (
    <EmptyState icon="shield" title="Anda tidak punya akses ke halaman ini">
      Minta Owner menambahkan izin bila Anda memerlukannya. <Link to="/">Kembali ke Beranda</Link>
    </EmptyState>
  );
}

function AppRoutes() {
  const { state, refresh } = useAuth();

  if (state.status === 'loading') return <div className="center-screen"><Spinner label="Membuka aplikasi…" /></div>;
  if (state.status === 'unreachable')
    return (
      <AuthLayout title="Tidak tersambung">
        <div className="stack-lg">
          <Alert tone="warning">{state.message}</Alert>
          <Button variant="primary" icon="refresh" onClick={() => void refresh()}>
            Coba lagi
          </Button>
        </div>
      </AuthLayout>
    );
  if (state.status === 'setup')
    return (
      <Routes>
        <Route path="/setup" element={<SetupPage />} />
        <Route path="*" element={<Navigate to="/setup" replace />} />
      </Routes>
    );
  if (state.status === 'anonymous')
    return (
      <Routes>
        <Route path="/masuk" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/masuk" replace />} />
      </Routes>
    );
  if (state.offline)
    // Internet mati: hanya layar kasir (data dari tablet ini). Halaman lain butuh server.
    // Bentuk pohon (Layout → Suspense → Routes) harus sama dengan mode online di bawah, supaya layar kasir
    // tidak dibuat ulang (dan tagihan yang sedang dibuka tidak hilang) saat internet mati/menyala.
    return (
      <Layout>
        <Suspense fallback={<Spinner label="Membuka halaman…" />}>
          <Routes>
            <Route path="/kasir" element={<RequirePermission permission={KASIR}><PosPage /></RequirePermission>} />
            <Route path="*" element={<Navigate to="/kasir" replace />} />
          </Routes>
        </Suspense>
      </Layout>
    );
  if (state.me.user.mustChangeCredential)
    return (
      <Routes>
        <Route path="/ganti-password" element={<ForceChangePasswordPage />} />
        <Route path="*" element={<Navigate to="/ganti-password" replace />} />
      </Routes>
    );

  return (
    <Layout>
      <Suspense fallback={<Spinner label="Membuka halaman…" />}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/karyawan" element={<OwnerOnly><EmployeesPage /></OwnerOnly>} />
        <Route path="/karyawan/:id" element={<OwnerOnly><EmployeeDetailPage /></OwnerOnly>} />
        <Route path="/akses" element={<OwnerOnly><AccessPage /></OwnerOnly>} />
        <Route path="/sesi" element={<OwnerOnly><SessionsPage /></OwnerOnly>} />
        <Route path="/aktivitas" element={<RequirePermission permission="audit.view"><AuditPage /></RequirePermission>} />
        <Route path="/pengaturan" element={<OwnerOnly><SettingsPage /></OwnerOnly>} />
        <Route path="/pengaturan/menu" element={<OwnerOnly><MenuSettingsPage /></OwnerOnly>} />
        <Route path="/pengaturan/meja" element={<OwnerOnly><TableSettingsPage /></OwnerOnly>} />
        <Route path="/perangkat" element={<OwnerOnly><DevicesPage /></OwnerOnly>} />
        <Route path="/sinkron" element={<SyncResolverOnly><SyncPage /></SyncResolverOnly>} />
        <Route path="/cek-data" element={<OwnerOnly><DataCheckPage /></OwnerOnly>} />
        <Route path="/cek-tablet" element={<TabletCheckPage />} />
        <Route path="/panduan" element={<GuidePage />} />
        <Route path="/kasir" element={<RequirePermission permission={KASIR}><PosPage /></RequirePermission>} />
        <Route path="/riwayat" element={<RequirePermission permission="pos.history.view"><HistoryPage /></RequirePermission>} />
        <Route path="/laporan" element={<RequirePermission permission="pos.reports.view"><ReportsPage /></RequirePermission>} />
        <Route path="/stok" element={<RequireInv allow={(p) => p.stockList}><StockPage /></RequireInv>} />
        <Route path="/stok/barang-datang" element={<RequireInv allow={(p) => p.receipts}><ReceiptsPage /></RequireInv>} />
        <Route path="/stok/waste" element={<RequireInv allow={(p) => p.waste}><WastePage /></RequireInv>} />
        <Route path="/stok/belanja" element={<RequireInv allow={(p) => p.purchasing}><PurchasingPage /></RequireInv>} />
        <Route path="/stok/opname" element={<RequireInv allow={(p) => p.opname}><OpnamePage /></RequireInv>} />
        <Route path="/stok/opname/:id" element={<RequireInv allow={(p) => p.opname}><OpnameDetailPage /></RequireInv>} />
        <Route path="/stok/resep" element={<OwnerOnly><RecipesPage /></OwnerOnly>} />
        <Route path="/stok/resep/:menuItemId" element={<OwnerOnly><RecipeEditorPage /></OwnerOnly>} />
        <Route path="/stok/:id" element={<RequireInv allow={(p) => p.stockList}><StockItemPage /></RequireInv>} />
        <Route path="/kas" element={<RequireFin allow={(p) => p.cashPage}><CashPage /></RequireFin>} />
        <Route path="/kas/closing" element={<RequireFin allow={(p) => p.closingsPage}><ClosingsPage /></RequireFin>} />
        <Route path="/kas/penggantian" element={<RequireFin allow={(p) => p.reimbPage}><ReimbursementsPage /></RequireFin>} />
        <Route path="/kas/laporan" element={<RequireFin allow={(p) => p.reportPage}><FinanceReportPage /></RequireFin>} />
        <Route path="/booking" element={<RequireBk allow={(p) => p.bookingPage}><BookingPage key="jadwal" /></RequireBk>} />
        <Route path="/booking/perlu-tindakan" element={<RequireBk allow={(p) => p.bookingPage}><BookingPage key="tindakan" attention /></RequireBk>} />
        <Route path="/booking/karaoke" element={<RequireBk allow={(p) => p.karaokePage}><KaraokePage /></RequireBk>} />
        <Route path="/booking/aset" element={<RequireBk allow={(p) => p.assetPage}><AssetsPage /></RequireBk>} />
        <Route path="/absensi" element={<RequireHr allow={(p) => p.attendancePage}><AttendancePage /></RequireHr>} />
        <Route path="/absensi/jadwal" element={<RequireHr allow={(p) => p.attendancePage}><SchedulePage /></RequireHr>} />
        <Route path="/gaji" element={<RequireHr allow={(p) => p.payrollPage || (p.owner && p.shared)}><PayrollRunsPage /></RequireHr>} />
        <Route path="/gaji/bulan/:period" element={<RequireHr allow={(p) => p.payrollPage || (p.owner && p.shared)}><PayrollRunPage /></RequireHr>} />
        <Route path="/gaji/slip/:id" element={<RequireHr allow={(p) => p.payrollPage || (p.owner && p.shared)}><PayslipPage /></RequireHr>} />
        <Route path="/gaji/lembur-bonus" element={<RequireHr allow={(p) => p.payrollPage || (p.owner && p.shared)}><PayItemsPage /></RequireHr>} />
        <Route path="/gaji/kasbon" element={<RequireHr allow={(p) => p.payrollPage || (p.owner && p.shared)}><KasbonPage /></RequireHr>} />
        <Route path="/akun" element={<AccountPage />} />
        <Route path="/setup" element={<Navigate to="/" replace />} />
        <Route path="/masuk" element={<Navigate to="/" replace />} />
        <Route path="/ganti-password" element={<Navigate to="/" replace />} />
        <Route path="*" element={<EmptyState icon="info" title="Halaman tidak ditemukan"><Link to="/">Kembali ke Beranda</Link></EmptyState>} />
      </Routes>
      </Suspense>
    </Layout>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
      <UpdatePrompt />
    </BrowserRouter>
  );
}
