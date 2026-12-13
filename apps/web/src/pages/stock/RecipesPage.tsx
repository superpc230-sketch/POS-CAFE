import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  formatRupiahDecimal,
  RECIPE_MAX_LINES,
  recipeDraftSchema,
  type RecipeDetailResponse,
  type RecipeOverviewRow,
  type RecipeVersionRow,
  type StockListResponse,
} from '@pos/shared';
import { api, errorMessage } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { newClientId } from '../../lib/ids';
import { Icon } from '../../components/icons';
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, LoadState, PageHeader, Segmented, TextField, useLoad, useToast } from '../../components/ui';
import { ReasonDialog, rp } from '../pos/common';
import { FormError, fq, InventoryTabs, ItemSelect, parseQty, QtyField, qtyInput, UnitSelect, unitOf } from './common';

/** HPP sebagai persen dari harga jual (1 angka di belakang koma). */
function costPct(cost: string | null | undefined, price: number): string | null {
  if (!cost || price <= 0) return null;
  return `${((Number(cost) / price) * 100).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;
}

/** Owner: daftar menu dan resepnya. Resep menentukan bahan yang dipotong saat pesanan dikirim. */
export function RecipesPage() {
  const list = useLoad(() => api.get<RecipeOverviewRow[]>('/inventory/recipes'));
  const [filter, setFilter] = useState<'all' | 'none' | 'draft'>('all');
  const rows = list.data ?? [];
  const groups = useMemo(() => {
    const shown = rows.filter((r) => (filter === 'none' ? r.approvedVersionNo === null : filter === 'draft' ? r.hasDraft : true));
    const m = new Map<string, RecipeOverviewRow[]>();
    for (const r of shown) m.set(r.categoryName, [...(m.get(r.categoryName) ?? []), r]);
    return [...m.entries()];
  }, [rows, filter]);
  const without = rows.filter((r) => r.isActive && r.approvedVersionNo === null).length;

  return (
    <>
      <PageHeader title="Stok & Pembelian" description="Resep = bahan yang dipakai per 1 porsi menu. Stok bahan dipotong otomatis saat pesanan dikirim ke dapur/bar." />
      <InventoryTabs />
      <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
      {list.data && (
        <div className="stack-lg">
          {without > 0 && (
            <Alert tone="info" title={`${without} menu aktif belum punya resep`}>
              Pesanan menu tanpa resep tidak memotong stok. Tambahkan resep agar stok dan HPP akurat.
            </Alert>
          )}
          <Segmented
            label="Saring"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `Semua menu (${rows.length})` },
              { value: 'none', label: 'Belum ada resep' },
              { value: 'draft', label: 'Ada draf' },
            ]}
          />
          {rows.length === 0 ? (
            <EmptyState icon="cup" title="Belum ada menu">
              Tambahkan menu dulu di <Link to="/pengaturan/menu">Pengaturan Menu</Link>.
            </EmptyState>
          ) : (
            groups.map(([cat, list]) => (
              <section key={cat} className="card">
                <h2 className="card-subtitle">{cat}</h2>
                <ul className="list compact">
                  {list.map((r) => {
                    const pct = costPct(r.cost, r.price);
                    return (
                      <li key={r.menuItemId}>
                        <Link to={`/stok/resep/${r.menuItemId}`} className="list-row">
                          <span className="list-main">
                            <strong>
                              {r.menuName} {!r.isActive && <Badge tone="neutral">Nonaktif</Badge>}{' '}
                              {r.approvedVersionNo !== null ? <Badge tone="success">Resep v{r.approvedVersionNo}</Badge> : <Badge tone="warning">Belum ada resep</Badge>}{' '}
                              {r.hasDraft && <Badge tone="info">Ada draf</Badge>}
                            </strong>
                            <span className="muted small">Harga jual {rp(r.price)}</span>
                          </span>
                          {r.cost !== undefined && r.cost !== null && (
                            <span className="list-end">
                              <strong className="num">HPP {formatRupiahDecimal(r.cost)}</strong>
                              {pct && <span className="muted small">{pct} dari harga</span>}
                            </span>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </div>
      )}
    </>
  );
}

interface LineDraft {
  key: string;
  stockItemId: string;
  unitId: string;
  qty: string;
}

const draftFrom = (v: RecipeVersionRow | null): LineDraft[] =>
  v ? v.lines.map((l) => ({ key: newClientId(), stockItemId: l.stockItemId, unitId: l.unitId ?? '', qty: qtyInput(l.qty) })) : [{ key: newClientId(), stockItemId: '', unitId: '', qty: '' }];

/**
 * Editor resep satu menu. Resep disetujui tidak pernah diubah: perubahan dibuat sebagai draf → disetujui
 * menjadi versi baru, sehingga pesanan lama tetap memakai resep saat dipesan.
 */
export function RecipeEditorPage() {
  const { menuItemId = '' } = useParams();
  const toast = useToast();
  const f = useFormErrors();
  const d = useLoad(() => api.get<RecipeDetailResponse>(`/inventory/recipes/${menuItemId}`), [menuItemId]);
  const stock = useLoad(() => api.get<StockListResponse>('/inventory/items'));
  const [lines, setLines] = useState<LineDraft[] | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'save' | 'approve' | null>(null);
  const [confirm, setConfirm] = useState<'discard' | 'retire' | null>(null);
  const items = useMemo(() => (stock.data?.items ?? []).filter((it) => it.status === 'ACTIVE'), [stock.data]);
  const byId = useMemo(() => new Map((stock.data?.items ?? []).map((it) => [it.id, it])), [stock.data]);
  const setLine = (key: string, patch: Partial<LineDraft>) => setLines((ls) => ls && ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const back = (
    <Link to="/stok/resep" className="back-link">
      <Icon name="back" /> Resep
    </Link>
  );
  if (!d.data) return <><PageHeader title="Resep" back={back} /><LoadState loading={d.loading} error={d.error} onRetry={d.reload} /></>;
  const { menuItem, approved, draft, history } = d.data;
  const editing = lines !== null;

  function startEdit() {
    setLines(draftFrom(draft ?? approved));
    setNote(draft?.note ?? '');
    f.reset();
  }

  async function saveDraft(): Promise<boolean> {
    if (!lines) return true;
    const used = lines.filter((l) => l.stockItemId || l.qty);
    if (used.some((l) => !l.stockItemId)) {
      f.setFormError('Pilih bahan di setiap baris (atau hapus baris kosong).');
      return false;
    }
    const input = f.check(recipeDraftSchema, { lines: used.map((l) => ({ stockItemId: l.stockItemId, unitId: l.unitId || null, qty: parseQty(l.qty) })), note });
    if (!input) return false;
    setBusy('save');
    try {
      await api.put<RecipeDetailResponse>(`/inventory/recipes/${menuItem.id}/draft`, input);
      setLines(null);
      d.reload();
      return true;
    } catch (err) {
      f.fromError(err);
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function approve() {
    if (editing && !(await saveDraft())) return;
    setBusy('approve');
    try {
      await api.post<RecipeDetailResponse>(`/inventory/recipes/${menuItem.id}/approve`, {});
      toast('Resep disetujui. Berlaku untuk pesanan berikutnya.');
      d.reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy(null);
    }
  }

  const pct = costPct(approved?.cost, menuItem.price);
  return (
    <>
      <PageHeader
        title={`Resep ${menuItem.name}`}
        description={
          <>
            Harga jual {rp(menuItem.price)} {!menuItem.isActive && <Badge tone="neutral">Menu nonaktif</Badge>}
          </>
        }
        back={back}
      />
      <div className="two-col">
        <Card
          title={approved ? `Resep berlaku (v${approved.versionNo})` : 'Resep berlaku'}
          description={approved ? `Disetujui ${approved.approvedByName ?? '—'}, ${formatDateTime(approved.approvedAt)}` : undefined}
          actions={
            approved && (
              <Button variant="ghost" onClick={() => setConfirm('retire')}>
                Hentikan resep
              </Button>
            )
          }
        >
          {approved ? (
            <RecipeTable version={approved} />
          ) : (
            <p className="muted small">Belum ada resep. Pesanan menu ini belum memotong stok bahan.</p>
          )}
          {approved?.cost !== undefined && (
            <p className="recipe-total">
              HPP per porsi (modal rata-rata sekarang): <strong>{formatRupiahDecimal(approved.cost)}</strong>
              {pct && <span className="muted"> · {pct} dari harga jual</span>}
            </p>
          )}
        </Card>

        <Card
          title={draft ? `Draf v${draft.versionNo}` : 'Ubah resep'}
          description={draft && !editing ? `Dibuat ${draft.createdByName ?? '—'}, ${formatDateTime(draft.createdAt)}` : 'Perubahan disimpan sebagai draf dulu, lalu disetujui menjadi versi baru.'}
        >
          {editing ? (
            <div className="stack">
              {lines.map((l, i) => {
                const it = byId.get(l.stockItemId);
                const u = unitOf(it, l.unitId);
                const usedIndex = lines.filter((x) => x.stockItemId || x.qty).findIndex((x) => x.key === l.key);
                const err = (k: string) => (usedIndex >= 0 ? f.fields[`lines.${usedIndex}.${k}`] : undefined);
                return (
                  <div key={l.key} className="line-row">
                    <ItemSelect items={it && it.status !== 'ACTIVE' ? [...items, it] : items} value={l.stockItemId} onChange={(stockItemId) => setLine(l.key, { stockItemId, unitId: '' })} label={`Bahan ${i + 1}`} error={err('stockItemId')} />
                    <UnitSelect item={it} value={l.unitId} onChange={(unitId) => setLine(l.key, { unitId })} allowVariable={false} error={err('unitId')} />
                    <QtyField label={`Per porsi${u ? ` (${u.name})` : it ? ` (${it.baseUnit})` : ''}`} value={l.qty} onChange={(qty) => setLine(l.key, { qty })} error={err('qty')} />
                    <Button variant="ghost" icon="close" aria-label="Hapus bahan" disabled={lines.length === 1} onClick={() => setLines((ls) => ls && ls.filter((x) => x.key !== l.key))} />
                  </div>
                );
              })}
              <div className="row">
                <Button icon="plus" onClick={() => setLines((ls) => ls && [...ls, { key: newClientId(), stockItemId: '', unitId: '', qty: '' }])} disabled={lines.length >= RECIPE_MAX_LINES}>
                  Tambah bahan
                </Button>
              </div>
              <TextField label="Catatan (opsional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} error={f.fields.note} placeholder="mis. gelas 16 oz" />
              <p className="muted small">Hanya barang berstatus Aktif yang bisa dipilih. Barang "Menunggu setup" harus diaktifkan dulu di halaman Stok.</p>
              <FormError message={f.formError} />
              <div className="row">
                <Button onClick={() => setLines(null)} disabled={busy !== null}>
                  Batal
                </Button>
                <Button busy={busy === 'save'} disabled={busy !== null} onClick={() => void saveDraft().then((ok) => ok && toast('Draf disimpan.'))}>
                  Simpan draf
                </Button>
                <Button variant="primary" busy={busy === 'approve'} disabled={busy !== null} onClick={() => void approve()}>
                  Simpan & setujui
                </Button>
              </div>
            </div>
          ) : draft ? (
            <div className="stack">
              <RecipeTable version={draft} />
              {draft.cost !== undefined && (
                <p className="recipe-total">
                  Perkiraan HPP draf: <strong>{formatRupiahDecimal(draft.cost)}</strong>
                  {costPct(draft.cost, menuItem.price) && <span className="muted"> · {costPct(draft.cost, menuItem.price)} dari harga jual</span>}
                </p>
              )}
              {draft.note && <p className="muted small">Catatan: {draft.note}</p>}
              <div className="row">
                <Button variant="ghost" onClick={() => setConfirm('discard')} disabled={busy !== null}>
                  Buang draf
                </Button>
                <Button icon="edit" onClick={startEdit} disabled={busy !== null}>
                  Ubah draf
                </Button>
                <Button variant="primary" busy={busy === 'approve'} disabled={busy !== null} onClick={() => void approve()}>
                  Setujui & pakai
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="primary" icon={approved ? 'edit' : 'plus'} onClick={startEdit} disabled={!stock.data}>
              {approved ? 'Buat draf perubahan' : 'Buat resep'}
            </Button>
          )}
        </Card>
      </div>

      {history.length > 0 && (
        <>
          <h2 className="section-title">Versi sebelumnya</h2>
          <div className="stack">
            {history.map((v) => (
              <details key={v.id} className="card">
                <summary>
                  v{v.versionNo} · disetujui {v.approvedByName ?? '—'}, {formatDateTime(v.approvedAt)} · {v.lines.length} bahan
                </summary>
                <RecipeTable version={v} />
                {v.note && <p className="muted small">Catatan: {v.note}</p>}
              </details>
            ))}
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirm === 'discard'}
        title="Buang draf?"
        message="Draf ini dihapus. Resep yang berlaku tidak berubah."
        confirmLabel="Buang draf"
        tone="danger"
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          await api.post(`/inventory/recipes/${menuItem.id}/discard-draft`, {});
          toast('Draf dibuang.');
          d.reload();
        }}
      />
      <ReasonDialog
        open={confirm === 'retire'}
        title={`Hentikan resep ${menuItem.name}?`}
        message="Pesanan berikutnya untuk menu ini tidak lagi memotong stok bahan sampai ada resep baru yang disetujui."
        confirmLabel="Hentikan resep"
        onClose={() => setConfirm(null)}
        onConfirm={async (reason) => {
          await api.post(`/inventory/recipes/${menuItem.id}/retire`, { reason });
          toast('Resep dihentikan.');
          d.reload();
        }}
      />
    </>
  );
}

function RecipeTable({ version }: { version: RecipeVersionRow }) {
  const withCost = version.lines.some((l) => l.cost !== undefined);
  return (
    <div className="table-scroll">
      <table className="table">
        <thead>
          <tr>
            <th>Bahan</th>
            <th className="num-col">Per porsi</th>
            {withCost && <th className="num-col">Biaya</th>}
          </tr>
        </thead>
        <tbody>
          {version.lines.map((l) => (
            <tr key={l.stockItemId}>
              <td>
                {l.stockItemName}
                {l.stockItemStatus !== 'ACTIVE' && (
                  <>
                    {' '}
                    <Badge tone="warning">{l.stockItemStatus === 'INACTIVE' ? 'Tidak dipakai' : 'Perlu setup'}</Badge>
                  </>
                )}
              </td>
              <td className="num-col">
                {fq(l.qty, l.unitName)}
                {l.unitName !== l.baseUnit && <div className="muted small">= {fq(l.qtyBase, l.baseUnit)}</div>}
              </td>
              {withCost && <td className="num-col">{l.cost !== undefined ? formatRupiahDecimal(l.cost) : '—'}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
