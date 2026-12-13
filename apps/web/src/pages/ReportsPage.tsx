import { useState } from 'react';
import { Link } from 'react-router';
import { cancelReasonLabel, paymentMethodLabel, type CancellationReportRow, type DashboardResponse } from '@pos/shared';
import { api } from '../lib/api';
import { canResolveSync, useMe } from '../lib/auth';
import { formatDate, formatDateTime, outletToday } from '../lib/format';
import { Alert, Badge, Card, EmptyState, LoadState, PageHeader, TextField, useLoad } from '../components/ui';
import { rp } from './pos/common';

const STATION_LABEL = { FOOD: 'Makanan', DRINK: 'Minuman' } as const;

/** Baris angka dengan batang perbandingan satu warna (bukan grafik warna-warni). */
function MeterRow({ name, value, max, figure, sub }: { name: string; value: number; max: number; figure: string; sub?: string }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <li className="meter-row" title={`${name}: ${figure}${sub ? ` · ${sub}` : ''}`}>
      <span className="meter-name">{name}</span>
      <span className="meter-track" aria-hidden>
        {value > 0 && <span className="meter-fill" style={{ width: `${pct}%` }} />}
      </span>
      <span className="meter-fig">
        {figure}
        {sub && <small>{sub}</small>}
      </span>
    </li>
  );
}

/** Status Tablet POS: laporan bisa belum lengkap bila tablet masih menyimpan antrean atau ada konflik. */
function TabletsCard({ tablets }: { tablets: DashboardResponse['tablets'] }) {
  const me = useMe();
  const resolver = canResolveSync(me);
  if (tablets.length === 0) return null;
  const incomplete = tablets.some((t) => (t.pendingCount ?? 0) > 0 || t.openIssues > 0);
  return (
    <Card title="Sinkron Tablet POS" description="Transaksi dari tablet masuk ke laporan setelah terkirim ke server.">
      <div className="stack">
        {incomplete && <Alert tone="warning">Laporan mungkin belum lengkap: masih ada aksi tablet yang belum terkirim atau perlu dicek.</Alert>}
        <ul className="list">
          {tablets.map((t) => (
            <li key={t.id} className="list-row">
              <span className="list-main">
                <strong>
                  {t.name} {t.isOfflinePos && <Badge tone="success">Tablet POS offline</Badge>}
                </strong>
                <span className="small muted">
                  {t.lastSyncAt ? `Sinkron terakhir ${formatDateTime(t.lastSyncAt)}` : 'Belum pernah sinkron'}
                  {t.pendingCount ? ` · ${t.pendingCount} aksi belum terkirim` : ''}
                  {t.lastError ? ` · gangguan: ${t.lastError}` : ''}
                </span>
              </span>
              {t.openIssues > 0 &&
                (resolver ? (
                  <Link to="/sinkron">
                    <Badge tone="danger">{t.openIssues} perlu dicek</Badge>
                  </Link>
                ) : (
                  <Badge tone="danger">{t.openIssues} perlu dicek Owner</Badge>
                ))}
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

export function ReportsPage() {
  const [date, setDate] = useState(outletToday);
  const dash = useLoad(() => api.get<DashboardResponse>(`/pos/dashboard?date=${date}`), [date]);
  const d = dash.data;
  const avg = d && d.sales.transactions > 0 ? Math.round(d.sales.total / d.sales.transactions) : 0;
  const methodMax = Math.max(0, ...(d?.methods.map((m) => m.amount) ?? []));
  const stationMax = Math.max(0, ...(d?.stations.map((s) => s.amount) ?? []));
  const topMax = Math.max(0, ...(d?.topItems.map((t) => t.qty) ?? []));

  return (
    <>
      <PageHeader title="Laporan Penjualan" description="Ringkasan harian dari transaksi lunas, menurut zona waktu cafe." />
      <div className="row filters">
        <TextField label="Tanggal" type="date" value={date} max={outletToday()} onChange={(e) => e.target.value && setDate(e.target.value)} />
      </div>
      <LoadState loading={dash.loading && !d} error={dash.error} onRetry={dash.reload} />
      {d && (
        <div className="stack-lg">
          <section className="kpi-row" aria-label={`Ringkasan ${formatDate(d.date)}`}>
            <div className="kpi hero">
              <span className="kpi-label">Penjualan lunas</span>
              <span className="kpi-value" data-testid="kpi-sales">
                {rp(d.sales.total)}
              </span>
              <span className="kpi-sub">
                Subtotal {rp(d.sales.subtotal)}
                {d.sales.discountTotal > 0 ? ` · diskon −${rp(d.sales.discountTotal)}` : ''}
                {d.sales.taxAmount > 0 ? ` · pajak ${rp(d.sales.taxAmount)}` : ''}
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Transaksi lunas</span>
              <span className="kpi-value">{d.sales.transactions}</span>
              <span className="kpi-sub">Rata-rata {rp(avg)}</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Belum dibayar</span>
              <span className="kpi-value">{d.open.count}</span>
              <span className="kpi-sub">Senilai {rp(d.open.total)} (saat ini)</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Item dibatalkan</span>
              <span className="kpi-value">{d.cancellations.count}</span>
              <span className="kpi-sub">
                Senilai {rp(d.cancellations.value)}
                {d.cancellations.afterDone > 0 ? ` · ${d.cancellations.afterDone} setelah selesai dibuat` : ''}
              </span>
            </div>
          </section>

          <TabletsCard tablets={d.tablets} />

          <div className="two-col">
            <Card title="Per metode bayar" description="Pembayaran yang sudah diterima pada tagihan lunas.">
              {d.methods.length === 0 ? (
                <p className="muted">Belum ada pembayaran.</p>
              ) : (
                <ul className="meter-list">
                  {d.methods.map((m) => (
                    <MeterRow key={m.method} name={paymentMethodLabel(m.method)} value={m.amount} max={methodMax} figure={rp(m.amount)} sub={`${m.count} pembayaran`} />
                  ))}
                </ul>
              )}
            </Card>
            <Card title="Per stasiun" description="Nilai item aktif (sebelum diskon tagihan dan pajak).">
              {d.stations.length === 0 ? (
                <p className="muted">Belum ada penjualan.</p>
              ) : (
                <ul className="meter-list">
                  {d.stations.map((s) => (
                    <MeterRow key={s.station} name={STATION_LABEL[s.station]} value={s.amount} max={stationMax} figure={rp(s.amount)} sub={`${s.qty} porsi`} />
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <Card title="Menu terlaris" description="10 menu dengan jumlah terjual terbanyak.">
            {d.topItems.length === 0 ? (
              <p className="muted">Belum ada penjualan.</p>
            ) : (
              <ol className="meter-list ranked">
                {d.topItems.map((t) => (
                  <MeterRow key={t.name} name={t.name} value={t.qty} max={topMax} figure={`${t.qty} porsi`} sub={rp(t.amount)} />
                ))}
              </ol>
            )}
          </Card>

          <CancellationReport date={date} />
        </div>
      )}
    </>
  );
}

function CancellationReport({ date }: { date: string }) {
  const [from, setFrom] = useState(date);
  const [to, setTo] = useState(date);
  const [synced, setSynced] = useState(date);
  if (synced !== date) {
    setSynced(date);
    setFrom(date);
    setTo(date);
  }
  const list = useLoad(() => api.get<CancellationReportRow[]>(`/pos/reports/cancellations?from=${from}&to=${to}`), [from, to]);
  return (
    <Card title="Laporan pembatalan item" description="Semua pembatalan beserta alasannya. Yang ditandai 'sudah dibuat' dibatalkan setelah dapur/bar menyelesaikannya.">
      <div className="row filters">
        <TextField label="Dari" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        <TextField label="Sampai" type="date" value={to} min={from} max={outletToday()} onChange={(e) => e.target.value && setTo(e.target.value)} />
      </div>
      <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
      {list.data && list.data.length === 0 && <EmptyState icon="check" title="Tidak ada pembatalan" />}
      {list.data && list.data.length > 0 && (
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Tagihan</th>
                <th>Item</th>
                <th className="num-col">Jml</th>
                <th>Alasan</th>
                <th>Oleh</th>
                <th className="num-col">Nilai</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((c) => (
                <tr key={c.id}>
                  <td>{formatDateTime(c.at)}</td>
                  <td>
                    {c.place}
                    <small className="muted block">No. {c.billNo}</small>
                  </td>
                  <td>
                    {c.itemName} {c.wasDone && <Badge tone="warning">sudah dibuat</Badge>}
                  </td>
                  <td className="num-col">{c.qty}</td>
                  <td>
                    {cancelReasonLabel(c.reasonCode)}
                    {c.note && <small className="muted block">{c.note}</small>}
                  </td>
                  <td>{c.byName ?? '—'}</td>
                  <td className="num-col">{rp(c.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
