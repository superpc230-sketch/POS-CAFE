import { useEffect, useState } from 'react';
import type { AuditLogRow } from '@pos/shared';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { Alert, Badge, Button, Card, EmptyState, PageHeader, SelectField, Spinner } from '../components/ui';

export const ACTION_LABELS: Record<string, string> = {
  'system.setup.completed': 'Setup Owner pertama',
  'auth.login': 'Login',
  'auth.logout': 'Logout',
  'auth.password.changed': 'Ganti password',
  'auth.session.revoked': 'Cabut sesi',
  'employee.created': 'Tambah karyawan',
  'employee.updated': 'Ubah data karyawan',
  'user.created': 'Buat akun karyawan',
  'user.owner_created': 'Tambah Owner',
  'user.owner_recovery': 'Pemulihan akun Owner (dari server)',
  'user.credential_reset': 'Reset password',
  'user.disabled': 'Nonaktifkan akun',
  'user.enabled': 'Aktifkan akun',
  'user.roles_changed': 'Ubah role akun',
  'role.created': 'Buat role',
  'role.permissions_changed': 'Ubah izin role',
  'approval.granted': 'Beri wewenang approval',
  'approval.revoked': 'Cabut wewenang approval',
  'settings.updated': 'Ubah pengaturan',
};

const ENTITY_LABELS: Record<string, string> = {
  user: 'akun',
  employee: 'karyawan',
  role: 'role',
  session: 'sesi login',
  settings: 'pengaturan',
  outlet: 'cafe',
};

const IMPORTANT = new Set(['user.credential_reset', 'user.disabled', 'user.owner_created', 'user.owner_recovery', 'role.permissions_changed', 'approval.granted', 'approval.revoked', 'settings.updated']);

export function AuditPage() {
  const [action, setAction] = useState('');
  const [items, setItems] = useState<AuditLogRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load(before: string | null) {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ limit: '50' });
      if (before) q.set('before', before);
      if (action) q.set('action', action);
      const r = await api.get<{ items: AuditLogRow[]; nextBefore: string | null }>(`/audit-logs?${q}`);
      setItems((xs) => (before ? [...xs, ...r.items] : r.items));
      setNext(r.nextBefore);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat.');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load(null);
  }, [action]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageHeader title="Catatan Aktivitas" description="Catatan siapa melakukan apa dan kapan. Catatan ini tidak bisa diubah atau dihapus oleh siapa pun, termasuk Owner." />
      <Card>
        <div className="row filters">
          <SelectField label="Jenis aktivitas" value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">Semua</option>
            {Object.entries(ACTION_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </SelectField>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        {!loading && items.length === 0 && !error && <EmptyState icon="list" title="Belum ada catatan" />}
        <ol className="audit-list">
          {items.map((a) => (
            <AuditItem key={a.id} a={a} />
          ))}
        </ol>
        {loading && <Spinner />}
        {next && !loading && (
          <Button onClick={() => void load(next)} block>
            Muat lebih banyak
          </Button>
        )}
      </Card>
    </>
  );
}

function AuditItem({ a }: { a: AuditLogRow }) {
  const hasDetail = a.before != null || a.after != null;
  return (
    <li className="audit-item">
      <div className="audit-time num">{formatDateTime(a.serverTime)}</div>
      <div className="audit-body">
        <div>
          <strong>{ACTION_LABELS[a.action] ?? a.action}</strong> {IMPORTANT.has(a.action) && <Badge tone="warning">Penting</Badge>}{' '}
          {a.source !== 'ONLINE' && <Badge tone="info">{a.source}</Badge>}
        </div>
        <div className="muted small">
          oleh {a.actorName ?? 'sistem'}
          {a.ip ? ` · IP ${a.ip}` : ''}
          {a.entityType ? ` · ${ENTITY_LABELS[a.entityType] ?? a.entityType}` : ''}
        </div>
        {a.reason && <div className="small">Alasan: {a.reason}</div>}
        {hasDetail && (
          <details className="audit-detail">
            <summary>Lihat detail perubahan</summary>
            <div className="audit-diff">
              {a.before != null && (
                <div>
                  <span className="small muted">Sebelum</span>
                  <pre>{JSON.stringify(a.before, null, 2)}</pre>
                </div>
              )}
              {a.after != null && (
                <div>
                  <span className="small muted">Sesudah</span>
                  <pre>{JSON.stringify(a.after, null, 2)}</pre>
                </div>
              )}
            </div>
          </details>
        )}
      </div>
    </li>
  );
}
