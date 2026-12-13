import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  CASH_COUNTERPARTS,
  CLOSING_RESULT_LABEL,
  closingResult,
  closingSchema,
  cashCounterpartLabel,
  cashMovementCreateSchema,
  cashStartSchema,
  expenseCategoryLabel,
  PETTY_PURPOSE_LABEL,
  pettyCreateSchema,
  pettySettleSchema,
  type CashBookResponse,
  type CashPeriodView,
  type ClosingResponse,
  type ClosingResult,
  type PersonOption,
  type PettyPurpose,
  type PettyRow,
} from '@pos/shared';
import { api, ApiError } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { formatDateTime, formatTime } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { newClientId } from '../../lib/ids';
import { Alert, Badge, Button, Card, Checkbox, EmptyState, LoadState, Modal, MoneyInput, PageHeader, Segmented, SelectField, TextField, useLoad, useToast } from '../../components/ui';
import { FormError, PhotoField, PhotoThumb, SectionNote, type PickedPhoto } from '../stock/common';
import { CategorySelect, FinanceTabs, rp, signedRp, SumRow, useFinPerms } from './common';

type Dialog = { kind: 'petty' } | { kind: 'settle'; row: PettyRow } | { kind: 'move' } | { kind: 'withdraw' } | { kind: 'closing' } | null;

/** Kas laci (Blueprint §9.1): uang seharusnya di laci, kas kecil, pindah uang, closing. */
export function CashPage() {
  const p = useFinPerms();
  const book = useLoad(() => api.get<CashBookResponse>('/cash/current'));
  const [dialog, setDialog] = useState<Dialog>(null);
  const d = book.data;
  const close = () => setDialog(null);

  return (
    <>
      <PageHeader
        title="Kas & Keuangan"
        description="Uang di laci kasir, uang belanja (kas kecil), dan closing akhir hari."
        actions={
          d?.started && (
            <>
              {d.canRecordPetty && (
                <Button icon="bag" onClick={() => setDialog({ kind: 'petty' })}>
                  Ambil uang belanja
                </Button>
              )}
              {d.canClose && (
                <Button variant="primary" icon="lock" onClick={() => setDialog({ kind: 'closing' })} disabled={!d.period}>
                  Closing kas
                </Button>
              )}
            </>
          )
        }
      />
      <FinanceTabs refreshKey={book.data} />
      <div className="stack-lg">
        <LoadState loading={book.loading && !d} error={book.error} onRetry={book.reload} />
        {d && !d.started && (d.canStart ? <StartCashBook onDone={book.reload} /> : <NotStarted />)}
        {d?.started && (
          <>
            {d.syncWarning && <Alert tone="warning" title="Angka kas mungkin belum lengkap">{d.syncWarning}</Alert>}
            {d.period ? (
              <div className="two-col">
                <ExpectedCard period={d.period} />
                <div className="stack-lg">
                  {(d.canMoveCash || d.isOwner) && (
                    <Card title="Uang masuk / keluar laci" description="Selain penjualan dan uang belanja.">
                      <div className="row wrap">
                        {d.canMoveCash && (
                          <Button icon="swap" onClick={() => setDialog({ kind: 'move' })}>
                            Tambah / pindah uang
                          </Button>
                        )}
                        {d.isOwner && (
                          <Button icon="wallet" onClick={() => setDialog({ kind: 'withdraw' })}>
                            Penarikan Owner
                          </Button>
                        )}
                      </div>
                    </Card>
                  )}
                  <PettyCard rows={d.openPetty} canSettle={d.canRecordPetty} onSettle={(row) => setDialog({ kind: 'settle', row })} />
                  <EntriesCard period={d.period} />
                </div>
              </div>
            ) : (
              <>
                <SectionNote>Nominal kas laci hanya terlihat oleh yang punya izin “Lihat estimasi kas laci”.</SectionNote>
                <PettyCard rows={d.openPetty} canSettle={d.canRecordPetty} onSettle={(row) => setDialog({ kind: 'settle', row })} />
              </>
            )}
            {d.lastClosing && (
              <p className="muted small">
                Closing terakhir: {formatDateTime(d.lastClosing.closedAt)} oleh {d.lastClosing.closedByName ?? '—'} ·{' '}
                {CLOSING_RESULT_LABEL[d.lastClosing.result]}
                {d.lastClosing.difference !== 0 && ` ${rp(Math.abs(d.lastClosing.difference))}`}.{' '}
                {p.closingsPage && <Link to="/kas/closing">Lihat riwayat closing</Link>}
              </p>
            )}
          </>
        )}
      </div>
      {dialog?.kind === 'petty' && <PettyDialog onClose={close} onSaved={book.reload} />}
      {dialog?.kind === 'settle' && <SettleDialog row={dialog.row} onClose={close} onSaved={book.reload} />}
      {dialog?.kind === 'move' && <MoveDialog withdraw={false} onClose={close} onSaved={book.reload} />}
      {dialog?.kind === 'withdraw' && <MoveDialog withdraw onClose={close} onSaved={book.reload} />}
      {dialog?.kind === 'closing' && d?.period && (
        <ClosingDialog period={d.period} syncWarning={d.syncWarning} onClose={close} onSaved={book.reload} onChanged={book.reload} />
      )}
    </>
  );
}

function NotStarted() {
  return (
    <EmptyState icon="wallet" title="Buku kas belum dimulai">
      Owner perlu menghitung uang di laci lalu mengisi saldo awal di halaman ini. Setelah itu kas kecil dan closing bisa dipakai.
    </EmptyState>
  );
}

/** Owner memulai buku kas: hitung uang di laci sekarang (sekali saja). */
function StartCashBook({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [amount, setAmount] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    const input = f.check(cashStartSchema, { openingBalance: amount ?? undefined, note: note || null });
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/cash/start', input);
      toast('Buku kas dimulai.');
      onDone();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Mulai buku kas" description="Dilakukan sekali oleh Owner, sebelum kas kecil dan closing dipakai.">
      <div className="stack">
        <p>
          Hitung semua uang yang ada di laci kasir <b>sekarang</b>, lalu isi jumlahnya. Mulai saat ini sistem menghitung uang yang seharusnya ada di laci: saldo
          awal + penjualan tunai − uang keluar.
        </p>
        <MoneyInput label="Uang di laci sekarang (hasil hitung)" value={amount} onChange={setAmount} error={f.fields.openingBalance} autoFocus />
        <TextField label="Catatan (opsional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        <FormError message={f.formError} />
        <div>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Mulai buku kas
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** Rincian rumus Blueprint §9.1. */
function ExpectedCard({ period }: { period: CashPeriodView }) {
  const x = period.parts;
  return (
    <Card title="Uang seharusnya di laci" description={`Sejak ${formatDateTime(period.openedAt)}${period.openedByName ? ` (${period.openedByName})` : ''}`}>
      <div className="stack">
        <div className="kpi hero">
          <span className="kpi-label">Kas ekspektasi sekarang</span>
          <span className="kpi-value" data-testid="cash-expected">
            {rp(period.expected)}
          </span>
          <span className="kpi-sub">Bandingkan dengan uang fisik saat closing.</span>
        </div>
        <div className="sum-list" aria-label="Rincian kas ekspektasi">
          <SumRow label="Saldo awal" value={rp(x.opening)} />
          <SumRow label="+ Penjualan tunai" sub={`${period.cashSalesCount} pembayaran`} value={signedRp(x.cashSales)} />
          <SumRow label="− Uang belanja & penggantian" value={signedRp(-x.cashExpenses)} />
          <SumRow label="+ DP booking tunai" value={signedRp(x.bookingDeposits ?? 0)} />
          <SumRow label="− Pengembalian DP tunai" value={signedRp(-x.cashRefunds)} />
          <SumRow label="− Penarikan Owner" value={signedRp(-x.ownerWithdrawals)} />
          <SumRow label="± Tambah / pindah uang" value={signedRp(x.depositsAndAdjustments)} />
          <SumRow label="Uang seharusnya di laci" value={rp(period.expected)} strong />
        </div>
      </div>
    </Card>
  );
}

function EntriesCard({ period }: { period: CashPeriodView }) {
  return (
    <Card title="Catatan laci periode ini" description="Penjualan tunai dihitung otomatis dari pembayaran kasir.">
      {period.entries.length === 0 ? (
        <p className="muted">Belum ada uang keluar/masuk selain penjualan.</p>
      ) : (
        <ul className="list">
          {period.entries.map((e) => (
            <li key={e.id}>
              <div className="list-row">
                <span className="list-main">
                  <strong>{e.label}</strong>
                  <span className="muted small">
                    {formatTime(e.at)} · {e.recordedByName}
                    {e.counterpart && ` · ${cashCounterpartLabel(e.counterpart)}`}
                    {e.note && ` — ${e.note}`}
                  </span>
                </span>
                <span className={`num ${e.amount < 0 ? 'text-danger' : ''}`}>{signedRp(e.amount)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function PettyCard({ rows, canSettle, onSettle }: { rows: PettyRow[]; canSettle: boolean; onSettle: (r: PettyRow) => void }) {
  return (
    <Card title="Uang belanja belum dipertanggungjawabkan" description="Setelah belanja, isi berapa yang terpakai. Sisa uang dikembalikan ke laci.">
      {rows.length === 0 ? (
        <p className="muted">Tidak ada.</p>
      ) : (
        <ul className="list">
          {rows.map((r) => (
            <li key={r.id}>
              <div className="list-row">
                <span className="list-main">
                  <strong>
                    {r.takenByName} · {rp(r.amountTaken)}
                  </strong>
                  <span className="muted small">
                    {PETTY_PURPOSE_LABEL[r.purpose]}
                    {r.category && ` (${expenseCategoryLabel(r.category)})`} — {r.reason}
                  </span>
                  <span className="muted small">
                    Diambil {formatDateTime(r.takenAt)}, dicatat {r.recordedByName}
                  </span>
                </span>
                <span className="list-end">
                  {canSettle ? (
                    <Button variant="primary" onClick={() => onSettle(r)}>
                      Selesaikan
                    </Button>
                  ) : (
                    <Badge tone="warning">Belum selesai</Badge>
                  )}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------
// Kas kecil
// ---------------------------------------------------------------------------------------------

const INVENTARIS_NOTE =
  'Setelah belanja, catat barangnya di Stok → Barang datang dengan “Dibayar dari: Kas kecil”. Nilai bahan dihitung dari nota itu, bukan dari sini.';

function PettyDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const me = useMe();
  const toast = useToast();
  const f = useFormErrors();
  const [clientId] = useState(newClientId);
  const people = useLoad(() => api.get<PersonOption[]>('/cash/people'));
  const [v, setV] = useState({ takenBy: me.user.id, purpose: 'INVENTARIS' as PettyPurpose, category: '', reason: '' });
  const [taken, setTaken] = useState<number | null>(null);
  const [direct, setDirect] = useState(false);
  const [spent, setSpent] = useState<number | null>(null);
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const input = f.check(pettyCreateSchema, {
      clientId,
      takenByUserId: v.takenBy || undefined,
      amountTaken: taken ?? undefined,
      purpose: v.purpose,
      category: v.purpose === 'OPERASIONAL' ? v.category || null : null,
      reason: v.reason,
      amountSpent: direct ? (spent ?? taken ?? undefined) : null,
      receiptFileId: direct ? (photo?.id ?? null) : null,
    });
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/cash/petty', input);
      toast(direct ? 'Pengeluaran dicatat.' : 'Uang belanja dicatat. Jangan lupa selesaikan setelah belanja.');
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
      title="Ambil uang dari laci"
      onClose={onClose}
      dismissable={!busy}
      size="lg"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="stack">
        <Segmented
          label="Untuk"
          value={v.purpose}
          onChange={(purpose) => setV({ ...v, purpose })}
          options={[
            { value: 'INVENTARIS', label: PETTY_PURPOSE_LABEL.INVENTARIS },
            { value: 'OPERASIONAL', label: PETTY_PURPOSE_LABEL.OPERASIONAL },
          ]}
        />
        {v.purpose === 'INVENTARIS' ? <SectionNote>{INVENTARIS_NOTE}</SectionNote> : <CategorySelect value={v.category} onChange={(category) => setV({ ...v, category })} error={f.fields.category} />}
        <div className="wrap-fields">
          <SelectField label="Diambil oleh" value={v.takenBy} onChange={(e) => setV({ ...v, takenBy: e.target.value })} error={f.fields.takenByUserId}>
            {!people.data && <option value={me.user.id}>{me.user.displayName}</option>}
            {people.data?.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </SelectField>
          <MoneyInput label="Uang yang diambil" value={taken} onChange={setTaken} error={f.fields.amountTaken} />
        </div>
        <TextField label="Untuk apa" placeholder="mis. beli gula & susu di pasar" value={v.reason} maxLength={200} onChange={(e) => setV({ ...v, reason: e.target.value })} error={f.fields.reason} />
        <Checkbox
          label="Langsung dibayar (jumlahnya sudah pasti)"
          hint="Mis. bayar galon ke kurir. Tidak perlu diselesaikan lagi nanti."
          checked={direct}
          onChange={(e) => setDirect(e.target.checked)}
        />
        {direct && (
          <>
            <MoneyInput label="Jumlah yang dibayar" value={spent ?? taken} onChange={setSpent} error={f.fields.amountSpent} hint="Bila lebih kecil, sisanya dianggap kembali ke laci." />
            <PhotoField purpose="FINANCE_PROOF" label="Foto nota / bukti (opsional)" value={photo} onChange={setPhoto} error={f.fields.receiptFileId} />
          </>
        )}
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function SettleDialog({ row, onClose, onSaved }: { row: PettyRow; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [spent, setSpent] = useState<number | null>(null);
  const [category, setCategory] = useState(row.category ?? '');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [busy, setBusy] = useState(false);
  const back = spent === null ? null : row.amountTaken - spent;

  async function save() {
    const input = f.check(pettySettleSchema, {
      amountSpent: spent ?? undefined,
      category: row.purpose === 'OPERASIONAL' ? category || null : null,
      receiptFileId: photo?.id ?? null,
      note: note || null,
    });
    if (!input) return;
    setBusy(true);
    try {
      await api.post(`/cash/petty/${row.id}/settle`, input);
      toast('Uang belanja diselesaikan.');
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
      title="Selesaikan uang belanja"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="stack">
        <dl className="kv">
          <dt>Diambil</dt>
          <dd>
            {row.takenByName} · {rp(row.amountTaken)}
          </dd>
          <dt>Untuk</dt>
          <dd>
            {PETTY_PURPOSE_LABEL[row.purpose]} — {row.reason}
          </dd>
        </dl>
        {row.purpose === 'INVENTARIS' && <SectionNote>{INVENTARIS_NOTE}</SectionNote>}
        <MoneyInput label="Jumlah yang terpakai" value={spent} onChange={setSpent} error={f.fields.amountSpent} autoFocus />
        {back !== null && (
          <Alert tone={back < 0 ? 'warning' : 'info'}>
            {back > 0 && <>Sisa {rp(back)} dikembalikan ke laci.</>}
            {back === 0 && <>Uang terpakai semua, tidak ada sisa.</>}
            {back < 0 && <>Kurang {rp(-back)} — kekurangan ini dicatat sebagai uang keluar lagi dari laci.</>}
          </Alert>
        )}
        {row.purpose === 'OPERASIONAL' && <CategorySelect value={category} onChange={setCategory} error={f.fields.category} />}
        <PhotoField purpose="FINANCE_PROOF" label="Foto nota (opsional)" value={photo} onChange={setPhoto} error={f.fields.receiptFileId} />
        <TextField label="Catatan (opsional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------
// Tambah / pindah uang, penarikan Owner
// ---------------------------------------------------------------------------------------------

function MoveDialog({ withdraw, onClose, onSaved }: { withdraw: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [clientId] = useState(newClientId);
  const [kind, setKind] = useState<'CASH_ADD' | 'CASH_OUT'>('CASH_OUT');
  const [counterpart, setCounterpart] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const options = CASH_COUNTERPARTS.filter((c) => kind === 'CASH_ADD' || c.value !== 'OWNER');
  useEffect(() => {
    if (kind === 'CASH_OUT' && counterpart === 'OWNER') setCounterpart('');
  }, [kind, counterpart]);

  async function save() {
    const input = f.check(cashMovementCreateSchema, {
      clientId,
      kind: withdraw ? 'OWNER_WITHDRAWAL' : kind,
      amount: amount ?? undefined,
      counterpart: withdraw ? null : counterpart || null,
      note: note || null,
    });
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/cash/movements', input);
      toast('Tercatat.');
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
      title={withdraw ? 'Penarikan Owner' : 'Tambah / pindah uang laci'}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="stack">
        {withdraw ? (
          <SectionNote>Uang laci yang Owner ambil untuk pribadi. Tidak dihitung sebagai biaya cafe.</SectionNote>
        ) : (
          <>
            <Segmented
              label="Jenis"
              value={kind}
              onChange={setKind}
              options={[
                { value: 'CASH_OUT', label: 'Pindahkan uang dari laci' },
                { value: 'CASH_ADD', label: 'Tambah uang ke laci' },
              ]}
            />
            <SelectField
              label={kind === 'CASH_ADD' ? 'Uangnya dari' : 'Dipindah ke'}
              value={counterpart}
              onChange={(e) => setCounterpart(e.target.value)}
              error={f.fields.counterpart}
              hint={kind === 'CASH_ADD' ? 'Mis. tambah uang kembalian.' : 'Mis. setor ke bank atau simpan di brankas. Uang untuk pribadi Owner pakai “Penarikan Owner”.'}
            >
              <option value="">— Pilih —</option>
              {options.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </SelectField>
          </>
        )}
        <MoneyInput label="Jumlah" value={amount} onChange={setAmount} error={f.fields.amount} />
        <TextField label="Catatan (opsional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------
// Closing
// ---------------------------------------------------------------------------------------------

export const RESULT_TONE: Record<ClosingResult, 'success' | 'danger' | 'warning'> = { MATCH: 'success', SHORT: 'danger', OVER: 'warning' };

function ClosingDialog({
  period,
  syncWarning,
  onClose,
  onSaved,
  onChanged,
}: {
  period: CashPeriodView;
  syncWarning: string | null;
  onClose: () => void;
  onSaved: () => void;
  onChanged: () => void;
}) {
  const f = useFormErrors();
  const [counted, setCounted] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<ClosingResponse | null>(null);
  const expected = done ? done.closing.expectedAmount : period.expected;
  const diff = counted === null ? null : counted - expected;
  const result = diff === null ? null : closingResult(diff);

  async function save() {
    const input = f.check(closingSchema, { countedAmount: counted ?? undefined, expectedSeen: expected, reason: reason || null });
    if (!input) return;
    if (diff !== 0 && reason.trim().length < 3) {
      f.setFormError('Ada selisih. Tulis alasannya (minimal 3 karakter).');
      return;
    }
    setBusy(true);
    try {
      const res = await api.post<ClosingResponse>('/cash/closing', input);
      setDone(res);
      onSaved();
    } catch (err) {
      f.fromError(err);
      if (err instanceof ApiError && err.code === 'EXPECTED_CHANGED') onChanged();
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    const c = done.closing;
    return (
      <Modal open title="Closing tersimpan" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Selesai</Button>}>
        <div className="stack">
          <Alert tone={RESULT_TONE[c.result]} title={`${CLOSING_RESULT_LABEL[c.result]}${c.difference !== 0 ? ` ${rp(Math.abs(c.difference))}` : ''}`}>
            {c.difference !== 0 && 'Selisih akan di-review Owner. Sampai di-review, selisih dicatat di akun penampung.'}
          </Alert>
          <dl className="kv">
            <dt>Uang seharusnya</dt>
            <dd>{rp(c.expectedAmount)}</dd>
            <dt>Uang dihitung</dt>
            <dd>{rp(c.countedAmount)}</dd>
            <dt>Saldo awal berikutnya</dt>
            <dd data-testid="next-opening">{rp(done.nextOpeningBalance)}</dd>
          </dl>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open
      title="Closing kas"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan closing
          </Button>
        </>
      }
    >
      <div className="stack">
        {syncWarning && <Alert tone="warning">{syncWarning}</Alert>}
        <p>Hitung semua uang fisik di laci, lalu isi jumlahnya. Setelah disimpan, closing tidak bisa diubah.</p>
        <dl className="kv">
          <dt>Uang seharusnya</dt>
          <dd data-testid="closing-expected">{rp(expected)}</dd>
        </dl>
        <MoneyInput label="Uang dihitung di laci" value={counted} onChange={setCounted} error={f.fields.countedAmount} autoFocus />
        {result && diff !== null && (
          <Alert tone={RESULT_TONE[result]} title={result === 'MATCH' ? 'Cocok' : `${CLOSING_RESULT_LABEL[result]} ${rp(Math.abs(diff))}`}>
            {result === 'MATCH' ? 'Uang fisik sama dengan catatan.' : 'Tulis alasan selisih. Owner akan me-review.'}
          </Alert>
        )}
        <TextField
          label={diff !== null && diff !== 0 ? 'Alasan selisih (wajib)' : 'Catatan (opsional)'}
          value={reason}
          maxLength={300}
          onChange={(e) => {
            setReason(e.target.value);
            if (f.formError) f.reset();
          }}
          error={f.fields.reason}
        />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}
