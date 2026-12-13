import { useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  COMMON_UNIT_CONVERSIONS,
  compareQty,
  formatRupiahDecimal,
  STOCK_ITEM_STATUS_LABEL,
  STOCK_MOVEMENT_LABEL,
  stockAdjustmentSchema,
  stockItemSetupSchema,
  stockUnavailableSchema,
  type StockItemDetailResponse,
  type StockItemRow,
} from '@pos/shared';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { newClientId } from '../../lib/ids';
import { Icon } from '../../components/icons';
import { Alert, Badge, Button, Card, Checkbox, LoadState, Modal, PageHeader, Segmented, TextField, useLoad, useToast } from '../../components/ui';
import { ShoppingAddDialog } from './PurchasingPage';
import { FormError, fq, ItemBadges, parseQty, QtyField, qtyInput, signedQty, UnitSelect, unitOf, useInvPerms } from './common';

export function StockItemPage() {
  const { id = '' } = useParams();
  const p = useInvPerms();
  const d = useLoad(() => api.get<StockItemDetailResponse>(`/inventory/items/${id}`), [id]);
  const [dialog, setDialog] = useState<'setup' | 'adjust' | 'unavailable' | 'available' | 'shopping' | null>(null);
  const back = (
    <Link to="/stok" className="back-link">
      <Icon name="back" /> Stok
    </Link>
  );
  if (!d.data) return <><PageHeader title="Barang stok" back={back} /><LoadState loading={d.loading} error={d.error} onRetry={d.reload} /></>;
  const { item, movements, recipes, canSeeCost, baseUnitLocked } = d.data;
  const negative = compareQty(item.qtyOnHand, 0) < 0;
  const canClearUnavailable = p.wasteApprove || p.adjust;

  return (
    <>
      <PageHeader
        title={item.name}
        description={
          <>
            {item.category} · {STOCK_ITEM_STATUS_LABEL[item.status]} <ItemBadges item={item} />
          </>
        }
        back={back}
        actions={
          <>
            {p.purchaseRequest && item.status !== 'INACTIVE' && (
              <Button icon="bag" onClick={() => setDialog('shopping')}>
                Ke daftar belanja
              </Button>
            )}
            {p.adjust && item.status !== 'NEEDS_OWNER_SETUP' && (
              <Button icon="edit" onClick={() => setDialog('adjust')}>
                Penyesuaian stok
              </Button>
            )}
            {p.owner && (
              <Button variant="primary" icon="settings" onClick={() => setDialog('setup')}>
                {item.status === 'NEEDS_OWNER_SETUP' ? 'Setup & aktifkan' : 'Atur barang'}
              </Button>
            )}
          </>
        }
      />
      <div className="stack-lg">
        {item.status === 'NEEDS_OWNER_SETUP' && (
          <Alert tone="warning" title="Menunggu setup Owner">
            Barang ini sudah bisa dicatat saat datang, tetapi belum bisa dipakai di resep sampai Owner melengkapi satuan & batas minimum lalu mengaktifkannya.
          </Alert>
        )}
        {item.temporarilyUnavailable && (
          <Alert tone="danger" title="Ditandai tidak tersedia">
            {item.unavailableNote ?? 'Tanpa catatan.'} Kasir mendapat peringatan saat menu yang memakai bahan ini dipesan.{' '}
            {canClearUnavailable && (
              <button type="button" className="link" onClick={() => setDialog('available')}>
                Tandai tersedia lagi
              </button>
            )}
          </Alert>
        )}
        <div className="kpi-row">
          <div className={`kpi${negative ? ' kpi-danger' : ''}`}>
            <span className="kpi-label">Stok di sistem</span>
            <span className="kpi-value num">{fq(item.qtyOnHand, item.baseUnit)}</span>
            {negative && <span className="kpi-sub">Minus: ada pemakaian yang belum dicatat datangnya, atau perlu stock opname.</span>}
          </div>
          <div className="kpi">
            <span className="kpi-label">Batas minimum</span>
            <span className="kpi-value num">{item.minStock !== null ? fq(item.minStock, item.baseUnit) : '—'}</span>
            <span className="kpi-sub">Di bawah batas → otomatis masuk daftar belanja.</span>
          </div>
          {canSeeCost && item.avgCost !== undefined && (
            <div className="kpi">
              <span className="kpi-label">Modal rata-rata</span>
              <span className="kpi-value num">{formatRupiahDecimal(item.avgCost, 2)}</span>
              <span className="kpi-sub">per {item.baseUnit} · nilai stok {formatRupiahDecimal(item.stockValue ?? '0')}</span>
            </div>
          )}
        </div>

        <div className="two-col">
          <Card title="Satuan">
            <dl className="kv">
              <dt>Satuan dasar</dt>
              <dd>{item.baseUnit}</dd>
              {item.units.map((u) => (
                <Unit key={u.id} name={u.name} text={u.variableWeight ? `ditimbang saat datang (perkiraan ${fq(u.factorToBase, item.baseUnit)})` : `= ${fq(u.factorToBase, item.baseUnit)}`} />
              ))}
            </dl>
            {item.units.length === 0 && <p className="muted small">Belum ada satuan beli (mis. 1 karton = 12 liter). {p.owner ? 'Tambahkan lewat "Atur barang".' : 'Owner bisa menambahkannya.'}</p>}
          </Card>
          <Card title="Dipakai di resep">
            {recipes.length === 0 ? (
              <p className="muted small">Belum dipakai di resep yang berlaku.</p>
            ) : (
              <ul className="plain-list">
                {recipes.map((r) => (
                  <li key={r.menuItemId}>
                    {p.owner ? <Link to={`/stok/resep/${r.menuItemId}`}>{r.menuName}</Link> : r.menuName} — {fq(r.qtyBase, item.baseUnit)} per porsi
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card
          title="Riwayat stok"
          description="Setiap perubahan stok tercatat dan tidak bisa dihapus. Koreksi dilakukan dengan catatan baru."
          actions={
            p.wasteReport &&
            !item.temporarilyUnavailable && (
              <Button variant="ghost" icon="alert" onClick={() => setDialog('unavailable')}>
                Tandai tidak tersedia
              </Button>
            )
          }
        >
          {movements.length === 0 ? (
            <p className="muted small">Belum ada perubahan stok.</p>
          ) : (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Waktu</th>
                    <th>Jenis</th>
                    <th>Keterangan</th>
                    <th className="num-col">Perubahan</th>
                    <th className="num-col">Sisa</th>
                    {canSeeCost && <th className="num-col">Nilai</th>}
                    <th>Oleh</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map((m) => (
                    <tr key={m.id}>
                      <td className="nowrap">{formatDateTime(m.at)}</td>
                      <td>{STOCK_MOVEMENT_LABEL[m.kind]}</td>
                      <td>
                        {m.refLabel}
                        {m.reason && !(m.refLabel ?? '').includes(m.reason) && <div className="muted small">{m.reason}</div>}
                      </td>
                      <td className="num-col">{m.kind === 'COST_ADJUSTMENT' ? '—' : signedQty(m.qtyDelta)}</td>
                      <td className="num-col">{fq(m.qtyAfter, item.baseUnit)}</td>
                      {canSeeCost && (
                        <td className="num-col">
                          {m.valueDelta !== undefined ? formatRupiahDecimal(m.valueDelta) : ''}
                          {m.variance !== undefined && compareQty(m.variance, 0) !== 0 && <div className="muted small">koreksi HPP {formatRupiahDecimal(m.variance)}</div>}
                        </td>
                      )}
                      <td>{m.actorName ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      {dialog === 'setup' && <SetupDialog item={item} baseUnitLocked={baseUnitLocked} onClose={() => setDialog(null)} onSaved={d.reload} />}
      {dialog === 'adjust' && <AdjustDialog item={item} onClose={() => setDialog(null)} onSaved={d.reload} />}
      {(dialog === 'unavailable' || dialog === 'available') && (
        <AvailabilityDialog item={item} unavailable={dialog === 'unavailable'} onClose={() => setDialog(null)} onSaved={d.reload} />
      )}
      {dialog === 'shopping' && <ShoppingAddDialog items={[item]} fixedItem={item} onClose={() => setDialog(null)} onSaved={() => {}} />}
    </>
  );
}

function Unit({ name, text }: { name: string; text: string }) {
  return (
    <>
      <dt>1 {name}</dt>
      <dd>{text}</dd>
    </>
  );
}

interface UnitDraft {
  key: string;
  name: string;
  factor: string;
  variableWeight: boolean;
}

/** Owner: lengkapi/ubah barang. Satuan dasar terkunci setelah ada riwayat stok atau dipakai resep. */
function SetupDialog({ item, baseUnitLocked, onClose, onSaved }: { item: StockItemRow; baseUnitLocked: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [v, setV] = useState({
    name: item.name,
    category: item.category,
    baseUnit: item.baseUnit,
    minStock: qtyInput(item.minStock),
    status: (item.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE') as 'ACTIVE' | 'INACTIVE',
  });
  const [units, setUnits] = useState<UnitDraft[]>(item.units.map((u) => ({ key: u.id, name: u.name, factor: qtyInput(u.factorToBase), variableWeight: u.variableWeight })));
  const [busy, setBusy] = useState(false);
  const setUnit = (key: string, patch: Partial<UnitDraft>) => setUnits((us) => us.map((u) => (u.key === key ? { ...u, ...patch } : u)));
  const quick = COMMON_UNIT_CONVERSIONS.filter((c) => c.base === v.baseUnit.trim() && !units.some((u) => u.name.trim().toLowerCase() === c.name.toLowerCase()));

  async function save() {
    const body = {
      name: v.name,
      category: v.category,
      baseUnit: v.baseUnit,
      minStock: v.minStock.trim() === '' ? null : parseQty(v.minStock),
      status: v.status,
      units: units.map((u) => ({ name: u.name, factorToBase: parseQty(u.factor), variableWeight: u.variableWeight })),
    };
    const input = f.check(stockItemSetupSchema, body);
    if (!input) return;
    setBusy(true);
    try {
      await api.patch(`/inventory/items/${item.id}`, input);
      toast(item.status === 'NEEDS_OWNER_SETUP' && v.status === 'ACTIVE' ? 'Barang diaktifkan.' : 'Barang disimpan.');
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
      title={`Atur ${item.name}`}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            {item.status === 'NEEDS_OWNER_SETUP' && v.status === 'ACTIVE' ? 'Simpan & aktifkan' : 'Simpan'}
          </Button>
        </>
      }
    >
      <div className="stack-lg">
        <div className="wrap-fields row">
          <TextField label="Nama barang" value={v.name} maxLength={80} onChange={(e) => setV({ ...v, name: e.target.value })} error={f.fields.name} />
          <TextField label="Kategori" value={v.category} maxLength={40} onChange={(e) => setV({ ...v, category: e.target.value })} error={f.fields.category} />
        </div>
        <div className="wrap-fields row">
          <TextField
            label="Satuan dasar"
            value={v.baseUnit}
            maxLength={24}
            disabled={baseUnitLocked}
            onChange={(e) => setV({ ...v, baseUnit: e.target.value })}
            error={f.fields.baseUnit}
            hint={baseUnitLocked ? 'Terkunci: sudah ada riwayat stok atau dipakai resep.' : 'Satuan terkecil untuk menghitung stok.'}
          />
          <QtyField
            label={`Batas minimum (${v.baseUnit || 'satuan dasar'})`}
            value={v.minStock}
            onChange={(minStock) => setV({ ...v, minStock })}
            error={f.fields.minStock}
            hint="Bila stok sama atau di bawah angka ini, barang otomatis masuk daftar belanja. Kosongkan bila tidak perlu."
          />
        </div>
        <fieldset className="fieldset">
          <legend>Satuan beli / pakai</legend>
          <p className="muted small">Contoh: 1 karton = 12.000 ml, 1 kg = 1.000 g. Satuan yang dihapus tetap tersimpan di riwayat lama.</p>
          {units.map((u, i) => (
            <div key={u.key} className="unit-row">
              <TextField label="Nama satuan" value={u.name} maxLength={24} onChange={(e) => setUnit(u.key, { name: e.target.value })} error={f.fields[`units.${i}.name`]} />
              <QtyField
                label={u.variableWeight ? `Perkiraan isi (${v.baseUnit})` : `Isi 1 ${u.name || 'satuan'} (${v.baseUnit})`}
                value={u.factor}
                onChange={(factor) => setUnit(u.key, { factor })}
                error={f.fields[`units.${i}.factorToBase`]}
              />
              <Checkbox
                label="Berat tidak tetap"
                hint="mis. 1 ekor ayam: penerima wajib menimbang & mengisi jumlah sebenarnya."
                checked={u.variableWeight}
                onChange={(e) => setUnit(u.key, { variableWeight: e.target.checked })}
              />
              <Button variant="ghost" icon="close" aria-label={`Hapus satuan ${u.name}`} onClick={() => setUnits((us) => us.filter((x) => x.key !== u.key))} />
            </div>
          ))}
          {f.fields.units && <span className="help error">{f.fields.units}</span>}
          <div className="row">
            <Button icon="plus" onClick={() => setUnits((us) => [...us, { key: newClientId(), name: '', factor: '', variableWeight: false }])} disabled={units.length >= 10}>
              Tambah satuan
            </Button>
            {quick.map((c) => (
              <Button key={c.name} variant="ghost" onClick={() => setUnits((us) => [...us, { key: newClientId(), name: c.name, factor: String(c.factor), variableWeight: false }])}>
                + {c.name} (= {c.factor} {c.base})
              </Button>
            ))}
          </div>
        </fieldset>
        <div className="field">
          <span className="label">Status</span>
          <Segmented
            label="Status barang"
            value={v.status}
            onChange={(status) => setV({ ...v, status })}
            options={[
              { value: 'ACTIVE', label: 'Aktif' },
              { value: 'INACTIVE', label: 'Tidak dipakai lagi' },
            ]}
          />
          <span className="help">Barang tidak dipakai tidak bisa dicatat datang. Tidak bisa dipilih bila masih dipakai di resep yang berlaku.</span>
        </div>
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

/** Penyesuaian manual (mis. bahan layak dikembalikan setelah item batal). Wajib alasan; tercatat di riwayat & aktivitas. */
function AdjustDialog({ item, onClose, onSaved }: { item: StockItemRow; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [clientId] = useState(newClientId);
  const [v, setV] = useState({ direction: 'IN' as 'IN' | 'OUT', unitId: '', qty: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const unit = unitOf(item, v.unitId);
  async function save() {
    const input = f.check(stockAdjustmentSchema, { clientId, stockItemId: item.id, direction: v.direction, unitId: v.unitId || null, qty: parseQty(v.qty), reason: v.reason });
    if (!input) return;
    setBusy(true);
    try {
      await api.post('/inventory/adjustments', input);
      toast('Stok disesuaikan.');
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
      title={`Penyesuaian stok ${item.name}`}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan penyesuaian
          </Button>
        </>
      }
    >
      <div className="stack">
        <Segmented
          label="Arah penyesuaian"
          value={v.direction}
          onChange={(direction) => setV({ ...v, direction })}
          options={[
            { value: 'IN', label: 'Tambah stok' },
            { value: 'OUT', label: 'Kurangi stok' },
          ]}
        />
        <div className="wrap-fields row">
          <UnitSelect item={item} value={v.unitId} onChange={(unitId) => setV({ ...v, unitId })} allowVariable={false} error={f.fields.unitId} />
          <QtyField label={`Jumlah (${unit?.name ?? item.baseUnit})`} value={v.qty} onChange={(qty) => setV({ ...v, qty })} error={f.fields.qty} autoFocus />
        </div>
        <TextField label="Alasan" value={v.reason} maxLength={300} onChange={(e) => setV({ ...v, reason: e.target.value })} error={f.fields.reason} hint="Wajib. Contoh: susu dari pesanan batal masih layak dipakai." />
        <p className="muted small">Untuk menyamakan dengan hitungan fisik banyak barang sekaligus, pakai Stock opname.</p>
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function AvailabilityDialog({ item, unavailable, onClose, onSaved }: { item: StockItemRow; unavailable: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    const input = f.check(stockUnavailableSchema, { unavailable, note });
    if (!input) return;
    setBusy(true);
    try {
      await api.post(`/inventory/items/${item.id}/availability`, input);
      toast(unavailable ? 'Ditandai tidak tersedia.' : 'Ditandai tersedia lagi.');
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
      title={unavailable ? `Tandai ${item.name} tidak tersedia` : `Tandai ${item.name} tersedia lagi`}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant={unavailable ? 'danger' : 'primary'} busy={busy} onClick={() => void save()}>
            {unavailable ? 'Tandai tidak tersedia' : 'Tandai tersedia'}
          </Button>
        </>
      }
    >
      <div className="stack">
        <p>
          {unavailable
            ? 'Pakai saat bahan rusak/habis atau menunggu pemeriksaan. Kasir mendapat peringatan saat menu yang memakai bahan ini dipesan. Stok tidak berubah.'
            : 'Kasir tidak lagi mendapat peringatan untuk bahan ini.'}
        </p>
        <TextField label="Catatan (opsional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} error={f.fields.note} />
        {unavailable && <Badge tone="neutral">Hanya Owner atau yang diberi wewenang yang bisa mencabut tanda ini.</Badge>}
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}
