import { useState } from 'react';
import { Link } from 'react-router';
import {
  expenseCategoryLabel,
  formatRupiahDecimal,
  type AccountBalanceRow,
  type AccountType,
  type FinanceReportResponse,
  type JournalEntryRow,
} from '@pos/shared';
import { api } from '../../lib/api';
import { formatDate, formatDateTime, outletToday } from '../../lib/format';
import { Alert, Button, Card, LoadState, PageHeader, TextField, useLoad } from '../../components/ui';
import { SectionNote } from '../stock/common';
import { FinanceTabs, SumRow } from './common';

const money = (v: string) => formatRupiahDecimal(v);
const neg = (v: string) => (Number(v) === 0 ? money(v) : `−${money(v)}`);

const TYPE_LABEL: Record<AccountType, string> = {
  ASSET: 'Harta (aset)',
  LIABILITY: 'Utang (kewajiban)',
  EQUITY: 'Modal Owner',
  REVENUE: 'Pendapatan',
  EXPENSE: 'Biaya',
};

/** Laporan keuangan sederhana (Blueprint §9.3): laba rugi, saldo akun, jurnal. */
export function FinanceReportPage() {
  const today = outletToday();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const valid = !!from && !!to && from <= to;
  const q = `from=${from}&to=${to}`;
  const report = useLoad(() => (valid ? api.get<FinanceReportResponse>(`/finance/report?${q}`) : Promise.resolve(null)), [q, valid]);
  const [showJournal, setShowJournal] = useState(false);
  const d = report.data;

  return (
    <>
      <PageHeader title="Kas & Keuangan" description="Laba rugi dan saldo akun dihitung otomatis dari transaksi yang sudah tercatat." />
      <FinanceTabs />
      <div className="stack-lg">
        <div className="row wrap filters">
          <TextField label="Dari tanggal" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          <TextField label="Sampai tanggal" type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />
          <a className="btn btn-secondary" href={valid ? `/api/finance/journal.csv?${q}` : undefined} download>
            Unduh jurnal (CSV)
          </a>
        </div>
        {!valid && <Alert tone="warning">Tanggal akhir harus setelah tanggal awal.</Alert>}
        <LoadState loading={report.loading && !d} error={report.error} onRetry={report.reload} />
        {d && (
          <>
            <ReportNotes d={d} />
            <div className="two-col">
              <ProfitLoss d={d} />
              <Balances rows={d.balances} />
            </div>
            <Card
              title="Jurnal"
              description="Catatan debit/kredit untuk akuntan. Dibuat otomatis, tidak bisa diubah."
              actions={<Button onClick={() => setShowJournal((v) => !v)}>{showJournal ? 'Sembunyikan' : 'Tampilkan'}</Button>}
            >
              {showJournal && <Journal q={q} />}
            </Card>
          </>
        )}
      </div>
    </>
  );
}

function ReportNotes({ d }: { d: FinanceReportResponse }) {
  const n = d.notes;
  const items: { to: string; text: string }[] = [];
  if (n.pendingReceiptAmounts) items.push({ to: '/stok/barang-datang', text: `${n.pendingReceiptAmounts} nota barang datang belum diisi nominalnya — nilai stok & HPP belum lengkap` });
  if (n.openPetty) items.push({ to: '/kas', text: `${n.openPetty} uang belanja belum dipertanggungjawabkan` });
  if (n.pendingClosingReviews) items.push({ to: '/kas/closing', text: `${n.pendingClosingReviews} selisih closing belum di-review` });
  if (n.pendingReimbursements) items.push({ to: '/kas/penggantian', text: `${n.pendingReimbursements} pengajuan penggantian menunggu persetujuan` });
  if (n.unpaidReimbursements) items.push({ to: '/kas/penggantian', text: `${n.unpaidReimbursements} penggantian disetujui tapi belum dibayar` });
  const pettyBalance = Number(d.balances.find((b) => b.code === '1102')?.balance ?? 0);
  if (pettyBalance < 0)
    items.push({
      to: '/kas',
      text: `Ada nota barang datang “dibayar dari kas laci/kas kecil” senilai ${formatRupiahDecimal(-pettyBalance)} yang uangnya tidak tercatat di “Ambil uang belanja”`,
    });
  return (
    <>
      {n.postingProblems > 0 && (
        <Alert tone="danger" title="Ada transaksi yang gagal dibukukan">
          {n.postingProblems} transaksi belum masuk jurnal. Laporan belum lengkap. Hubungi admin teknis (lihat runbook).
        </Alert>
      )}
      {!d.cashBookStartedAt && <Alert tone="info">Buku kas belum dimulai. Saldo kas laci baru akurat setelah Owner memulai buku kas di halaman Kas laci.</Alert>}
      {items.length > 0 && (
        <Alert tone="warning" title="Laporan bisa berubah karena masih ada yang belum selesai">
          <ul className="plain-list">
            {items.map((i) => (
              <li key={i.text}>
                <Link to={i.to}>{i.text}</Link>
              </li>
            ))}
          </ul>
        </Alert>
      )}
    </>
  );
}

function ProfitLoss({ d }: { d: FinanceReportResponse }) {
  const pl = d.pl;
  return (
    <Card title="Laba rugi" description={`${formatDate(d.from)} – ${formatDate(d.to)}`}>
      <div className="sum-list" aria-label="Laba rugi">
        <SumRow label="Penjualan makanan" value={money(pl.foodSales)} />
        <SumRow label="Penjualan minuman" value={money(pl.drinkSales)} />
        {pl.karaokeSales !== '0.00' && <SumRow label="Biaya ekstensi karaoke" value={money(pl.karaokeSales)} />}
        <SumRow label="Diskon" value={neg(pl.discounts)} />
        <SumRow label="Penjualan bersih" value={money(pl.netSales)} strong />
        <SumRow label="HPP (modal bahan terjual)" value={neg(pl.cogs)} />
        <SumRow label="Laba kotor" value={money(pl.grossProfit)} strong />
        <SumRow label="Waste" value={neg(pl.waste)} />
        <SumRow label="Pemakaian internal" value={neg(pl.internalUse)} />
        <SumRow label="Selisih stok (opname/penyesuaian)" value={neg(pl.stockDifference)} />
        <SumRow label="Biaya operasional" value={neg(pl.operating)} />
        {pl.operatingByCategory.map((c) => (
          <SumRow key={c.category} label={<span className="indent">{expenseCategoryLabel(c.category)}</span>} value={money(c.amount)} />
        ))}
        <SumRow label="Gaji" sub="Fase 6" value={neg(pl.payroll)} />
        <SumRow label="Selisih kas (kurang − lebih)" value={neg(pl.cashDifference)} />
        <SumRow label="DP hangus" sub="Fase 5" value={money(pl.bookingCancellation)} />
        <SumRow label="Laba bersih" value={money(pl.netProfit)} strong />
      </div>
      <SectionNote>Selisih kas yang belum di-review Owner belum masuk laba rugi.</SectionNote>
    </Card>
  );
}

function Balances({ rows }: { rows: AccountBalanceRow[] }) {
  const groups = (['ASSET', 'LIABILITY', 'EQUITY'] as const).map((t) => ({ t, rows: rows.filter((r) => r.type === t && Number(r.balance) !== 0) }));
  return (
    <Card title="Saldo akun" description="Posisi per tanggal akhir. Akun bersaldo nol disembunyikan.">
      <div className="stack">
        {groups.map((g) => (
          <div key={g.t} className="sum-list">
            <h3 className="card-subtitle">{TYPE_LABEL[g.t]}</h3>
            {g.rows.length === 0 ? (
              <p className="muted small">—</p>
            ) : (
              g.rows.map((r) => <SumRow key={r.code} label={`${r.code} ${r.name}`} value={money(r.balance)} />)
            )}
          </div>
        ))}
        <SectionNote>Modal Owner belum termasuk laba periode berjalan. Daftar akun ini usulan; sebaiknya dicek akuntan.</SectionNote>
      </div>
    </Card>
  );
}

function Journal({ q }: { q: string }) {
  const j = useLoad(() => api.get<JournalEntryRow[]>(`/finance/journal?${q}`), [q]);
  return (
    <>
      <LoadState loading={j.loading && !j.data} error={j.error} onRetry={j.reload} />
      {j.data &&
        (j.data.length === 0 ? (
          <p className="muted">Belum ada jurnal di rentang ini.</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Keterangan</th>
                  <th>Akun</th>
                  <th className="num-col">Debit</th>
                  <th className="num-col">Kredit</th>
                </tr>
              </thead>
              <tbody>
                {j.data.flatMap((e) =>
                  e.lines.map((l, i) => (
                    <tr key={`${e.id}-${i}`} className={i === 0 ? 'entry-start' : undefined}>
                      <td className="nowrap">{i === 0 ? formatDateTime(e.occurredAt) : ''}</td>
                      <td>{i === 0 ? e.memo : ''}</td>
                      <td>
                        {l.account} {l.accountName}
                        {l.category && <span className="muted"> · {expenseCategoryLabel(l.category)}</span>}
                      </td>
                      <td className="num-col">{Number(l.debit) ? money(l.debit) : ''}</td>
                      <td className="num-col">{Number(l.credit) ? money(l.credit) : ''}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        ))}
    </>
  );
}
