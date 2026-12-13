import { useMemo, useState } from 'react';
import {
  formatRupiahDecimal,
  WASTE_CATEGORIES,
  WASTE_CLASSIFICATION_LABEL,
  WASTE_STATUS_LABEL,
  wasteCategoryLabel,
  wasteDecisionSchema,
  wasteReportCreateSchema,
  type StockListResponse,
  type WasteCategory,
  type WasteClassification,
  type WasteListResponse,
  type WasteReportRow,
  type WasteSummaryResponse,
} from '@pos/shared';
import { api } from '../../lib/api';
import { formatDateTime, outletToday } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { newClientId } from '../../lib/ids';
import { Alert, Badge, Button, Card, Checkbox, EmptyState, LoadState, Modal, PageHeader, Segmented, SelectField, TextField, useLoad, useToast } from '../../components/ui';
import { FormError, fq, InventoryTabs, ItemSelect, parseQty, PhotoField, PhotoThumb, QtyField, UnitSelect, unitOf, useInvPerms, type PickedPhoto } from './common';

type View = 'pending' | 'decided' | 'summary';

/** Waste & pemakaian internal (Blueprint §7.4). Stok baru berkurang setelah disetujui. */
export function WastePage() {
  const p = useInvPerms();
  const [view, setView] = useState<View>('pending');
  const list = useLoad(() => (view === 'summary' ? Promise.resolve(null) : api.get<WasteListResponse>(`/inventory/waste?state=${view}`)), [view]);
  const [creating, setCreating] = useState(false);
  const [deciding, setDeciding] = useState<WasteReportRow | null>(null);
  const canDecide = list.data?.canDecide ?? p.wasteApprove;
  const reports = list.data?.reports ?? [];

  return (
    <>
      <PageHeader
        title="Stok & Pembelian"
        description="Laporkan bahan yang terbuang atau dipakai sendiri. Stok berkurang setelah laporan disetujui."
        actions={
          p.wasteReport && (
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              Laporkan waste
            </Button>
          )
        }
      />
      <InventoryTabs refreshKey={list.data} />
      <div className="stack-lg">
        <Segmented
          label="Tampilkan"
          value={view}
          onChange={setView}
          options={[
            { value: 'pending', label: canDecide ? 'Menunggu persetujuan' : 'Laporan saya — menunggu' },
            { value: 'decided', label: canDecide ? 'Sudah diputuskan' : 'Laporan saya — selesai' },
            ...(p.seeCost ? [{ value: 'summary' as const, label: 'Ringkasan nilai' }] : []),
          ]}
        />
        {view === 'summary' ? (
          <WasteSummary />
        ) : (
          <>
            <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
            {list.data &&
              (reports.length === 0 ? (
                <EmptyState icon="check" title={view === 'pending' ? 'Tidak ada laporan yang menunggu' : 'Belum ada laporan'} />
              ) : (
                <section className="card">
                  <ul className="list">
                    {reports.map((r) => (
                      <li key={r.id}>
                        <div className="list-row">
                          <span className="list-main">
                            <strong>
                              {r.stockItemName} · {fq(r.qty, r.unitName)} <ClassBadge c={r.classification} />{' '}
                              {r.markUnavailable && <Badge tone="danger">Ditandai tidak tersedia</Badge>}
                            </strong>
                            <span className="muted small">
                              {wasteCategoryLabel(r.category)}
                              {r.note && ` — ${r.note}`}
                            </span>
                            <span className="muted small">
                              Dilaporkan {r.reportedByName ?? '—'}, {formatDateTime(r.reportedAt)}
                              {r.decidedAt && ` · ${WASTE_STATUS_LABEL[r.status]} oleh ${r.decidedByName ?? '—'}, ${formatDateTime(r.decidedAt)}`}
                              {r.decisionNote && ` — "${r.decisionNote}"`}
                            </span>
                          </span>
                          <span className="list-end">
                            {r.photoFileId && <PhotoThumb fileId={r.photoFileId} label={`Foto waste ${r.stockItemName}`} />}
                            {r.value !== undefined && r.value !== null && <span className="num small">{formatRupiahDecimal(r.value)}</span>}
                            {r.status === 'PENDING_APPROVAL' ? (
                              canDecide ? (
                                <Button variant="primary" onClick={() => setDeciding(r)}>
                                  Periksa
                                </Button>
                              ) : (
                                <Badge tone="warning">Menunggu persetujuan</Badge>
                              )
                            ) : (
                              <Badge tone={r.status === 'APPROVED' ? 'success' : 'neutral'}>{WASTE_STATUS_LABEL[r.status]}</Badge>
                            )}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
          </>
        )}
      </div>
      {creating && <WasteFormDialog onClose={() => setCreating(false)} onSaved={list.reload} />}
      {deciding && <WasteDecisionDialog report={deciding} onClose={() => setDeciding(null)} onSaved={list.reload} />}
    </>
  );
}

const ClassBadge = ({ c }: { c: WasteClassification }) => <Badge tone={c === 'LOSS' ? 'danger' : 'info'}>{WASTE_CLASSIFICATION_LABEL[c]}</Badge>;

function WasteFormDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [clientId] = useState(newClientId);
  const stock = useLoad(() => api.get<StockListResponse>('/inventory/items'));
  const items = useMemo(() => (stock.data?.items ?? []).filter((it) => it.status !== 'INACTIVE'), [stock.data]);
  const [v, setV] = useState({ stockItemId: '', unitId: '', qty: '', actual: '', category: '' as WasteCategory | '', note: '', markUnavailable: false });
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [busy, setBusy] = useState(false);
  const item = items.find((it) => it.id === v.stockItemId);
  const unit = unitOf(item, v.unitId);
  const cat = WASTE_CATEGORIES.find((c) => c.code === v.category);

  async function save() {
    const input = f.check(wasteReportCreateSchema, {
      clientId,
      stockItemId: v.stockItemId || undefined,
      unitId: v.unitId || null,
      qty: parseQty(v.qty),
      actualBaseQty: unit?.variableWeight ? parseQty(v.actual) : null,
      category: v.category || undefined,
      note: v.note,
      photoFileId: photo?.id ?? null,
      markUnavailable: v.markUnavailable,
    });
    if (!input) return;
    setBusy(true);
    try {
      await api.post<WasteReportRow>('/inventory/waste', input);
      toast('Laporan terkirim. Menunggu persetujuan.');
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
      size="lg"
      title="Laporkan waste / pemakaian internal"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()} disabled={!stock.data}>
            Kirim laporan
          </Button>
        </>
      }
    >
      <LoadState loading={stock.loading && !stock.data} error={stock.error} onRetry={stock.reload} />
      {stock.data && (
        <div className="stack">
          <ItemSelect items={items} value={v.stockItemId} onChange={(stockItemId) => setV({ ...v, stockItemId, unitId: '', actual: '' })} error={f.fields.stockItemId} />
          <div className="wrap-fields row">
            <UnitSelect item={item} value={v.unitId} onChange={(unitId) => setV({ ...v, unitId, actual: '' })} error={f.fields.unitId} />
            <QtyField label={`Jumlah${unit ? ` (${unit.name})` : item ? ` (${item.baseUnit})` : ''}`} value={v.qty} onChange={(qty) => setV({ ...v, qty })} error={f.fields.qty} />
            {unit?.variableWeight && <QtyField label={`Hasil timbang (${item!.baseUnit})`} value={v.actual} onChange={(actual) => setV({ ...v, actual })} error={f.fields.actualBaseQty} />}
          </div>
          <SelectField
            label="Kategori"
            value={v.category}
            onChange={(e) => setV({ ...v, category: e.target.value as WasteCategory })}
            error={f.fields.category}
            hint={cat ? `Dicatat sebagai: ${WASTE_CLASSIFICATION_LABEL[cat.classification]}${cat.code === 'LAINNYA' ? ' (Owner bisa mengubah saat menyetujui)' : ''}.` : undefined}
          >
            <option value="">— Pilih kategori —</option>
            {WASTE_CATEGORIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </SelectField>
          <TextField
            label={v.category === 'LAINNYA' ? 'Catatan (wajib)' : 'Catatan (opsional)'}
            value={v.note}
            maxLength={300}
            onChange={(e) => setV({ ...v, note: e.target.value })}
            error={f.fields.note}
            placeholder="mis. susu basi saat dibuka"
          />
          <PhotoField purpose="WASTE_PHOTO" label="Foto (opsional)" hint="Membantu Owner memeriksa laporan." value={photo} onChange={setPhoto} error={f.fields.photoFileId} />
          <Checkbox
            label="Tandai bahan ini tidak tersedia"
            hint="Pilih bila sisa bahan ini juga tidak layak dipakai. Kasir akan mendapat peringatan saat menu yang memakainya dipesan."
            checked={v.markUnavailable}
            onChange={(e) => setV({ ...v, markUnavailable: e.target.checked })}
          />
          <FormError message={f.formError} />
        </div>
      )}
    </Modal>
  );
}

function WasteDecisionDialog({ report, onClose, onSaved }: { report: WasteReportRow; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [note, setNote] = useState('');
  const [classification, setClassification] = useState<WasteClassification>(report.classification);
  const [busy, setBusy] = useState(false);
  async function save() {
    const input = f.check(wasteDecisionSchema, { decision, note, ...(report.category === 'LAINNYA' && decision === 'APPROVE' ? { classification } : {}) });
    if (!input) return;
    setBusy(true);
    try {
      await api.post(`/inventory/waste/${report.id}/decision`, input);
      toast(decision === 'APPROVE' ? 'Disetujui. Stok sudah dikurangi.' : 'Laporan ditolak. Stok tidak berubah.');
      onSaved();
      onClose();
    } catch (err) {
      f.fromError(err);
      onSaved();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title={`Periksa laporan · ${report.stockItemName}`}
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
        <dl className="kv">
          <dt>Jumlah</dt>
          <dd>
            {fq(report.qty, report.unitName)}
            {report.unitName !== report.baseUnit && <span className="muted small"> (= {fq(report.qtyBase, report.baseUnit)})</span>}
          </dd>
          <dt>Kategori</dt>
          <dd>{wasteCategoryLabel(report.category)}</dd>
          {report.note && (
            <>
              <dt>Catatan</dt>
              <dd>{report.note}</dd>
            </>
          )}
          <dt>Pelapor</dt>
          <dd>
            {report.reportedByName ?? '—'}, {formatDateTime(report.reportedAt)}
          </dd>
          {report.value !== undefined && report.value !== null && (
            <>
              <dt>Perkiraan nilai</dt>
              <dd>{formatRupiahDecimal(report.value)}</dd>
            </>
          )}
        </dl>
        {report.photoFileId && <PhotoThumb fileId={report.photoFileId} label={`Foto waste ${report.stockItemName}`} />}
        <Segmented
          label="Keputusan"
          value={decision}
          onChange={setDecision}
          options={[
            { value: 'APPROVE', label: 'Setujui' },
            { value: 'REJECT', label: 'Tolak' },
          ]}
        />
        {report.category === 'LAINNYA' && decision === 'APPROVE' && (
          <div className="field">
            <span className="label">Catat sebagai</span>
            <Segmented
              label="Klasifikasi"
              value={classification}
              onChange={setClassification}
              options={[
                { value: 'LOSS', label: WASTE_CLASSIFICATION_LABEL.LOSS },
                { value: 'INTERNAL_USE', label: WASTE_CLASSIFICATION_LABEL.INTERNAL_USE },
              ]}
            />
          </div>
        )}
        <TextField
          label={decision === 'REJECT' ? 'Alasan penolakan (wajib)' : 'Catatan (opsional)'}
          value={note}
          maxLength={300}
          onChange={(e) => setNote(e.target.value)}
          error={f.fields.note}
        />
        {decision === 'APPROVE' && <Alert tone="info">Stok {report.stockItemName} berkurang {fq(report.qtyBase, report.baseUnit)} setelah disetujui.</Alert>}
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function monthStart(today: string) {
  return `${today.slice(0, 8)}01`;
}

/** Ringkasan nilai waste (hanya Owner / izin lihat biaya). Nilai = jumlah × modal rata-rata saat disetujui. */
function WasteSummary() {
  const today = outletToday();
  const [range, setRange] = useState({ from: monthStart(today), to: today });
  const s = useLoad(() => api.get<WasteSummaryResponse>(`/inventory/waste/summary?from=${range.from}&to=${range.to}`), [range.from, range.to]);
  return (
    <div className="stack-lg">
      <div className="row filters">
        <TextField label="Dari tanggal" type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} />
        <TextField label="Sampai tanggal" type="date" value={range.to} min={range.from} max={today} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
      </div>
      <LoadState loading={s.loading && !s.data} error={s.error} onRetry={s.reload} />
      {s.data && (
        <>
          <div className="kpi-row">
            {s.data.totals.map((t) => (
              <div key={t.classification} className="kpi">
                <span className="kpi-label">{WASTE_CLASSIFICATION_LABEL[t.classification]}</span>
                <span className="kpi-value num">{formatRupiahDecimal(t.value)}</span>
                <span className="kpi-sub">{t.count} laporan disetujui</span>
              </div>
            ))}
          </div>
          <div className="two-col">
            <Card title="Barang terbanyak">
              {s.data.topItems.length === 0 ? (
                <p className="muted small">Belum ada waste disetujui di rentang ini.</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Barang</th>
                      <th className="num-col">Jumlah</th>
                      <th className="num-col">Nilai</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.data.topItems.map((t) => (
                      <tr key={t.stockItemId}>
                        <td>
                          {t.name} <span className="muted small">({t.count}×)</span>
                        </td>
                        <td className="num-col">{fq(t.qtyBase, t.baseUnit)}</td>
                        <td className="num-col">{formatRupiahDecimal(t.value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card title="Per kategori">
              {s.data.topCategories.length === 0 ? (
                <p className="muted small">—</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Kategori</th>
                      <th className="num-col">Laporan</th>
                      <th className="num-col">Nilai</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.data.topCategories.map((t) => (
                      <tr key={t.category}>
                        <td>{wasteCategoryLabel(t.category)}</td>
                        <td className="num-col">{t.count}</td>
                        <td className="num-col">{formatRupiahDecimal(t.value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
