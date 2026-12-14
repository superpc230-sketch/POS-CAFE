import type { SessionRow } from '@pos/shared';
import { PERMISSIONS, APPROVAL_SCOPES } from '@pos/shared';
import { api } from '../lib/api';
import { useMe } from '../lib/auth';
import { ChangePasswordForm } from '../components/ChangePasswordForm';
import { PinCard } from '../components/PinCard';
import { SessionList } from '../components/SessionList';
import { Badge, Card, LoadState, PageHeader, useLoad, useToast } from '../components/ui';
import { MyHrSection } from './hr/MyHrSection';

export function AccountPage() {
  const me = useMe();
  const toast = useToast();
  const sessions = useLoad(() => api.get<SessionRow[]>('/sessions?scope=mine'));
  const perms = PERMISSIONS.filter((p) => me.permissions.includes(p.code));
  const scopes = APPROVAL_SCOPES.filter((s) => me.approvalScopes.includes(s.code));

  return (
    <>
      <PageHeader title="Akun Saya" description={`@${me.user.username}`} />
      {me.user.employeeId && <MyHrSection />}
      <div className="two-col">
        <div className="stack-lg">
          <Card title="Ganti password">
            <ChangePasswordForm username={me.user.username} onDone={() => { toast('Password diganti. Perangkat lain sudah dikeluarkan.'); sessions.reload(); }} />
          </Card>
          <PinCard />
        </div>
        <div className="stack-lg">
          <Card title="Akses saya">
            {me.user.isOwner ? (
              <p>
                <Badge tone="new">Owner</Badge> Akses penuh ke semua menu dan data, termasuk data privat.
              </p>
            ) : (
              <>
                {perms.length === 0 ? <p className="muted">Belum ada izin. Hubungi Owner bila Anda perlu akses.</p> : (
                  <ul className="plain-list">
                    {perms.map((p) => (
                      <li key={p.code}>
                        {p.label} {p.phase > 0 && <Badge tone="neutral">Fase {p.phase}</Badge>}
                      </li>
                    ))}
                  </ul>
                )}
                {scopes.length > 0 && (
                  <>
                    <h3>Wewenang approval</h3>
                    <ul className="plain-list">
                      {scopes.map((s) => (
                        <li key={s.code}>{s.label}</li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </Card>
          <Card title="Perangkat yang sedang login">
            <LoadState loading={sessions.loading && !sessions.data} error={sessions.error} onRetry={sessions.reload} />
            {sessions.data && <SessionList sessions={sessions.data} onChanged={sessions.reload} />}
          </Card>
        </div>
      </div>
    </>
  );
}
