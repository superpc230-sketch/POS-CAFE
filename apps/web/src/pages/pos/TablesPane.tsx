import { Link } from 'react-router';
import type { FloorRow, OpenSessionSummary, PosBoardResponse, TableRow, TableStatus } from '@pos/shared';
import { Icon } from '../../components/icons';
import { Button, EmptyState } from '../../components/ui';
import { formatTime } from '../../lib/format';
import { rp } from './common';

const STATUS: Record<TableStatus, { label: string; cls: string }> = {
  AVAILABLE: { label: 'Kosong', cls: '' },
  OCCUPIED: { label: 'Terisi', cls: 'occupied' },
  RESERVED: { label: 'Dipesan', cls: 'reserved' },
  NEEDS_CLEANING: { label: 'Perlu dibersihkan', cls: 'cleaning' },
};

export function TablesPane({
  board,
  selectedTableId,
  selectedSessionId,
  canOrder,
  isOwner,
  onTable,
  onTakeaway,
  onNewTakeaway,
}: {
  board: PosBoardResponse;
  selectedTableId: string | null;
  selectedSessionId: string | null;
  canOrder: boolean;
  isOwner: boolean;
  onTable: (t: TableRow) => void;
  onTakeaway: (s: OpenSessionSummary) => void;
  onNewTakeaway: () => void;
}) {
  const floors = board.floors.filter((f: FloorRow) => f.tables.length > 0);
  return (
    <div className="tables-pane">
      <div className="pane-head">
        <h2>
          <Icon name="table" /> Meja
        </h2>
      </div>
      {floors.length === 0 && (
        <EmptyState icon="table" title="Belum ada meja">
          {isOwner ? <Link to="/pengaturan/meja">Tambah lantai & meja</Link> : 'Minta Owner menambah meja.'}
        </EmptyState>
      )}
      {floors.map((f) => (
        <section key={f.id} aria-label={f.name}>
          {floors.length > 1 && <h3 className="floor-name">{f.name}</h3>}
          <div className="tables">
            {f.tables.map((t) => {
              const st = STATUS[t.status];
              const selected = t.id === selectedTableId || (!!t.openSession && t.openSession.id === selectedSessionId);
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`tile ${st.cls}${selected ? ' selected' : ''}`}
                  aria-pressed={selected}
                  aria-label={`Meja ${t.code}, ${st.label}${t.openSession ? `, ${rp(t.openSession.total)}` : ''}${t.booking ? `, booking jam ${formatTime(t.booking.startAt)}` : ''}`}
                  onClick={() => onTable(t)}
                >
                  <span className="code">{t.code}</span>
                  <span className="st">{st.label}</span>
                  {t.openSession && <span className="amt num">{rp(t.openSession.total)}</span>}
                  {t.openSession && t.openSession.pendingQris > 0 && <span className="tile-flag">QRIS</span>}
                  {t.booking && (
                    <span className="tile-booking" title={`Booking ${t.booking.code}: ${t.booking.customerName}`}>
                      <Icon name="calendar" /> {formatTime(t.booking.startAt)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      ))}

      <div className="pane-head takeaway-head">
        <h2>
          <Icon name="bag" /> Takeaway
        </h2>
        {canOrder && (
          <Button variant="secondary" icon="plus" onClick={onNewTakeaway}>
            Takeaway baru
          </Button>
        )}
      </div>
      {board.takeaways.length === 0 ? (
        <p className="muted small">Tidak ada takeaway yang belum dibayar.</p>
      ) : (
        <div className="takeaways">
          {board.takeaways.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`tile wide occupied${s.id === selectedSessionId ? ' selected' : ''}`}
              aria-pressed={s.id === selectedSessionId}
              onClick={() => onTakeaway(s)}
            >
              <span className="code">{s.customerName ?? 'Takeaway'}</span>
              <span className="st">
                {s.billNo} · {s.itemCount} item
              </span>
              <span className="amt num">{rp(s.total)}</span>
              {s.pendingQris > 0 && <span className="tile-flag">QRIS</span>}
            </button>
          ))}
        </div>
      )}

      <div className="legend" aria-label="Keterangan warna">
        <span>
          <i /> Kosong
        </span>
        <span>
          <i className="occupied" /> Terisi
        </span>
        <span>
          <i className="reserved" /> Dipesan (booking)
        </span>
        <span>
          <i className="cleaning" /> Perlu dibersihkan
        </span>
      </div>
    </div>
  );
}
