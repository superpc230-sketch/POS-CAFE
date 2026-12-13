import { useState } from 'react';
import { cashChange, type PaymentMethod, type PaymentView, type SessionDetail } from '@pos/shared';
import { ApiError, errorMessage } from '../../lib/api';
import { usePosActions } from './actions';
import { useTabletStatus } from '../../lib/auth';
import { newClientId } from '../../lib/ids';
import { Icon } from '../../components/icons';
import { Alert, Button, Modal, MoneyInput, Segmented, TextField } from '../../components/ui';
import { placeOf, ReasonDialog, rp, type PosPerms } from './common';

/** Tombol cepat uang diterima. Hanya membantu mengetik; tidak ada pembulatan tagihan (G10). */
function quickCash(amount: number): number[] {
  const out = new Set<number>([amount]);
  for (const step of [5_000, 10_000, 20_000, 50_000, 100_000]) out.add(Math.ceil(amount / step) * step);
  return [...out].filter((x) => x >= amount && x > 0).sort((a, b) => a - b).slice(0, 5);
}

/**
 * Pembayaran: tunai (dengan kembalian), QRIS (dicatat lalu dicek manual, G4), atau gabungan (split).
 * Tagihan lunas otomatis bila seluruh pembayaran sudah diterima.
 */
export function PaymentDialog({
  detail,
  perms,
  onChange,
  onClose,
  onPrint,
  onNeedsCleaning,
}: {
  detail: SessionDetail;
  perms: PosPerms;
  onChange: (d: SessionDetail) => void;
  onClose: () => void;
  onPrint: (d: SessionDetail) => Promise<void>;
  onNeedsCleaning: (d: SessionDetail) => Promise<void>;
}) {
  const d = detail;
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [amount, setAmount] = useState<number | null>(d.payment.remaining);
  const [cash, setCash] = useState<number | null>(null);
  const [reference, setReference] = useState('');
  const [paymentId, setPaymentId] = useState(newClientId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [lastChange, setLastChange] = useState<number | null>(null);
  const [cancelTarget, setCancelTarget] = useState<PaymentView | null>(null);
  const [afterBusy, setAfterBusy] = useState<'print' | 'clean' | null>(null);
  const [cleaned, setCleaned] = useState(false);
  const actions = usePosActions();
  // QRIS butuh internet: uangnya harus dicek di aplikasi merchant (Blueprint §1.3).
  const tablet = useTabletStatus();
  const qrisOk = !tablet || tablet.online;

  const remaining = d.payment.remaining;
  const pending = d.payments.filter((p) => p.status === 'PENDING_VERIFICATION');
  const pay = amount ?? 0;
  const cc = method === 'CASH' && cash !== null ? cashChange(pay, cash) : null;
  const overpay = pay > remaining;
  const canSubmit = pay > 0 && !overpay && (method === 'QRIS' ? qrisOk : cash !== null && cash >= pay);

  function resetForm(next: SessionDetail) {
    setPaymentId(newClientId());
    setAmount(next.payment.remaining);
    setCash(null);
    setReference('');
    setUncertain(false);
  }

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      const next = await actions.addPayment(d.id, {
        id: paymentId,
        method,
        amount: pay,
        cashReceived: method === 'CASH' ? cash : null,
        reference: method === 'QRIS' ? reference.trim() || null : null,
        expectedTotal: d.totals.total,
      });
      const mine = next.payments.find((p) => p.id === paymentId);
      setLastChange(mine?.method === 'CASH' ? (mine.change ?? 0) : null);
      onChange(next);
      resetForm(next);
    } catch (err) {
      if (err instanceof ApiError && err.isNetwork) {
        setUncertain(true);
        setError('Koneksi terputus, pembayaran mungkin belum tercatat. Tekan "Kirim ulang" saat internet kembali. Aman: tidak akan tercatat dua kali.');
      } else {
        setError(errorMessage(err));
        if (err instanceof ApiError && (err.code === 'TOTAL_CHANGED' || err.code === 'SESSION_CLOSED')) {
          const fresh = await actions.getSession(d.id).catch(() => null);
          if (fresh) {
            onChange(fresh);
            resetForm(fresh);
          }
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function verify(p: PaymentView) {
    setError(null);
    setBusy(true);
    try {
      onChange(await actions.verifyPayment(d.id, p.id));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (d.status === 'PAID') {
    return (
      <Modal open title={`Lunas · ${placeOf(d)}`} onClose={onClose} dismissable={!afterBusy}>
        <div className="pay-done" role="status">
          <span className="pay-done-icon" aria-hidden>
            <Icon name="check" />
          </span>
          <strong>Pembayaran lunas</strong>
          <span className="muted">
            No. {d.billNo} · Total {rp(d.totals.total)}
          </span>
          {lastChange !== null && (
            <div className="change-big">
              Kembalian <b data-testid="change-amount">{rp(lastChange)}</b>
            </div>
          )}
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="pay-done-actions">
          <Button
            variant="secondary"
            icon="print"
            className="btn-pos"
            busy={afterBusy === 'print'}
            onClick={async () => {
              setAfterBusy('print');
              setError(null);
              try {
                await onPrint(d);
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setAfterBusy(null);
              }
            }}
          >
            Cetak struk
          </Button>
          {d.kind === 'DINE_IN' && d.table && perms.order && (
            <Button
              variant="secondary"
              className="btn-pos"
              disabled={cleaned}
              busy={afterBusy === 'clean'}
              onClick={async () => {
                setAfterBusy('clean');
                setError(null);
                try {
                  await onNeedsCleaning(d);
                  setCleaned(true);
                } catch (err) {
                  setError(errorMessage(err));
                } finally {
                  setAfterBusy(null);
                }
              }}
            >
              {cleaned ? 'Ditandai perlu dibersihkan' : 'Meja perlu dibersihkan'}
            </Button>
          )}
          <Button variant="primary" className="btn-pos" onClick={onClose} disabled={!!afterBusy}>
            Selesai
          </Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open size="lg" title={`Bayar · ${placeOf(d)}`} onClose={onClose} dismissable={!busy}>
      <div className="pay-grid">
        <div className="pay-summary">
          <div className="r">
            <span>Total tagihan</span>
            <b>{rp(d.totals.total)}</b>
          </div>
          {d.payment.verified > 0 && (
            <div className="r">
              <span>Sudah diterima</span>
              <span>{rp(d.payment.verified)}</span>
            </div>
          )}
          {d.payment.pending > 0 && (
            <div className="r warn">
              <span>Menunggu dicek (QRIS)</span>
              <span>{rp(d.payment.pending)}</span>
            </div>
          )}
          <div className="r big">
            <span>Sisa</span>
            <b data-testid="pay-remaining">{rp(remaining)}</b>
          </div>
          {lastChange !== null && lastChange > 0 && (
            <Alert tone="success" title={`Kembalian ${rp(lastChange)}`}>
              Pembayaran sebelumnya tercatat.
            </Alert>
          )}
        </div>

        {pending.length > 0 && (
          <section className="qris-wait" aria-label="QRIS menunggu dicek">
            <strong>QRIS menunggu dicek</strong>
            <p className="small muted">Buka aplikasi merchant/mutasi rekening. Tekan "Sudah masuk" hanya bila uangnya benar-benar sudah masuk.</p>
            {pending.map((p) => (
              <div key={p.id} className="qris-row">
                <span className="num">
                  {rp(p.amount)}
                  {p.reference ? ` · ref ${p.reference}` : ''}
                </span>
                <span className="row">
                  {perms.verify ? (
                    <Button variant="primary" icon="check" busy={busy} disabled={!qrisOk} title={qrisOk ? undefined : 'Butuh internet'} onClick={() => void verify(p)}>
                      Sudah masuk
                    </Button>
                  ) : (
                    <span className="small muted">Menunggu dicek oleh petugas yang berwenang</span>
                  )}
                  <Button onClick={() => setCancelTarget(p)} disabled={busy}>
                    Batalkan
                  </Button>
                </span>
              </div>
            ))}
          </section>
        )}

        {remaining > 0 && (
          <section className="pay-form" aria-label="Pembayaran baru">
            <Segmented
              label="Metode bayar"
              value={method}
              onChange={(m) => {
                setMethod(m);
                setError(null);
              }}
              disabled={busy || uncertain}
              options={[
                { value: 'CASH', label: 'Tunai' },
                { value: 'QRIS', label: qrisOk ? 'QRIS' : 'QRIS (perlu internet)', disabled: !qrisOk },
              ]}
            />
            {!qrisOk && method === 'CASH' && <p className="small muted">Internet mati: QRIS tidak bisa dipakai. Terima tunai, atau tunggu internet kembali.</p>}
            <MoneyInput
              label="Nominal yang dibayar dengan metode ini"
              value={amount}
              onChange={setAmount}
              disabled={busy || uncertain}
              error={overpay ? `Maksimal ${rp(remaining)} (sisa tagihan).` : undefined}
              hint={pay < remaining && pay > 0 ? `Bayar sebagian (split). Sisa ${rp(remaining - pay)} dibayar sesudahnya.` : 'Isi lebih kecil dari sisa bila pelanggan membayar dengan dua cara.'}
            />
            {method === 'CASH' && (
              <>
                <MoneyInput label="Uang diterima" value={cash} onChange={setCash} disabled={busy || uncertain} autoFocus />
                <div className="quick-cash" role="group" aria-label="Uang diterima cepat">
                  {quickCash(pay).map((x, i) => (
                    <button key={x} type="button" className="btn btn-secondary" disabled={busy || uncertain || pay <= 0} onClick={() => setCash(x)}>
                      {i === 0 ? 'Uang pas' : rp(x)}
                    </button>
                  ))}
                </div>
                {cc && (
                  <div className={`change-line${cc.shortfall > 0 ? ' short' : ''}`} aria-live="polite">
                    {cc.shortfall > 0 ? (
                      <>
                        Kurang <b>{rp(cc.shortfall)}</b>
                      </>
                    ) : (
                      <>
                        Kembalian <b>{rp(cc.change)}</b>
                      </>
                    )}
                  </div>
                )}
              </>
            )}
            {method === 'QRIS' && (
              <>
                <Alert tone="info">Minta pelanggan scan QRIS. Pembayaran dicatat sebagai "menunggu dicek" sampai uangnya terlihat masuk di aplikasi merchant.</Alert>
                <TextField label="No. referensi (opsional)" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} disabled={busy || uncertain} />
              </>
            )}
            {error && <Alert tone={uncertain ? 'warning' : 'danger'}>{error}</Alert>}
            <Button variant="primary" className="btn-pos" block busy={busy} disabled={!canSubmit} onClick={() => void submit()}>
              {uncertain ? 'Kirim ulang' : method === 'CASH' ? `Terima tunai ${rp(pay)}` : `Catat QRIS ${rp(pay)}`}
            </Button>
          </section>
        )}
        {remaining === 0 && pending.length === 0 && error && <Alert tone="danger">{error}</Alert>}
      </div>
      <ReasonDialog
        open={!!cancelTarget}
        title="Batalkan pembayaran QRIS?"
        message={cancelTarget ? `QRIS ${rp(cancelTarget.amount)} dibatalkan (mis. pelanggan gagal bayar). Data tetap tersimpan dengan status dibatalkan.` : null}
        confirmLabel="Batalkan pembayaran"
        onConfirm={async (reason) => {
          if (!cancelTarget) return;
          const next = await actions.cancelPayment(d.id, cancelTarget.id, reason);
          onChange(next);
          resetForm(next);
        }}
        onClose={() => setCancelTarget(null)}
      />
    </Modal>
  );
}
