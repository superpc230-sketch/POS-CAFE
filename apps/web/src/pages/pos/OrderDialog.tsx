import { useMemo, useState } from 'react';
import { orderBatchSchema, type MenuItemRow, type MenuResponse, type SessionDetail, type Station } from '@pos/shared';
import { ApiError, errorMessage } from '../../lib/api';
import { usePosActions } from './actions';
import { newClientId } from '../../lib/ids';
import { Icon } from '../../components/icons';
import { Alert, Button, ConfirmDialog, EmptyState, LoadState, Modal, Segmented, TextField, useToast } from '../../components/ui';
import { stockWarningText } from '../stock/common';
import { rp, Stepper } from './common';

export type OrderTarget =
  | { sessionId: string; title: string }
  | { sessionId: null; title: string; kind: 'DINE_IN'; tableId: string }
  | { sessionId: null; title: string; kind: 'TAKEAWAY' };

interface CartLine {
  key: string;
  item: MenuItemRow;
  qty: number;
  note: string;
  noteOpen: boolean;
}

const STATION_LABEL: Record<Station, string> = { FOOD: 'Makanan', DRINK: 'Minuman' };

/**
 * Pilih menu lalu kirim ke antrean dapur/bar.
 * ID tagihan & ID pesanan dibuat sekali saat dialog dibuka: bila koneksi putus lalu
 * kasir menekan "Kirim ulang", server mengenali ID yang sama sehingga tidak ada pesanan ganda.
 */
export function OrderDialog({
  target,
  menu,
  onClose,
  onSent,
}: {
  target: OrderTarget;
  menu: { data: MenuResponse | null; error: string | null; loading: boolean; reload: () => void };
  onClose: () => void;
  onSent: (d: SessionDetail) => void;
}) {
  const toast = useToast();
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cat, setCat] = useState<string>('ALL');
  const [q, setQ] = useState('');
  const [view, setView] = useState<'menu' | 'cart'>('menu');
  const [sessionId, setSessionId] = useState<string | null>(target.sessionId);
  const [openId] = useState(newClientId);
  const [batchId] = useState(newClientId);
  const [customerName, setCustomerName] = useState('');
  const [guests, setGuests] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [askDiscard, setAskDiscard] = useState(false);
  const actions = usePosActions();

  const categories = menu.data?.categories ?? [];
  const items = useMemo(() => {
    const all = menu.data?.items ?? [];
    const needle = q.trim().toLowerCase();
    return all.filter((i) => (cat === 'ALL' || i.categoryId === cat) && (!needle || i.name.toLowerCase().includes(needle)));
  }, [menu.data, cat, q]);

  const count = cart.reduce((s, l) => s + l.qty, 0);
  const total = cart.reduce((s, l) => s + l.qty * l.item.price, 0);
  const locked = busy || uncertain;

  function add(item: MenuItemRow) {
    if (locked) return;
    setCart((c) => {
      const i = c.findIndex((l) => l.item.id === item.id && l.note === '' && !l.noteOpen);
      if (i >= 0) return c.map((l, j) => (j === i ? { ...l, qty: Math.min(99, l.qty + 1) } : l));
      return [...c, { key: newClientId(), item, qty: 1, note: '', noteOpen: false }];
    });
  }
  const patch = (key: string, p: Partial<CartLine>) => setCart((c) => c.map((l) => (l.key === key ? { ...l, ...p } : l)));

  async function send() {
    setError(null);
    const payload = { id: batchId, items: cart.map((l) => ({ menuItemId: l.item.id, qty: l.qty, note: l.note.trim() || null })) };
    const parsed = orderBatchSchema.safeParse(payload);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Periksa pesanan.');
    const guestCount = guests.trim() === '' ? null : Number(guests);
    if (guestCount !== null && (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 500)) return setError('Jumlah tamu harus angka 1–500.');
    setBusy(true);
    try {
      let sid = sessionId;
      if (!sid && target.sessionId === null) {
        const opened = await actions.openSession({
          id: openId,
          kind: target.kind,
          tableId: target.kind === 'DINE_IN' ? target.tableId : null,
          customerName: customerName.trim() || null,
          guestCount,
        });
        sid = opened.id;
        setSessionId(sid);
      }
      const d = await actions.sendBatch(sid!, { id: payload.id, items: payload.items });
      // Peringatan stok tidak menghalangi pesanan; hanya memberi tahu kasir (Blueprint §7.3).
      const warn = stockWarningText(d.stockWarnings);
      if (warn) toast(warn, 'warning');
      onSent(d);
    } catch (err) {
      if (err instanceof ApiError && err.isNetwork) {
        setUncertain(true);
        setError('Koneksi terputus, pesanan mungkin belum terkirim. Tekan "Kirim ulang" saat internet kembali. Aman: pesanan tidak akan tercatat dua kali.');
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  }

  const isNew = target.sessionId === null;
  return (
    <Modal
      open
      size="xl"
      title={`Pesanan · ${target.title}`}
      onClose={() => (cart.length > 0 && !locked ? setAskDiscard(true) : !busy && onClose())}
      dismissable={!busy}
      bodyClassName="order-body"
    >
      <div className="order-tabs">
        <Segmented
          label="Tampilan"
          value={view}
          onChange={setView}
          options={[
            { value: 'menu', label: 'Menu' },
            { value: 'cart', label: `Pesanan (${count})` },
          ]}
        />
      </div>
      <div className="order-layout" data-view={view}>
        <section className="order-menu" aria-label="Daftar menu">
          <div className="order-filters">
            <label className="search">
              <Icon name="search" />
              <span className="sr-only">Cari menu</span>
              <input className="input" placeholder="Cari menu…" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            <div className="chips" role="tablist" aria-label="Kategori">
              <button type="button" role="tab" aria-selected={cat === 'ALL'} className="chip" onClick={() => setCat('ALL')}>
                Semua
              </button>
              {categories.map((c) => (
                <button key={c.id} type="button" role="tab" aria-selected={cat === c.id} className={`chip st-${c.station.toLowerCase()}`} onClick={() => setCat(c.id)}>
                  {c.name}
                </button>
              ))}
            </div>
          </div>
          <LoadState loading={menu.loading && !menu.data} error={menu.error} onRetry={menu.reload} />
          {menu.data && menu.data.items.length === 0 && (
            <EmptyState icon="cup" title="Menu masih kosong">
              Owner dapat menambah menu di Pengaturan → Menu.
            </EmptyState>
          )}
          <div className="menu-grid">
            {items.map((it) => {
              const inCart = cart.filter((l) => l.item.id === it.id).reduce((s, l) => s + l.qty, 0);
              return (
                <button key={it.id} type="button" className={`menu-tile st-${it.station.toLowerCase()}`} onClick={() => add(it)} disabled={locked}>
                  <span className="mt-name">{it.name}</span>
                  <span className="mt-price">{rp(it.price)}</span>
                  <span className="mt-st">{STATION_LABEL[it.station]}</span>
                  {inCart > 0 && (
                    <span className="mt-count" aria-label={`${inCart} di pesanan`}>
                      {inCart}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {menu.data && menu.data.items.length > 0 && items.length === 0 && <p className="muted center">Tidak ada menu yang cocok.</p>}
        </section>

        <section className="order-cart" aria-label="Pesanan baru">
          {isNew && target.sessionId === null && target.kind === 'TAKEAWAY' && (
            <TextField label="Nama pelanggan (opsional)" value={customerName} maxLength={40} onChange={(e) => setCustomerName(e.target.value)} disabled={locked} hint="Membantu memanggil pesanan takeaway." />
          )}
          {isNew && target.sessionId === null && target.kind === 'DINE_IN' && (
            <TextField label="Jumlah tamu (opsional)" inputMode="numeric" value={guests} onChange={(e) => setGuests(e.target.value.replace(/\D/g, '').slice(0, 3))} disabled={locked} />
          )}
          {cart.length === 0 ? (
            <p className="muted cart-empty">Ketuk menu di sebelah untuk menambahkan.</p>
          ) : (
            <ul className="cart-list">
              {cart.map((l) => (
                <li key={l.key} className="cart-line">
                  <div className="cl-top">
                    <span className="cl-name">
                      {l.item.name}
                      <small>{rp(l.item.price)}</small>
                    </span>
                    <span className="cl-total num">{rp(l.item.price * l.qty)}</span>
                  </div>
                  <div className="cl-actions">
                    {locked ? (
                      <span className="num">{l.qty}×</span>
                    ) : (
                      <Stepper label={`jumlah ${l.item.name}`} value={l.qty} min={0} max={99} onChange={(n) => (n === 0 ? setCart((c) => c.filter((x) => x.key !== l.key)) : patch(l.key, { qty: n }))} />
                    )}
                    {!l.noteOpen && !locked && (
                      <button type="button" className="link" onClick={() => patch(l.key, { noteOpen: true })}>
                        + Catatan
                      </button>
                    )}
                  </div>
                  {l.noteOpen && (
                    <TextField
                      label="Catatan untuk dapur/bar"
                      value={l.note}
                      maxLength={120}
                      onChange={(e) => patch(l.key, { note: e.target.value })}
                      disabled={locked}
                      placeholder="mis. tidak pedas, es sedikit"
                      autoFocus
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="cart-foot">
            {error && <Alert tone={uncertain ? 'warning' : 'danger'}>{error}</Alert>}
            <div className="r tot">
              <span>{count} item</span>
              <span className="num">{rp(total)}</span>
            </div>
            <Button variant="primary" className="btn-pos" block busy={busy} disabled={cart.length === 0} icon="check" onClick={() => void send()}>
              {uncertain ? 'Kirim ulang' : 'Kirim ke dapur/bar'}
            </Button>
          </div>
        </section>
      </div>
      <ConfirmDialog
        open={askDiscard}
        title="Buang pesanan ini?"
        message="Menu yang sudah dipilih belum dikirim dan akan dibuang."
        confirmLabel="Buang"
        tone="danger"
        onConfirm={async () => onClose()}
        onClose={() => setAskDiscard(false)}
      />
    </Modal>
  );
}
