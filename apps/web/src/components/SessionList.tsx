import { useState } from 'react';
import type { SessionRow } from '@pos/shared';
import { api } from '../lib/api';
import { deviceName, formatDateTime, formatRelative } from '../lib/format';
import { Badge, Button, ConfirmDialog, EmptyState, useToast } from './ui';

export function SessionList({ sessions, showUser, onChanged }: { sessions: SessionRow[]; showUser?: boolean; onChanged: () => void }) {
  const toast = useToast();
  const [target, setTarget] = useState<SessionRow | null>(null);
  if (sessions.length === 0) return <EmptyState icon="device" title="Tidak ada sesi aktif" />;
  return (
    <>
      <ul className="list">
        {sessions.map((s) => (
          <li key={s.id} className="list-row static">
            <span className="list-main">
              <strong>
                {showUser ? `${s.displayName} · ` : ''}
                {deviceName(s.userAgent)} {s.current && <Badge tone="new">Perangkat ini</Badge>}
              </strong>
              <span className="muted small">
                Aktif {formatRelative(s.lastSeenAt)} · masuk {formatDateTime(s.createdAt)} · IP {s.ip ?? '—'}
              </span>
            </span>
            {!s.current && (
              <Button variant="ghost" onClick={() => setTarget(s)}>
                Cabut
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={!!target}
        title="Cabut sesi ini?"
        message="Perangkat tersebut langsung keluar dan harus login ulang."
        confirmLabel="Cabut sesi"
        tone="danger"
        onClose={() => setTarget(null)}
        onConfirm={async () => {
          await api.post(`/sessions/${target!.id}/revoke`);
          toast('Sesi dicabut.');
          onChanged();
        }}
      />
    </>
  );
}
