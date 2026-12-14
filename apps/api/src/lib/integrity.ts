/**
 * Cek data (Fase 7: audit & rekonsiliasi).
 *
 * Setiap pemeriksaan menghitung ulang satu angka dari catatan rinciannya lalu membandingkannya dengan
 * angka yang tersimpan, atau dengan saldo akun di jurnal (rekonsiliasi buku besar vs buku pembantu).
 * Pemeriksaan hanya MEMBACA data. Satu-satunya yang ditulis: jurnal yang belum dibukukan dibukukan dulu
 * (sama seperti saat laporan keuangan dibuka), supaya saldo jurnal yang dibandingkan sudah lengkap.
 */
import { and, eq, sql } from 'drizzle-orm';
import { computeBill, formatRupiah, worstStatus, type DataCheckGroup, type DataCheckReport, type DataCheckResult, type DataCheckStatus } from '@pos/shared';
import type { Db, DbOrTx } from '../db/client';
import { cashPeriods } from '../db/schema';
import { periodExpected, postJournals } from './finance';
import { OPEN_STATUSES } from './pos-sync';

const MAX_DETAILS = 10;
const rp = (n: number) => formatRupiah(n, true);
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const fmtCount = (n: number) => n.toLocaleString('id-ID');

type Rows<T> = T[];
async function q<T>(db: DbOrTx, query: ReturnType<typeof sql>): Promise<Rows<T>> {
  return [...(await db.execute(query))] as T[];
}

interface CheckDef {
  id: string;
  group: DataCheckGroup;
  title: string;
  /** Tingkat bila ditemukan masalah. */
  level: Exclude<DataCheckStatus, 'OK'>;
  hint: string;
  run: (db: DbOrTx, outletId: string) => Promise<{ problems: string[]; total?: number; okText?: string }>;
}

function result(def: CheckDef, r: { problems: string[]; total?: number; okText?: string }): DataCheckResult {
  const n = r.problems.length;
  if (n === 0) {
    return { id: def.id, group: def.group, title: def.title, status: 'OK', summary: r.okText ?? (r.total !== undefined ? `${fmtCount(r.total)} data dicek, semua cocok.` : 'Cocok.'), details: [], hint: null };
  }
  return {
    id: def.id,
    group: def.group,
    title: def.title,
    status: def.level,
    summary: `${fmtCount(n)} ${def.level === 'ERROR' ? 'tidak cocok' : 'perlu dicek'}${r.total !== undefined ? ` dari ${fmtCount(r.total)} data` : ''}.`,
    details: r.problems.slice(0, MAX_DETAILS),
    hint: def.hint,
  };
}

/** Saldo akun di jurnal: aset/beban = debit − kredit; liabilitas = kredit − debit. */
async function ledger(db: DbOrTx, outletId: string, account: string, creditNormal: boolean): Promise<number> {
  const [r] = await q<{ b: string | null }>(
    db,
    sql`select coalesce(sum(l.debit - l.credit), 0) as b from journal_lines l join journal_entries e on e.id = l.entry_id
        where e.outlet_id = ${outletId} and l.account_code = ${account}`,
  );
  const b = num(r?.b);
  return Math.round((creditNormal ? -b : b) * 100) / 100;
}

function reconcile(label: string, book: number, sub: number, subLabel: string): string[] {
  if (Math.abs(book - sub) < 0.005) return [];
  return [`Saldo ${label} di jurnal ${rp(Math.round(book))}, sedangkan ${subLabel} ${rp(Math.round(sub))} (selisih ${rp(Math.round(book - sub))}).`];
}

const CHECKS: CheckDef[] = [
  // ---------------------------------------------------------------- Penjualan
  {
    id: 'bill_totals',
    group: 'SALES',
    title: 'Total tagihan sama dengan hitungan ulang dari item, diskon, pajak, dan biaya',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis. Jangan ubah data langsung di database.',
    async run(db, outletId) {
      const sessions = await q<{ id: string; bill_no: string; subtotal: string; discount_total: string; tax_amount: string; charge_total: string; total: string; tax_enabled: boolean; tax_basis_points: number; tax_base: 'AFTER_DISCOUNT' | 'BEFORE_DISCOUNT' }>(
        db,
        sql`select id, bill_no, subtotal, discount_total, tax_amount, charge_total, total, tax_enabled, tax_basis_points, tax_base
            from table_sessions where outlet_id = ${outletId} and status <> 'CANCELLED' order by opened_at`,
      );
      const items = await q<{ id: string; session_id: string; qty: number; cancelled_qty: number; unit_price_snapshot: string }>(
        db,
        sql`select i.id, i.session_id, i.qty, i.cancelled_qty, i.unit_price_snapshot from order_items i
            where i.outlet_id = ${outletId} order by i.created_at, i.line_no`,
      );
      const discounts = await q<{ id: string; session_id: string; order_item_id: string | null; kind: 'PERCENT' | 'AMOUNT'; value: string }>(
        db,
        sql`select d.id, d.session_id, d.order_item_id, d.kind, d.value from bill_discounts d join table_sessions s on s.id = d.session_id
            where s.outlet_id = ${outletId} and d.status = 'ACTIVE' order by d.created_at`,
      );
      const charges = await q<{ id: string; session_id: string; amount: string }>(
        db,
        sql`select k.id, k.table_session_id as session_id, k.amount from karaoke_extensions k join table_sessions s on s.id = k.table_session_id
            where s.outlet_id = ${outletId} and k.status = 'ACTIVE'`,
      );
      const group = <T extends { session_id: string }>(rows: T[]) => {
        const m = new Map<string, T[]>();
        for (const r of rows) m.set(r.session_id, [...(m.get(r.session_id) ?? []), r]);
        return m;
      };
      const bySessItems = group(items);
      const bySessDisc = group(discounts);
      const bySessCharge = group(charges);
      const problems: string[] = [];
      for (const s of sessions) {
        let t;
        try {
          t = computeBill(
            (bySessItems.get(s.id) ?? []).map((i) => ({ id: i.id, qty: i.qty, cancelledQty: i.cancelled_qty, unitPrice: num(i.unit_price_snapshot) })),
            (bySessDisc.get(s.id) ?? []).map((d) => ({ id: d.id, orderItemId: d.order_item_id, kind: d.kind, value: num(d.value) })),
            { enabled: s.tax_enabled, basisPoints: s.tax_basis_points, base: s.tax_base },
            (bySessCharge.get(s.id) ?? []).map((c) => ({ id: c.id, amount: num(c.amount) })),
          );
        } catch (e) {
          problems.push(`Tagihan ${s.bill_no}: rincian tidak bisa dihitung (${(e as Error).message}).`);
          continue;
        }
        const stored = { subtotal: num(s.subtotal), discountTotal: num(s.discount_total), taxAmount: num(s.tax_amount), chargeTotal: num(s.charge_total), total: num(s.total) };
        if (t.subtotal !== stored.subtotal || t.discountTotal !== stored.discountTotal || t.taxAmount !== stored.taxAmount || t.chargeTotal !== stored.chargeTotal || t.total !== stored.total) {
          problems.push(`Tagihan ${s.bill_no}: tersimpan ${rp(stored.total)}, hitung ulang ${rp(t.total)}.`);
        }
      }
      return { problems, total: sessions.length, okText: `${fmtCount(sessions.length)} tagihan dihitung ulang, semua cocok.` };
    },
  },
  {
    id: 'paid_bills',
    group: 'SALES',
    title: 'Tagihan lunas: pembayaran terverifikasi sama dengan total, tidak ada QRIS yang masih menunggu',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis beserta nomor tagihannya.',
    async run(db, outletId) {
      const rows = await q<{ bill_no: string; total: string; verified: string; pending: string }>(
        db,
        sql`select s.bill_no, s.total,
              coalesce(sum(p.amount) filter (where p.status = 'VERIFIED'), 0) as verified,
              coalesce(sum(p.amount) filter (where p.status = 'PENDING_VERIFICATION'), 0) as pending
            from table_sessions s left join payments p on p.session_id = s.id
            where s.outlet_id = ${outletId} and s.status = 'PAID'
            group by s.id, s.bill_no, s.total`,
      );
      const problems = rows
        .filter((r) => num(r.verified) !== num(r.total) || num(r.pending) !== 0)
        .map((r) => `Tagihan ${r.bill_no}: total ${rp(num(r.total))}, terverifikasi ${rp(num(r.verified))}${num(r.pending) ? `, menunggu ${rp(num(r.pending))}` : ''}.`);
      return { problems, total: rows.length, okText: `${fmtCount(rows.length)} tagihan lunas dicek, semua cocok.` };
    },
  },
  {
    id: 'cancelled_bills',
    group: 'SALES',
    title: 'Tagihan yang dibatalkan tidak punya pembayaran aktif',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis beserta nomor tagihannya.',
    async run(db, outletId) {
      const rows = await q<{ bill_no: string; amount: string }>(
        db,
        sql`select s.bill_no, sum(p.amount) as amount from table_sessions s join payments p on p.session_id = s.id
            where s.outlet_id = ${outletId} and s.status = 'CANCELLED' and p.status <> 'CANCELLED'
            group by s.bill_no`,
      );
      return { problems: rows.map((r) => `Tagihan ${r.bill_no} dibatalkan tetapi masih ada pembayaran ${rp(num(r.amount))}.`) };
    },
  },
  {
    id: 'item_cancellations',
    group: 'SALES',
    title: 'Jumlah item batal sama dengan catatan pembatalannya (dengan alasan)',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis beserta nomor tagihannya.',
    async run(db, outletId) {
      const rows = await q<{ bill_no: string; name: string; cancelled_qty: number; logged: string }>(
        db,
        sql`select s.bill_no, i.name_snapshot as name, i.cancelled_qty, coalesce((select sum(c.qty) from item_cancellations c where c.order_item_id = i.id), 0) as logged
            from order_items i join table_sessions s on s.id = i.session_id
            where i.outlet_id = ${outletId} and i.cancelled_qty <> coalesce((select sum(c.qty) from item_cancellations c where c.order_item_id = i.id), 0)`,
      );
      return { problems: rows.map((r) => `Tagihan ${r.bill_no}, ${r.name}: batal ${r.cancelled_qty}, catatan batal ${num(r.logged)}.`) };
    },
  },
  {
    id: 'open_bills_old',
    group: 'SALES',
    title: 'Tidak ada tagihan yang terbuka lebih dari 24 jam',
    level: 'WARNING',
    hint: 'Buka layar Kasir: selesaikan pembayaran atau batalkan tagihan yang tertinggal (dengan alasan).',
    async run(db, outletId) {
      const rows = await q<{ bill_no: string; opened_at: Date }>(
        db,
        sql`select bill_no, opened_at from table_sessions where outlet_id = ${outletId} and status = 'OPEN' and opened_at < now() - interval '24 hours' order by opened_at`,
      );
      return { problems: rows.map((r) => `Tagihan ${r.bill_no} terbuka sejak ${new Date(r.opened_at).toISOString().slice(0, 16).replace('T', ' ')} UTC.`), okText: 'Tidak ada tagihan yang tertinggal.' };
    },
  },
  {
    id: 'qris_pending_old',
    group: 'SALES',
    title: 'Tidak ada QRIS yang menunggu verifikasi lebih dari 2 jam',
    level: 'WARNING',
    hint: 'Cek aplikasi merchant QRIS, lalu tandai terverifikasi atau batalkan di tagihannya.',
    async run(db, outletId) {
      const rows = await q<{ bill_no: string; amount: string }>(
        db,
        sql`select s.bill_no, p.amount from payments p join table_sessions s on s.id = p.session_id
            where p.outlet_id = ${outletId} and p.status = 'PENDING_VERIFICATION' and p.created_at < now() - interval '2 hours' order by p.created_at`,
      );
      return { problems: rows.map((r) => `Tagihan ${r.bill_no}: QRIS ${rp(num(r.amount))} belum diverifikasi.`), okText: 'Tidak ada QRIS yang tertunda.' };
    },
  },
  // ---------------------------------------------------------------- Stok
  {
    id: 'stock_balance',
    group: 'STOCK',
    title: 'Jumlah dan nilai stok sama dengan total riwayat mutasinya',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis. Stok hanya boleh berubah lewat mutasi (barang datang, pesanan, waste, opname, penyesuaian).',
    async run(db, outletId) {
      const rows = await q<{ name: string; base_unit: string; qty_on_hand: string; stock_value: string; qty_sum: string; value_sum: string }>(
        db,
        sql`select si.name, si.base_unit, si.qty_on_hand, si.stock_value,
              coalesce(sum(m.qty_delta), 0) as qty_sum, coalesce(sum(m.value_delta), 0) as value_sum
            from stock_items si left join stock_movements m on m.stock_item_id = si.id
            where si.outlet_id = ${outletId}
            group by si.id, si.name, si.base_unit, si.qty_on_hand, si.stock_value`,
      );
      const problems: string[] = [];
      for (const r of rows) {
        const qtyOk = num(r.qty_on_hand) === num(r.qty_sum);
        const valOk = Math.abs(num(r.stock_value) - num(r.value_sum)) < 0.005;
        if (!qtyOk) problems.push(`${r.name}: stok ${num(r.qty_on_hand)} ${r.base_unit}, jumlah mutasi ${num(r.qty_sum)} ${r.base_unit}.`);
        else if (!valOk) problems.push(`${r.name}: nilai stok ${rp(Math.round(num(r.stock_value)))}, jumlah mutasi ${rp(Math.round(num(r.value_sum)))}.`);
      }
      return { problems, total: rows.length, okText: `${fmtCount(rows.length)} barang stok dicek, semua cocok dengan riwayatnya.` };
    },
  },
  {
    id: 'stock_sale_deduction',
    group: 'STOCK',
    title: 'Setiap pesanan menu yang punya resep sudah memotong stok',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis beserta nomor tagihannya.',
    async run(db, outletId) {
      const rows = await q<{ bill_no: string; name: string }>(
        db,
        sql`select s.bill_no, i.name_snapshot as name from order_items i join table_sessions s on s.id = i.session_id
            where i.outlet_id = ${outletId} and i.recipe_version_id is not null
              and exists (select 1 from recipe_lines rl where rl.recipe_version_id = i.recipe_version_id)
              and not exists (select 1 from stock_movements m where m.ref_type = 'order_item' and m.ref_id = i.id and m.kind = 'SALE')`,
      );
      const [{ n } = { n: '0' }] = await q<{ n: string }>(db, sql`select count(*) as n from order_items where outlet_id = ${outletId} and recipe_version_id is not null`);
      return { problems: rows.map((r) => `Tagihan ${r.bill_no}: ${r.name} belum memotong stok.`), total: num(n), okText: `${fmtCount(num(n))} item pesanan dengan resep, semua sudah memotong stok.` };
    },
  },
  // ---------------------------------------------------------------- Kas & pembukuan
  {
    id: 'journal_balanced',
    group: 'FINANCE',
    title: 'Setiap jurnal seimbang (debit = kredit)',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis. Database seharusnya menolak jurnal yang tidak seimbang.',
    async run(db, outletId) {
      const rows = await q<{ memo: string; d: string; c: string }>(
        db,
        sql`select e.memo, sum(l.debit) as d, sum(l.credit) as c from journal_entries e join journal_lines l on l.entry_id = e.id
            where e.outlet_id = ${outletId} group by e.id, e.memo having sum(l.debit) <> sum(l.credit)`,
      );
      const [{ n } = { n: '0' }] = await q<{ n: string }>(db, sql`select count(*) as n from journal_entries where outlet_id = ${outletId}`);
      return { problems: rows.map((r) => `${r.memo}: debit ${r.d}, kredit ${r.c}.`), total: num(n), okText: `${fmtCount(num(n))} jurnal dicek, semua seimbang.` };
    },
  },
  {
    id: 'ledger_cash_drawer',
    group: 'FINANCE',
    title: 'Kas laci di jurnal = uang seharusnya di laci (buku kas)',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis. Selisih fisik uang laci dicatat lewat closing, bukan di sini.',
    async run(db, outletId) {
      const [open] = await (db as Db).select().from(cashPeriods).where(and(eq(cashPeriods.outletId, outletId), eq(cashPeriods.status, 'OPEN'))).limit(1);
      if (!open) return { problems: [], okText: 'Buku kas laci belum dimulai.' };
      const { expected } = await periodExpected(db, open);
      const book = await ledger(db, outletId, '1101', false);
      return { problems: reconcile('Kas laci (1101)', book, expected, 'uang seharusnya di laci'), okText: `Cocok: ${rp(expected)}.` };
    },
  },
  {
    id: 'cash_drawer_negative',
    group: 'FINANCE',
    title: 'Uang seharusnya di laci tidak minus',
    level: 'WARNING',
    hint: 'Ada uang keluar dari laci yang lebih besar dari uang masuk. Cek buku kas: mungkin ada tambahan uang ke laci yang belum dicatat.',
    async run(db, outletId) {
      const [open] = await (db as Db).select().from(cashPeriods).where(and(eq(cashPeriods.outletId, outletId), eq(cashPeriods.status, 'OPEN'))).limit(1);
      if (!open) return { problems: [], okText: 'Buku kas laci belum dimulai.' };
      const { expected } = await periodExpected(db, open);
      return { problems: expected < 0 ? [`Uang seharusnya di laci (periode #${open.seq}) ${rp(expected)}.`] : [], okText: 'Tidak minus.' };
    },
  },
  {
    id: 'ledger_inventory',
    group: 'FINANCE',
    title: 'Persediaan di jurnal = total nilai stok',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis.',
    async run(db, outletId) {
      const [r] = await q<{ v: string }>(db, sql`select coalesce(sum(stock_value), 0) as v from stock_items where outlet_id = ${outletId}`);
      const sub = Math.round(num(r?.v) * 100) / 100;
      const book = await ledger(db, outletId, '1201', false);
      return { problems: reconcile('Persediaan (1201)', book, sub, 'total nilai stok'), okText: `Cocok: ${rp(Math.round(sub))}.` };
    },
  },
  {
    id: 'ledger_open_bills',
    group: 'FINANCE',
    title: 'Pembayaran untuk tagihan yang belum ditutup cocok dengan jurnal',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis.',
    async run(db, outletId) {
      const [r] = await q<{ paid: string; closed: string }>(
        db,
        sql`select
              (select coalesce(sum(amount), 0) from payments where outlet_id = ${outletId} and status = 'VERIFIED' and verified_at is not null) as paid,
              (select coalesce(sum(total), 0) from table_sessions where outlet_id = ${outletId} and status = 'PAID') as closed`,
      );
      const sub = num(r?.paid) - num(r?.closed);
      const book = await ledger(db, outletId, '2105', true);
      return { problems: reconcile('Pembayaran tagihan belum ditutup (2105)', book, sub, 'pembayaran di tagihan yang masih terbuka'), okText: `Cocok: ${rp(sub)}.` };
    },
  },
  {
    id: 'ledger_reimbursements',
    group: 'FINANCE',
    title: 'Utang penggantian uang karyawan di jurnal = penggantian disetujui yang belum dibayar',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis.',
    async run(db, outletId) {
      const [r] = await q<{ v: string }>(db, sql`select coalesce(sum(amount_approved), 0) as v from reimbursements where outlet_id = ${outletId} and status = 'APPROVED_UNPAID'`);
      const sub = num(r?.v);
      const book = await ledger(db, outletId, '2102', true);
      return { problems: reconcile('Utang penggantian (2102)', book, sub, 'penggantian disetujui yang belum dibayar'), okText: `Cocok: ${rp(sub)}.` };
    },
  },
  {
    id: 'cash_closings',
    group: 'FINANCE',
    title: 'Closing kas: selisih = hitungan − seharusnya, dan saldo awal berikutnya = hitungan closing',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis beserta nomor closing-nya.',
    async run(db, outletId) {
      const rows = await q<{ seq: number; status: string; opening_balance: string; expected_amount: string | null; counted_amount: string | null; difference: string | null; prev_counted: string | null; prev_seq: number | null }>(
        db,
        sql`select cp.seq, cp.status, cp.opening_balance, cp.expected_amount, cp.counted_amount, cp.difference,
              lag(cp.counted_amount) over (order by cp.seq) as prev_counted, lag(cp.seq) over (order by cp.seq) as prev_seq
            from cash_periods cp where cp.outlet_id = ${outletId} order by cp.seq`,
      );
      const problems: string[] = [];
      for (const r of rows) {
        if (r.status === 'CLOSED' && num(r.difference) !== num(r.counted_amount) - num(r.expected_amount)) {
          problems.push(`Closing #${r.seq}: selisih ${rp(num(r.difference))}, seharusnya ${rp(num(r.counted_amount) - num(r.expected_amount))}.`);
        }
        if (r.prev_seq !== null && num(r.opening_balance) !== num(r.prev_counted)) {
          problems.push(`Periode #${r.seq}: saldo awal ${rp(num(r.opening_balance))}, hitungan closing #${r.prev_seq} ${rp(num(r.prev_counted))}.`);
        }
      }
      return { problems, total: rows.length, okText: rows.length ? `${fmtCount(rows.length)} periode kas dicek, semua cocok.` : 'Buku kas laci belum dimulai.' };
    },
  },
  // ---------------------------------------------------------------- Booking & DP
  {
    id: 'deposits_usage',
    group: 'BOOKING',
    title: 'DP yang dipakai, dikembalikan, dan hangus tidak melebihi DP yang diterima',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis beserta kode booking-nya.',
    async run(db, outletId) {
      const rows = await q<{ code: string; received: string; used: string; settled: string }>(
        db,
        sql`select b.code,
              coalesce((select sum(d.amount) from booking_deposits d where d.booking_id = b.id and d.status = 'VERIFIED'), 0) as received,
              coalesce((select sum(p.amount) from payments p where p.booking_id = b.id and p.method = 'DEPOSIT' and p.status <> 'CANCELLED'), 0) as used,
              coalesce((select sum(st.amount) from booking_deposit_settlements st where st.booking_id = b.id), 0) as settled
            from bookings b where b.outlet_id = ${outletId}`,
      );
      const problems = rows
        .filter((r) => num(r.used) + num(r.settled) > num(r.received))
        .map((r) => `Booking ${r.code}: DP diterima ${rp(num(r.received))}, dipakai ${rp(num(r.used))}, dikembalikan/hangus ${rp(num(r.settled))}.`);
      return { problems, total: rows.length, okText: `${fmtCount(rows.length)} booking dicek, semua cocok.` };
    },
  },
  {
    id: 'ledger_deposits',
    group: 'BOOKING',
    title: 'Uang muka pelanggan (DP) di jurnal = sisa DP yang belum dipakai/diputuskan',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis.',
    async run(db, outletId) {
      // DP tunai dibukukan saat dicatat (masuk laci); DP transfer/QRIS saat diverifikasi.
      const [r] = await q<{ cash: string; noncash: string; used: string; settled: string }>(
        db,
        sql`select
              (select coalesce(sum(amount), 0) from booking_deposits where outlet_id = ${outletId} and method = 'CASH' and status <> 'VOID') as cash,
              (select coalesce(sum(amount), 0) from booking_deposits where outlet_id = ${outletId} and method <> 'CASH' and status = 'VERIFIED') as noncash,
              (select coalesce(sum(amount), 0) from payments where outlet_id = ${outletId} and method = 'DEPOSIT' and status = 'VERIFIED' and verified_at is not null) as used,
              (select coalesce(sum(amount), 0) from booking_deposit_settlements where outlet_id = ${outletId}) as settled`,
      );
      const sub = num(r?.cash) + num(r?.noncash) - num(r?.used) - num(r?.settled);
      const book = await ledger(db, outletId, '2101', true);
      return { problems: reconcile('Uang muka pelanggan (2101)', book, sub, 'sisa DP di booking'), okText: `Cocok: ${rp(sub)}.` };
    },
  },
  // ---------------------------------------------------------------- Gaji & kasbon
  {
    id: 'payslip_math',
    group: 'PAYROLL',
    title: 'Slip gaji yang disetujui: rincian sama dengan total, gaji bersih = pendapatan − potongan − kasbon',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis beserta bulan dan nama karyawannya.',
    async run(db, outletId) {
      const rows = await q<{ period: string; name: string; earnings: string; salary_deductions: string; kasbon_amount: string; net_pay: string; l_earn: string; l_ded: string; l_kasbon: string }>(
        db,
        sql`select p.period, e.full_name as name, p.earnings, p.salary_deductions, p.kasbon_amount, p.net_pay,
              coalesce(sum(l.amount) filter (where l.kind in ('BASE','OVERTIME','BONUS','ADDITION')), 0) as l_earn,
              coalesce(sum(l.amount) filter (where l.kind in ('LATE_DEDUCTION','ABSENCE_DEDUCTION','OTHER_DEDUCTION')), 0) as l_ded,
              coalesce(sum(l.amount) filter (where l.kind = 'KASBON_DEDUCTION'), 0) as l_kasbon
            from payslips p join employees e on e.id = p.employee_id left join payslip_lines l on l.payslip_id = p.id
            where p.outlet_id = ${outletId} and p.status in ('APPROVED','PAID')
            group by p.id, p.period, e.full_name, p.earnings, p.salary_deductions, p.kasbon_amount, p.net_pay`,
      );
      const problems: string[] = [];
      for (const r of rows) {
        const net = num(r.earnings) - num(r.salary_deductions) - num(r.kasbon_amount);
        if (net !== num(r.net_pay) || num(r.l_earn) !== num(r.earnings) || num(r.l_ded) !== num(r.salary_deductions) || num(r.l_kasbon) !== num(r.kasbon_amount)) {
          problems.push(`Slip ${r.period} ${r.name}: gaji bersih ${rp(num(r.net_pay))}, hitung ulang ${rp(net)}.`);
        }
      }
      return { problems, total: rows.length, okText: rows.length ? `${fmtCount(rows.length)} slip disetujui dicek, semua cocok.` : 'Belum ada slip yang disetujui.' };
    },
  },
  {
    id: 'ledger_kasbon',
    group: 'PAYROLL',
    title: 'Piutang karyawan (kasbon) di jurnal = total sisa kasbon',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis.',
    async run(db, outletId) {
      const [r] = await q<{ given: string; deducted: string }>(
        db,
        sql`select
              (select coalesce(sum(amount), 0) from cash_advances where outlet_id = ${outletId} and status = 'ACTIVE') as given,
              (select coalesce(sum(kasbon_amount), 0) from payslips where outlet_id = ${outletId} and status in ('APPROVED','PAID')) as deducted`,
      );
      const sub = num(r?.given) - num(r?.deducted);
      const problems = sub < 0 ? [`Total sisa kasbon minus (${rp(sub)}).`] : [];
      const book = await ledger(db, outletId, '1301', false);
      return { problems: [...problems, ...reconcile('Piutang karyawan (1301)', book, sub, 'total sisa kasbon')], okText: `Cocok (nominal hanya untuk Owner).` };
    },
  },
  {
    id: 'ledger_payroll_payable',
    group: 'PAYROLL',
    title: 'Utang gaji di jurnal = slip disetujui yang belum dibayar',
    level: 'ERROR',
    hint: 'Laporkan ke tim teknis.',
    async run(db, outletId) {
      const [r] = await q<{ v: string }>(db, sql`select coalesce(sum(net_pay), 0) as v from payslips where outlet_id = ${outletId} and status = 'APPROVED'`);
      const sub = num(r?.v);
      const book = await ledger(db, outletId, '2106', true);
      return { problems: reconcile('Utang gaji (2106)', book, sub, 'slip disetujui belum dibayar'), okText: `Cocok (nominal hanya untuk Owner).` };
    },
  },
  // ---------------------------------------------------------------- Tablet & sinkron
  {
    id: 'sync_issues',
    group: 'SYNC',
    title: 'Tidak ada aksi tablet yang konflik, ditahan, atau ditolak',
    level: 'WARNING',
    hint: 'Buka menu Sinkron Tablet, periksa setiap aksi, lalu kirim ulang atau abaikan dengan alasan.',
    async run(db, outletId) {
      const rows = await q<{ type: string; message: string | null; status: string }>(
        db,
        sql`select type, message, status from pos_sync_events where outlet_id = ${outletId} and status in ${[...OPEN_STATUSES]} order by received_at`,
      );
      const label: Record<string, string> = { HELD: 'Ditahan', CONFLICT: 'Konflik', REJECTED: 'Ditolak' };
      return { problems: rows.map((r) => `${label[r.status] ?? r.status}: ${r.type}${r.message ? ` — ${r.message}` : ''}`), okText: 'Tidak ada aksi tablet yang perlu dicek.' };
    },
  },
  {
    id: 'devices_pending',
    group: 'SYNC',
    title: 'Tidak ada tablet dengan antrean belum terkirim lebih dari 1 jam',
    level: 'WARNING',
    hint: 'Nyalakan tablet dan sambungkan ke internet supaya antreannya terkirim. Jangan hapus data browser di tablet itu.',
    async run(db, outletId) {
      const rows = await q<{ name: string; pending_count: number; last_sync_at: Date | null }>(
        db,
        sql`select name, pending_count, last_sync_at from devices
            where outlet_id = ${outletId} and revoked_at is null and coalesce(pending_count, 0) > 0
              and (last_sync_at is null or last_sync_at < now() - interval '1 hour')`,
      );
      return { problems: rows.map((r) => `${r.name}: ${r.pending_count} aksi belum terkirim.`), okText: 'Semua antrean tablet sudah terkirim.' };
    },
  },
];

export const DATA_CHECK_IDS = CHECKS.map((c) => c.id);

/**
 * Jalankan semua pemeriksaan untuk satu outlet. Jurnal yang belum dibukukan dibukukan dulu
 * (aman dijalankan berkali-kali: setiap kejadian hanya dibukukan sekali).
 */
export async function runDataChecks(db: Db, outletId: string): Promise<DataCheckReport> {
  const started = Date.now();
  const posting = await db.transaction((tx) => postJournals(tx, outletId));
  const results: DataCheckResult[] = [];
  if (posting.problems > 0) {
    results.push({
      id: 'journal_post',
      group: 'FINANCE',
      title: 'Semua kejadian bisa dibukukan ke jurnal',
      status: 'ERROR',
      summary: `${fmtCount(posting.problems)} kejadian tidak bisa dibukukan karena rinciannya tidak cocok.`,
      details: [],
      hint: 'Laporkan ke tim teknis.',
    });
  } else {
    results.push({ id: 'journal_post', group: 'FINANCE', title: 'Semua kejadian bisa dibukukan ke jurnal', status: 'OK', summary: 'Semua sudah dibukukan.', details: [], hint: null });
  }
  for (const def of CHECKS) {
    try {
      results.push(result(def, await def.run(db, outletId)));
    } catch (e) {
      results.push({ id: def.id, group: def.group, title: def.title, status: 'ERROR', summary: 'Pemeriksaan gagal dijalankan.', details: [(e as Error).message.slice(0, 200)], hint: 'Laporkan ke tim teknis.' });
    }
  }
  const order: DataCheckGroup[] = ['SALES', 'STOCK', 'FINANCE', 'BOOKING', 'PAYROLL', 'SYNC'];
  results.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group)); // stabil: urutan dalam grup tetap
  return { checkedAt: new Date().toISOString(), durationMs: Date.now() - started, status: worstStatus(results), journalsPosted: posting.posted, results };
}
