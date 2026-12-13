import type { ReactNode } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router';
import { can, useAuth, useMe } from './lib/auth';
import { Layout } from './components/Layout';
import { UpdatePrompt } from './components/UpdatePrompt';
import { Alert, Button, EmptyState, Spinner } from './components/ui';
import { AccessPage } from './pages/AccessPage';
import { AccountPage } from './pages/AccountPage';
import { AuditPage } from './pages/AuditPage';
import { AuthLayout } from './pages/AuthLayout';
import { EmployeeDetailPage } from './pages/EmployeeDetailPage';
import { EmployeesPage } from './pages/EmployeesPage';
import { ForceChangePasswordPage } from './pages/ForceChangePasswordPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { SessionsPage } from './pages/SessionsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SetupPage } from './pages/SetupPage';

function OwnerOnly({ children }: { children: ReactNode }) {
  const me = useMe();
  return me.user.isOwner ? <>{children}</> : <NoAccess />;
}

function RequirePermission({ permission, children }: { permission: string; children: ReactNode }) {
  const me = useMe();
  return can(me, permission) ? <>{children}</> : <NoAccess />;
}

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
