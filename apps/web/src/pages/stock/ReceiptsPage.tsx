import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  goodsReceiptCreateSchema,
  PAID_FROM_OPTIONS,
  paidFromLabel,
  receiptAmountSchema,
  RECEIPT_MAX_LINES,
  type GoodsReceiptListResponse,
  type GoodsReceiptRow,
  type PaidFrom,
  type PurchasingResponse,
  type StockItemRow,
  type StockListResponse,
} from '@pos/shared';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { newClientId } from '../../lib/ids';
import { Alert, Badge, Button, EmptyState, LoadState, Modal, MoneyInput, PageHeader, Segmented, SelectField, TextField, useLoad, useToast } from '../../components/ui';
import { rp } from '../pos/common';
import { NewItemDialog } from './StockPage';
import { FormError, fq, InventoryTabs, ItemSelect, parseQty, PhotoField, PhotoThumb, QtyField, UnitSelect, unitOf, useInvPerms, type PickedPhoto } from './common';

/**
 * Barang datang (keputusan Owner G14 — Opsi B): karyawan mencatat barang, jumlah, dan foto nota.
 * Nominal final diisi/divalidasi Owner atau orang yang diberi izin. Stok langsung bertambah saat dicatat.
 */
export function ReceiptsPage() {
  const p = useInvPerms();
  const [params, setParams] = useSearchParams();
  const prFromLink = params.get('pr');
  const [state, setState] = useState<'pending' | 'all'>(p.enterAmount ? 'pending' : 'all');
  const list = useLoad(() => api.get<GoodsReceiptListResponse>(`/inventory/receipts${state === 'pending' ? '?state=pending' : ''}`), [state]);
  const [creating, setCreating] = useState(!!prFromLink && p.receive);
  const [open, setOpen] = useState<GoodsReceiptRow | null>(null);
  const receipts = list.data?.receipts ?? [];

  return (
    <>
      <PageHeader
        title="Stok & Pembelian"
        description="Catat setiap barang yang datang. Stok langsung bertambah; nominal nota diisi Owner atau yang diberi izin."
        actions={
          p.receive && (
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              Catat barang datang
            </Button>
          )
        }
      />
      <InventoryTabs refreshKey={list.data} />
      <div className="stack-lg">
        {list.data?.canEnterAmount && (
          <Segmented
            label="Tampilkan"
            value={state}
            onChange={setState}
            options={[
              { value: 'pending', label: `Nominal belum diisi (${list.data.pendingAmountCount})` },
              { value: 'all', label: 'Semua catatan' },
            ]}
          />
        )}
        <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
        {list.data &&
          (receipts.length === 0 ? (
            <EmptyState icon="bag" title={state === 'pending' ? 'Semua nominal nota sudah diisi' : 'Belum ada barang datang'}>
              {state === 'pending' ? 'Tidak ada nota yang menunggu.' : 'Catatan barang datang akan muncul di sini.'}
            </EmptyState>
          ) : (
            <section className="card">
              <ul className="list">
                {receipts.map((r) => (
                  <li key={r.id}>
                    <button type="button" className="list-row" onClick={() => setOpen(r)}>
                      <span className="list-main">
                        <strong>
                          {r.lines.map((l) => l.stockItemName).slice(0, 3).join(', ')}
                          {r.lines.length > 3 && ` +${r.lines.length - 3} lainnya`}
                        </strong>
                        <span className="muted small">
                          {formatDateTime(r.receivedAt)} · {r.receivedByName ?? '—'}
                          {r.supplierName && ` · ${r.supplierName}`}
                          {r.purchaseRequestNo && ` · ${r.purchaseRequestNo}`}
                          {r.hasPhoto ? ' · ada foto nota' : ' · tanpa foto'}
                        </span>
                      </span>
                      <span className="list-end">
                        {r.amountStatus === 'PENDING' ? <Badge tone="warning">Nominal belum diisi</Badge> : <Badge tone="success">Nominal final</Badge>}
                        {r.totalAmount !== undefined && r.totalAmount !== null && <strong className="num">{rp(r.totalAmount)}</strong>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </div>
      {creating && (
        <ReceiptFormDialog
          initialPr={prFromLink}
          onClose={() => {
            setCreating(false);
            if (prFromLink) setParams({}, { replace: true });
          }}
          onSaved={list.reload}
        />
      )}
      {open && (
        <ReceiptDialog
          receipt={open}
          canEnterAmount={list.data?.canEnterAmount ?? false}
          onClose={() => setOpen(null)}
          onSaved={(r) => {
            setOpen(r);
            list.reload();
          }}
        />
      )}
    </>
  );
}

interface LineDraft {
  key: string;
  stockItemId: string;
  unitId: string;
  qty: string;
  actual: string;
}
const emptyLine = (): LineDraft => ({ key: newClientId(), stockItemId: '', unitId: '', qty: '', actual: '' });

function ReceiptFormDialog({ initialPr, onClose, onSaved }: { initialPr: string | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const p = useInvPerms();
  const [clientId] = useState(newClientId);
  const data = useLoad(async () => {
    const [stock, purchasing] = await Promise.all([api.get<StockListResponse>('/inventory/items'), api.get<PurchasingResponse>('/purchasing')]);
    return { stock, requests: purchasing.requests.filter((r) => r.status === 'APPROVED' || r.status === 'RECEIVED') };
  });
  const [prId, setPrId] = useState(initialPr ?? '');
  const [supplier, setSupplier] = useState('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);
  const [busy, setBusy] = useState(false);
  const [newItemFor, setNewItemFor] = useState<string | null>(null);
  const [extraItems, setExtraItems] = useState<StockItemRow[]>([]);

  const items = useMemo(() => [...(data.data?.stock.items ?? []), ...extraItems].filter((it) => it.status !== 'INACTIVE'), [data.data, extraItems]);
  const byId = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);
  const setLine = (key: string, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  // Isi baris dari pengajuan pembelian yang dipilih (jumlah tetap diisi sesuai barang yang benar-benar datang).
  function choosePr(id: string) {
    setPrId(id);
    const pr = data.data?.requests.find((r) => r.id === id);
    if (!pr) return;
    const fromPr = pr.lines.filter((l) => l.stockItemId && byId.has(l.stockItemId)).map((l) => ({ ...emptyLine(), stockItemId: l.stockItemId! }));
    if (fromPr.length > 0) setLines(fromPr);
  }
  useEffect(() => {
    if (initialPr && data.data) choosePr(initialPr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.data]);

  async function save() {
    const used = lines.filter((l) => l.stockItemId || l.qty || l.actual);
    if (used.some((l) => !l.stockItemId)) return f.setFormError('Pilih barang di setiap baris (atau hapus baris kosong).');
    const body = {
      clientId,
      purchaseRequestId: prId || null,
      supplierName: supplier,
      note,
      photoFileId: photo?.id ?? null,
      lines: used.map((l) => {
        const u = unitOf(byId.get(l.stockItemId), l.unitId);
        return { stockItemId: l.stockItemId, unitId: l.unitId || null, qty: parseQty(l.qty), actualBaseQty: u?.variableWeight ? parseQty(l.actual) : null };
      }),
    };
    const input = f.check(goodsReceiptCreateSchema, body);
    if (!input) return;
    setBusy(true);
    try {
      await api.post<GoodsReceiptRow>('/inventory/receipts', input);
      toast('Barang datang tercatat. Stok sudah bertambah.');
      onSaved();
      onClose();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  const lineIndex = (key: string) => lines.filter((l) => l.stockItemId || l.qty || l.actual).findIndex((l) => l.key === key);
  return (
    <Modal
      open
      size="lg"
      title="Catat barang datang"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()} disabled={!data.data}>
            Simpan & tambah stok
          </Button>
        </>
      }
    >
      <LoadState loading={data.loading && !data.data} error={data.error} onRetry={data.reload} />
      {data.data && (
        <div className="stack-lg">
          {data.data.requests.length > 0 && (
            <SelectField label="Dari pengajuan pembelian (opsional)" value={prId} onChange={(e) => choosePr(e.target.value)} error={f.fields.purchaseRequestId}>
              <option value="">— Tanpa pengajuan —</option>
              {data.data.requests.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.requestNo} · {r.lines.map((l) => l.name).join(', ')}
                  {r.status === 'RECEIVED' ? ' (sudah ada yang datang)' : ''}
                </option>
              ))}
            </SelectField>
          )}
          <fieldset className="fieldset">
            <legend>Barang</legend>
            {lines.map((l) => {
              const it = byId.get(l.stockItemId);
              const u = unitOf(it, l.unitId);
              const i = lineIndex(l.key);
              const err = (k: string) => (i >= 0 ? f.fields[`lines.${i}.${k}`] : undefined);
              return (
                <div key={l.key} className="line-row">
                  <ItemSelect items={items} value={l.stockItemId} onChange={(stockItemId) => setLine(l.key, { stockItemId, unitId: '', actual: '' })} error={err('stockItemId')} />
                  <UnitSelect item={it} value={l.unitId} onChange={(unitId) => setLine(l.key, { unitId, actual: '' })} error={err('unitId')} />
                  <QtyField label={`Jumlah${u ? ` (${u.name})` : it ? ` (${it.baseUnit})` : ''}`} value={l.qty} onChange={(qty) => setLine(l.key, { qty })} error={err('qty')} />
                  {u?.variableWeight && (
                    <QtyField label={`Hasil timbang (${it!.baseUnit})`} value={l.actual} onChange={(actual) => setLine(l.key, { actual })} error={err('actualBaseQty')} hint="Wajib: total berat/isi sebenarnya." />
                  )}
                  <Button variant="ghost" icon="close" aria-label="Hapus baris" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} />
                </div>
              );
            })}
            <div className="row">
              <Button icon="plus" onClick={() => setLines((ls) => [...ls, emptyLine()])} disabled={lines.length >= RECEIPT_MAX_LINES}>
                Tambah baris
              </Button>
              {p.createItem && (
                <Button variant="ghost" icon="box" onClick={() => setNewItemFor(lines[lines.length - 1]!.key)}>
                  Barang belum ada di daftar?
                </Button>
              )}
            </div>
          </fieldset>
          <PhotoField
            purpose="RECEIPT_PHOTO"
            label="Foto nota / struk belanja"
            hint="Disarankan. Owner memakai foto ini untuk mengisi nominal. Hanya Owner dan yang berizin yang bisa melihatnya."
            value={photo}
            onChange={setPhoto}
            error={f.fields.photoFileId}
          />
          <div className="wrap-fields row">
            <TextField label="Toko / pemasok (opsional)" value={supplier} maxLength={80} onChange={(e) => setSupplier(e.target.value)} error={f.fields.supplierName} />
            <TextField label="Catatan (opsional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} error={f.fields.note} />
          </div>
          <p className="muted small">Nominal (harga) tidak diisi di sini. Owner atau yang diberi izin akan mengisinya dari foto nota.</p>
          <FormError message={f.formError} />
        </div>
      )}
      {newItemFor && (
        <NewItemDialog
          categories={data.data?.stock.categories ?? []}
          onClose={() => setNewItemFor(null)}
          onCreated={(it) => {
            setExtraItems((xs) => [...xs, it]);
            const target = lines.find((l) => l.key === newItemFor);
            if (target && !target.stockItemId) setLine(target.key, { stockItemId: it.id, unitId: '' });
            else setLines((ls) => [...ls, { ...emptyLine(), stockItemId: it.id }]);
          }}
        />
      )}
    </Modal>
  );
}

/** Rincian barang datang + isi/koreksi nominal (Owner/izin isi nominal). Modal rata-rata tidak ditampilkan di sini. */
function ReceiptDialog({ receipt, canEnterAmount, onClose, onSaved }: { receipt: GoodsReceiptRow; canEnterAmount: boolean; onClose: () => void; onSaved: (r: GoodsReceiptRow) => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const correction = receipt.amountStatus === 'FINAL';
  const [editing, setEditing] = useState(canEnterAmount && !correction);
  const [amounts, setAmounts] = useState<Record<string, number | null>>(() => Object.fromEntries(receipt.lines.map((l) => [l.id, l.amount ?? null])));
  const [paidFrom, setPaidFrom] = useState<PaidFrom | ''>(receipt.paidFrom ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const total = receipt.lines.reduce((s, l) => s + (amounts[l.id] ?? 0), 0);

  async function save() {
    if (receipt.lines.some((l) => amounts[l.id] === null || amounts[l.id] === undefined)) return f.setFormError('Isi nominal setiap baris (boleh 0 bila gratis).');
    if (correction && reason.trim().length < 3) return f.setFormError('Tulis alasan koreksi nominal (minimal 3 karakter).');
    const input = f.check(receiptAmountSchema, { lines: receipt.lines.map((l) => ({ lineId: l.id, amount: amounts[l.id] })), paidFrom: paidFrom || undefined, reason });
    if (!input) return;
    setBusy(true);
    try {
      const r = await api.post<GoodsReceiptRow>(`/inventory/receipts/${receipt.id}/amount`, input);
      toast(correction ? 'Nominal dikoreksi.' : 'Nominal nota disimpan.');
      setEditing(false);
      onSaved(r);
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
      title={`Barang datang · ${formatDateTime(receipt.receivedAt)}`}
      onClose={onClose}
      dismissable={!busy}
      footer={
        editing ? (
          <>
            <Button onClick={() => (correction ? setEditing(false) : onClose())} disabled={busy}>
              Batal
            </Button>
            <Button variant="primary" busy={busy} onClick={() => void save()}>
              {correction ? 'Simpan koreksi' : 'Simpan nominal'}
            </Button>
          </>
        ) : (
          <>
            {canEnterAmount && correction && (
              <Button icon="edit" onClick={() => setEditing(true)}>
                Koreksi nominal
              </Button>
            )}
            <Button variant="primary" onClick={onClose}>
              Selesai
            </Button>
          </>
        )
      }
    >
      <div className="stack-lg">
        <div className="receipt-head">
          <dl className="kv">
            <dt>Dicatat oleh</dt>
            <dd>{receipt.receivedByName ?? '—'}</dd>
            {receipt.supplierName && (
              <>
                <dt>Toko / pemasok</dt>
                <dd>{receipt.supplierName}</dd>
              </>
            )}
            {receipt.purchaseRequestNo && (
              <>
                <dt>Pengajuan</dt>
                <dd>{receipt.purchaseRequestNo}</dd>
              </>
            )}
            {receipt.note && (
              <>
                <dt>Catatan</dt>
                <dd>{receipt.note}</dd>
              </>
            )}
            <dt>Nominal</dt>
            <dd>
              {receipt.amountStatus === 'PENDING' ? (
                <Badge tone="warning">Belum diisi</Badge>
              ) : (
                <>
                  <Badge tone="success">Final</Badge>
                  {receipt.amountEnteredByName && <span className="muted small"> oleh {receipt.amountEnteredByName}, {formatDateTime(receipt.amountEnteredAt)}</span>}
                </>
              )}
            </dd>
            {receipt.paidFrom && (
              <>
                <dt>Dibayar dari</dt>
                <dd>{paidFromLabel(receipt.paidFrom)}</dd>
              </>
            )}
          </dl>
          {receipt.photoFileId ? <PhotoThumb fileId={receipt.photoFileId} label="Foto nota" large /> : receipt.hasPhoto ? <span className="muted small">Ada foto nota (hanya untuk yang berizin).</span> : <span className="muted small">Tanpa foto nota.</span>}
        </div>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Barang</th>
                <th className="num-col">Jumlah</th>
                <th className="num-col">Masuk stok</th>
                {(editing || receipt.totalAmount !== undefined) && <th className="num-col">Nominal di nota</th>}
              </tr>
            </thead>
            <tbody>
              {receipt.lines.map((l) => (
                <tr key={l.id}>
                  <td>
                    {l.stockItemName}
                    {l.stockItemStatus === 'NEEDS_OWNER_SETUP' && (
                      <>
                        {' '}
                        <Badge tone="warning">Menunggu setup</Badge>
                      </>
                    )}
                  </td>
                  <td className="num-col">{fq(l.qty, l.unitName)}</td>
                  <td className="num-col">{fq(l.qtyBase, l.baseUnit)}</td>
                  {editing ? (
                    <td className="num-col">
                      <MoneyInput label={<span className="sr-only">Nominal {l.stockItemName}</span>} value={amounts[l.id] ?? null} onChange={(v) => setAmounts((a) => ({ ...a, [l.id]: v }))} />
                    </td>
                  ) : (
                    receipt.totalAmount !== undefined && <td className="num-col">{l.amount === null || l.amount === undefined ? '—' : rp(l.amount)}</td>
                  )}
                </tr>
              ))}
            </tbody>
            {(editing || (receipt.totalAmount !== undefined && receipt.totalAmount !== null)) && (
              <tfoot>
                <tr>
                  <th colSpan={3}>Total</th>
                  <th className="num-col">{rp(editing ? total : (receipt.totalAmount ?? 0))}</th>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {editing && (
          <div className="stack">
            <p className="muted small">Isi total harga per baris sesuai nota (bukan harga per satuan). Modal rata-rata dihitung ulang otomatis.</p>
            <SelectField label="Dibayar dari" value={paidFrom} onChange={(e) => setPaidFrom(e.target.value as PaidFrom)} error={f.fields.paidFrom}>
              <option value="">— Pilih sumber uang —</option>
              {PAID_FROM_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </SelectField>
            {correction && <TextField label="Alasan koreksi" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} error={f.fields.reason} hint="Wajib. Nominal lama tetap tersimpan di riwayat." />}
            <FormError message={f.formError} />
          </div>
        )}
        {!canEnterAmount && receipt.amountStatus === 'PENDING' && <Alert tone="info">Nominal akan diisi Owner atau orang yang diberi izin.</Alert>}
      </div>
    </Modal>
  );
}
