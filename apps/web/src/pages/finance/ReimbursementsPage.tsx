import { useState } from 'react';
import { Link } from 'react-router';
import {
  expenseCategoryLabel,
  paidFromLabel,
  REIMBURSEMENT_PAY_METHODS,
  reimbursementCreateSchema,
  reimbursementDecisionSchema,
  reimbursementPaySchema,
  type LinkableReceipt,
  type ReimbursementListResponse,
  type ReimbursementPayMethod,
  type ReimbursementRow,
  type ReimbursementStatus,
} from '@pos/shared';
import { api } from '../../lib/api';
import { formatDate, formatDateTime, outletToday } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { newClientId } from '../../lib/ids';
import { Alert, Badge, Button, ConfirmDialog, EmptyState, LoadState, Modal, MoneyInput, PageHeader, Segmented, SelectField, TextField, useLoad, useToast } from '../../components/ui';
import { FormError, PhotoField, PhotoThumb, SectionNote, type PickedPhoto } from '../stock/common';
import { CategorySelect, FinanceTabs, rp, useFinPerms } from './common';

type View = 'pending' | 'unpaid' | 'done' | 'mine';

const STATUS: Record<ReimbursementStatus, { label: string; tone: 'warning' | 'info' | 'success' | 'neutral' | 'danger' }> = {
  PENDING: { label: 'Menunggu persetujuan', tone: 'warning' },
  APPROVED_UNPAID: { label: 'Disetujui, belum dibayar', tone: 'info' },
  PAID: { label: 'Sudah dibayar', tone: 'success' },
  REJECTED: { label: 'Ditolak', tone: 'danger' },
  CANCELLED: { label: 'Dibatalkan', tone: 'neutral' },
};
const methodLabel = (m: string | null) => REIMBURSEMENT_PAY_METHODS.find((x) => x.value === m)?.label ?? '—';

/** Penggantian uang karyawan (reimbursement, Blueprint §9.2). */
export function ReimbursementsPage() {
  const p = useFinPerms();
  const [view, setView] = useState<View>(p.approve ? 'pending' : 'mine');
  const list = useLoad(() => api.get<ReimbursementListResponse>(`/reimbursements?view=${view}`), [view]);
  const [creating, setCreating] = useState(false);
  const [deciding, setDeciding] = useState<ReimbursementRow | null>(null);
  const [paying, setPaying] = useState<ReimbursementRow | null>(null);
  const [cancelling, setCancelling] = useState<ReimbursementRow | null>(null);
  const toast = useToast();
  const rows = list.data?.rows ?? [];

  return (
    <>
      <PageHeader
        title="Kas & Keuangan"
        description="Karyawan yang memakai uang pribadi untuk keperluan cafe mengajukan penggantian di sini."
        actions={
          p.request && (
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              Ajukan penggantian
            </Button>
          )
        }
      />
      <FinanceTabs refreshKey={list.data} />
      <div className="stack-lg">
        {p.approve && (
          <Segmented
            label="Tampilkan"
            value={view}
            onChange={setView}
            options={[
              { value: 'pending', label: 'Menunggu persetujuan' },
              { value: 'unpaid', label: 'Belum dibayar' },
              { value: 'done', label: 'Selesai' },
              ...(p.request ? [{ value: 'mine' as const, label: 'Pengajuan saya' }] : []),
            ]}
          />
        )}
        <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
        {list.data &&
          (rows.length === 0 ? (
            <EmptyState icon="check" title={view === 'mine' ? 'Belum ada pengajuan' : 'Tidak ada data'} />
          ) : (
            <section className="card">
              <ul className="list">
                {rows.map((r) => (
                  <li key={r.id}>
                    <div className="list-row">
                      <span className="list-main">
                        <strong>
                          {r.purpose} · {rp(r.amountApproved ?? r.amountRequested)} <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                        </strong>
                        <span className="muted small">
                          {r.requestedByName}, {formatDateTime(r.requestedAt)} ·{' '}
                          {r.goodsReceiptId ? `Nota barang datang: ${r.goodsReceiptLabel ?? '—'}` : expenseCategoryLabel(r.category)}
                        </span>
                        {r.changes.map((c, i) => (
                          <span key={i} className="muted small">
                            Nominal diubah {rp(c.fromAmount)} → {rp(c.toAmount)} oleh {c.changedByName}: “{c.reason}”
                          </span>
                        ))}
                        {r.decidedAt && r.status !== 'CANCELLED' && (
                          <span className="muted small">
                            {r.status === 'REJECTED' ? 'Ditolak' : 'Disetujui'} {r.decidedByName ?? '—'}, {formatDateTime(r.decidedAt)}
                            {r.decisionNote && r.changes.length === 0 && ` — “${r.decisionNote}”`}
                          </span>
                        )}
                        {r.status === 'PAID' && (
                          <span className="muted small">
                            Dibayar {methodLabel(r.paidMethod).toLowerCase()} tanggal {formatDate(r.paidOn)} oleh {r.paidByName ?? '—'}
                            {r.payNote && ` — ${r.payNote}`}
                          </span>
                        )}
                      </span>
                      <span className="list-end">
                        {r.proofFileId && <PhotoThumb fileId={r.proofFileId} label={`Bukti: ${r.purpose}`} />}
                        {r.paidProofFileId && <PhotoThumb fileId={r.paidProofFileId} label={`Bukti bayar: ${r.purpose}`} />}
                        {list.data?.canApprove && r.status === 'PENDING' && view !== 'mine' && (
                          <Button variant="primary" onClick={() => setDeciding(r)}>
                            Periksa
                          </Button>
                        )}
                        {list.data?.canApprove && r.status === 'APPROVED_UNPAID' && view !== 'mine' && (
                          <Button variant="primary" onClick={() => setPaying(r)}>
                            Bayar
                          </Button>
                        )}
                        {view === 'mine' && r.status === 'PENDING' && (
                          <Button variant="ghost" onClick={() => setCancelling(r)}>
                            Batalkan
                          </Button>
                        )}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </div>
      {creating && (
        <RequestDialog
          onClose={() => setCreating(false)}
          onSaved={() => {
            if (view !== 'mine' && !p.approve) setView('mine');
            list.reload();
          }}
        />
      )}
      {deciding && <DecisionDialog r={deciding} onClose={() => setDeciding(null)} onSaved={list.reload} />}
      {paying && <PayDialog r={paying} onClose={() => setPaying(null)} onSaved={list.reload} />}
      <ConfirmDialog
        open={!!cancelling}
        title="Batalkan pengajuan?"
        message={cancelling ? `Pengajuan “${cancelling.purpose}” sebesar ${rp(cancelling.amountRequested)} dibatalkan.` : ''}
        confirmLabel="Batalkan pengajuan"
        tone="danger"
        onClose={() => setCancelling(null)}
        onConfirm={async () => {
          await api.post(`/reimbursements/${cancelling!.id}/cancel`);
          toast('Pengajuan dibatalkan.');
          list.reload();
        }}
      />
    </>
  );
}

function RequestDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [clientId] = useState(newClientId);
  const [linked, setLinked] = useState(false);
  const receipts = useLoad(() => (linked ? api.get<LinkableReceipt[]>('/reimbursements/receipts') : Promise.resolve([])), [linked]);
  const [v, setV] = useState({ purpose: '', category: '', goodsReceiptId: '' });
  const [amount, setAmount] = useState<number | null>(null);
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const input = f.check(reimbursementCreateSchema, {
      clientId,
      purpose: v.purpose,
      category: linked ? null : v.category || null,
      amount: amount ?? undefined,
      proofFileId: photo?.id ?? null,
      goodsReceiptId: linked ? v.goodsReceiptId || undefined : null,
    });
    if (!input) return;
    if (linked && !input.goodsReceiptId) {
      f.setFormError('Pilih nota barang datang.');
      return;
    }
    setBusy(true);
    try {
      await api.post('/reimbursements', input);
      toast('Pengajuan terkirim.');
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
      title="Ajukan penggantian uang"
      onClose={onClose}
      dismissable={!busy}
      size="lg"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Kirim pengajuan
          </Button>
        </>
      }
    >
      <div className="stack">
        <Segmented
          label="Jenis"
          value={linked ? 'receipt' : 'expense'}
          onChange={(x) => setLinked(x === 'receipt')}
          options={[
            { value: 'expense', label: 'Keperluan operasional' },
            { value: 'receipt', label: 'Belanja bahan (nota barang datang)' },
          ]}
        />
        {linked ? (
          <>
            <SectionNote>
              Untuk bahan yang sudah Anda catat di Stok → Barang datang dengan “Dibayar dari: {paidFromLabel('EMPLOYEE')}”. Nominal yang diganti mengikuti nota
              itu.
            </SectionNote>
            <SelectField
              label="Nota barang datang"
              value={v.goodsReceiptId}
              onChange={(e) => setV({ ...v, goodsReceiptId: e.target.value })}
              error={f.fields.goodsReceiptId}
              hint={receipts.data?.length === 0 ? 'Tidak ada nota yang bisa dipilih (hanya nota yang Anda catat, 60 hari terakhir).' : undefined}
            >
              <option value="">— Pilih nota —</option>
              {receipts.data?.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </SelectField>
          </>
        ) : (
          <CategorySelect value={v.category} onChange={(category) => setV({ ...v, category })} error={f.fields.category} />
        )}
        <TextField label="Untuk apa" placeholder="mis. beli gas 3 kg" value={v.purpose} maxLength={200} onChange={(e) => setV({ ...v, purpose: e.target.value })} error={f.fields.purpose} />
        <MoneyInput label="Uang yang Anda keluarkan" value={amount} onChange={setAmount} error={f.fields.amount} />
        <PhotoField purpose="FINANCE_PROOF" label="Foto nota / bukti" hint="Sangat disarankan agar cepat disetujui." value={photo} onChange={setPhoto} error={f.fields.proofFileId} />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function DecisionDialog({ r, onClose, onSaved }: { r: ReimbursementRow; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const linked = !!r.goodsReceiptId;
  const [amount, setAmount] = useState<number | null>(linked ? (r.goodsReceiptTotal ?? r.amountRequested) : r.amountRequested);
  const [category, setCategory] = useState(r.category ?? '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'APPROVE' | 'REJECT' | null>(null);
  const changed = amount !== null && amount !== r.amountRequested;

  async function decide(decision: 'APPROVE' | 'REJECT') {
    const input = f.check(reimbursementDecisionSchema, {
      decision,
      amount: decision === 'APPROVE' && !linked ? (amount ?? undefined) : null,
      category: decision === 'APPROVE' && !linked ? category || null : null,
      note: note || null,
    });
    if (!input) return;
    setBusy(decision);
    try {
      await api.post(`/reimbursements/${r.id}/decision`, input);
      toast(decision === 'APPROVE' ? 'Disetujui. Lanjutkan dengan membayar.' : 'Pengajuan ditolak.');
      onSaved();
      onClose();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal
      open
      title="Periksa pengajuan penggantian"
      onClose={onClose}
      dismissable={!busy}
      size="lg"
      footer={
        <>
          <Button variant="danger" busy={busy === 'REJECT'} disabled={!!busy} onClick={() => void decide('REJECT')}>
            Tolak
          </Button>
          <Button variant="primary" busy={busy === 'APPROVE'} disabled={!!busy || (linked && r.goodsReceiptTotal === null)} onClick={() => void decide('APPROVE')}>
            Setujui
          </Button>
        </>
      }
    >
      <div className="stack">
        <dl className="kv">
          <dt>Diajukan</dt>
          <dd>
            {r.requestedByName}, {formatDateTime(r.requestedAt)}
          </dd>
          <dt>Untuk</dt>
          <dd>{r.purpose}</dd>
          <dt>Nominal diajukan</dt>
          <dd>{rp(r.amountRequested)}</dd>
          {linked && (
            <>
              <dt>Nota</dt>
              <dd>{r.goodsReceiptLabel ?? '—'}</dd>
              <dt>Nominal nota</dt>
              <dd>
                {r.goodsReceiptTotal === null ? 'Belum diisi' : rp(r.goodsReceiptTotal)}
                {r.goodsReceiptPaidFrom && ` · dibayar dari ${paidFromLabel(r.goodsReceiptPaidFrom).toLowerCase()}`}
              </dd>
            </>
          )}
        </dl>
        {r.proofFileId && <PhotoThumb fileId={r.proofFileId} label={`Bukti: ${r.purpose}`} large />}
        {linked ? (
          r.goodsReceiptTotal === null ? (
            <Alert tone="warning">
              Nominal nota belum diisi. Isi dulu di <Link to="/stok/barang-datang">Stok → Barang datang</Link>, lalu kembali ke sini.
            </Alert>
          ) : (
            <SectionNote>Nominal yang diganti mengikuti nota barang datang. Nilai bahan sudah masuk stok, jadi tidak dicatat sebagai biaya lagi.</SectionNote>
          )
        ) : (
          <div className="wrap-fields">
            <MoneyInput label="Nominal disetujui" value={amount} onChange={setAmount} error={f.fields.amount} hint={changed ? 'Nominal awal tetap tersimpan di catatan.' : undefined} />
            <CategorySelect value={category} onChange={setCategory} error={f.fields.category} />
          </div>
        )}
        <TextField
          label={changed ? 'Alasan nominal diubah (wajib)' : 'Catatan (wajib bila ditolak)'}
          value={note}
          maxLength={300}
          onChange={(e) => setNote(e.target.value)}
          error={f.fields.note}
        />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function PayDialog({ r, onClose, onSaved }: { r: ReimbursementRow; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [method, setMethod] = useState<ReimbursementPayMethod | ''>('');
  const [paidOn, setPaidOn] = useState(outletToday());
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const input = f.check(reimbursementPaySchema, { method: method || undefined, paidOn, proofFileId: photo?.id ?? null, note: note || null });
    if (!input) return;
    setBusy(true);
    try {
      await api.post(`/reimbursements/${r.id}/pay`, input);
      toast('Pembayaran dicatat.');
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
      title="Bayar penggantian"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Catat pembayaran
          </Button>
        </>
      }
    >
      <div className="stack">
        <dl className="kv">
          <dt>Untuk</dt>
          <dd>
            {r.requestedByName} — {r.purpose}
          </dd>
          <dt>Dibayar</dt>
          <dd>{rp(r.amountApproved ?? r.amountRequested)}</dd>
        </dl>
        <SelectField label="Cara bayar" value={method} onChange={(e) => setMethod(e.target.value as ReimbursementPayMethod)} error={f.fields.method}>
          <option value="">— Pilih —</option>
          {REIMBURSEMENT_PAY_METHODS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </SelectField>
        {method === 'CASH_DRAWER' && <SectionNote>Uang diambil dari laci kasir sekarang; kas ekspektasi laci berkurang.</SectionNote>}
        <TextField label="Tanggal bayar" type="date" value={paidOn} max={outletToday()} onChange={(e) => setPaidOn(e.target.value)} error={f.fields.paidOn} />
        <PhotoField purpose="FINANCE_PROOF" label="Bukti bayar (opsional)" hint="Mis. foto bukti transfer." value={photo} onChange={setPhoto} error={f.fields.proofFileId} />
        <TextField label="Catatan (opsional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}
