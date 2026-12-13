import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { BASE_UNIT_SUGGESTIONS, compareQty, formatRupiahDecimal, stockItemCreateSchema, sumValues, type StockItemRow, type StockListResponse } from '@pos/shared';
import { api } from '../../lib/api';
import { useFormErrors } from '../../lib/forms';
import { Button, EmptyState, LoadState, Modal, PageHeader, Segmented, TextField, useLoad, useToast } from '../../components/ui';
import { FormError, fq, InventoryTabs, ItemBadges, useInvPerms } from './common';

type Filter = 'active' | 'low' | 'setup' | 'unavailable' | 'inactive';

const matches = (it: StockItemRow, f: Filter) => {
  switch (f) {
    case 'active':
      return it.status !== 'INACTIVE';
    case 'low':
      return it.status !== 'INACTIVE' && (it.low || compareQty(it.qtyOnHand, 0) < 0);
    case 'setup':
      return it.status === 'NEEDS_OWNER_SETUP';
    case 'unavailable':
      return it.temporarilyUnavailable;
    case 'inactive':
      return it.status === 'INACTIVE';
  }
};

/** Daftar stok. Semua yang bekerja dengan stok boleh melihat jumlah; nilai/modal hanya untuk yang berizin. */
export function StockPage() {
  const p = useInvPerms();
  const navigate = useNavigate();
  const list = useLoad(() => api.get<StockListResponse>('/inventory/items'));
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('active');
  const [creating, setCreating] = useState(false);
  const items = list.data?.items ?? [];
  const seeCost = list.data?.canSeeCost ?? false;

  const count = (f: Filter) => items.filter((it) => matches(it, f)).length;
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const shown = items.filter((it) => matches(it, filter) && (!needle || it.name.toLowerCase().includes(needle) || it.category.toLowerCase().includes(needle)));
    const m = new Map<string, StockItemRow[]>();
    for (const it of shown.sort((a, b) => a.name.localeCompare(b.name, 'id'))) m.set(it.category, [...(m.get(it.category) ?? []), it]);
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b, 'id'));
  }, [items, filter, q]);
  const totalValue = seeCost ? sumValues(items.filter((it) => it.status !== 'INACTIVE').map((it) => it.stockValue ?? '0')) : null;

  return (
    <>
      <PageHeader
        title="Stok & Pembelian"
        description="Jumlah stok berkurang otomatis saat pesanan dikirim ke dapur/bar (sesuai resep), dan bertambah saat barang datang."
        actions={
          p.createItem && (
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              Barang baru
            </Button>
          )
        }
      />
      <InventoryTabs refreshKey={list.data} />
      <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
      {list.data && (
        <div className="stack-lg">
          {totalValue !== null && (
            <div className="kpi-row">
              <div className="kpi">
                <span className="kpi-label">Nilai stok (modal rata-rata)</span>
                <span className="kpi-value num">{formatRupiahDecimal(totalValue)}</span>
                <span className="kpi-sub">Hanya terlihat oleh Owner / yang berizin melihat biaya.</span>
              </div>
            </div>
          )}
          <div className="row filters">
            <TextField label="Cari barang" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nama atau kategori" />
            <Segmented
              label="Saring"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'active', label: `Semua (${count('active')})` },
                { value: 'low', label: `Menipis (${count('low')})` },
                { value: 'setup', label: `Perlu setup (${count('setup')})` },
                { value: 'unavailable', label: `Tidak tersedia (${count('unavailable')})` },
                { value: 'inactive', label: `Tidak dipakai (${count('inactive')})` },
              ]}
            />
          </div>
          {items.length === 0 ? (
            <EmptyState icon="box" title="Belum ada barang stok">
              Tambahkan bahan seperti susu, biji kopi, gula, atau gelas. Owner lalu melengkapi satuan beli dan batas minimum.
            </EmptyState>
          ) : groups.length === 0 ? (
            <p className="muted">Tidak ada barang yang cocok.</p>
          ) : (
            groups.map(([cat, list]) => (
              <section key={cat} className="card">
                <h2 className="card-subtitle">{cat}</h2>
                <ul className="list compact">
                  {list.map((it) => (
                    <li key={it.id}>
                      <Link to={`/stok/${it.id}`} className="list-row">
                        <span className="list-main">
                          <strong>
                            {it.name} <ItemBadges item={it} />
                          </strong>
                          <span className="muted small">
                            {it.minStock !== null ? `Batas minimum ${fq(it.minStock, it.baseUnit)}` : 'Batas minimum belum diatur'}
                            {it.usedInRecipes > 0 && ` · dipakai di ${it.usedInRecipes} resep`}
                          </span>
                        </span>
                        <span className="list-end">
                          <strong className={`num${compareQty(it.qtyOnHand, 0) < 0 ? ' text-danger' : ''}`}>{fq(it.qtyOnHand, it.baseUnit)}</strong>
                          {seeCost && it.stockValue !== undefined && <span className="muted small num">{formatRupiahDecimal(it.stockValue)}</span>}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      )}
      {creating && (
        <NewItemDialog
          categories={list.data?.categories ?? []}
          onClose={() => setCreating(false)}
          onCreated={(it) => {
            list.reload();
            if (p.owner) navigate(`/stok/${it.id}`);
          }}
        />
      )}
    </>
  );
}

/** Semua karyawan berizin boleh membuat barang baru; Owner yang melengkapi satuan & batas minimum. */
export function NewItemDialog({ categories, onClose, onCreated }: { categories: string[]; onClose: () => void; onCreated: (it: StockItemRow) => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const p = useInvPerms();
  const [v, setV] = useState({ name: '', category: '', baseUnit: '' });
  const [busy, setBusy] = useState(false);
  async function save() {
    const input = f.check(stockItemCreateSchema, v);
    if (!input) return;
    setBusy(true);
    try {
      const it = await api.post<StockItemRow>('/inventory/items', input);
      toast(p.owner ? 'Barang dibuat. Lengkapi satuan & batas minimum lalu aktifkan.' : 'Barang dibuat. Menunggu setup Owner.');
      onCreated(it);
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
      title="Barang stok baru"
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
        <TextField label="Nama barang" value={v.name} maxLength={80} onChange={(e) => setV({ ...v, name: e.target.value })} error={f.fields.name} placeholder="mis. Susu UHT" autoFocus />
        <TextField label="Kategori" list="stock-categories" value={v.category} maxLength={40} onChange={(e) => setV({ ...v, category: e.target.value })} error={f.fields.category} placeholder="mis. Bahan minuman" />
        <datalist id="stock-categories">
          {categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <TextField
          label="Satuan dasar"
          list="stock-base-units"
          value={v.baseUnit}
          maxLength={24}
          onChange={(e) => setV({ ...v, baseUnit: e.target.value })}
          error={f.fields.baseUnit}
          hint="Satuan terkecil untuk menghitung stok, mis. g untuk gula, ml untuk susu, pcs untuk gelas."
        />
        <datalist id="stock-base-units">
          {BASE_UNIT_SUGGESTIONS.map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>
        {!p.owner && <p className="muted small">Barang baru berstatus "Menunggu setup Owner" sampai Owner melengkapi satuan beli dan batas minimum. Barang ini sudah bisa dicatat saat datang.</p>}
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}
