import { DATA_CHECK_GROUP_LABEL, DATA_CHECK_STATUS_LABEL, type DataCheckGroup, type DataCheckReport, type DataCheckResult, type DataCheckStatus } from '@pos/shared';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { Alert, Badge, Button, Card, LoadState, PageHeader, useLoad } from '../components/ui';

const TONE: Record<DataCheckStatus, 'success' | 'warning' | 'danger'> = { OK: 'success', WARNING: 'warning', ERROR: 'danger' };
const GROUPS: DataCheckGroup[] = ['SALES', 'STOCK', 'FINANCE', 'BOOKING', 'PAYROLL', 'SYNC'];

/**
 * Cek Data (Fase 7: audit & rekonsiliasi). Menghitung ulang angka penting dari rinciannya dan membandingkan
 * dengan yang tersimpan serta saldo jurnal. Hanya membaca data; tidak ada yang diperbaiki otomatis.
 */
export function DataCheckPage() {
  const res = useLoad(() => api.get<DataCheckReport>('/data-check'), []);
  const r = res.data;
  const count = (s: DataCheckStatus) => r?.results.filter((x) => x.status === s).length ?? 0;

  return (
    <>
      <PageHeader
        title="Cek Data"
        description="Menghitung ulang angka penting (tagihan, stok, kas, DP, gaji) dari catatan rinciannya, lalu mencocokkannya dengan angka yang tersimpan dan pembukuan. Hanya memeriksa: tidak ada data yang diubah. Jalankan setiap hari setelah closing, dan setelah uji pemulihan backup."
        actions={
          <Button icon="refresh" onClick={res.reload} busy={res.loading}>
            Cek ulang
          </Button>
        }
      />
      <div className="stack-lg">
        <LoadState loading={res.loading && !r} error={res.error} onRetry={res.reload} />
        {r && (
          <>
            <Alert
              tone={r.status === 'OK' ? 'success' : r.status === 'WARNING' ? 'warning' : 'danger'}
              title={r.status === 'OK' ? 'Semua cocok' : r.status === 'WARNING' ? 'Ada yang perlu dicek' : 'Ada data yang tidak cocok'}
            >
              <span data-testid="data-check-summary">
                {count('OK')} cocok · {count('WARNING')} perlu dicek · {count('ERROR')} tidak cocok. Dicek {formatDateTime(r.checkedAt)} ({r.durationMs < 1000 ? 'kurang dari 1 detik' : `${(r.durationMs / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} detik`}).
                {r.status === 'ERROR' ? ' Jangan ubah data langsung di database; catat rinciannya dan laporkan ke tim teknis.' : ''}
              </span>
            </Alert>
            {GROUPS.map((g) => {
              const list = r.results.filter((x) => x.group === g);
              if (list.length === 0) return null;
              return (
                <Card key={g} title={DATA_CHECK_GROUP_LABEL[g]}>
                  <ul className="check-list">
                    {list.map((x) => (
                      <CheckRow key={x.id} r={x} />
                    ))}
                  </ul>
                </Card>
              );
            })}
          </>
        )}
      </div>
    </>
  );
}

function CheckRow({ r }: { r: DataCheckResult }) {
  return (
    <li className={`check-row ${r.status.toLowerCase()}`} data-check={r.id}>
      <div className="check-head">
        <Badge tone={TONE[r.status]}>{DATA_CHECK_STATUS_LABEL[r.status]}</Badge>
        <strong>{r.title}</strong>
      </div>
      <p className="check-summary">{r.summary}</p>
      {r.details.length > 0 && (
        <ul className="plain-list small">
          {r.details.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      )}
      {r.hint && r.status !== 'OK' && <p className="small muted">Yang perlu dilakukan: {r.hint}</p>}
    </li>
  );
}
