import { useAuth, useMe } from '../lib/auth';
import { ChangePasswordForm } from '../components/ChangePasswordForm';
import { Button } from '../components/ui';
import { AuthLayout } from './AuthLayout';

/** Akun baru atau akun yang direset wajib membuat password sendiri sebelum memakai aplikasi. */
export function ForceChangePasswordPage() {
  const me = useMe();
  const { refresh, logout } = useAuth();
  return (
    <AuthLayout title="Buat password Anda" subtitle={`Halo, ${me.user.displayName}. Anda masuk dengan password sementara. Buat password pribadi sebelum melanjutkan.`}>
      <ChangePasswordForm username={me.user.username} temporary onDone={refresh} />
      <Button variant="ghost" block onClick={() => void logout()}>
        Keluar
      </Button>
    </AuthLayout>
  );
}
