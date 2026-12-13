import { useState } from 'react';
import { CANCEL_REASONS, itemCancelSchema, type CancelReasonCode, type OrderItemView, type SessionDetail } from '@pos/shared';
import { errorMessage } from '../../lib/api';
import { usePosActions } from './actions';
import { formatTime } from '../../lib/format';
import { Alert, Button, Modal, TextField } from '../../components/ui';
import { DiscountForm } from './DiscountForm';
import { rp, Stepper, type PosPerms } from './common';

/** Ketuk item di tagihan: batalkan sebagian/semua dengan alasan, atau beri diskon item. */
export function ItemDialog({
  detail,
  item,
  perms,
  onChange,
  onClose,
}: {
  detail: SessionDetail;
  item: OrderItemView;
  perms: PosPerms;
  onChange: (d: SessionDetail, warning?: string | null) => void;
  onClose: () => void;
}) {
  const actions = usePosActions();
  const [mode, setMode] = useState<'cancel' | 'discount'>(perms.cancelItem ? 'cancel' : 'discount');
  const [qty, setQty] = useState(1);
  const [reasonCode, setReasonCode] = useState<CancelReasonCode | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    setError(null);
    const parsed = itemCancelSchema.safeParse({ qty, reasonCode: reasonCode ?? undefined, note });
    if (!parsed.success) {
      const e: Record<string, string> = {};
      for (const i of parsed.error.issues) e[i.path.join('.')] ??= i.message;
      return setErrors(e);
    }
    setErrors({});
    setBusy(true);
    try {
      const { detail: d, warning } = await actions.cancelItem(detail.id, item.id, { qty: parsed.data.qty, reasonCode: parsed.data.reasonCode, note: parsed.data.note ?? null });
      onChange(d, warning);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const tabs = [perms.cancelItem && 'cancel', perms.discount && 'discount'].filter(Boolean) as ('cancel' | 'discount')[];
  return (
    <Modal open title={item.name} onClose={onClose} dismissable={!busy}>
      <div className="stack">
        <p className="muted small">
          {item.activeQty} × {rp(item.unitPrice)} · Pesanan ke-{item.batchNo} · {formatTime(item.sentAt)}
          {item.note ? ` · “${item.note}”` : ''}
          {item.isDone ? ` · sudah selesai${item.doneByName ? ` (${item.doneByName})` : ''}` : ''}
        </p>
        {tabs.length > 1 && (
          <div className="tabs" role="tablist">
            <button type="button" role="tab" className="tab" aria-selected={mode === 'cancel'} onClick={() => setMode('cancel')}>
              Batalkan item
            </button>
            <button type="button" role="tab" className="tab" aria-selected={mode === 'discount'} onClick={() => setMode('discount')}>
              Diskon item
            </button>
          </div>
        )}
        {tabs.length === 0 && <Alert tone="info">Anda tidak punya izin membatalkan atau memberi diskon item.</Alert>}

        {mode === 'cancel' && perms.cancelItem && (
          <>
            {item.isDone && (
              <Alert tone="warning" title="Item ini sudah selesai dibuat">
                Pembatalan tetap bisa, tetapi akan masuk laporan pengecualian untuk Owner.
              </Alert>
            )}
            <div className="field">
              <span className="label">Jumlah yang dibatalkan</span>
              <Stepper label="jumlah dibatalkan" value={qty} min={1} max={item.activeQty} onChange={setQty} />
              <span className="help">Dari {item.activeQty} yang aktif.</span>
            </div>
            <fieldset className="fieldset">
              <legend>Alasan</legend>
              <div className="reason-grid" role="radiogroup" aria-label="Alasan pembatalan">
                {CANCEL_REASONS.map((r) => (
                  <label key={r.code} className="choice">
                    <input type="radio" name="cancel-reason" checked={reasonCode === r.code} onChange={() => setReasonCode(r.code)} />
                    <span>{r.label}</span>
                  </label>
                ))}
              </div>
              {errors.reasonCode && <span className="help error">{errors.reasonCode}</span>}
            </fieldset>
            <TextField
              label={reasonCode === 'LAINNYA' ? 'Catatan (wajib)' : 'Catatan (opsional)'}
              value={note}
              maxLength={200}
              onChange={(e) => setNote(e.target.value)}
              error={errors.note}
            />
            {error && <Alert tone="danger">{error}</Alert>}
            <div className="row end">
              <Button onClick={onClose} disabled={busy}>
                Kembali
              </Button>
              <Button variant="danger" busy={busy} onClick={() => void cancel()}>
                Batalkan {qty} item
              </Button>
            </div>
          </>
        )}

        {mode === 'discount' && perms.discount && (
          <DiscountForm
            detail={detail}
            orderItemId={item.id}
            onDone={(d) => {
              onChange(d);
              onClose();
            }}
            onCancel={onClose}
          />
        )}
      </div>
    </Modal>
  );
}
