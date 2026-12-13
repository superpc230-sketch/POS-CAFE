import { useState } from 'react';
import {
  menuCategoryCreateSchema,
  menuCategoryUpdateSchema,
  menuItemCreateSchema,
  menuItemUpdateSchema,
  STATIONS,
  type MenuCategoryRow,
  type MenuItemRow,
  type MenuResponse,
  type PriceHistoryRow,
  type Station,
} from '@pos/shared';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useFormErrors } from '../lib/forms';
import { Alert, Badge, Button, Card, Checkbox, EmptyState, LoadState, Modal, MoneyInput, PageHeader, SelectField, Spinner, TextField, useLoad, useToast } from '../components/ui';
import { rp } from './pos/common';

const stationLabel = (s: Station) => STATIONS.find((x) => x.value === s)?.label ?? s;

/** Menu diisi manual oleh Owner (G7). Perubahan harga hanya untuk pesanan baru; harga lama tersimpan di riwayat. */
export function MenuSettingsPage() {
  const menu = useLoad(() => api.get<MenuResponse>('/pos/menu?all=1'));
  const [catEdit, setCatEdit] = useState<MenuCategoryRow | 'new' | null>(null);
  const [itemEdit, setItemEdit] = useState<MenuItemRow | 'new' | null>(null);
  const [history, setHistory] = useState<MenuItemRow | null>(null);
  const cats = menu.data?.categories ?? [];
  const items = menu.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Menu"
        description="Kategori menentukan antrean (Makanan → dapur, Minuman → bar). Harga belum termasuk pajak."
        actions={
          <>
            <Button icon="plus" onClick={() => setCatEdit('new')}>
              Kategori
            </Button>
            <Button variant="primary" icon="plus" onClick={() => setItemEdit('new')} disabled={cats.length === 0}>
              Menu
            </Button>
          </>
        }
      />
      <LoadState loading={menu.loading && !menu.data} error={menu.error} onRetry={menu.reload} />
      {menu.data && cats.length === 0 && (
        <EmptyState icon="cup" title="Belum ada kategori">
          Mulai dengan menambah kategori, misalnya "Kopi" (Minuman) atau "Makanan Berat" (Makanan).
        </EmptyState>
      )}
      <div className="stack-lg">
        {cats.map((c) => {
          const list = items.filter((i) => i.categoryId === c.id);
          return (
            <Card
              key={c.id}
              title={
                <>
                  {c.name} <Badge tone={c.station === 'FOOD' ? 'warning' : 'info'}>{stationLabel(c.station)}</Badge> {!c.isActive && <Badge tone="neutral">Nonaktif</Badge>}
                </>
              }
              actions={
                <Button variant="ghost" icon="edit" onClick={() => setCatEdit(c)}>
                  Ubah
                </Button>
              }
            >
              {list.length === 0 ? (
                <p className="muted small">Belum ada menu di kategori ini.</p>
              ) : (
                <ul className="list compact">
                  {list.map((i) => (
                    <li key={i.id}>
                      <button type="button" className="list-row" onClick={() => setItemEdit(i)}>
                        <span className="list-main">
                          <strong>
                            {i.name} {!i.isActive && <Badge tone="neutral">Nonaktif</Badge>} {i.station !== c.station && <Badge tone="info">ke {stationLabel(i.station)}</Badge>}
                          </strong>
                        </span>
                        <strong className="num">{rp(i.price)}</strong>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          );
        })}
      </div>
      {catEdit && <CategoryDialog cat={catEdit === 'new' ? null : catEdit} onClose={() => setCatEdit(null)} onSaved={menu.reload} />}
      {itemEdit && (
        <ItemDialog
          item={itemEdit === 'new' ? null : itemEdit}
          categories={cats}
          onClose={() => setItemEdit(null)}
          onSaved={menu.reload}
          onHistory={(i) => {
            setItemEdit(null);
            setHistory(i);
          }}
        />
      )}
      {history && <PriceHistoryDialog item={history} onClose={() => setHistory(null)} />}
    </>
  );
}

function CategoryDialog({ cat, onClose, onSaved }: { cat: MenuCategoryRow | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [v, setV] = useState({ name: cat?.name ?? '', station: (cat?.station ?? 'DRINK') as Station, sortOrder: String(cat?.sortOrder ?? 0), isActive: cat?.isActive ?? true });
  const [busy, setBusy] = useState(false);
  async function save() {
    const body = { name: v.name, station: v.station, sortOrder: Number(v.sortOrder || 0), ...(cat ? { isActive: v.isActive } : {}) };
    const input = cat ? f.check(menuCategoryUpdateSchema, body) : f.check(menuCategoryCreateSchema, body);
    if (!input) return;
    setBusy(true);
    try {
      if (cat) await api.patch(`/pos/menu/categories/${cat.id}`, input);
      else await api.post('/pos/menu/categories', input);
      toast('Kategori disimpan.');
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
      title={cat ? `Ubah kategori ${cat.name}` : 'Kategori baru'}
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
        <TextField label="Nama kategori" value={v.name} maxLength={40} onChange={(e) => setV({ ...v, name: e.target.value })} error={f.fields.name} autoFocus />
        <SelectField label="Masuk antrean" value={v.station} onChange={(e) => setV({ ...v, station: e.target.value as Station })} error={f.fields.station} hint="Menu baru di kategori ini otomatis ikut antrean ini.">
          {STATIONS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label} ({s.value === 'FOOD' ? 'dapur' : 'bar'})
            </option>
          ))}
        </SelectField>
        <TextField label="Urutan tampil" inputMode="numeric" value={v.sortOrder} onChange={(e) => setV({ ...v, sortOrder: e.target.value.replace(/\D/g, '').slice(0, 4) })} error={f.fields.sortOrder} hint="Angka kecil tampil lebih dulu." />
        {cat && <Checkbox label="Aktif" hint="Kategori nonaktif beserta menunya tidak tampil di layar kasir." checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />}
        {f.formError && <Alert tone="danger">{f.formError}</Alert>}
      </div>
    </Modal>
  );
}

function ItemDialog({
  item,
  categories,
  onClose,
  onSaved,
  onHistory,
}: {
  item: MenuItemRow | null;
  categories: MenuCategoryRow[];
  onClose: () => void;
  onSaved: () => void;
  onHistory: (i: MenuItemRow) => void;
}) {
  const toast = useToast();
  const f = useFormErrors();
  const [v, setV] = useState({
    name: item?.name ?? '',
    categoryId: item?.categoryId ?? categories[0]?.id ?? '',
    station: (item?.station ?? '') as Station | '',
    price: item?.price ?? (null as number | null),
    sortOrder: String(item?.sortOrder ?? 0),
    isActive: item?.isActive ?? true,
  });
  const [busy, setBusy] = useState(false);
  const priceChanged = item && v.price !== null && v.price !== item.price;
  async function save() {
    const body = {
      name: v.name,
      categoryId: v.categoryId,
      price: v.price ?? NaN,
      sortOrder: Number(v.sortOrder || 0),
      ...(v.station ? { station: v.station } : {}),
      ...(item ? { isActive: v.isActive } : {}),
    };
    const input = item ? f.check(menuItemUpdateSchema, body) : f.check(menuItemCreateSchema, body);
    if (!input) return;
    setBusy(true);
    try {
      if (item) await api.patch(`/pos/menu/items/${item.id}`, input);
      else await api.post('/pos/menu/items', input);
      toast('Menu disimpan.');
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
      title={item ? `Ubah ${item.name}` : 'Menu baru'}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          {item && (
            <Button variant="ghost" icon="clock" onClick={() => onHistory(item)} disabled={busy}>
              Riwayat harga
            </Button>
          )}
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
        <TextField label="Nama menu" value={v.name} maxLength={80} onChange={(e) => setV({ ...v, name: e.target.value })} error={f.fields.name} autoFocus />
        <SelectField label="Kategori" value={v.categoryId} onChange={(e) => setV({ ...v, categoryId: e.target.value })} error={f.fields.categoryId}>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.isActive ? '' : ' (nonaktif)'}
            </option>
          ))}
        </SelectField>
        <MoneyInput label="Harga (belum termasuk pajak)" value={v.price} onChange={(price) => setV({ ...v, price })} error={f.fields.price} />
        {priceChanged && <Alert tone="info">Harga baru hanya berlaku untuk pesanan berikutnya. Pesanan yang sudah masuk tetap memakai harga lama.</Alert>}
        <SelectField
          label="Masuk antrean"
          value={v.station}
          onChange={(e) => setV({ ...v, station: e.target.value as Station | '' })}
          error={f.fields.station}
          hint="Biasanya ikut kategori. Ubah bila menu ini dibuat di tempat lain."
        >
          {!item && <option value="">Ikut kategori</option>}
          {STATIONS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </SelectField>
        <TextField label="Urutan tampil" inputMode="numeric" value={v.sortOrder} onChange={(e) => setV({ ...v, sortOrder: e.target.value.replace(/\D/g, '').slice(0, 4) })} error={f.fields.sortOrder} />
        {item && <Checkbox label="Aktif (bisa dipesan)" hint="Matikan bila menu sedang tidak dijual. Data dan riwayatnya tetap tersimpan." checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />}
        {f.formError && <Alert tone="danger">{f.formError}</Alert>}
      </div>
    </Modal>
  );
}

function PriceHistoryDialog({ item, onClose }: { item: MenuItemRow; onClose: () => void }) {
  const list = useLoad(() => api.get<PriceHistoryRow[]>(`/pos/menu/items/${item.id}/prices`), [item.id]);
  return (
    <Modal open title={`Riwayat harga · ${item.name}`} onClose={onClose}>
      {!list.data ? (
        list.error ? <Alert tone="danger">{list.error}</Alert> : <Spinner />
      ) : (
        <ul className="list compact">
          {list.data.map((p) => (
            <li key={p.id} className="list-row">
              <span className="list-main">
                <strong className="num">{rp(p.price)}</strong>
                <span className="small muted">
                  Berlaku sejak {formatDateTime(p.effectiveFrom)}
                  {p.changedByName ? ` · ${p.changedByName}` : ''}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
