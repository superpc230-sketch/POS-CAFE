import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  compareQty,
  formatQtyPlain,
  formatRupiahDecimal,
  OPNAME_STATUS_LABEL,
  opnameCountSchema,
  opnameDecisionSchema,
  opnameStartSchema,
  qtyToScaled,
  sumValues,
  type OpnameDetailResponse,
  type OpnameLineRow,
  type OpnameRow,
  type OpnameStatus,
  type StockListResponse,
} from '@pos/shared';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { Icon } from '../../components/icons';
import { Alert, Badge, Button, Card, EmptyState, LoadState, Modal, PageHeader, Segmented, TextField, useLoad, useToast } from '../../components/ui';
import { ReasonDialog } from '../pos/common';
import { cleanQty, FormError, fq, InventoryTabs, parseQty, qtyInput, signedQty, useInvPerms } from './common';

const statusTone = (s: OpnameStatus) => (s === 'COUNTING' ? 'info' : s === 'SUBMITTED' ? 'warning' : s === 'APPROVED' ? 'success' : 'neutral');

/** Daftar stock opname. Hanya satu opname aktif per outlet. */
export function OpnamePage() {
  const p = useInvPerms();
  const list = useLoad(() => api.get<OpnameRow[]>('/inventory/opnames'));
  const [starting, setStarting] = useState(false);
  const rows = list.data ?? [];
  const running = rows.find((o) => o.status === 'COUNTING' || o.status === 'SUBMITTED');
  return (
    <>
      <PageHeader
        title="Stok & Pembelian"
        description="Stock opname: hitung fisik barang, kirim, lalu Owner menyetujui. Stok sistem baru disamakan setelah disetujui."
        actions={
          p.opnameCount &&
          !running && (
            <Button variant="primary" icon="plus" onClick={() => setStarting(true)} disabled={!list.data}>
              Mulai stock opname
            </Button>
          )
        }
      />
      <InventoryTabs refreshKey={list.data} />
      <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
      {list.data && (
        <div className="stack-lg">
          {running && (
            <Alert tone={running.status === 'SUBMITTED' ? 'warning' : 'info'} title={running.status === 'SUBMITTED' ? 'Opname menunggu persetujuan' : 'Opname sedang berjalan'}>
              {running.countedCount} dari {running.lineCount} barang sudah dihitung, {running.diffCount} berselisih.{' '}
              <Link to={`/stok/opname/${running.id}`}>{running.status === 'SUBMITTED' ? 'Buka & periksa' : 'Lanjutkan menghitung'}</Link>
            </Alert>
          )}
          {rows.length === 0 ? (
            <EmptyState icon="list" title="Belum ada stock opname">
              Mulai opname untuk mencocokkan stok di sistem dengan jumlah fisik.
            </EmptyState>
          ) : (
            <section className="card">
              <ul className="list">
                {rows.map((o) => (
                  <li key={o.id}>
                    <Link to={`/stok/opname/${o.id}`} className="list-row">
                      <span className="list-main">
                        <strong>
                          Opname {formatDateTime(o.startedAt)} <Badge tone={statusTone(o.status)}>{OPNAME_STATUS_LABEL[o.status]}</Badge>
                        </strong>
                        <span className="muted small">
                          Dimulai {o.startedByName ?? '—'} · {o.countedCount}/{o.lineCount} dihitung · {o.diffCount} berselisih
                          {o.note && ` · ${o.note}`}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      {starting && <StartDialog onClose={() => setStarting(false)} />}
    </>
  );
}

function StartDialog({ onClose }: { onClose: () => void }) {
  const f = useFormErrors();
  const navigate = useNavigate();
  const stock = useLoad(() => api.get<StockListResponse>('/inventory/items'));
  const [scope, setScope] = useState<'all' | 'categories'>('all');
  const [cats, setCats] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const items = (stock.data?.items ?? []).filter((it) => it.status !== 'INACTIVE');
  const categories = [...new Set(items.map((it) => it.category))].sort((a, b) => a.localeCompare(b, 'id'));
  const chosenIds = items.filter((it) => cats.has(it.category)).map((it) => it.id);

  async function start() {
    if (scope === 'categories' && chosenIds.length === 0) return f.setFormError('Pilih minimal satu kategori.');
    const input = f.check(opnameStartSchema, { stockItemIds: scope === 'all' ? undefined : chosenIds, note });
    if (!input) return;
    setBusy(true);
    try {
      const d = await api.post<OpnameDetailResponse>('/inventory/opnames', input);
      navigate(`/stok/opname/${d.opname.id}`);
    } catch (err) {
      f.fromError(err);
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title="Mulai stock opname"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void start()} disabled={!stock.data}>
            Mulai
          </Button>
        </>
      }
    >
      <LoadState loading={stock.loading && !stock.data} error={stock.error} onRetry={stock.reload} />
      {stock.data && (
        <div className="stack">
          <Segmented
            label="Barang yang dihitung"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'all', label: `Semua barang aktif` },
              { value: 'categories', label: 'Pilih kategori' },
            ]}
          />
          {scope === 'categories' && (
            <div className="chips wrap" role="group" aria-label="Kategori">
              {categories.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="chip"
                  aria-pressed={cats.has(c)}
                  aria-selected={cats.has(c)}
                  onClick={() =>
                    setCats((cur) => {
                      const next = new Set(cur);
                      if (next.has(c)) next.delete(c);
                      else next.add(c);
                      return next;
                    })
                  }
                >
                  {c}
                </button>
              ))}
            </div>
          )}
          <TextField label="Catatan (opsional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} error={f.fields.note} placeholder="mis. opname akhir bulan" />
          <p className="muted small">Selama opname berjalan, kasir tetap bisa berjualan. Saat menghitung, jumlah di sistem pada detik itu ikut disimpan.</p>
          <FormError message={f.formError} />
        </div>
      )}
    </Modal>
  );
}

type Filter = 'all' | 'uncounted' | 'diff';

/** Lembar hitung opname. Penghitung boleh melihat jumlah sistem (keputusan Owner G15). */
export function OpnameDetailPage() {
  const { id = '' } = useParams();
  const toast = useToast();
  const d = useLoad(() => api.get<OpnameDetailResponse>(`/inventory/opnames/${id}`), [id]);
  const [edits, setEdits] = useState<Record<string, { counted: string; reason: string }>>({});
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState<'save' | 'submit' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [deciding, setDeciding] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const back = (
    <Link to="/stok/opname" className="back-link">
      <Icon name="back" /> Stock opname
    </Link>
  );
  const lines = d.data?.lines ?? [];
  const dirty = Object.keys(edits).length;
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return lines.filter((l) => {
      if (needle && !l.stockItemName.toLowerCase().includes(needle) && !l.category.toLowerCase().includes(needle)) return false;
      const counted = edits[l.id]?.counted ?? qtyInput(l.countedQty);
      if (filter === 'uncounted') return counted === '';
      if (filter === 'diff') return l.diff !== null && compareQty(l.diff, 0) !== 0;
      return true;
    });
  }, [lines, q, filter, edits]);
  const groups = useMemo(() => {
    const m = new Map<string, OpnameLineRow[]>();
    for (const l of shown) m.set(l.category, [...(m.get(l.category) ?? []), l]);
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b, 'id'));
  }, [shown]);

  if (!d.data) return <><PageHeader title="Stock opname" back={back} /><LoadState loading={d.loading} error={d.error} onRetry={d.reload} /></>;
  const { opname, canCount, canDecide } = d.data;
  const counting = opname.status === 'COUNTING' && canCount;

  function edit(l: OpnameLineRow, patch: Partial<{ counted: string; reason: string }>) {
    setEdits((cur) => {
      const prev = cur[l.id] ?? { counted: qtyInput(l.countedQty), reason: l.reason ?? '' };
      const next = { ...prev, ...patch };
      const same = next.counted === qtyInput(l.countedQty) && next.reason === (l.reason ?? '');
      const copy = { ...cur };
      if (same) delete copy[l.id];
      else copy[l.id] = next;
      return copy;
    });
  }

  /** Simpan hitungan yang berubah. true = berhasil (atau tidak ada perubahan). */
  async function save(): Promise<boolean> {
    const ids = Object.keys(edits);
    if (ids.length === 0) return true;
    const body = { lines: ids.map((lineId) => ({ lineId, countedQty: edits[lineId]!.counted.trim() === '' ? null : (parseQty(edits[lineId]!.counted) ?? null), reason: edits[lineId]!.reason })) };
    const r = opnameCountSchema.safeParse(body);
    if (!r.success) {
      const errs: Record<string, string> = {};
      for (const issue of r.error.issues) {
        const idx = issue.path[1];
        if (typeof idx === 'number') errs[ids[idx]!] ??= issue.message;
      }
      setFieldErrors(errs);
      setError('Periksa jumlah yang ditandai merah.');
      return false;
    }
    setBusy('save');
    setError(null);
    setFieldErrors({});
    try {
      await api.post<OpnameDetailResponse>(`/inventory/opnames/${opname.id}/counts`, r.data);
      setEdits({});
      d.reload();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan.');
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function submit() {
    if (!(await save())) return;
    setBusy('submit');
    try {
      await api.post(`/inventory/opnames/${opname.id}/submit`, {});
      toast('Opname dikirim. Menunggu persetujuan.');
      d.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim.');
    } finally {
      setBusy(null);
    }
  }

  const diffLines = lines.filter((l) => l.diff !== null && compareQty(l.diff, 0) !== 0);
  const totalDiffValue = diffLines.some((l) => l.diffValue !== undefined && l.diffValue !== null) ? sumValues(diffLines.map((l) => l.diffValue ?? '0')) : null;

  return (
    <>
      <PageHeader
        title={`Opname ${formatDateTime(opname.startedAt)}`}
        description={
          <>
            <Badge tone={statusTone(opname.status)}>{OPNAME_STATUS_LABEL[opname.status]}</Badge> {opname.countedCount}/{opname.lineCount} dihitung · {opname.diffCount} berselisih
            {opname.note && ` · ${opname.note}`}
          </>
        }
        back={back}
        actions={
          <>
            {(opname.status === 'COUNTING' || opname.status === 'SUBMITTED') && (canCount || canDecide) && (
              <Button variant="ghost" onClick={() => setCancelling(true)}>
                Batalkan opname
              </Button>
            )}
            {opname.status === 'SUBMITTED' && canDecide && (
              <Button variant="primary" onClick={() => setDeciding(true)}>
                Setujui / tolak
              </Button>
            )}
          </>
        }
      />
      <div className="stack-lg">
        {opname.decidedAt && (
          <Alert tone={opname.status === 'APPROVED' ? 'success' : 'info'} title={`${OPNAME_STATUS_LABEL[opname.status]} oleh ${opname.decidedByName ?? '—'}, ${formatDateTime(opname.decidedAt)}`}>
            {opname.decisionNote ?? (opname.status === 'APPROVED' ? 'Stok sistem sudah disamakan dengan hitungan fisik.' : null)}
          </Alert>
        )}
        {opname.status === 'SUBMITTED' && !canDecide && <Alert tone="info">Sudah dikirim. Menunggu persetujuan Owner.</Alert>}
        {opname.status === 'SUBMITTED' && canDecide && (
          <Alert tone="warning" title="Periksa selisih sebelum menyetujui">
            {diffLines.length} barang berselisih{totalDiffValue !== null && `, nilai bersih ${formatRupiahDecimal(totalDiffValue)}`}. Setelah disetujui, stok sistem barang yang dihitung disamakan dengan hitungan fisik.
          </Alert>
        )}
        <div className="row filters">
          <TextField label="Cari barang" type="search" value={q} onChange={(e) => setQ(e.target.value)} />
          <Segmented
            label="Saring"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `Semua (${lines.length})` },
              { value: 'uncounted', label: 'Belum dihitung' },
              { value: 'diff', label: `Berselisih (${diffLines.length})` },
            ]}
          />
        </div>
        {groups.length === 0 && <p className="muted">Tidak ada barang yang cocok.</p>}
        {groups.map(([cat, ls]) => (
          <Card key={cat} title={cat}>
            <div className="table-scroll">
              <table className="table opname-table">
                <thead>
                  <tr>
                    <th>Barang</th>
                    <th className="num-col">Di sistem</th>
                    <th className="num-col">Hitungan fisik</th>
                    <th className="num-col">Selisih</th>
                    {lines.some((l) => l.diffValue !== undefined) && <th className="num-col">Nilai selisih</th>}
                    <th>Keterangan</th>
                  </tr>
                </thead>
                <tbody>
                  {ls.map((l) => {
                    const e = edits[l.id];
                    const counted = e?.counted ?? qtyInput(l.countedQty);
                    const parsed = parseQty(counted);
                    // Selisih langsung terlihat saat mengetik (dibanding jumlah sistem sekarang).
                    const liveDiff = e && parsed !== undefined && Number.isFinite(parsed) && parsed >= 0 ? formatQtyPlain(qtyToScaled(parsed) - qtyToScaled(l.currentQty)) : l.diff;
                    return (
                      <tr key={l.id} className={e ? 'row-dirty' : undefined}>
                        <td>
                          <strong>{l.stockItemName}</strong>
                          {l.countedByName && <div className="muted small">dihitung {l.countedByName}, {formatDateTime(l.countedAt)}</div>}
                        </td>
                        <td className="num-col">
                          {fq(l.systemQty ?? l.currentQty, l.baseUnit)}
                          {l.systemQty !== null && compareQty(l.systemQty, l.currentQty) !== 0 && <div className="muted small">sekarang {fq(l.currentQty, l.baseUnit)}</div>}
                        </td>
                        <td className="num-col">
                          {counting ? (
                            <label className="inline-qty">
                              <span className="sr-only">Hitungan fisik {l.stockItemName}</span>
                              <input
                                className={`input${fieldErrors[l.id] ? ' error' : ''}`}
                                inputMode="decimal"
                                autoComplete="off"
                                value={counted}
                                placeholder="—"
                                onChange={(ev) => edit(l, { counted: cleanQty(ev.target.value) })}
                              />
                              <span>{l.baseUnit}</span>
                            </label>
                          ) : l.countedQty !== null ? (
                            fq(l.countedQty, l.baseUnit)
                          ) : (
                            <span className="muted">tidak dihitung</span>
                          )}
                          {fieldErrors[l.id] && <div className="help error">{fieldErrors[l.id]}</div>}
                        </td>
                        <td className={`num-col${liveDiff && compareQty(liveDiff, 0) !== 0 ? ' text-warning' : ''}`}>{liveDiff === null ? '—' : signedQty(liveDiff)}</td>
                        {lines.some((x) => x.diffValue !== undefined) && <td className="num-col">{l.diffValue ? formatRupiahDecimal(l.diffValue) : '—'}</td>}
                        <td>
                          {counting ? (
                            <input
                              className="input"
                              aria-label={`Keterangan ${l.stockItemName}`}
                              maxLength={200}
                              value={e?.reason ?? l.reason ?? ''}
                              placeholder="opsional"
                              onChange={(ev) => edit(l, { reason: ev.target.value })}
                            />
                          ) : (
                            (l.reason ?? '')
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        ))}
        {counting && (
          <div className="sticky-actions">
            {error && <Alert tone="danger">{error}</Alert>}
            <div className="row">
              <Button busy={busy === 'save'} disabled={dirty === 0 || busy !== null} onClick={() => void save().then((ok) => ok && toast('Hitungan disimpan.'))}>
                Simpan hitungan{dirty > 0 ? ` (${dirty})` : ''}
              </Button>
              <Button variant="primary" busy={busy === 'submit'} disabled={busy !== null} onClick={() => void submit()}>
                Kirim untuk disetujui
              </Button>
            </div>
            <span className="muted small">Kosongkan isian untuk barang yang tidak dihitung. Hanya barang yang dihitung yang disesuaikan.</span>
          </div>
        )}
      </div>
      {deciding && <DecisionDialog opname={opname} diffCount={diffLines.length} onClose={() => setDeciding(false)} onSaved={d.reload} />}
      <ReasonDialog
        open={cancelling}
        title="Batalkan stock opname"
        message="Hitungan tidak dipakai dan stok tidak berubah. Opname baru bisa dimulai setelahnya."
        confirmLabel="Batalkan opname"
        onClose={() => setCancelling(false)}
        onConfirm={async (reason) => {
          await api.post(`/inventory/opnames/${opname.id}/cancel`, { reason });
          toast('Opname dibatalkan.');
          d.reload();
        }}
      />
    </>
  );
}

function DecisionDialog({ opname, diffCount, onClose, onSaved }: { opname: OpnameRow; diffCount: number; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    const input = f.check(opnameDecisionSchema, { decision, note });
    if (!input) return;
    setBusy(true);
    try {
      await api.post(`/inventory/opnames/${opname.id}/decision`, input);
      toast(decision === 'APPROVE' ? 'Disetujui. Stok sistem sudah disamakan.' : 'Opname ditolak. Stok tidak berubah.');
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
      title="Keputusan stock opname"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Kembali
          </Button>
          <Button variant={decision === 'APPROVE' ? 'primary' : 'danger'} busy={busy} onClick={() => void save()}>
            {decision === 'APPROVE' ? 'Setujui' : 'Tolak'}
          </Button>
        </>
      }
    >
      <div className="stack">
        <Segmented
          label="Keputusan"
          value={decision}
          onChange={setDecision}
          options={[
            { value: 'APPROVE', label: 'Setujui' },
            { value: 'REJECT', label: 'Tolak' },
          ]}
        />
        <p>
          {decision === 'APPROVE'
            ? `${diffCount} barang berselisih akan disesuaikan. Setiap penyesuaian tercatat di riwayat stok.`
            : 'Ditolak berarti hitungan ini tidak dipakai. Untuk menghitung ulang, mulai opname baru.'}
        </p>
        <TextField label={decision === 'REJECT' ? 'Alasan penolakan (wajib)' : 'Catatan (opsional)'} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} error={f.fields.note} />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}
