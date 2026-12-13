import { useState } from 'react';
import type { PosBoardResponse, SessionDetail } from '@pos/shared';
import { errorMessage } from '../../lib/api';
import { usePosActions } from './actions';
import { Icon, type IconName } from '../../components/icons';
import { Alert, Button, Modal, TextField } from '../../components/ui';
import { placeOf } from './common';

function SheetItem({ icon, label, hint, onClick, disabled }: { icon: IconName; label: string; hint?: string; onClick: () => void; disabled?: boolean }) {
  return (
    <li>
      <button type="button" className="list-row sheet-row" onClick={onClick} disabled={disabled}>
        <Icon name={icon} />
        <span className="list-main">
          <strong>{label}</strong>
          {hint && <span className="small muted">{hint}</span>}
        </span>
      </button>
    </li>
  );
}

export function MoreSheet({
  detail,
  onMove,
  onEdit,
  onCancelSession,
  onClose,
}: {
  detail: SessionDetail;
  onMove: () => void;
  onEdit: () => void;
  onCancelSession: () => void;
  onClose: () => void;
}) {
  const hasActive = detail.items.some((i) => i.activeQty > 0);
  const hasPayment = detail.payments.some((p) => p.status !== 'CANCELLED');
  const canCancel = !hasActive && !hasPayment;
  return (
    <Modal open title={`Lainnya · ${placeOf(detail)}`} onClose={onClose}>
      <ul className="list">
        {detail.kind === 'DINE_IN' && <SheetItem icon="move" label="Pindah meja" hint="Tagihan dan pesanan ikut pindah." onClick={onMove} />}
        <SheetItem icon="edit" label={detail.kind === 'DINE_IN' ? 'Ubah jumlah tamu / nama' : 'Ubah nama pelanggan'} onClick={onEdit} />
        <SheetItem
          icon="close"
          label="Batalkan tagihan"
          hint={canCancel ? 'Untuk tagihan yang terbuka tanpa pesanan aktif.' : 'Hanya bisa bila semua item sudah dibatalkan dan tidak ada pembayaran.'}
          onClick={onCancelSession}
          disabled={!canCancel}
        />
      </ul>
    </Modal>
  );
}

export function MoveDialog({ detail, board, onDone, onClose }: { detail: SessionDetail; board: PosBoardResponse; onDone: (d: SessionDetail) => void; onClose: () => void }) {
  const actions = usePosActions();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const floors = board.floors
    .map((f) => ({ ...f, tables: f.tables.filter((t) => t.id !== detail.table?.id && !t.openSession && t.isActive) }))
    .filter((f) => f.tables.length > 0);
  return (
    <Modal open size="lg" title={`Pindahkan ${placeOf(detail)} ke…`} onClose={onClose} dismissable={!busy}>
      <div className="stack">
        {floors.length === 0 && <Alert tone="info">Tidak ada meja kosong.</Alert>}
        {floors.map((f) => (
          <section key={f.id}>
            <h3 className="floor-name">{f.name}</h3>
            <div className="tables">
              {f.tables.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`tile${t.needsCleaning ? ' cleaning' : ''}`}
                  disabled={!!busy}
                  onClick={async () => {
                    setBusy(t.id);
                    setError(null);
                    try {
                      onDone(await actions.moveSession(detail.id, t.id));
                    } catch (err) {
                      setError(errorMessage(err));
                      setBusy(null);
                    }
                  }}
                >
                  <span className="code">{t.code}</span>
                  <span className="st">{busy === t.id ? 'Memindah…' : t.needsCleaning ? 'Perlu dibersihkan' : 'Kosong'}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

export function EditSessionDialog({ detail, onDone, onClose }: { detail: SessionDetail; onDone: (d: SessionDetail) => void; onClose: () => void }) {
  const actions = usePosActions();
  const [name, setName] = useState(detail.customerName ?? '');
  const [guests, setGuests] = useState(detail.guestCount ? String(detail.guestCount) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setError(null);
    const guestCount = guests === '' ? null : Number(guests);
    if (guestCount !== null && (guestCount < 1 || guestCount > 500)) return setError('Jumlah tamu harus 1–500.');
    setBusy(true);
    try {
      onDone(await actions.updateSession(detail.id, { customerName: name.trim() || null, guestCount }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title={`Ubah · ${placeOf(detail)}`}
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
        <TextField label="Nama pelanggan (opsional)" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        {detail.kind === 'DINE_IN' && (
          <TextField label="Jumlah tamu (opsional)" inputMode="numeric" value={guests} onChange={(e) => setGuests(e.target.value.replace(/\D/g, '').slice(0, 3))} />
        )}
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}
