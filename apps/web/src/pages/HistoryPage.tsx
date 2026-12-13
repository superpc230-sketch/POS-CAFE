import { useState } from 'react';
import { paymentMethodLabel, type HistoryRow, type SessionDetail } from '@pos/shared';
import { api, errorMessage } from '../lib/api';
import { useMe } from '../lib/auth';
import { formatDate, formatDateTime, formatTime, outletToday } from '../lib/format';
import { Alert, Badge, Button, Card, EmptyState, LoadState, Modal, PageHeader, Segmented, Spinner, TextField, useLoad, useToast } from '../components/ui';
import { BillView } from './pos/BillView';
import { usePrinter } from './pos/Receipt';
import { placeOf, rp } from './pos/common';

type StatusFilter = 'ALL' | 'PAID' | 'CANCELLED' | 'OPEN';
const STATUS_BADGE: Record<HistoryRow['status'], { label: string; tone: 'success' | 'neutral' | 'warning' }> = {
  PAID: { label: 'Lunas', tone: 'success' },
  CANCELLED: { label: 'Dibatalkan', tone: 'neutral' },
  OPEN: { label: 'Belum bayar', tone: 'warning' },
};

/** Riwayat transaksi per hari (zona waktu outlet). Hanya baca; transaksi lunas tidak bisa diubah (G11). */
export function HistoryPage() {
  const [date, setDate] = useState(outletToday);
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useLoad(() => api.get<HistoryRow[]>(`/pos/history?date=${date}${status === 'ALL' ? '' : `&status=${status}`}`), [date, status]);
  const rows = list.data ?? [];
  const paid = rows.filter((r) => r.status === 'PAID');

  return (
    <>
      <PageHeader title="Riwayat Transaksi" description="Daftar tagihan per hari. Ketuk untuk melihat rincian atau mencetak ulang struk." />
      <div className="row filters">
        <TextField label="Tanggal" type="date" value={date} max={outletToday()} onChange={(e) => e.target.value && setDate(e.target.value)} />
        <div className="field">
          <span className="label">Status</span>
          <Segmented
            label="Status"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'ALL', label: 'Semua' },
              { value: 'PAID', label: 'Lunas' },
              { value: 'OPEN', label: 'Belum bayar' },
              { value: 'CANCELLED', label: 'Dibatalkan' },
            ]}
          />
        </div>
      </div>
      <Card title={formatDate(date)} description={status === 'ALL' || status === 'PAID' ? `${paid.length} transaksi lunas · ${rp(paid.reduce((s, r) => s + r.total, 0))}` : undefined}>
        <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
        {list.data && rows.length === 0 && <EmptyState icon="receipt" title="Tidak ada transaksi" />}
        {rows.length > 0 && (
          <ul className="list">
            {rows.map((r) => (
              <li key={r.id}>
                <button type="button" className="list-row" onClick={() => setOpenId(r.id)}>
                  <span className="list-main">
                    <strong>
                      {r.place} <Badge tone={STATUS_BADGE[r.status].tone}>{STATUS_BADGE[r.status].label}</Badge>
                    </strong>
                    <span className="small muted">
                      No. {r.billNo} · {formatTime(r.openedAt)}
                      {r.closedAt ? `–${formatTime(r.closedAt)}` : ''}
                      {r.methods.length > 0 ? ` · ${r.methods.map(paymentMethodLabel).join(' + ')}` : ''}
                      {r.closedByName ? ` · ${r.closedByName}` : ''}
                    </span>
                  </span>
                  <strong className="num">{rp(r.total)}</strong>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {openId && <SessionDetailDialog id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}

export function SessionDetailDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const me = useMe();
  const toast = useToast();
  const d = useLoad(() => api.get<SessionDetail>(`/pos/sessions/${id}`), [id]);
  const printer = usePrinter(me.user.displayName);
  const [busy, setBusy] = useState(false);
  const detail = d.data;
  return (
    <Modal
      open
      size="lg"
      title={detail ? `${placeOf(detail)} · ${detail.billNo}` : 'Rincian tagihan'}
      onClose={onClose}
      footer={
        detail?.status === 'PAID' ? (
          <Button
            icon="print"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await printer.print(detail.id, 'RECEIPT');
                d.reload();
              } catch (err) {
                toast(errorMessage(err), 'danger');
              } finally {
                setBusy(false);
              }
            }}
          >
            Cetak ulang struk
          </Button>
        ) : undefined
      }
    >
      {!detail && (d.error ? <Alert tone="danger">{d.error}</Alert> : <Spinner />)}
      {detail && (
        <div className="stack">
          <p className="small muted">
            Dibuka {formatDateTime(detail.openedAt)}
            {detail.openedByName ? ` oleh ${detail.openedByName}` : ''}
            {detail.closedAt ? ` · ditutup ${formatDateTime(detail.closedAt)}` : ''}
            {detail.closedByName ? ` oleh ${detail.closedByName}` : ''}
            {detail.cancelReason ? ` · alasan batal: ${detail.cancelReason}` : ''}
          </p>
          <BillView d={detail} />
          {(detail.moves.length > 0 || detail.prints.length > 0) && (
            <details className="audit-detail">
              <summary>Riwayat pindah meja & cetak</summary>
              <ul className="plain-list small">
                {detail.moves.map((m) => (
                  <li key={m.id}>
                    {formatTime(m.at)} pindah {m.fromTableCode ?? '-'} → {m.toTableCode ?? '-'}
                    {m.byName ? ` oleh ${m.byName}` : ''}
                  </li>
                ))}
                {detail.prints.map((p) => (
                  <li key={p.id}>
                    {formatTime(p.at)} cetak {p.kind === 'BILL' ? 'tagihan' : 'struk'}
                    {p.isReprint ? ' (ulang)' : ''}
                    {p.byName ? ` oleh ${p.byName}` : ''}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {printer.node}
    </Modal>
  );
}
