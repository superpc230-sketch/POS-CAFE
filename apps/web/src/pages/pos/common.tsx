import { useEffect, useState, type ReactNode } from 'react';
import { formatRupiah, type SessionDetail, type SessionKind } from '@pos/shared';
import { can, useMe } from '../../lib/auth';
import { errorMessage } from '../../lib/api';
import { Alert, Button, Modal, TextField } from '../../components/ui';

export const rp = (n: number) => formatRupiah(n, true);
export const minusRp = (n: number) => (n > 0 ? `−${formatRupiah(n, true)}` : formatRupiah(0, true));

/** Item dianggap "BARU" selama 3 menit setelah dikirim (PROPOSED, bisa diubah). */
export const NEW_ITEM_MINUTES = 3;

export function placeLabel(kind: SessionKind, tableCode: string | null | undefined, customerName: string | null | undefined) {
  if (kind === 'DINE_IN') return `Meja ${tableCode ?? '?'}`;
  return customerName ? `Takeaway · ${customerName}` : 'Takeaway';
}
export const placeOf = (d: Pick<SessionDetail, 'kind' | 'table' | 'customerName'>) => placeLabel(d.kind, d.table?.code, d.customerName);

export interface PosPerms {
  order: boolean;
  check: boolean;
  cancelItem: boolean;
  pay: boolean;
  verify: boolean;
  discount: boolean;
  history: boolean;
  reports: boolean;
  /** Boleh membuka detail tagihan (bukan hanya antrean). */
  viewBill: boolean;
}

export function usePosPerms(): PosPerms {
  const me = useMe();
  const c = (p: string) => can(me, p);
  const p = {
    order: c('pos.order.manage'),
    check: c('pos.queue.check'),
    cancelItem: c('pos.item.cancel'),
    pay: c('pos.payment.take'),
    verify: c('pos.qris.verify'),
    discount: c('pos.discount.give'),
    history: c('pos.history.view'),
    reports: c('pos.reports.view'),
  };
  return { ...p, viewBill: p.order || p.pay || p.history || p.reports };
}

/** Dialog yang mewajibkan alasan (minimal 3 karakter); alasan tercatat di audit. */
export function ReasonDialog({
  open,
  title,
  message,
  label = 'Alasan',
  confirmLabel,
  tone = 'danger',
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: ReactNode;
  message?: ReactNode;
  label?: string;
  confirmLabel: string;
  tone?: 'primary' | 'danger';
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setReason('');
      setError(null);
    }
  }, [open]);
  const tooShort = reason.trim().length < 3;
  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Kembali
          </Button>
          <Button
            variant={tone}
            busy={busy}
            disabled={tooShort}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onConfirm(reason.trim());
                onClose();
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="stack">
        {message && <div>{message}</div>}
        <TextField label={label} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} hint="Wajib diisi, minimal 3 karakter. Tercatat di catatan aktivitas." autoFocus />
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

/** Tombol tambah/kurang jumlah yang besar untuk layar sentuh. */
export function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" className="btn btn-secondary icon-btn" aria-label={`Kurangi ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        −
      </button>
      <output className="num" aria-live="polite">
        {value}
      </output>
      <button type="button" className="btn btn-secondary icon-btn" aria-label={`Tambah ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        +
      </button>
    </div>
  );
}
