import { cancelReasonLabel, paymentMethodLabel, type OrderItemView, type PaymentView, type SessionDetail } from '@pos/shared';
import { formatTime } from '../../lib/format';
import { Icon } from '../../components/icons';
import { Badge, Button } from '../../components/ui';
import { minusRp, rp } from './common';

const PAY_STATUS: Record<PaymentView['status'], { label: string; tone: 'success' | 'warning' | 'neutral' }> = {
  VERIFIED: { label: 'Diterima', tone: 'success' },
  PENDING_VERIFICATION: { label: 'Menunggu dicek', tone: 'warning' },
  CANCELLED: { label: 'Dibatalkan', tone: 'neutral' },
};

/**
 * Isi tagihan: item per pesanan, diskon, pembayaran, dan total.
 * Dipakai di layar kasir dan di Riwayat (hanya baca).
 */
export function BillView({
  d,
  onItem,
  onRemoveDiscount,
  onVerify,
  onCancelPayment,
}: {
  d: SessionDetail;
  /** Ketuk item untuk batal/diskon. Kosong = hanya baca. */
  onItem?: ((item: OrderItemView) => void) | undefined;
  onRemoveDiscount?: ((discountId: string) => void) | undefined;
  onVerify?: ((p: PaymentView) => void) | undefined;
  onCancelPayment?: ((p: PaymentView) => void) | undefined;
}) {
  const open = d.status === 'OPEN';
  const activeDiscounts = d.discounts.filter((x) => x.status === 'ACTIVE');
  const payments = d.payments.filter((p) => p.status !== 'CANCELLED' || !open);
  return (
    <div className="bill-view">
      {d.batches.length === 0 && <p className="muted small bill-empty">Belum ada pesanan.</p>}
      {d.batches.map((b) => {
        const items = d.items.filter((i) => i.batchId === b.id);
        return (
          <section key={b.id} aria-label={`Pesanan ke-${b.batchNo}`}>
            <div className="batch">
              <span>Pesanan ke-{b.batchNo}</span>
              <span>
                {formatTime(b.sentAt)}
                {b.sentByName ? ` · ${b.sentByName}` : ''}
              </span>
            </div>
            {items.map((it) => {
              const cx = d.cancellations.filter((c) => c.orderItemId === it.id);
              const fully = it.activeQty === 0;
              const body = (
                <>
                  <span className="n">
                    <span className="qty">{fully ? it.qty : it.activeQty}×</span> {it.name}
                    {it.isDone && !fully && (
                      <span className="done-mark" title={`Selesai${it.doneByName ? ` oleh ${it.doneByName}` : ''}`}>
                        <Icon name="check" />
                        <span className="sr-only">selesai</span>
                      </span>
                    )}
                  </span>
                  <span className="p">{rp(fully ? it.unitPrice * it.qty : it.net)}</span>
                  <span className="s">
                    {rp(it.unitPrice)}
                    {it.note && <span className="note"> · “{it.note}”</span>}
                    {it.discount > 0 && <span className="disc"> · diskon {minusRp(it.discount)}</span>}
                    {cx.map((c) => (
                      <span key={c.id} className="cx-note">
                        {' '}
                        · {c.qty} dibatalkan ({cancelReasonLabel(c.reasonCode)}
                        {c.note ? `: ${c.note}` : ''})
                      </span>
                    ))}
                  </span>
                </>
              );
              const cls = `li${fully ? ' cx' : ''}`;
              return onItem && open && !fully ? (
                <button key={it.id} type="button" className={`${cls} tappable`} onClick={() => onItem(it)} aria-label={`${it.activeQty} ${it.name}. Ketuk untuk batal atau diskon.`}>
                  {body}
                </button>
              ) : (
                <div key={it.id} className={cls}>
                  {body}
                </div>
              );
            })}
          </section>
        );
      })}

      {activeDiscounts.length > 0 && (
        <section className="bill-block" aria-label="Diskon">
          <div className="batch">
            <span>Diskon</span>
          </div>
          {activeDiscounts.map((x) => (
            <div key={x.id} className="li">
              <span className="n">
                {x.orderItemId ? `Item: ${x.itemName}` : 'Seluruh tagihan'} · {x.kind === 'PERCENT' ? `${String(x.value).replace('.', ',')}%` : rp(x.value)}
              </span>
              <span className="p">{minusRp(x.amount)}</span>
              <span className="s">
                {x.reason}
                {x.byName ? ` · ${x.byName}` : ''}
                {onRemoveDiscount && open && (
                  <>
                    {' '}
                    <button type="button" className="link" onClick={() => onRemoveDiscount(x.id)}>
                      Hapus diskon
                    </button>
                  </>
                )}
              </span>
            </div>
          ))}
        </section>
      )}

      <div className="bill-sum">
        <div className="r">
          <span>Subtotal</span>
          <span>{rp(d.totals.subtotal)}</span>
        </div>
        {d.totals.discountTotal > 0 && (
          <div className="r">
            <span>Diskon</span>
            <span>{minusRp(d.totals.discountTotal)}</span>
          </div>
        )}
        {d.tax.enabled && (
          <div className="r">
            <span>
              {d.tax.name} {String(d.tax.ratePercent).replace('.', ',')}%
            </span>
            <span>{rp(d.totals.taxAmount)}</span>
          </div>
        )}
        {(d.charges ?? []).map((c) => (
          <div key={c.id} className="r">
            <span>{c.label}</span>
            <span>{rp(c.amount)}</span>
          </div>
        ))}
        <div className="r tot">
          <span>Total</span>
          <span data-testid="bill-total">{rp(d.totals.total)}</span>
        </div>
      </div>

      {d.booking && (
        <section className="bill-block" aria-label="Booking">
          <div className="batch">
            <span>Booking {d.booking.code}</span>
            <span>{d.booking.customerName}</span>
          </div>
          <div className="li">
            <span className="n">Sisa DP yang bisa dipakai</span>
            <span className="p">{rp(d.booking.depositAvailable)}</span>
            <span className="s">DP dipakai sebagai pembayaran, bukan diskon.</span>
          </div>
        </section>
      )}

      {payments.length > 0 && (
        <section className="bill-block" aria-label="Pembayaran">
          <div className="batch">
            <span>Pembayaran</span>
          </div>
          {payments.map((p) => {
            const st = PAY_STATUS[p.status];
            return (
              <div key={p.id} className={`li pay${p.status === 'CANCELLED' ? ' cx' : ''}`}>
                <span className="n">
                  {paymentMethodLabel(p.method)} <Badge tone={st.tone}>{st.label}</Badge>
                </span>
                <span className="p">{rp(p.amount)}</span>
                <span className="s">
                  {formatTime(p.createdAt)}
                  {p.recordedByName ? ` · ${p.recordedByName}` : ''}
                  {p.method === 'CASH' && p.cashReceived !== null && ` · diterima ${rp(p.cashReceived)} · kembali ${rp(p.change ?? 0)}`}
                  {p.reference && ` · ref ${p.reference}`}
                  {p.verifiedByName && ` · dicek ${p.verifiedByName}`}
                  {p.cancelReason && ` · alasan batal: ${p.cancelReason}`}
                </span>
                {p.status === 'PENDING_VERIFICATION' && open && (onVerify || onCancelPayment) && (
                  <span className="pay-actions">
                    {onVerify && (
                      <Button variant="primary" icon="check" onClick={() => onVerify(p)}>
                        Sudah masuk
                      </Button>
                    )}
                    {onCancelPayment && <Button onClick={() => onCancelPayment(p)}>Batalkan</Button>}
                  </span>
                )}
              </div>
            );
          })}
          <div className="bill-sum compact">
            <div className="r">
              <span>Sudah diterima</span>
              <span>{rp(d.payment.verified)}</span>
            </div>
            {d.payment.pending > 0 && (
              <div className="r warn">
                <span>Menunggu dicek (QRIS)</span>
                <span>{rp(d.payment.pending)}</span>
              </div>
            )}
            {open && (
              <div className="r strong">
                <span>Sisa yang harus dibayar</span>
                <span>{rp(d.payment.remaining)}</span>
              </div>
            )}
            {d.payment.changeGiven > 0 && (
              <div className="r">
                <span>Kembalian diberikan</span>
                <span>{rp(d.payment.changeGiven)}</span>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
