import { useState } from 'react';
import { computeBill, discountCreateSchema, percentToBasisPoints, type DiscountKind, type SessionDetail } from '@pos/shared';
import { errorMessage } from '../../lib/api';
import { usePosActions } from './actions';
import { Alert, Button, MoneyInput, Segmented, TextField } from '../../components/ui';
import { minusRp, rp } from './common';

/** Masukan untuk hitungan tagihan dari detail sesi (sama persis dengan hitungan server). */
export function billInputs(d: SessionDetail) {
  return {
    items: d.items.map((i) => ({ id: i.id, qty: i.qty, cancelledQty: i.cancelledQty, unitPrice: i.unitPrice })),
    discounts: d.discounts
      .filter((x) => x.status === 'ACTIVE')
      .map((x) => ({ id: x.id, orderItemId: x.orderItemId, kind: x.kind, value: x.kind === 'PERCENT' ? percentToBasisPoints(x.value) : x.value })),
    tax: { enabled: d.tax.enabled, basisPoints: percentToBasisPoints(d.tax.ratePercent), base: d.tax.base },
  };
}

/**
 * Diskon untuk seluruh tagihan (orderItemId = null) atau satu item.
 * Batas diskon belum ditetapkan Owner (K9), jadi aplikasi tidak membatasi selain tidak boleh melebihi harga.
 * Alasan wajib diisi dan tercatat di audit.
 */
export function DiscountForm({ detail, orderItemId, onDone, onCancel }: { detail: SessionDetail; orderItemId: string | null; onDone: (d: SessionDetail) => void; onCancel: () => void }) {
  const actions = usePosActions();
  const [kind, setKind] = useState<DiscountKind>('PERCENT');
  const [percent, setPercent] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const existing = detail.discounts.find((x) => x.status === 'ACTIVE' && x.orderItemId === orderItemId);
  const value = kind === 'PERCENT' ? (percent.trim() === '' ? NaN : Number(percent.replace(',', '.'))) : (amount ?? NaN);
  const parsed = discountCreateSchema.safeParse({ orderItemId, kind, value, reason });

  let preview: { cut: number; total: number } | null = null;
  if (!existing && Number.isFinite(value) && value > 0 && (kind === 'AMOUNT' || value <= 100)) {
    const base = billInputs(detail);
    const id = 'preview';
    try {
      const r = computeBill(base.items, [...base.discounts, { id, orderItemId, kind, value: kind === 'PERCENT' ? percentToBasisPoints(value) : value }], base.tax);
      preview = { cut: r.discounts.find((x) => x.id === id)?.amount ?? 0, total: r.total };
    } catch {
      preview = null;
    }
  }

  if (existing) {
    return (
      <div className="stack">
        <Alert tone="info" title="Sudah ada diskon">
          {existing.kind === 'PERCENT' ? `${String(existing.value).replace('.', ',')}%` : rp(existing.value)} ({minusRp(existing.amount)}) · {existing.reason}. Hapus diskon itu dulu dari tagihan bila ingin menggantinya.
        </Alert>
        <div className="row end">
          <Button onClick={onCancel}>Kembali</Button>
        </div>
      </div>
    );
  }

  async function submit() {
    setError(null);
    if (!parsed.success) {
      const e: Record<string, string> = {};
      for (const i of parsed.error.issues) e[i.path.join('.')] ??= i.message;
      setErrors(e);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      onDone(await actions.addDiscount(detail.id, { orderItemId: parsed.data.orderItemId ?? null, kind: parsed.data.kind, value: parsed.data.value, reason: parsed.data.reason }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <Segmented
        label="Jenis diskon"
        value={kind}
        onChange={setKind}
        options={[
          { value: 'PERCENT', label: 'Persen (%)' },
          { value: 'AMOUNT', label: 'Nominal (Rp)' },
        ]}
      />
      {kind === 'PERCENT' ? (
        <TextField label="Diskon (%)" inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value.replace(/[^\d.,]/g, '').slice(0, 6))} error={errors.value} autoFocus />
      ) : (
        <MoneyInput label="Potongan" value={amount} onChange={setAmount} error={errors.value} autoFocus />
      )}
      <TextField label="Alasan diskon" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} error={errors.reason} hint="Wajib, mis. promo member, kompensasi pesanan lama." />
      {preview && (
        <div className="preview-box" aria-live="polite">
          <div className="r">
            <span>Potongan</span>
            <b>{minusRp(preview.cut)}</b>
          </div>
          <div className="r">
            <span>Total tagihan menjadi</span>
            <b>{rp(preview.total)}</b>
          </div>
        </div>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="row end">
        <Button onClick={onCancel} disabled={busy}>
          Kembali
        </Button>
        <Button variant="primary" busy={busy} onClick={() => void submit()}>
          Terapkan diskon
        </Button>
      </div>
    </div>
  );
}
