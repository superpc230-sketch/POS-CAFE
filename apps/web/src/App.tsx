import type { ReactNode } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router';
import { can, canAny, canResolveSync, useAuth, useMe } from './lib/auth';
import { Layout } from './components/Layout';
import { UpdatePrompt } from './components/UpdatePrompt';
import { Alert, Button, EmptyState, Spinner } from './components/ui';
import { AccessPage } from './pages/AccessPage';
import { AccountPage } from './pages/AccountPage';
import { AuditPage } from './pages/AuditPage';
import { DataCheckPage } from './pages/DataCheckPage';
import { AuthLayout } from './pages/AuthLayout';
import { DevicesPage } from './pages/DevicesPage';
import { EmployeeDetailPage } from './pages/EmployeeDetailPage';
import { EmployeesPage } from './pages/EmployeesPage';
import { ForceChangePasswordPage } from './pages/ForceChangePasswordPage';
import { HistoryPage } from './pages/HistoryPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { MenuSettingsPage } from './pages/MenuSettingsPage';
import { PosPage } from './pages/pos/PosPage';
import { ReportsPage } from './pages/ReportsPage';
import { SessionsPage } from './pages/SessionsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SetupPage } from './pages/SetupPage';
import { SyncPage } from './pages/SyncPage';
import { TableSettingsPage } from './pages/TableSettingsPage';
import { CashPage } from './pages/finance/CashPage';
import { ClosingsPage } from './pages/finance/ClosingsPage';
import { finPerms, type FinPerms } from './pages/finance/common';
import { FinanceReportPage } from './pages/finance/FinanceReportPage';
import { ReimbursementsPage } from './pages/finance/ReimbursementsPage';
import { invPerms, type InvPerms } from './pages/stock/common';
import { OpnameDetailPage, OpnamePage } from './pages/stock/OpnamePage';
import { PurchasingPage } from './pages/stock/PurchasingPage';
import { ReceiptsPage } from './pages/stock/ReceiptsPage';
import { RecipeEditorPage, RecipesPage } from './pages/stock/RecipesPage';
import { StockItemPage } from './pages/stock/StockItemPage';
import { StockPage } from './pages/stock/StockPage';
import { WastePage } from './pages/stock/WastePage';
import { AssetsPage } from './pages/booking/AssetsPage';
import { BookingPage } from './pages/booking/BookingPage';
import { bkPerms, type BkPerms } from './pages/booking/common';
import { KaraokePage } from './pages/booking/KaraokePage';
import { AttendancePage } from './pages/hr/AttendancePage';
import { hrPerms, useSharedDevice, type HrPerms } from './pages/hr/common';
import { KasbonPage } from './pages/hr/KasbonPage';
import { PayItemsPage } from './pages/hr/PayItemsPage';
import { PayrollRunPage, PayrollRunsPage, PayslipPage } from './pages/hr/PayrollPage';
import { SchedulePage } from './pages/hr/SchedulePage';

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
    return (
      <Layout>
        <Routes>
          <Route path="/kasir" element={<RequirePermission permission={KASIR}><PosPage /></RequirePermission>} />
          <Route path="*" element={<Navigate to="/kasir" replace />} />
        </Routes>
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
