import { useState } from 'react';
import type { SessionRow } from '@pos/shared';
import { api } from '../lib/api';
import { SessionList } from '../components/SessionList';
import { Card, LoadState, PageHeader, useLoad } from '../components/ui';

export function SessionsPage() {
  const [mine, setMine] = useState(false);
  const data = useLoad(() => api.get<SessionRow[]>(`/sessions${mine ? '?scope=mine' : ''}`), [mine]);
  return (
    <>
      <PageHeader title="Sesi Login" description="Perangkat yang sedang login. Cabut sesi jika perangkat hilang, dipinjam, atau tidak dikenal." />
      <Card
        actions={
          <div className="seg" role="group" aria-label="Tampilkan">
            <button type="button" aria-pressed={!mine} onClick={() => setMine(false)}>
              Semua akun
            </button>
            <button type="button" aria-pressed={mine} onClick={() => setMine(true)}>
              Milik saya
            </button>
          </div>
        }
        title={`${data.data?.length ?? 0} sesi aktif`}
      >
        <LoadState loading={data.loading && !data.data} error={data.error} onRetry={data.reload} />
        {data.data && <SessionList sessions={data.data} showUser={!mine} onChanged={data.reload} />}
      </Card>
    </>
  );
}
