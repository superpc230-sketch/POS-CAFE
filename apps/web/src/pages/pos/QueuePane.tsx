import { useState } from 'react';
import type { QueueItem, Station } from '@pos/shared';
import { waitLabel } from '../../lib/format';
import { Icon } from '../../components/icons';
import { Badge, Checkbox } from '../../components/ui';
import { NEW_ITEM_MINUTES } from './common';

const STATIONS: { station: Station; title: string; cls: string; icon: 'food' | 'drink' }[] = [
  { station: 'FOOD', title: 'Makanan', cls: 'food', icon: 'food' },
  { station: 'DRINK', title: 'Minuman', cls: 'drink', icon: 'drink' },
];

/**
 * Antrean dapur & bar (FIFO: yang lebih dulu dikirim di atas).
 * Item selesai tetap di tempatnya agar urutan tidak loncat (§4.2); bisa disembunyikan.
 * Penanda BARU hanya visual, tanpa suara.
 */
export function QueuePane({
  queue,
  nowMs,
  canCheck,
  pending,
  onToggle,
  onOpenSession,
}: {
  queue: QueueItem[];
  nowMs: number;
  canCheck: boolean;
  /** Centang yang sedang dikirim ke server (tampil langsung). */
  pending: ReadonlyMap<string, boolean>;
  onToggle: (item: QueueItem, checked: boolean) => void;
  onOpenSession?: ((sessionId: string) => void) | undefined;
}) {
  const [hideDone, setHideDone] = useState(false);
  return (
    <div className="queue-pane">
      <div className="pane-head">
        <h2>
          <Icon name="list" /> Antrean
        </h2>
        <Checkbox label="Sembunyikan yang selesai" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />
      </div>
      {STATIONS.map((s) => {
        const rows = queue.filter((q) => q.station === s.station);
        const waiting = rows.filter((q) => !(pending.get(q.id) ?? q.isDone) && q.cancelledQty < q.qty).length;
        const shown = hideDone ? rows.filter((q) => !(pending.get(q.id) ?? q.isDone) && q.cancelledQty < q.qty) : rows;
        return (
          <section key={s.station} className={`queue ${s.cls}`} aria-label={`Antrean ${s.title}`}>
            <div className="queue-head">
              <Icon name={s.icon} /> {s.title}
              <span className="count">{waiting} menunggu</span>
            </div>
            {shown.length === 0 && <p className="queue-empty muted small">Tidak ada antrean.</p>}
            {shown.map((q) => {
              const active = q.qty - q.cancelledQty;
              const cancelled = active === 0;
              const done = pending.get(q.id) ?? q.isDone;
              const isNew = !done && !cancelled && nowMs - new Date(q.sentAt).getTime() < NEW_ITEM_MINUTES * 60_000;
              return (
                <div key={q.id} className={`qrow${done ? ' done' : ''}${cancelled ? ' cancelled' : ''}${isNew ? ' new' : ''}`} data-testid="queue-row">
                  <button
                    type="button"
                    className="check"
                    role="checkbox"
                    aria-checked={done}
                    aria-disabled={!canCheck || cancelled}
                    aria-label={`${done ? 'Batalkan tanda selesai' : 'Tandai selesai'}: ${active} ${q.name}, ${q.place}`}
                    onClick={() => canCheck && !cancelled && onToggle(q, !done)}
                  >
                    <Icon name="check" />
                  </button>
                  <div>
                    <div className="name">
                      <span className="qty">{cancelled ? q.qty : active}×</span> {q.name}
                    </div>
                    {q.note && <div className="note-line">“{q.note}”</div>}
                    <div className="meta">
                      {onOpenSession ? (
                        <button type="button" className="link" onClick={() => onOpenSession(q.sessionId)}>
                          {q.place}
                        </button>
                      ) : (
                        <span>{q.place}</span>
                      )}
                      <span>Pesanan ke-{q.batchNo}</span>
                      {q.cancelledQty > 0 && !cancelled && <span>{q.cancelledQty} dibatalkan</span>}
                      {q.sessionStatus === 'PAID' && <span>sudah dibayar</span>}
                      {done && q.doneByName && <span>✓ {q.doneByName}</span>}
                    </div>
                  </div>
                  <div className="q-side">
                    {isNew && <Badge tone="new">BARU</Badge>}
                    {cancelled ? <Badge tone="danger">Batal</Badge> : <span className="small muted num">{waitLabel(q.sentAt, nowMs)}</span>}
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
