import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { paymentMethodLabel, type SessionDetail, type SettingsResponse } from '@pos/shared';
import { usePosActions } from './actions';
import { formatDateTime } from '../../lib/format';
import { minusRp, placeOf, rp } from './common';

export type PrintKind = 'BILL' | 'RECEIPT';
interface PrintJob {
  detail: SessionDetail;
  kind: PrintKind;
  isReprint: boolean;
}

/**
 * Cetak tagihan/struk lewat dialog cetak browser (Android: layanan cetak printer).
 * Setiap cetak dicatat di server dulu, supaya cetak ulang selalu bertanda "CETAK ULANG".
 * Model printer belum diketahui (K6/TBD 16): lebar kertas mengikuti Pengaturan (58/80 mm).
 */
export function usePrinter(cashierName: string) {
  const [job, setJob] = useState<PrintJob | null>(null);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const actions = usePosActions();

  useEffect(() => {
    if (!job) return;
    const done = () => setJob(null);
    window.addEventListener('afterprint', done);
    const t = setTimeout(() => window.print(), 50);
    return () => {
      clearTimeout(t);
      window.removeEventListener('afterprint', done);
    };
  }, [job]);

  async function print(sessionId: string, kind: PrintKind): Promise<SessionDetail> {
    const s = settings ?? (await actions.settings());
    setSettings(s);
    const r = await actions.print(sessionId, kind);
    setJob({ detail: r.detail, kind, isReprint: r.isReprint });
    return r.detail;
  }

  const node =
    job && settings
      ? createPortal(
          <div className="print-root">
            <ReceiptDoc job={job} settings={settings} cashierName={cashierName} />
          </div>,
          document.body,
        )
      : null;
  return { print, node };
}

function Row({ l, r, strong, sub }: { l: string; r: string; strong?: boolean; sub?: boolean }) {
  return (
    <div className={`rc-row${strong ? ' strong' : ''}${sub ? ' sub' : ''}`}>
      <span>{l}</span>
      <span>{r}</span>
    </div>
  );
}

function ReceiptDoc({ job, settings, cashierName }: { job: PrintJob; settings: SettingsResponse; cashierName: string }) {
  const d = job.detail;
  const items = d.items.filter((i) => i.activeQty > 0);
  const payments = d.payments.filter((p) => p.status !== 'CANCELLED');
  return (
    <article className={`receipt w${settings.printer.paperWidthMm}`}>
      <header className="rc-center">
        <strong className="rc-title">{settings.cafeName}</strong>
        {job.isReprint && <div className="rc-reprint">*** CETAK ULANG ***</div>}
        <div>{job.kind === 'BILL' ? 'TAGIHAN (BELUM LUNAS)' : 'STRUK PEMBAYARAN'}</div>
      </header>
      <hr />
      <Row l="No." r={d.billNo} />
      <Row l="Tempat" r={placeOf(d)} />
      <Row l="Waktu" r={formatDateTime(job.kind === 'RECEIPT' && d.closedAt ? d.closedAt : new Date().toISOString())} />
      <Row l="Kasir" r={(job.kind === 'RECEIPT' ? d.closedByName : null) ?? cashierName} />
      <hr />
      {items.map((it) => (
        <div key={it.id} className="rc-item">
          <div>{it.name}</div>
          <Row sub l={`${it.activeQty} x ${rp(it.unitPrice)}`} r={rp(it.gross)} />
          {it.discount > 0 && <Row sub l="Diskon" r={minusRp(it.discount)} />}
          {it.note && <div className="rc-row sub">({it.note})</div>}
        </div>
      ))}
      <hr />
      <Row l="Subtotal" r={rp(d.totals.subtotal)} />
      {d.totals.billDiscount > 0 && <Row l="Diskon tagihan" r={minusRp(d.totals.billDiscount)} />}
      {d.tax.enabled && <Row l={`${d.tax.name} ${String(d.tax.ratePercent).replace('.', ',')}%`} r={rp(d.totals.taxAmount)} />}
      {(d.charges ?? []).map((c) => (
        <Row key={c.id} l={c.label} r={rp(c.amount)} />
      ))}
      <Row l="TOTAL" r={rp(d.totals.total)} strong />
      {payments.length > 0 && <hr />}
      {payments.map((p) => (
        <div key={p.id}>
          <Row l={`${paymentMethodLabel(p.method)}${p.status === 'PENDING_VERIFICATION' ? ' (belum dicek)' : ''}`} r={rp(p.amount)} />
          {p.method === 'DEPOSIT' && d.booking && <Row sub l={`Booking ${d.booking.code}`} r="" />}
          {p.method === 'CASH' && p.cashReceived !== null && (
            <>
              <Row sub l="Diterima" r={rp(p.cashReceived)} />
              <Row sub l="Kembali" r={rp(p.change ?? 0)} />
            </>
          )}
        </div>
      ))}
      {job.kind === 'BILL' && <Row l="Sisa bayar" r={rp(d.payment.remaining)} strong />}
      <hr />
      {settings.printer.receiptFooter && <p className="rc-center">{settings.printer.receiptFooter}</p>}
      {job.kind === 'BILL' && <p className="rc-center">Ini bukan bukti pembayaran.</p>}
    </article>
  );
}
