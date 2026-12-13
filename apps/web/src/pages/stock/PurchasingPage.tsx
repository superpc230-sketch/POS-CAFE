import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  PURCHASE_STATUS_LABEL,
  purchaseDecisionSchema,
  purchaseRequestCreateSchema,
  shoppingAddSchema,
  type PurchaseRequestRow,
  type PurchasingResponse,
  type ShoppingItemRow,
  type StockItemRow,
  type StockListResponse,
} from '@pos/shared';
import { api, errorMessage } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { formatDateTime } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { Alert, Badge, Button, Card, LoadState, Modal, PageHeader, Segmented, TextField, useLoad, useToast } from '../../components/ui';
import { ReasonDialog } from '../pos/common';
import { FormError, fq, InventoryTabs, ItemSelect, parseQty, QtyField, qtyInput, useInvPerms } from './common';

/** Daftar belanja → pengajuan pembelian → persetujuan → barang datang (Blueprint §7.2). */
export function PurchasingPage() {
  const p = useInvPerms();
  const me = useMe();
  const toast = useToast();
  const data = useLoad(() => api.get<PurchasingResponse>('/purchasing'));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [view, setView] = useState<'active' | 'done'>('active');
  const [deciding, setDeciding] = useState<PurchaseRequestRow | null>(null);
  const [cancelling, setCancelling] = useState<PurchaseRequestRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const shopping = (data.data?.shopping ?? []).filter((s) => s.status === 'OPEN');
  const requests = (data.data?.requests ?? []).filter((r) => (view === 'active') === (r.status === 'PENDING' || r.status === 'APPROVED'));
  const canDecide = data.data?.canDecide ?? false;
  const chosen = shopping.filter((s) => selected.has(s.id));

  async function cancelShopping(s: ShoppingItemRow) {
    setBusyId(s.id);
    try {
      await api.post(`/purchasing/shopping/${s.id}/cancel`, {});
      toast(`${s.name} dihapus dari daftar belanja.`);
      data.reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <PageHeader title="Stok & Pembelian" description="Barang yang menipis masuk daftar belanja otomatis. Ajukan pembelian, tunggu persetujuan, lalu catat saat barang datang." />
      <InventoryTabs refreshKey={data.data} />
      <LoadState loading={data.loading && !data.data} error={data.error} onRetry={data.reload} />
      {data.data && (
        <div className="stack-lg">
          <Card
            title="Daftar belanja"
            description="Centang barang yang mau diajukan."
            actions={
              p.purchaseRequest && (
                <>
                  <Button icon="plus" onClick={() => setAdding(true)}>
                    Tambah barang
                  </Button>
                  <Button variant="primary" icon="check" disabled={chosen.length === 0} onClick={() => setRequesting(true)}>
                    Ajukan pembelian{chosen.length > 0 ? ` (${chosen.length})` : ''}
                  </Button>
                </>
              )
            }
          >
            {shopping.length === 0 ? (
              <p className="muted small">Daftar belanja kosong.</p>
            ) : (
              <ul className="list compact">
                {shopping.map((s) => (
                  <li key={s.id}>
                    <div className="list-row">
                      {p.purchaseRequest && (
                        <input
                          type="checkbox"
                          className="row-check"
                          aria-label={`Pilih ${s.name}`}
                          checked={selected.has(s.id)}
                          onChange={(e) =>
                            setSelected((cur) => {
                              const next = new Set(cur);
                              if (e.target.checked) next.add(s.id);
                              else next.delete(s.id);
                              return next;
                            })
                          }
                        />
                      )}
                      <span className="list-main">
                        <strong>
                          {s.name} {s.source === 'AUTO_MIN_STOCK' ? <Badge tone="warning">Otomatis: stok menipis</Badge> : null}
                        </strong>
                        <span className="muted small">
                          {s.qty !== null ? `Jumlah: ${fq(s.qty, s.unit ?? '')}` : 'Jumlah belum diisi'}
                          {s.qtyOnHand !== null && s.baseUnit && ` · stok sekarang ${fq(s.qtyOnHand, s.baseUnit)}`}
                          {s.minStock !== null && s.baseUnit && ` (minimum ${fq(s.minStock, s.baseUnit)})`}
                          {s.note && ` · ${s.note}`}
                        </span>
                        <span className="muted small">
                          {s.source === 'AUTO_MIN_STOCK' ? 'Ditambahkan sistem' : `Ditambahkan ${s.addedByName ?? '—'}`}, {formatDateTime(s.addedAt)}
                        </span>
                      </span>
                      {p.purchaseRequest && (
                        <Button variant="ghost" icon="close" aria-label={`Hapus ${s.name} dari daftar`} busy={busyId === s.id} onClick={() => void cancelShopping(s)} />
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Pengajuan pembelian">
            <div className="stack">
              <Segmented
                label="Tampilkan"
                value={view}
                onChange={setView}
                options={[
                  { value: 'active', label: 'Perlu tindakan' },
                  { value: 'done', label: 'Selesai' },
                ]}
              />
              {requests.length === 0 ? (
                <p className="muted small">{view === 'active' ? 'Tidak ada pengajuan yang menunggu.' : 'Belum ada pengajuan selesai.'}</p>
              ) : (
                <ul className="list">
                  {requests.map((r) => (
                    <li key={r.id}>
                      <div className="list-row">
                        <span className="list-main">
                          <strong>
                            {r.requestNo} <Badge tone={statusTone(r.status)}>{PURCHASE_STATUS_LABEL[r.status]}</Badge>
                          </strong>
                          <span className="small">{r.lines.map((l) => (l.qty ? `${l.name} ${fq(l.qty, l.unit ?? '')}` : `${l.name} (jumlah belum diisi)`)).join(' · ')}</span>
                          <span className="muted small">
                            Diajukan {r.requestedByName ?? '—'}, {formatDateTime(r.requestedAt)}
                            {r.note && ` — "${r.note}"`}
                          </span>
                          {r.decidedAt && (
                            <span className="muted small">
                              Diputuskan {r.decidedByName ?? '—'}, {formatDateTime(r.decidedAt)}
                              {r.decisionNote && ` — "${r.decisionNote}"`}
                            </span>
                          )}
                        </span>
                        <span className="list-end row">
                          {r.status === 'PENDING' && canDecide && (
                            <Button variant="primary" onClick={() => setDeciding(r)}>
                              Periksa
                            </Button>
                          )}
                          {(r.status === 'APPROVED' || r.status === 'RECEIVED') && p.receive && (
                            <Link className="btn btn-secondary" to={`/stok/barang-datang?pr=${r.id}`}>
                              Catat barang datang
                            </Link>
                          )}
                          {(r.status === 'PENDING' || r.status === 'APPROVED') && (canDecide || r.requestedById === me.user.id) && (
                            <Button variant="ghost" onClick={() => setCancelling(r)}>
                              Batalkan
                            </Button>
                          )}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
        </div>
      )}
      {adding && <ShoppingAddDialog onClose={() => setAdding(false)} onSaved={data.reload} />}
      {requesting && (
        <RequestDialog
          items={chosen}
          onClose={() => setRequesting(false)}
          onSaved={() => {
            setSelected(new Set());
            data.reload();
          }}
        />
      )}
      {deciding && <DecisionDialog request={deciding} onClose={() => setDeciding(null)} onSaved={data.reload} />}
      <ReasonDialog
        open={!!cancelling}
        title={`Batalkan ${cancelling?.requestNo ?? ''}`}
        message="Barang di pengajuan ini kembali ke daftar belanja."
        confirmLabel="Batalkan pengajuan"
        onClose={() => setCancelling(null)}
        onConfirm={async (reason) => {
          await api.post(`/purchasing/requests/${cancelling!.id}/cancel`, { reason });
          toast('Pengajuan dibatalkan.');
          data.reload();
        }}
      />
    </>
  );
}

function statusTone(s: PurchaseRequestRow['status']) {
  if (s === 'PENDING') return 'warning' as const;
  if (s === 'APPROVED') return 'info' as const;
  if (s === 'RECEIVED') return 'success' as const;
  return 'neutral' as const;
}

/**
 * Tambah ke daftar belanja. Bisa dari barang stok (dipilih) atau barang lain (tulis nama).
 * Dipakai juga dari halaman detail barang (fixedItem).
 */
export function ShoppingAddDialog({ items: given, fixedItem, onClose, onSaved }: { items?: StockItemRow[]; fixedItem?: StockItemRow; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const stock = useLoad(() => (given ? Promise.resolve(null) : api.get<StockListResponse>('/inventory/items').catch(() => null)));
  const items = useMemo(() => (given ?? stock.data?.items ?? []).filter((it) => it.status !== 'INACTIVE'), [given, stock.data]);
  const [mode, setMode] = useState<'stock' | 'other'>('stock');
  const [v, setV] = useState({ stockItemId: fixedItem?.id ?? '', name: '', qty: '', unit: '', note: '' });
  const [busy, setBusy] = useState(false);
  const item = items.find((it) => it.id === v.stockItemId);
  const unitChoices = item ? [item.baseUnit, ...item.units.map((u) => u.name)] : [];

  async function save() {
    const body =
      mode === 'stock'
        ? { stockItemId: v.stockItemId || null, qty: parseQty(v.qty) ?? null, unit: v.unit, note: v.note }
        : { stockItemId: null, name: v.name, qty: parseQty(v.qty) ?? null, unit: v.unit, note: v.note };
    if (mode === 'stock' && !v.stockItemId) return f.setFormError('Pilih barang.');
    const input = f.check(shoppingAddSchema, body);
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/purchasing/shopping', input);
      toast('Ditambahkan ke daftar belanja.');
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
      title={fixedItem ? `Tambah ${fixedItem.name} ke daftar belanja` : 'Tambah ke daftar belanja'}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Tambahkan
          </Button>
        </>
      }
    >
      <div className="stack">
        {!fixedItem && (
          <Segmented
            label="Jenis barang"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'stock', label: 'Barang stok' },
              { value: 'other', label: 'Barang lain' },
            ]}
          />
        )}
        {!fixedItem &&
          (mode === 'stock' ? (
            <ItemSelect items={items} value={v.stockItemId} onChange={(stockItemId) => setV({ ...v, stockItemId, unit: '' })} error={f.fields.stockItemId} />
          ) : (
            <TextField label="Nama barang" value={v.name} maxLength={80} onChange={(e) => setV({ ...v, name: e.target.value })} error={f.fields.name} placeholder="mis. Sabun cuci piring" />
          ))}
        <div className="wrap-fields row">
          <QtyField label="Jumlah (opsional)" value={v.qty} onChange={(qty) => setV({ ...v, qty })} error={f.fields.qty} />
          <TextField label="Satuan" list="shopping-units" value={v.unit} maxLength={24} onChange={(e) => setV({ ...v, unit: e.target.value })} error={f.fields.unit} placeholder={item?.baseUnit ?? 'mis. pcs'} />
          <datalist id="shopping-units">
            {unitChoices.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
        </div>
        <TextField label="Catatan (opsional)" value={v.note} maxLength={300} onChange={(e) => setV({ ...v, note: e.target.value })} error={f.fields.note} />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function RequestDialog({ items, onClose, onSaved }: { items: ShoppingItemRow[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [lines, setLines] = useState(() => items.map((s) => ({ id: s.id, name: s.name, qty: qtyInput(s.qty), unit: s.unit ?? s.baseUnit ?? '' })));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    const input = f.check(purchaseRequestCreateSchema, {
      items: lines.map((l) => ({ shoppingItemId: l.id, qty: parseQty(l.qty) ?? null, unit: l.unit })),
      note,
    });
    if (!input) return;
    setBusy(true);
    try {
      const r = await api.post<PurchaseRequestRow>('/purchasing/requests', input);
      toast(`Pengajuan ${r.requestNo} terkirim.`);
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
      title="Ajukan pembelian"
      onClose={onClose}
      dismissable={!busy}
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
        {lines.map((l, i) => (
          <div key={l.id} className="line-row">
            <strong className="line-name">{l.name}</strong>
            <QtyField label="Jumlah" value={l.qty} onChange={(qty) => setLines((ls) => ls.map((x) => (x.id === l.id ? { ...x, qty } : x)))} error={f.fields[`items.${i}.qty`]} />
            <TextField label="Satuan" value={l.unit} maxLength={24} onChange={(e) => setLines((ls) => ls.map((x) => (x.id === l.id ? { ...x, unit: e.target.value } : x)))} error={f.fields[`items.${i}.unit`]} />
          </div>
        ))}
        <TextField label="Catatan untuk penyetuju (opsional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} error={f.fields.note} />
        <p className="muted small">Tulis jumlah yang ingin dibeli. Harga tidak perlu diisi; nominal dicatat dari nota setelah barang datang.</p>
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function DecisionDialog({ request, onClose, onSaved }: { request: PurchaseRequestRow; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    const input = f.check(purchaseDecisionSchema, { decision, note });
    if (!input) return;
    setBusy(true);
    try {
      await api.post(`/purchasing/requests/${request.id}/decision`, input);
      toast(decision === 'APPROVE' ? `${request.requestNo} disetujui.` : `${request.requestNo} ditolak. Barangnya kembali ke daftar belanja.`);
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
      title={`Periksa ${request.requestNo}`}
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
        <ul className="plain-list">
          {request.lines.map((l) => (
            <li key={l.id}>
              {l.name} — {l.qty ? fq(l.qty, l.unit ?? '') : 'jumlah belum diisi'}
            </li>
          ))}
        </ul>
        <p className="muted small">
          Diajukan {request.requestedByName ?? '—'}, {formatDateTime(request.requestedAt)}
          {request.note && ` — "${request.note}"`}
        </p>
        <Segmented
          label="Keputusan"
          value={decision}
          onChange={setDecision}
          options={[
            { value: 'APPROVE', label: 'Setujui' },
            { value: 'REJECT', label: 'Tolak' },
          ]}
        />
        <TextField label={decision === 'REJECT' ? 'Alasan penolakan (wajib)' : 'Catatan (opsional)'} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} error={f.fields.note} />
        {decision === 'REJECT' && <Alert tone="info">Barang di pengajuan ini kembali ke daftar belanja.</Alert>}
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

