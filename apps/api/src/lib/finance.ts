/**
 * Kas & keuangan (Fase 4, Blueprint §9).
 *
 * Jurnal otomatis dibuat "di belakang layar" dari catatan yang sudah ada (pembayaran, tagihan lunas,
 * mutasi stok, nominal nota, buku kas laci, kas kecil, reimbursement, closing). Pembukuan berjalan
 * setiap kali laporan keuangan dibuka, dan aman diulang:
 * - kunci unik (sumber, id, jenis) mencegah satu kejadian dibukukan dua kali;
 * - kunci advisory per outlet mencegah dua proses membukukan bersamaan;
 * - database menolak jurnal yang tidak seimbang (migrasi 0010).
 */
import type { FastifyRequest } from 'fastify';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  CASH_MOVEMENT_LABEL,
  cashPartsFromMovements,
  depositMoneySource,
  closingResult,
  creditOf,
  debitOf,
  expectedCash,
  journalForCashAdvance,
  journalForCashAdvanceVoid,
  journalForCashMovement,
  journalForCashOpening,
  journalForClosingDifference,
  journalForClosingReview,
  journalForDepositForfeited,
  journalForDepositReceived,
  journalForDepositRefund,
  journalForLateCashChange,
  journalForPayment,
  journalForPayslipApproved,
  journalForPayslipPaid,
  journalForPettySettlement,
  journalForReceiptAmount,
  journalForReimbursementApproved,
  journalForReimbursementPaid,
  journalForSale,
  journalForStockMovement,
  periodLabel,
  STOCK_MOVEMENT_LABEL,
  type CashEntryRow,
  type CashMovementKind,
  type CashPeriodView,
  type ClosingRow,
  type DepositMethod,
  type JournalLine,
  type PettyPurpose,
  type PettyRow,
  type ReimbursementPayMethod,
  type StockMovementKindForJournal,
} from '@pos/shared';
import type { DbOrTx, Tx } from '../db/client';
import { cashClosingReviews, cashMovements, cashPeriods, devices, journalEntries, journalLines, pettyCash, posSyncEvents, users } from '../db/schema';
import { newId } from './ids';
import { outletTimezone } from './pos';

// ---------------------------------------------------------------------------------------------
// Izin
// ---------------------------------------------------------------------------------------------

export function can(req: FastifyRequest, permission: string): boolean {
  const a = req.auth!;
  return a.isOwner || a.permissions.has(permission);
}

// ---------------------------------------------------------------------------------------------
// Tanggal lokal
// ---------------------------------------------------------------------------------------------

const dateFormats = new Map<string, Intl.DateTimeFormat>();

export function localDateOf(d: Date, tz: string): string {
  let f = dateFormats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    dateFormats.set(tz, f);
  }
  return f.format(d);
}

const toDate = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));
const num = (v: unknown) => Number(v ?? 0);

// ---------------------------------------------------------------------------------------------
// Periode kas laci
// ---------------------------------------------------------------------------------------------

export type CashPeriodRecord = typeof cashPeriods.$inferSelect;

export async function openPeriod(db: DbOrTx, outletId: string, lock = false): Promise<CashPeriodRecord | null> {
  const q = db.select().from(cashPeriods).where(and(eq(cashPeriods.outletId, outletId), eq(cashPeriods.status, 'OPEN')));
  const [p] = lock ? await q.for('update') : await q;
  return p ?? null;
}

/** Penjualan tunai dalam jendela waktu periode (dibaca langsung dari pembayaran, termasuk yang masuk belakangan dari tablet). */
export async function cashSalesIn(db: DbOrTx, outletId: string, from: Date, to: Date | null): Promise<{ total: number; count: number }> {
  const rows = await db.execute<{ total: string | null; n: string }>(sql`
    select coalesce(sum(amount), 0) as total, count(*) as n from payments
    where outlet_id = ${outletId} and method = 'CASH' and status = 'VERIFIED'
      and created_at >= ${from.toISOString()}::timestamptz
      ${to ? sql`and created_at < ${to.toISOString()}::timestamptz` : sql``}`);
  const r = [...rows][0];
  return { total: num(r?.total), count: num(r?.n) };
}

export async function periodMovements(db: DbOrTx, periodId: string) {
  return db
    .select({ m: cashMovements, by: users.displayName })
    .from(cashMovements)
    .leftJoin(users, eq(users.id, cashMovements.recordedBy))
    .where(eq(cashMovements.periodId, periodId))
    .orderBy(asc(cashMovements.at), asc(cashMovements.id));
}

/** Kas ekspektasi periode sekarang (§9.1). */
export async function periodExpected(db: DbOrTx, p: CashPeriodRecord) {
  const sales = await cashSalesIn(db, p.outletId, p.openedAt, p.closedAt);
  const moves = await periodMovements(db, p.id);
  const parts = cashPartsFromMovements(
    p.openingBalance,
    sales.total,
    moves.map((x) => ({ kind: x.m.kind as CashMovementKind, amount: x.m.amount })),
  );
  return { parts, expected: expectedCash(parts), sales, moves };
}

function movementLabel(kind: CashMovementKind, counterpart: string | null): string {
  if (kind === 'CASH_ADD') return counterpart === 'OWNER' ? 'Tambah uang dari Owner' : counterpart === 'BANK' ? 'Tambah uang dari bank' : 'Tambah uang dari brankas';
  if (kind === 'CASH_OUT') return counterpart === 'BANK' ? 'Setor ke bank' : 'Pindah ke brankas / Owner (uang cafe)';
  return CASH_MOVEMENT_LABEL[kind];
}

export async function periodView(db: DbOrTx, p: CashPeriodRecord): Promise<CashPeriodView> {
  const { parts, expected, sales, moves } = await periodExpected(db, p);
  const [opener] = p.openedBy ? await db.select({ n: users.displayName }).from(users).where(eq(users.id, p.openedBy)) : [];
  const entries: CashEntryRow[] = moves.map(({ m, by }) => ({
    id: m.id,
    at: m.at.toISOString(),
    kind: m.kind as CashMovementKind,
    label: movementLabel(m.kind as CashMovementKind, m.counterpart),
    amount: m.amount,
    counterpart: m.counterpart,
    note: m.note,
    recordedByName: by ?? '-',
  }));
  const closing = p.status === 'CLOSED' ? ((await closingRows(db, p.outletId, [p.id]))[0] ?? null) : null;
  return {
    id: p.id,
    seq: p.seq,
    status: p.status as 'OPEN' | 'CLOSED',
    openedAt: p.openedAt.toISOString(),
    openedByName: opener?.n ?? null,
    openingBalance: p.openingBalance,
    parts,
    cashSalesCount: sales.count,
    expected,
    entries,
    closing,
  };
}

/** Closing beserta perubahan setelah closing & review Owner. `ids` kosong = semua (terbaru dulu). */
export async function closingRows(db: DbOrTx, outletId: string, ids?: string[], limit = 120): Promise<ClosingRow[]> {
  const closer = alias(users, 'closer');
  const rows = await db
    .select({ p: cashPeriods, closedByName: closer.displayName })
    .from(cashPeriods)
    .leftJoin(closer, eq(closer.id, cashPeriods.closedBy))
    .where(and(eq(cashPeriods.outletId, outletId), eq(cashPeriods.status, 'CLOSED'), ids?.length ? inArray(cashPeriods.id, ids) : undefined))
    .orderBy(desc(cashPeriods.seq))
    .limit(limit);
  if (!rows.length) return [];
  const periodIds = rows.map((r) => r.p.id);
  const now = await db.execute<{ id: string; total: string }>(sql`
    select cp.id, coalesce(sum(p.amount), 0) as total
    from cash_periods cp
    left join payments p on p.outlet_id = cp.outlet_id and p.method = 'CASH' and p.status = 'VERIFIED'
      and p.created_at >= cp.opened_at and p.created_at < cp.closed_at
    where cp.id in ${periodIds}
    group by cp.id`);
  const salesNow = new Map([...now].map((r) => [r.id, num(r.total)]));
  const reviewer = alias(users, 'reviewer');
  const reviews = await db
    .select({ r: cashClosingReviews, by: reviewer.displayName })
    .from(cashClosingReviews)
    .leftJoin(reviewer, eq(reviewer.id, cashClosingReviews.reviewedBy))
    .where(inArray(cashClosingReviews.periodId, periodIds))
    .orderBy(asc(cashClosingReviews.reviewedAt));
  return rows.map(({ p, closedByName }) => {
    const late = (salesNow.get(p.id) ?? 0) - (p.cashSalesSnapshot ?? 0);
    const effective = (p.countedAmount ?? 0) - ((p.expectedAmount ?? 0) + late);
    const mine = reviews.filter((r) => r.r.periodId === p.id);
    const reviewed = mine.reduce((n, r) => n + r.r.amount, 0);
    return {
      periodId: p.id,
      seq: p.seq,
      openedAt: p.openedAt.toISOString(),
      closedAt: p.closedAt!.toISOString(),
      closedByName,
      openingBalance: p.openingBalance,
      expectedAmount: p.expectedAmount ?? 0,
      countedAmount: p.countedAmount ?? 0,
      difference: p.difference ?? 0,
      result: closingResult(p.difference ?? 0),
      reason: p.differenceReason,
      lateChange: late,
      effectiveDifference: effective,
      reviewedAmount: reviewed,
      reviewPending: effective !== reviewed,
      reviews: mine.map((r) => ({ amount: r.r.amount, note: r.r.note, reviewedByName: r.by ?? '-', reviewedAt: r.r.reviewedAt.toISOString() })),
    };
  });
}

export async function pendingClosingReviews(db: DbOrTx, outletId: string): Promise<number> {
  return (await closingRows(db, outletId)).filter((r) => r.reviewPending).length;
}

/** Tablet POS yang masih punya antrean/konflik → kas ekspektasi mungkin belum lengkap. */
export async function syncWarning(db: DbOrTx, outletId: string): Promise<string | null> {
  const [q] = await db
    .select({ n: sql<number>`coalesce(sum(${devices.pendingCount}), 0)::int` })
    .from(devices)
    .where(and(eq(devices.outletId, outletId), sql`${devices.revokedAt} is null`));
  const [c] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(posSyncEvents)
    .where(and(eq(posSyncEvents.outletId, outletId), sql`${posSyncEvents.status} in ('CONFLICT','HELD')`));
  const parts: string[] = [];
  if ((q?.n ?? 0) > 0) parts.push(`${q!.n} aksi di tablet belum terkirim`);
  if ((c?.n ?? 0) > 0) parts.push(`${c!.n} aksi tablet perlu dicek Owner`);
  return parts.length ? `${parts.join(' dan ')}. Kas ekspektasi mungkin belum termasuk transaksi itu.` : null;
}

// ---------------------------------------------------------------------------------------------
// Kas kecil
// ---------------------------------------------------------------------------------------------

export async function pettyRows(db: DbOrTx, where: ReturnType<typeof and>, limit = 100): Promise<PettyRow[]> {
  const taker = alias(users, 'taker');
  const recorder = alias(users, 'recorder');
  const settler = alias(users, 'settler');
  const rows = await db
    .select({ p: pettyCash, taker: taker.displayName, recorder: recorder.displayName, settler: settler.displayName })
    .from(pettyCash)
    .leftJoin(taker, eq(taker.id, pettyCash.takenBy))
    .leftJoin(recorder, eq(recorder.id, pettyCash.recordedBy))
    .leftJoin(settler, eq(settler.id, pettyCash.settledBy))
    .where(where)
    .orderBy(desc(pettyCash.takenAt), desc(pettyCash.id))
    .limit(limit);
  return rows.map(({ p, taker: t, recorder: r, settler: s }) => ({
    id: p.id,
    takenById: p.takenBy,
    takenByName: t ?? '-',
    recordedByName: r ?? '-',
    takenAt: p.takenAt.toISOString(),
    amountTaken: p.amountTaken,
    purpose: p.purpose as PettyPurpose,
    category: p.category,
    reason: p.reason,
    status: p.status as 'OPEN' | 'SETTLED',
    amountSpent: p.amountSpent,
    amountReturned: p.amountReturned,
    settledAt: p.settledAt?.toISOString() ?? null,
    settledByName: s ?? null,
    receiptFileId: p.receiptFileId,
    settleNote: p.settleNote,
  }));
}

// ---------------------------------------------------------------------------------------------
// Jurnal otomatis
// ---------------------------------------------------------------------------------------------

interface JournalInput {
  sourceType: string;
  sourceId: string;
  kind: string;
  occurredAt: Date;
  memo: string;
  lines: JournalLine[];
}

/** Baris per perintah INSERT saat membukukan banyak jurnal sekaligus (mis. pertama kali setelah lama tidak dibuka). */
const JOURNAL_BATCH = 500;
/** Jumlah jurnal baru dalam sekali pembukuan yang membuat statistik tabel jurnal diperbarui. */
const ANALYZE_AFTER_POSTED = 5_000;

/**
 * Simpan sekumpulan jurnal dalam beberapa perintah besar (bukan satu per satu).
 * Jurnal yang sudah ada (kunci unik sumber+jenis) dilewati; baris jurnal hanya disimpan untuk jurnal yang benar-benar baru.
 * Keseimbangan tiap jurnal tetap diperiksa database saat transaksi selesai (trigger migrasi 0010).
 */
async function insertJournals(tx: Tx, outletId: string, tz: string, list: JournalInput[]): Promise<number> {
  let posted = 0;
  for (let i = 0; i < list.length; i += JOURNAL_BATCH) {
    const chunk = list.slice(i, i + JOURNAL_BATCH).map((e) => ({ id: newId(), e }));
    const ins = await tx
      .insert(journalEntries)
      .values(
        chunk.map(({ id, e }) => ({
          id,
          outletId,
          entryDate: localDateOf(e.occurredAt, tz),
          occurredAt: e.occurredAt,
          sourceType: e.sourceType,
          sourceId: e.sourceId,
          kind: e.kind,
          memo: e.memo.slice(0, 200),
        })),
      )
      .onConflictDoNothing()
      .returning({ id: journalEntries.id });
    if (!ins.length) continue;
    posted += ins.length;
    const fresh = new Set(ins.map((r) => r.id));
    const lines = chunk
      .filter(({ id }) => fresh.has(id))
      .flatMap(({ id, e }) =>
        e.lines.map((l, n) => ({ id: newId(), entryId: id, lineNo: n + 1, accountCode: l.account, debit: debitOf(l), credit: creditOf(l), category: l.category ?? null })),
      );
    for (let j = 0; j < lines.length; j += JOURNAL_BATCH) await tx.insert(journalLines).values(lines.slice(j, j + JOURNAL_BATCH));
  }
  return posted;
}

const notPosted = (type: string, idCol: string, kind: string | ReturnType<typeof sql>) =>
  sql`not exists (select 1 from journal_entries j where j.source_type = ${type} and j.source_id = ${sql.raw(idCol)} and j.kind = ${kind})`;

export interface PostResult {
  posted: number;
  problems: number;
}

/** Bukukan semua kejadian yang belum dibukukan. Dipanggil di dalam transaksi. */
export async function postJournals(tx: Tx, outletId: string): Promise<PostResult> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`journal:${outletId}`}))`);
  const tz = await outletTimezone(tx, outletId);
  const result: PostResult = { posted: 0, problems: 0 };
  // Jurnal dikumpulkan dulu lalu disimpan bersama-sama; antrean selalu dikosongkan sebelum membaca bagian
  // berikutnya, sehingga setiap bagian tetap melihat jurnal yang dibuat bagian sebelumnya.
  let queue: JournalInput[] = [];
  const flush = async () => {
    if (!queue.length) return;
    const list = queue;
    queue = [];
    result.posted += await insertJournals(tx, outletId, tz, list);
  };
  const post = async (build: () => JournalInput) => {
    try {
      queue.push(build());
    } catch {
      result.problems += 1; // rincian tidak cocok; dicatat sebagai masalah, tidak menghentikan pembukuan lain
      return;
    }
    if (queue.length >= JOURNAL_BATCH * 4) await flush();
  };
  const read = async <T extends Record<string, unknown>>(query: SQL) => {
    await flush();
    return tx.execute<T>(query);
  };

  // 1. Pembayaran tagihan diterima / dibatalkan.
  const pays = await read<{ id: string; method: 'CASH' | 'QRIS' | 'DEPOSIT'; amount: string; created_at: Date; status: string; cancelled_at: Date | null; bill_no: string; received: boolean }>(sql`
    select * from (
      -- Belum dibukukan sama sekali. (Dua bagian terpisah, bukan "A atau B", supaya database bisa memakai
      -- anti-join yang cepat: uji data setahun 300 ms → 40 ms.)
      select p.id, p.method, p.amount, p.created_at, p.status, p.cancelled_at, s.bill_no, false as received
      from payments p join table_sessions s on s.id = p.session_id
      where p.outlet_id = ${outletId} and p.verified_at is not null and ${notPosted('payment', 'p.id', 'RECEIVED')}
      union all
      -- Sudah dibukukan diterima, lalu dibatalkan dan pembatalannya belum dibukukan.
      select p.id, p.method, p.amount, p.created_at, p.status, p.cancelled_at, s.bill_no, true as received
      from payments p join table_sessions s on s.id = p.session_id
      where p.outlet_id = ${outletId} and p.verified_at is not null and p.status = 'CANCELLED'
        and not ${notPosted('payment', 'p.id', 'RECEIVED')} and ${notPosted('payment', 'p.id', 'CANCELLED')}
    ) x
    order by x.created_at`);
  for (const p of pays) {
    const label = p.method === 'CASH' ? 'tunai' : p.method === 'QRIS' ? 'QRIS' : 'DP booking';
    if (!p.received) {
      await post(() => ({ sourceType: 'payment', sourceId: p.id, kind: 'RECEIVED', occurredAt: toDate(p.created_at), memo: `Pembayaran ${label} tagihan ${p.bill_no}`, lines: journalForPayment({ method: p.method, amount: num(p.amount) }) }));
    }
    if (p.status === 'CANCELLED') {
      await post(() => ({ sourceType: 'payment', sourceId: p.id, kind: 'CANCELLED', occurredAt: toDate(p.cancelled_at ?? p.created_at), memo: `Pembayaran ${label} tagihan ${p.bill_no} dibatalkan`, lines: journalForPayment({ method: p.method, amount: num(p.amount), reverse: true }) }));
    }
  }

  // 2. Tagihan lunas → pendapatan (makanan/minuman), diskon, pajak.
  const sales = await read<{ id: string; bill_no: string; closed_at: Date; subtotal: string; discount_total: string; tax_amount: string; charge_total: string; total: string; drink: string }>(sql`
    select s.id, s.bill_no, s.closed_at, s.subtotal, s.discount_total, s.tax_amount, s.charge_total, s.total,
      coalesce((select sum((i.qty - i.cancelled_qty) * i.unit_price_snapshot) from order_items i where i.session_id = s.id and i.station = 'DRINK'), 0) as drink
    from table_sessions s
    where s.outlet_id = ${outletId} and s.status = 'PAID' and ${notPosted('table_session', 's.id', 'SALE')}
    order by s.closed_at`);
  for (const s of sales) {
    const subtotal = num(s.subtotal);
    const drink = Math.min(num(s.drink), subtotal);
    await post(() => ({
      sourceType: 'table_session',
      sourceId: s.id,
      kind: 'SALE',
      occurredAt: toDate(s.closed_at),
      memo: `Penjualan tagihan ${s.bill_no}`,
      lines: journalForSale({
        foodGross: subtotal - drink,
        drinkGross: drink,
        discountTotal: num(s.discount_total),
        taxAmount: num(s.tax_amount),
        chargeTotal: num(s.charge_total),
        total: num(s.total),
      }),
    }));
  }

  // 3. Mutasi stok → persediaan / HPP / waste / konsumsi internal / selisih stok.
  const moves = await read<{ id: string; kind: StockMovementKindForJournal; value_delta: string; variance: string; at: Date; name: string }>(sql`
    select m.id, m.kind, m.value_delta, m.variance, m.at, si.name
    from stock_movements m join stock_items si on si.id = m.stock_item_id
    where m.outlet_id = ${outletId} and ${notPosted('stock_movement', 'm.id', sql`m.kind`)}
    order by m.at, m.id`);
  for (const m of moves) {
    await post(() => ({
      sourceType: 'stock_movement',
      sourceId: m.id,
      kind: m.kind,
      occurredAt: toDate(m.at),
      memo: `${STOCK_MOVEMENT_LABEL[m.kind]}: ${m.name}`,
      lines: journalForStockMovement({ kind: m.kind, valueDelta: m.value_delta, variance: m.variance }),
    }));
  }

  // 4. Nominal nota barang datang diisi/dikoreksi → melunasi penampung dari sumber uang.
  const amounts = await read<{ id: string; amount: string; paid_from: string; entered_at: Date; supplier: string | null; prev_amount: string | null; prev_paid_from: string | null }>(sql`
    select l.id, l.amount, l.paid_from, l.entered_at, r.supplier_name as supplier, prev.amount as prev_amount, prev.paid_from as prev_paid_from
    from goods_receipt_amount_log l
    join goods_receipts r on r.id = l.goods_receipt_id
    left join lateral (
      select x.amount, x.paid_from from goods_receipt_amount_log x
      where x.line_id = l.line_id and (x.entered_at, x.id) < (l.entered_at, l.id)
      order by x.entered_at desc, x.id desc limit 1
    ) prev on true
    where r.outlet_id = ${outletId} and ${notPosted('receipt_amount', 'l.id', 'AMOUNT')}
    order by l.entered_at, l.id`);
  for (const a of amounts) {
    await post(() => ({
      sourceType: 'receipt_amount',
      sourceId: a.id,
      kind: 'AMOUNT',
      occurredAt: toDate(a.entered_at),
      memo: `Nominal nota barang datang${a.supplier ? ` (${a.supplier})` : ''}${a.prev_amount !== null ? ' — koreksi' : ''}`,
      lines: journalForReceiptAmount({
        amount: num(a.amount),
        paidFrom: a.paid_from,
        previous: a.prev_amount !== null ? { amount: num(a.prev_amount), paidFrom: a.prev_paid_from ?? a.paid_from } : null,
      }),
    }));
  }

  // 5. Buku kas laci.
  const cms = await read<{ id: string; kind: CashMovementKind; amount: string; counterpart: string | null; at: Date; note: string | null }>(sql`
    select m.id, m.kind, m.amount, m.counterpart, m.at, m.note from cash_movements m
    where m.outlet_id = ${outletId} and ${notPosted('cash_movement', 'm.id', sql`m.kind`)}
    order by m.at, m.id`);
  for (const m of cms) {
    await post(() => ({
      sourceType: 'cash_movement',
      sourceId: m.id,
      kind: m.kind,
      occurredAt: toDate(m.at),
      memo: `${movementLabel(m.kind, m.counterpart)}${m.note ? `: ${m.note}` : ''}`,
      lines: journalForCashMovement({ kind: m.kind, amount: num(m.amount), counterpart: m.counterpart }),
    }));
  }

  // 6. Kas kecil operasional dipertanggungjawabkan → beban operasional per kategori.
  const petty = await read<{ id: string; amount_spent: string; category: string | null; settled_at: Date; reason: string }>(sql`
    select p.id, p.amount_spent, p.category, p.settled_at, p.reason from petty_cash p
    where p.outlet_id = ${outletId} and p.status = 'SETTLED' and p.purpose = 'OPERASIONAL' and ${notPosted('petty_cash', 'p.id', 'EXPENSE')}`);
  for (const p of petty) {
    await post(() => ({
      sourceType: 'petty_cash',
      sourceId: p.id,
      kind: 'EXPENSE',
      occurredAt: toDate(p.settled_at),
      memo: `Kas kecil: ${p.reason}`,
      lines: journalForPettySettlement({ purpose: 'OPERASIONAL', spent: num(p.amount_spent), category: p.category }),
    }));
  }

  // 7. Reimbursement disetujui / dibayar.
  const reims = await read<{ id: string; status: string; amount_approved: string; category: string | null; goods_receipt_id: string | null; decided_at: Date; paid_at: Date | null; paid_method: ReimbursementPayMethod | null; purpose: string; approved: boolean }>(sql`
    select r.id, r.status, r.amount_approved, r.category, r.goods_receipt_id, r.decided_at, r.paid_at, r.paid_method, r.purpose,
      exists (select 1 from journal_entries j where j.source_type = 'reimbursement' and j.source_id = r.id and j.kind = 'APPROVED') as approved
    from reimbursements r
    where r.outlet_id = ${outletId} and r.status in ('APPROVED_UNPAID','PAID')
      and (${notPosted('reimbursement', 'r.id', 'APPROVED')} or (r.status = 'PAID' and ${notPosted('reimbursement', 'r.id', 'PAID')}))`);
  for (const r of reims) {
    if (!r.approved) {
      await post(() => ({
        sourceType: 'reimbursement',
        sourceId: r.id,
        kind: 'APPROVED',
        occurredAt: toDate(r.decided_at),
        memo: `Reimbursement disetujui: ${r.purpose}`,
        lines: journalForReimbursementApproved({ amount: num(r.amount_approved), category: r.category, linkedToReceipt: !!r.goods_receipt_id }),
      }));
    }
    if (r.status === 'PAID') {
      await post(() => ({
        sourceType: 'reimbursement',
        sourceId: r.id,
        kind: 'PAID',
        occurredAt: toDate(r.paid_at ?? r.decided_at),
        memo: `Reimbursement dibayar: ${r.purpose}`,
        lines: journalForReimbursementPaid({ amount: num(r.amount_approved), method: r.paid_method ?? 'CASH_DRAWER' }),
      }));
    }
  }

  // 8. Periode kas: saldo awal buku kas, selisih closing, perubahan setelah closing, review Owner.
  const periods = await read<{ id: string; seq: number; status: string; opened_at: Date; closed_at: Date | null; opening_adjustment: string | null; difference: string | null; cash_sales_snapshot: string | null; opening_done: boolean; closing_done: boolean; sales_now: string; late_posted: string; late_n: string }>(sql`
    select cp.id, cp.seq, cp.status, cp.opened_at, cp.closed_at, cp.opening_adjustment, cp.difference, cp.cash_sales_snapshot,
      exists (select 1 from journal_entries j where j.source_type = 'cash_period' and j.source_id = cp.id and j.kind = 'OPENING') as opening_done,
      exists (select 1 from journal_entries j where j.source_type = 'cash_period' and j.source_id = cp.id and j.kind = 'CLOSING') as closing_done,
      case when cp.status = 'CLOSED' then coalesce((select sum(p.amount) from payments p where p.outlet_id = cp.outlet_id and p.method = 'CASH'
        and p.status = 'VERIFIED' and p.created_at >= cp.opened_at and p.created_at < cp.closed_at), 0) else 0 end as sales_now,
      coalesce((select sum(l.debit - l.credit) from journal_lines l join journal_entries e on e.id = l.entry_id
        where e.source_type = 'cash_period' and e.source_id = cp.id and e.kind like 'LATE:%' and l.account_code = '1901'), 0) as late_posted,
      (select count(*) from journal_entries e where e.source_type = 'cash_period' and e.source_id = cp.id and e.kind like 'LATE:%') as late_n
    from cash_periods cp where cp.outlet_id = ${outletId}
    order by cp.seq`);
  for (const p of periods) {
    if (p.opening_adjustment !== null && !p.opening_done) {
      await post(() => ({ sourceType: 'cash_period', sourceId: p.id, kind: 'OPENING', occurredAt: toDate(p.opened_at), memo: 'Saldo awal buku kas laci', lines: journalForCashOpening(num(p.opening_adjustment)) }));
    }
    if (p.status !== 'CLOSED') continue;
    if (!p.closing_done) {
      await post(() => ({ sourceType: 'cash_period', sourceId: p.id, kind: 'CLOSING', occurredAt: toDate(p.closed_at), memo: `Selisih closing kas #${p.seq} (menunggu review Owner)`, lines: journalForClosingDifference(num(p.difference)) }));
    }
    const late = num(p.sales_now) - num(p.cash_sales_snapshot);
    const delta = late - Math.round(num(p.late_posted));
    if (delta !== 0) {
      await post(() => ({
        sourceType: 'cash_period',
        sourceId: p.id,
        kind: `LATE:${num(p.late_n) + 1}`,
        occurredAt: new Date(),
        memo: `Penjualan tunai masuk setelah closing kas #${p.seq}`,
        lines: journalForLateCashChange(delta),
      }));
    }
  }
  // 9. DP booking non-tunai (transfer/QRIS) setelah diverifikasi → uang muka pelanggan (liabilitas), bukan penjualan.
  //    DP tunai dibukukan lewat buku kas laci (BOOKING_DP / BOOKING_DP_VOID) di langkah 5.
  const deps = await read<{ id: string; no: string; method: DepositMethod; amount: string; verified_at: Date; code: string }>(sql`
    select d.id, d.no, d.method, d.amount, d.verified_at, b.code from booking_deposits d join bookings b on b.id = d.booking_id
    where d.outlet_id = ${outletId} and d.status = 'VERIFIED' and d.method <> 'CASH' and ${notPosted('booking_deposit', 'd.id', 'RECEIVED')}
    order by d.verified_at`);
  for (const d of deps) {
    await post(() => ({
      sourceType: 'booking_deposit',
      sourceId: d.id,
      kind: 'RECEIVED',
      occurredAt: toDate(d.verified_at),
      memo: `DP ${d.no} booking ${d.code}`,
      lines: journalForDepositReceived({ amount: num(d.amount), source: depositMoneySource(d.method) }),
    }));
  }

  // 10. Keputusan Owner atas sisa DP: hangus → pendapatan pembatalan booking; dikembalikan lewat transfer.
  //     Pengembalian tunai dari laci dibukukan lewat buku kas laci (BOOKING_REFUND).
  const settles = await read<{ id: string; kind: 'REFUND' | 'FORFEIT'; method: string | null; amount: string; decided_at: Date; code: string }>(sql`
    select st.id, st.kind, st.method, st.amount, st.decided_at, b.code from booking_deposit_settlements st join bookings b on b.id = st.booking_id
    where st.outlet_id = ${outletId} and (st.kind = 'FORFEIT' or st.method = 'TRANSFER') and ${notPosted('booking_settlement', 'st.id', sql`st.kind`)}
    order by st.decided_at`);
  for (const st of settles) {
    await post(() => ({
      sourceType: 'booking_settlement',
      sourceId: st.id,
      kind: st.kind,
      occurredAt: toDate(st.decided_at),
      memo: st.kind === 'FORFEIT' ? `DP booking ${st.code} hangus` : `DP booking ${st.code} dikembalikan (transfer)`,
      lines: st.kind === 'FORFEIT' ? journalForDepositForfeited({ amount: num(st.amount) }) : journalForDepositRefund({ amount: num(st.amount), source: 'BANK' }),
    }));
  }

  // 11. Kasbon lewat transfer dan pembatalannya (§10.5). Kasbon tunai dari laci dibukukan lewat buku kas (langkah 5).
  //     Memo tanpa nama karyawan: rincian kasbon privat (§2.5).
  const advs = await read<{ id: string; no: string; amount: string; status: string; given_at: Date; voided_at: Date | null; given: boolean }>(sql`
    select a.id, a.no, a.amount, a.status, a.given_at, a.voided_at,
      exists (select 1 from journal_entries j where j.source_type = 'cash_advance' and j.source_id = a.id and j.kind = 'GIVEN') as given
    from cash_advances a
    where a.outlet_id = ${outletId} and a.method = 'TRANSFER'
      and (${notPosted('cash_advance', 'a.id', 'GIVEN')} or (a.status = 'VOID' and ${notPosted('cash_advance', 'a.id', 'VOID')}))
    order by a.given_at`);
  for (const a of advs) {
    if (!a.given) {
      await post(() => ({ sourceType: 'cash_advance', sourceId: a.id, kind: 'GIVEN', occurredAt: toDate(a.given_at), memo: `Kasbon karyawan ${a.no} (transfer)`, lines: journalForCashAdvance({ amount: num(a.amount), source: 'BANK' }) }));
    }
    if (a.status === 'VOID') {
      await post(() => ({ sourceType: 'cash_advance', sourceId: a.id, kind: 'VOID', occurredAt: toDate(a.voided_at ?? a.given_at), memo: `Kasbon ${a.no} dibatalkan`, lines: journalForCashAdvanceVoid({ amount: num(a.amount), source: 'BANK' }) }));
    }
  }

  // 12. Slip gaji disetujui → beban gaji, potongan kasbon, utang gaji. Dibayar lewat transfer → utang gaji lunas.
  //     Dibayar tunai dari laci dibukukan lewat buku kas (PAYROLL_PAY, langkah 5).
  const slips = await read<{ id: string; period: string; status: string; earnings: string; salary_deductions: string; kasbon_amount: string; net_pay: string; approved_at: Date; paid_at: Date | null; paid_method: string | null; approved: boolean }>(sql`
    select p.id, p.period, p.status, p.earnings, p.salary_deductions, p.kasbon_amount, p.net_pay, p.approved_at, p.paid_at, p.paid_method,
      exists (select 1 from journal_entries j where j.source_type = 'payslip' and j.source_id = p.id and j.kind = 'APPROVED') as approved
    from payslips p
    where p.outlet_id = ${outletId} and p.status in ('APPROVED','PAID')
      and (${notPosted('payslip', 'p.id', 'APPROVED')}
        or (p.status = 'PAID' and p.paid_method = 'TRANSFER' and p.net_pay > 0 and ${notPosted('payslip', 'p.id', 'PAID')}))
    order by p.approved_at`);
  for (const p of slips) {
    if (!p.approved) {
      await post(() => ({
        sourceType: 'payslip',
        sourceId: p.id,
        kind: 'APPROVED',
        occurredAt: toDate(p.approved_at),
        memo: `Gaji karyawan ${periodLabel(p.period)} disetujui`,
        lines: journalForPayslipApproved({ earnings: num(p.earnings), salaryDeductions: num(p.salary_deductions), kasbon: num(p.kasbon_amount) }),
      }));
    }
    if (p.status === 'PAID' && p.paid_method === 'TRANSFER' && num(p.net_pay) > 0) {
      await post(() => ({ sourceType: 'payslip', sourceId: p.id, kind: 'PAID', occurredAt: toDate(p.paid_at ?? p.approved_at), memo: `Gaji karyawan ${periodLabel(p.period)} dibayar (transfer)`, lines: journalForPayslipPaid({ net: num(p.net_pay), source: 'BANK' }) }));
    }
  }

  const reviews = await read<{ id: string; amount: string; reviewed_at: Date; seq: number }>(sql`
    select r.id, r.amount, r.reviewed_at, cp.seq from cash_closing_reviews r join cash_periods cp on cp.id = r.period_id
    where cp.outlet_id = ${outletId} and ${notPosted('cash_review', 'r.id', 'REVIEW')}`);
  for (const r of reviews) {
    await post(() => ({ sourceType: 'cash_review', sourceId: r.id, kind: 'REVIEW', occurredAt: toDate(r.reviewed_at), memo: `Review selisih closing kas #${r.seq}`, lines: journalForClosingReview(num(r.amount)) }));
  }
  await flush();
  // Setelah membukukan banyak sekaligus (mis. pertama kali, atau setelah lama tidak dibuka), perbarui statistik
  // tabel jurnal supaya pembukuan & laporan berikutnya tetap cepat. Uji data setahun: tanpa ini pengecekan
  // berikutnya 36 detik sampai database memperbarui statistiknya sendiri; dengan ini < 0,5 detik.
  // Bila pengguna database bukan pemilik tabel, PostgreSQL hanya memberi peringatan (tidak gagal).
  if (result.posted >= ANALYZE_AFTER_POSTED) await tx.execute(sql`analyze journal_entries, journal_lines`);
  return result;
}

/** Saldo Kas laci di jurnal (untuk saldo awal buku kas). */
export async function bookBalance(db: DbOrTx, outletId: string, account: string): Promise<number> {
  const rows = await db.execute<{ b: string | null }>(sql`
    select coalesce(sum(l.debit - l.credit), 0) as b from journal_lines l join journal_entries e on e.id = l.entry_id
    where e.outlet_id = ${outletId} and l.account_code = ${account}`);
  return Math.round(num([...rows][0]?.b));
}

export { cashMovements, cashPeriods, pettyCash };
