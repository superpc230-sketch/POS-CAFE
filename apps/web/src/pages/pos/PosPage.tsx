import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { deriveBoard, type MenuResponse, type OrderItemView, type PaymentView, type PosBoardResponse, type QueueItem, type SessionDetail, type TableRow } from '@pos/shared';
import { api, ApiError, errorMessage } from '../../lib/api';
import { canAny, useAuth, useMe } from '../../lib/auth';
import { Link } from 'react-router';
import type { PosEngine } from '../../offline/engine';
import { localActions, PosActionsContext, remoteActions, usePosActions } from './actions';
import { formatTime } from '../../lib/format';
import { usePoll } from '../../lib/poll';
import { Icon } from '../../components/icons';
import { Alert, Badge, Button, ConfirmDialog, EmptyState, Modal, Spinner, useLoad, useToast } from '../../components/ui';
import { newClientId } from '../../lib/ids';
import { BillView } from './BillView';
import { DiscountForm } from './DiscountForm';
import { ItemDialog } from './ItemDialog';
import { OrderDialog, type OrderTarget } from './OrderDialog';
import { PaymentDialog } from './PaymentDialog';
import { QueuePane } from './QueuePane';
import { usePrinter, type PrintKind } from './Receipt';
import { EditSessionDialog, MoreSheet, MoveDialog } from './SessionDialogs';
import { TablesPane } from './TablesPane';
import { placeOf, ReasonDialog, rp, usePosPerms } from './common';

type Dialog =
  | { type: 'order'; target: OrderTarget }
  | { type: 'pay' }
  | { type: 'deposit' }
  | { type: 'item'; item: OrderItemView }
  | { type: 'billDiscount' }
  | { type: 'removeDiscount'; discountId: string }
  | { type: 'cancelPayment'; payment: PaymentView }
  | { type: 'more' }
  | { type: 'move' }
  | { type: 'edit' }
  | { type: 'cancelSession' }
  | null;

type View = 'tables' | 'bill' | 'queue';

interface BoardSource {
  data: PosBoardResponse | null;
  error: string | null;
  reload: () => Promise<void>;
}
interface MenuSource {
  data: MenuResponse | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}
interface DetailSource {
  data: SessionDetail | null;
  error: string | null;
  reload: () => Promise<void>;
  setData: (d: SessionDetail | null) => void;
}
type UseDetail = (sessionId: string | null, enabled: boolean) => DetailSource;

/**
 * Layar kasir terpadu (tablet landscape): meja & takeaway | tagihan | antrean dapur/bar.
 * Di layar sempit (HP) ketiganya menjadi tab.
 * - Perangkat biasa: langsung ke server, diperbarui setiap 5 detik.
 * - Tablet POS offline: lewat antrean di tablet, tetap bisa dipakai saat internet mati.
 */
export function PosPage() {
  const { tablet } = useAuth();
  return tablet ? <LocalPos key="local" engine={tablet} /> : <RemotePos key="remote" />;
}

function useRemoteDetail(sessionId: string | null, enabled: boolean): DetailSource {
  return usePoll(() => (sessionId && enabled ? api.get<SessionDetail>(`/pos/sessions/${sessionId}`) : Promise.resolve(null)), 5000, [sessionId]);
}

function RemotePos() {
  const perms = usePosPerms();
  const board = usePoll(() => api.get<PosBoardResponse>('/pos/board'), 5000);
  const menu = useLoad(() => (perms.order ? api.get<MenuResponse>('/pos/menu') : Promise.resolve(null)));
  return (
    <PosActionsContext.Provider value={remoteActions}>
      <PosScreen board={board} menu={menu} useDetail={useRemoteDetail} />
    </PosActionsContext.Provider>
  );
}

function useEngineVersion(engine: PosEngine): number {
  const subscribe = useCallback((fn: () => void) => engine.subscribe(fn), [engine]);
  return useSyncExternalStore(subscribe, () => engine.version);
}

function useLocalDetail(sessionId: string | null, enabled: boolean): DetailSource {
  const { tablet } = useAuth();
  const engine = tablet!;
  useEngineVersion(engine);
  const data = sessionId && enabled ? (engine.state?.sessions[sessionId] ?? null) : null;
  const error = sessionId && enabled && engine.state && !data ? 'Tagihan ini tidak ada di tablet (mungkin sudah lama ditutup).' : null;
  return { data, error, reload: async () => undefined, setData: () => undefined };
}

function LocalPos({ engine }: { engine: PosEngine }) {
  const actions = useMemo(() => localActions(engine), [engine]);
  const version = useEngineVersion(engine);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    engine.setActiveView(true);
    const t = setInterval(() => setTick((x) => x + 1), 15_000);
    return () => {
      engine.setActiveView(false);
      clearInterval(t);
    };
  }, [engine]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const data = useMemo(() => (engine.state ? deriveBoard(engine.state, engine.now().toISOString()) : null), [engine, version, tick]);
  const reload = useCallback(async () => {
    await engine.refreshSnapshot(true).catch(() => undefined);
  }, [engine]);
  const board: BoardSource = {
    data,
    error: data ? null : engine.status.online ? null : 'Tablet ini belum punya data kasir. Sambungkan internet sebentar supaya menu, meja, dan tagihan termuat.',
    reload,
  };
  const menu: MenuSource = { data: engine.state?.menu ?? null, error: null, loading: !engine.state, reload: () => void reload() };
  return (
    <PosActionsContext.Provider value={actions}>
      <PosScreen board={board} menu={menu} useDetail={useLocalDetail} />
    </PosActionsContext.Provider>
  );
}

function PosScreen({ board, menu, useDetail }: { board: BoardSource; menu: MenuSource; useDetail: UseDetail }) {
  const me = useMe();
  const perms = usePosPerms();
  const toast = useToast();
  const actions = usePosActions();
  const [sel, setSel] = useState<{ tableId: string | null; sessionId: string | null }>({ tableId: null, sessionId: null });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [view, setView] = useState<View>(perms.viewBill ? 'tables' : 'queue');
  const [pendingChecks, setPendingChecks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const printer = usePrinter(me.user.displayName);

  // Jam server: label "BARU" & lama menunggu tidak terpengaruh jam tablet yang salah.
  const offset = useRef(0);
  useEffect(() => {
    if (board.data) offset.current = Date.parse(board.data.serverTime) - Date.now();
  }, [board.data]);
  const nowMs = Date.now() + offset.current;

  const tables = useMemo(() => board.data?.floors.flatMap((f) => f.tables.map((t) => ({ ...t, floorName: f.name }))) ?? [], [board.data]);
  const selectedTable = sel.tableId ? (tables.find((t) => t.id === sel.tableId) ?? null) : null;
  const sessionId = sel.sessionId ?? selectedTable?.openSession?.id ?? null;
  const reservedNow = !!selectedTable?.booking?.lockedNow && !selectedTable.openSession;
  const canBooking = canAny(me, ['booking.manage', 'karaoke.operate']);
  const detailPoll = useDetail(sessionId, perms.viewBill);
  const detail = detailPoll.data && detailPoll.data.id === sessionId ? detailPoll.data : null;
  // Tagihan yang dipilih hilang dan meja sudah dipakai tagihan lain (mis. aksi tablet ditolak
  // karena konflik) → tampilkan tagihan yang sekarang ada di meja itu.
  const tableSession = selectedTable?.openSession?.id ?? null;
  useEffect(() => {
    if (detailPoll.error && sel.sessionId && tableSession && tableSession !== sel.sessionId) setSel((s) => ({ ...s, sessionId: null }));
  }, [detailPoll.error, sel.sessionId, tableSession]);

  function apply(d: SessionDetail) {
    setSel((s) => ({ tableId: d.table?.id ?? (s.sessionId === d.id ? s.tableId : null), sessionId: d.id }));
    detailPoll.setData(d);
    void board.reload();
  }

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      toast(errorMessage(err), 'danger');
      if (err instanceof ApiError && err.status === 409) void detailPoll.reload();
    } finally {
      setBusy(null);
    }
  }

  async function print(kind: PrintKind, id = detail?.id) {
    if (!id) return;
    const d = await printer.print(id, kind);
    detailPoll.setData(d);
  }

  async function setCleaning(tableId: string, needsCleaning: boolean) {
    await actions.setCleaning(tableId, needsCleaning);
    await board.reload();
  }

  async function toggleCheck(q: QueueItem, checked: boolean) {
    setPendingChecks((m) => new Map(m).set(q.id, checked));
    try {
      await actions.checkItem(q.sessionId, q.id, checked);
      await board.reload();
      if (detail?.id === q.sessionId) void detailPoll.reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setPendingChecks((m) => {
        const n = new Map(m);
        n.delete(q.id);
        return n;
      });
    }
  }

  function selectTable(t: TableRow) {
    setSel({ tableId: t.id, sessionId: t.openSession?.id ?? null });
    setView('bill');
  }
  function selectSession(id: string) {
    setSel({ tableId: null, sessionId: id });
    setView('bill');
  }

  if (!board.data) {
    return <div className="pos-loading">{board.error ? <Alert tone="danger" title="Layar kasir gagal dimuat">{board.error}</Alert> : <Spinner label="Membuka layar kasir…" />}</div>;
  }

  const queueCount = board.data.queue.filter((q) => !(pendingChecks.get(q.id) ?? q.isDone) && q.cancelledQty < q.qty).length;

  return (
    <div className={`pos${perms.viewBill ? '' : ' queue-only'}`} data-view={view}>
      {perms.viewBill && (
        <div className="pos-tabs" role="tablist" aria-label="Bagian layar kasir">
          <button type="button" role="tab" aria-selected={view === 'tables'} onClick={() => setView('tables')}>
            Meja
          </button>
          <button type="button" role="tab" aria-selected={view === 'bill'} onClick={() => setView('bill')}>
            Tagihan
          </button>
          <button type="button" role="tab" aria-selected={view === 'queue'} onClick={() => setView('queue')}>
            Antrean {queueCount > 0 && <span className="tab-count">{queueCount}</span>}
          </button>
        </div>
      )}
      {board.error && (
        <div className="pos-stale" role="status">
          <Icon name="wifiOff" /> Data belum diperbarui: {board.error}
        </div>
      )}
      <div className="pos-body">
        {perms.viewBill && (
          <div className="pane pane-tables">
            <TablesPane
              board={board.data}
              selectedTableId={sel.tableId}
              selectedSessionId={sessionId}
              canOrder={perms.order}
              isOwner={me.user.isOwner}
              onTable={selectTable}
              onTakeaway={(s) => selectSession(s.id)}
              onNewTakeaway={() => setDialog({ type: 'order', target: { sessionId: null, kind: 'TAKEAWAY', title: 'Takeaway baru' } })}
            />
          </div>
        )}

        {perms.viewBill && (
          <div className="pane pane-bill">
            <div className="bill">
              {!sessionId && !selectedTable && (
                <EmptyState icon="receipt" title="Pilih meja atau takeaway">
                  Tagihan akan tampil di sini.
                </EmptyState>
              )}

              {!sessionId && selectedTable && (
                <>
                  <div className="bill-head">
                    <div className="t">Meja {selectedTable.code}</div>
                    <div className="m">
                      {selectedTable.floorName} · {reservedNow ? 'Dipesan' : selectedTable.needsCleaning ? 'Perlu dibersihkan' : 'Kosong'}
                    </div>
                  </div>
                  <div className="bill-items bill-free">
                    {selectedTable.booking && (
                      <Alert tone={reservedNow ? 'warning' : 'info'} title={reservedNow ? 'Meja ini sedang dipesan' : 'Ada booking hari ini'}>
                        {selectedTable.booking.code} · {selectedTable.booking.customerName} · {formatTime(selectedTable.booking.startAt)}–{formatTime(selectedTable.booking.endAt)}.{' '}
                        {reservedNow
                          ? 'Saat pelanggan datang, buka tagihannya dari menu Booking (tombol “Pelanggan datang”).'
                          : 'Meja boleh dipakai sekarang, tetapi harus kosong sebelum waktu persiapan booking.'}{' '}
                        {canBooking && <Link to="/booking">Buka menu Booking</Link>}
                      </Alert>
                    )}
                    {selectedTable.needsCleaning && (
                      <Alert tone="warning" title="Meja ini perlu dibersihkan">
                        Tanda ini hilang otomatis saat meja dipakai lagi.
                      </Alert>
                    )}
                    {perms.order && !reservedNow && (
                      <Button
                        variant="primary"
                        className="btn-pos"
                        icon="plus"
                        onClick={() => setDialog({ type: 'order', target: { sessionId: null, kind: 'DINE_IN', tableId: selectedTable.id, title: `Meja ${selectedTable.code}` } })}
                      >
                        Buka meja & pesan
                      </Button>
                    )}
                    {perms.order && (
                      <Button busy={busy === 'clean'} onClick={() => void run('clean', () => setCleaning(selectedTable.id, !selectedTable.needsCleaning))}>
                        {selectedTable.needsCleaning ? 'Sudah bersih' : 'Tandai perlu dibersihkan'}
                      </Button>
                    )}
                  </div>
                </>
              )}

              {sessionId && !detail && (
                <div className="bill-items">{detailPoll.error ? <Alert tone="danger">{detailPoll.error}</Alert> : <Spinner />}</div>
              )}

              {detail && (
                <>
                  <div className="bill-head">
                    <div className="bill-head-row">
                      <div className="t">
                        {placeOf(detail)}
                        {detail.status === 'PAID' && <Badge tone="success">Lunas</Badge>}
                        {detail.status === 'CANCELLED' && <Badge tone="neutral">Dibatalkan</Badge>}
                      </div>
                      <div className="row">
                        {detail.status === 'OPEN' && perms.order && (
                          <Button variant="ghost" className="icon-btn" aria-label="Lainnya" title="Lainnya" onClick={() => setDialog({ type: 'more' })}>
                            <span aria-hidden className="dots">
                              ⋯
                            </span>
                          </Button>
                        )}
                        <Button variant="ghost" className="icon-btn" aria-label="Tutup tagihan dari layar" title="Tutup" onClick={() => setSel({ tableId: null, sessionId: null })}>
                          <Icon name="close" />
                        </Button>
                      </div>
                    </div>
                    <div className="m">
                      No. {detail.billNo} · buka {formatTime(detail.openedAt)}
                      {detail.openedByName ? ` oleh ${detail.openedByName}` : ''}
                      {detail.guestCount ? ` · ${detail.guestCount} tamu` : ''}
                      {detail.kind === 'DINE_IN' && detail.customerName ? ` · ${detail.customerName}` : ''}
                    </div>
                    {detail.status === 'CANCELLED' && detail.cancelReason && <div className="m">Alasan batal: {detail.cancelReason}</div>}
                  </div>
                  <div className="bill-items">
                    <BillView
                      d={detail}
                      onItem={perms.cancelItem || perms.discount ? (item) => setDialog({ type: 'item', item }) : undefined}
                      onRemoveDiscount={perms.discount ? (discountId) => setDialog({ type: 'removeDiscount', discountId }) : undefined}
                      onVerify={perms.verify ? (p) => void run(`verify-${p.id}`, async () => apply(await actions.verifyPayment(detail.id, p.id))) : undefined}
                      onCancelPayment={perms.pay ? (payment) => setDialog({ type: 'cancelPayment', payment }) : undefined}
                    />
                  </div>
                  <BillActions
                    detail={detail}
                    perms={perms}
                    busy={busy}
                    onOrder={() => setDialog({ type: 'order', target: { sessionId: detail.id, title: placeOf(detail) } })}
                    onDiscount={() => setDialog({ type: 'billDiscount' })}
                    onPay={() => setDialog({ type: 'pay' })}
                    onDeposit={() => setDialog({ type: 'deposit' })}
                    onSettleZero={() => void run('settle', async () => apply(await actions.settleZero(detail.id)))}
                    onPrint={(kind) => void run(`print-${kind}`, () => print(kind))}
                    onNeedsCleaning={
                      detail.status === 'PAID' && detail.table && perms.order
                        ? () =>
                            void run('clean', async () => {
                              await setCleaning(detail.table!.id, true);
                              toast(`Meja ${detail.table!.code} ditandai perlu dibersihkan.`);
                            })
                        : undefined
                    }
                  />
                </>
              )}
            </div>
          </div>
        )}

        <div className="pane pane-queue">
          <QueuePane
            queue={board.data.queue}
            nowMs={nowMs}
            canCheck={perms.check}
            pending={pendingChecks}
            onToggle={(q, c) => void toggleCheck(q, c)}
            onOpenSession={perms.viewBill ? selectSession : undefined}
          />
        </div>
      </div>

      {dialog?.type === 'order' && (
        <OrderDialog
          target={dialog.target}
          menu={menu}
          onClose={() => setDialog(null)}
          onSent={(d) => {
            apply(d);
            setDialog(null);
            setView('bill');
            toast('Pesanan dikirim ke dapur/bar.');
          }}
        />
      )}
      {dialog?.type === 'pay' && detail && (
        <PaymentDialog
          detail={detail}
          perms={perms}
          onChange={apply}
          onClose={() => setDialog(null)}
          onPrint={(d) => print('RECEIPT', d.id)}
          onNeedsCleaning={async (d) => {
            if (d.table) await setCleaning(d.table.id, true);
          }}
        />
      )}
      {dialog?.type === 'deposit' && detail?.booking && (
        <ConfirmDialog
          open
          title="Pakai DP booking?"
          message={
            <div className="stack">
              <p>
                DP booking {detail.booking.code} ({detail.booking.customerName}) dipakai untuk membayar tagihan ini sebesar{' '}
                <b>{rp(Math.min(detail.booking.depositAvailable, detail.payment.remaining))}</b>.
              </p>
              <p className="muted small">
                DP dicatat sebagai pembayaran (bukan diskon). Bila tagihan lebih besar, sisanya dibayar tunai/QRIS. Bila DP lebih besar, sisa DP diputuskan Owner di menu
                Booking.
              </p>
            </div>
          }
          confirmLabel="Pakai DP"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const d = await actions.applyDeposit(detail.id, { paymentId: newClientId(), expectedTotal: detail.totals.total });
            apply(d);
            toast(d.status === 'PAID' ? 'DP dipakai. Tagihan lunas.' : `DP dipakai. Sisa tagihan ${rp(d.payment.remaining)}.`);
          }}
        />
      )}
      {dialog?.type === 'item' && detail && (
        <ItemDialog
          detail={detail}
          item={detail.items.find((i) => i.id === dialog.item.id) ?? dialog.item}
          perms={perms}
          onChange={(d, warning) => {
            apply(d);
            toast(warning ?? 'Tagihan diperbarui.', warning ? 'warning' : 'success');
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'billDiscount' && detail && (
        <Modal open title={`Diskon tagihan · ${placeOf(detail)}`} onClose={() => setDialog(null)}>
          <DiscountForm
            detail={detail}
            orderItemId={null}
            onDone={(d) => {
              apply(d);
              setDialog(null);
              toast('Diskon diterapkan.');
            }}
            onCancel={() => setDialog(null)}
          />
        </Modal>
      )}
      <ReasonDialog
        open={dialog?.type === 'removeDiscount'}
        title="Hapus diskon?"
        message="Total tagihan akan dihitung ulang tanpa diskon ini."
        confirmLabel="Hapus diskon"
        onConfirm={async (reason) => {
          if (dialog?.type !== 'removeDiscount') return;
          if (!detail) return;
          apply(await actions.removeDiscount(detail.id, dialog.discountId, reason));
          toast('Diskon dihapus.');
        }}
        onClose={() => setDialog(null)}
      />
      <ReasonDialog
        open={dialog?.type === 'cancelPayment'}
        title="Batalkan pembayaran QRIS?"
        message={dialog?.type === 'cancelPayment' ? `QRIS ${rp(dialog.payment.amount)} dibatalkan (mis. pelanggan gagal bayar). Data tetap tersimpan dengan status dibatalkan.` : null}
        confirmLabel="Batalkan pembayaran"
        onConfirm={async (reason) => {
          if (dialog?.type !== 'cancelPayment') return;
          if (!detail) return;
          apply(await actions.cancelPayment(detail.id, dialog.payment.id, reason));
        }}
        onClose={() => setDialog(null)}
      />
      {dialog?.type === 'more' && detail && (
        <MoreSheet
          detail={detail}
          onMove={() => setDialog({ type: 'move' })}
          onEdit={() => setDialog({ type: 'edit' })}
          onCancelSession={() => setDialog({ type: 'cancelSession' })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'move' && detail && (
        <MoveDialog
          detail={detail}
          board={board.data}
          onDone={(d) => {
            apply(d);
            setDialog(null);
            toast(`Dipindah ke Meja ${d.table?.code ?? ''}.`);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'edit' && detail && (
        <EditSessionDialog
          detail={detail}
          onDone={(d) => {
            apply(d);
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      <ReasonDialog
        open={dialog?.type === 'cancelSession'}
        title="Batalkan tagihan?"
        message="Tagihan kosong ini ditutup dengan status dibatalkan. Datanya tetap tersimpan di riwayat."
        confirmLabel="Batalkan tagihan"
        onConfirm={async (reason) => {
          if (!detail) return;
          apply(await actions.cancelSession(detail.id, reason));
          toast('Tagihan dibatalkan.');
        }}
        onClose={() => setDialog(null)}
      />
      {printer.node}
    </div>
  );
}

function BillActions({
  detail,
  perms,
  busy,
  onOrder,
  onDiscount,
  onPay,
  onDeposit,
  onSettleZero,
  onPrint,
  onNeedsCleaning,
}: {
  detail: SessionDetail;
  perms: ReturnType<typeof usePosPerms>;
  busy: string | null;
  onOrder: () => void;
  onDiscount: () => void;
  onPay: () => void;
  onDeposit: () => void;
  onSettleZero: () => void;
  onPrint: (kind: PrintKind) => void;
  onNeedsCleaning: (() => void) | undefined;
}) {
  const hasActive = detail.items.some((i) => i.activeQty > 0);
  const depositUsable = detail.status === 'OPEN' && hasActive ? Math.min(detail.booking?.depositAvailable ?? 0, detail.payment.remaining) : 0;
  if (detail.status === 'PAID') {
    return (
      <div className="bill-actions">
        <Button icon="print" busy={busy === 'print-RECEIPT'} onClick={() => onPrint('RECEIPT')}>
          Cetak struk
        </Button>
        {onNeedsCleaning && (
          <Button busy={busy === 'clean'} onClick={onNeedsCleaning}>
            Meja perlu dibersihkan
          </Button>
        )}
      </div>
    );
  }
  if (detail.status !== 'OPEN') return null;
  return (
    <div className="bill-actions">
      {perms.order && (
        <Button icon="plus" onClick={onOrder}>
          Tambah pesanan
        </Button>
      )}
      {perms.discount && (
        <Button icon="percent" onClick={onDiscount} disabled={!hasActive}>
          Diskon
        </Button>
      )}
      <Button icon="print" busy={busy === 'print-BILL'} onClick={() => onPrint('BILL')} disabled={!hasActive}>
        Cetak tagihan
      </Button>
      {perms.pay && depositUsable > 0 && (
        <Button variant="secondary" className="span-all" icon="wallet" onClick={onDeposit}>
          Pakai DP booking {rp(depositUsable)}
        </Button>
      )}
      {perms.pay &&
        (hasActive && detail.totals.total === 0 ? (
          <Button variant="primary" className="btn-pos span-all" busy={busy === 'settle'} onClick={onSettleZero}>
            Tutup tagihan Rp0
          </Button>
        ) : (
          <Button variant="primary" className="btn-pos span-all" icon="wallet" onClick={onPay} disabled={!hasActive}>
            {detail.payment.remaining === 0 && detail.payment.pending > 0 ? 'Cek pembayaran QRIS' : `Bayar ${rp(detail.payment.remaining)}`}
          </Button>
        ))}
    </div>
  );
}
