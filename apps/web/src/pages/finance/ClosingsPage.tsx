import { useState } from 'react';
import { CLOSING_RESULT_LABEL, closingResult, closingReviewSchema, type CashPeriodView, type ClosingRow } from '@pos/shared';
import { api } from '../../lib/api';
import { formatDateTime, formatTime } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { Alert, Badge, Button, EmptyState, LoadState, Modal, PageHeader, Segmented, Spinner, TextField, useLoad, useToast } from '../../components/ui';
import { FormError } from '../stock/common';
import { RESULT_TONE } from './CashPage';
import { FinanceTabs, rp, signedRp, SumRow, useFinPerms } from './common';

/** Riwayat closing kas dan review selisih (Blueprint §9.1: selisih wajib alasan dan review). */
export function ClosingsPage() {
  const p = useFinPerms();
  const [view, setView] = useState<'pending' | 'all'>(p.review ? 'pending' : 'all');
  const list = useLoad(() => api.get<ClosingRow[]>(`/cash/closings${view === 'pending' ? '?state=pending' : ''}`), [view]);
  const [reviewing, setReviewing] = useState<ClosingRow | null>(null);
  const [detail, setDetail] = useState<ClosingRow | null>(null);

  return (
    <>
      <PageHeader title="Kas & Keuangan" description="Hasil closing kas setiap hari. Selisih (kurang/lebih) di-review Owner." />
      <FinanceTabs refreshKey={list.data} />
      <div className="stack-lg">
        {p.review && (
          <Segmented
            label="Tampilkan"
            value={view}
            onChange={setView}
            options={[
              { value: 'pending', label: 'Perlu review' },
              { value: 'all', label: 'Semua closing' },
            ]}
          />
        )}
        <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
        {list.data &&
          (list.data.length === 0 ? (
            <EmptyState icon="check" title={view === 'pending' ? 'Tidak ada selisih yang perlu di-review' : 'Belum ada closing'} />
          ) : (
            <section className="card">
              <ul className="list">
                {list.data.map((c) => (
                  <ClosingItem
                    key={c.periodId}
                    c={c}
                    canReview={p.review}
                    canDetail={p.seeCash}
                    onReview={() => setReviewing(c)}
                    onDetail={() => setDetail(c)}
                  />
                ))}
              </ul>
            </section>
          ))}
      </div>
      {reviewing && <ReviewDialog c={reviewing} onClose={() => setReviewing(null)} onSaved={list.reload} />}
      {detail && <PeriodDetail c={detail} onClose={() => setDetail(null)} />}
    </>
  );
}

function ClosingItem({ c, canReview, canDetail, onReview, onDetail }: { c: ClosingRow; canReview: boolean; canDetail: boolean; onReview: () => void; onDetail: () => void }) {
  return (
    <li>
      <div className="list-row">
        <span className="list-main">
          <strong>
            Closing {formatDateTime(c.closedAt)} <Badge tone={RESULT_TONE[c.result]}>{CLOSING_RESULT_LABEL[c.result]}{c.difference !== 0 && ` ${rp(Math.abs(c.difference))}`}</Badge>{' '}
            {c.reviewPending && <Badge tone="warning">Perlu review</Badge>}
          </strong>
          <span className="muted small">
            Seharusnya {rp(c.expectedAmount)} · dihitung {rp(c.countedAmount)} · oleh {c.closedByName ?? '—'} · periode sejak {formatDateTime(c.openedAt)}
          </span>
          {c.reason && <span className="muted small">Alasan: “{c.reason}”</span>}
          {c.lateChange !== 0 && (
            <span className="small text-warning">
              Ada pembayaran tunai {signedRp(c.lateChange)} yang masuk setelah closing (mis. dari tablet offline). Selisih terkini: {signedRp(c.effectiveDifference)}.
            </span>
          )}
          {c.reviews.map((r, i) => (
            <span key={i} className="muted small">
              Di-review {r.reviewedByName}, {formatDateTime(r.reviewedAt)} ({signedRp(r.amount)}): “{r.note}”
            </span>
          ))}
        </span>
        <span className="list-end">
          {canDetail && (
            <Button variant="ghost" onClick={onDetail}>
              Rincian
            </Button>
          )}
          {c.reviewPending && canReview && (
            <Button variant="primary" onClick={onReview}>
              Review
            </Button>
          )}
        </span>
      </div>
    </li>
  );
}

function ReviewDialog({ c, onClose, onSaved }: { c: ClosingRow; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const amount = c.effectiveDifference - c.reviewedAmount;
  const r = closingResult(amount);

  async function save() {
    const input = f.check(closingReviewSchema, { note });
    if (!input) return;
    setBusy(true);
    try {
      await api.post(`/cash/closings/${c.periodId}/review`, input);
      toast('Review tersimpan.');
      onSaved();
      onClose();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title="Review selisih closing"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan review
          </Button>
        </>
      }
    >
      <div className="stack">
        <dl className="kv">
          <dt>Closing</dt>
          <dd>
            {formatDateTime(c.closedAt)} oleh {c.closedByName ?? '—'}
          </dd>
          <dt>Alasan kasir</dt>
          <dd>{c.reason ?? '—'}</dd>
          <dt>Selisih yang di-review</dt>
          <dd>
            <Badge tone={RESULT_TONE[r]}>
              {CLOSING_RESULT_LABEL[r]} {rp(Math.abs(amount))}
            </Badge>
          </dd>
        </dl>
        <Alert tone="info">
          {amount < 0
            ? 'Setelah di-review, kekurangan ini dicatat sebagai biaya “selisih kas kurang” di laporan laba rugi.'
            : 'Setelah di-review, kelebihan ini dicatat sebagai pendapatan “selisih kas lebih” di laporan laba rugi.'}{' '}
          Closing tidak berubah; review hanya menambah catatan.
        </Alert>
        <TextField label="Catatan review" placeholder="mis. sudah dicek, kembalian salah hitung" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} error={f.fields.note} autoFocus />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function PeriodDetail({ c, onClose }: { c: ClosingRow; onClose: () => void }) {
  const d = useLoad(() => api.get<CashPeriodView>(`/cash/periods/${c.periodId}`), [c.periodId]);
  const x = d.data?.parts;
  return (
    <Modal open title={`Rincian periode kas #${c.seq}`} onClose={onClose} size="lg">
      {d.error && <Alert tone="danger">{d.error}</Alert>}
      {!d.data && !d.error && <Spinner />}
      {d.data && x && (
        <div className="stack">
          <p className="muted small">
            {formatDateTime(d.data.openedAt)} – {formatDateTime(c.closedAt)}
          </p>
          <div className="sum-list">
            <SumRow label="Saldo awal" value={rp(x.opening)} />
            <SumRow label="+ Penjualan tunai" sub={`${d.data.cashSalesCount} pembayaran`} value={signedRp(x.cashSales)} />
            <SumRow label="− Uang belanja & penggantian" value={signedRp(-x.cashExpenses)} />
            <SumRow label="+ DP booking tunai" value={signedRp(x.bookingDeposits ?? 0)} />
            <SumRow label="− Pengembalian DP tunai" value={signedRp(-x.cashRefunds)} />
            <SumRow label="− Penarikan Owner" value={signedRp(-x.ownerWithdrawals)} />
            <SumRow label="± Tambah / pindah uang" value={signedRp(x.depositsAndAdjustments)} />
            <SumRow label="Uang seharusnya (terkini)" value={rp(d.data.expected)} strong />
            <SumRow label="Uang dihitung saat closing" value={rp(c.countedAmount)} />
          </div>
          {d.data.entries.length > 0 && (
            <ul className="list">
              {d.data.entries.map((e) => (
                <li key={e.id}>
                  <div className="list-row">
                    <span className="list-main">
                      <strong>{e.label}</strong>
                      <span className="muted small">
                        {formatTime(e.at)} · {e.recordedByName}
                        {e.note && ` — ${e.note}`}
                      </span>
                    </span>
                    <span className="num">{signedRp(e.amount)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}
