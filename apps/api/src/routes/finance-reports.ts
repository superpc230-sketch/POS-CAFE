/**
 * Laporan keuangan (Blueprint §9.4, §11). Hanya Owner / izin `finance.reports.view`.
 * Setiap kali dibuka, kejadian yang belum dibukukan dibukukan dulu (aman diulang).
 * - Laba rugi sederhana per rentang tanggal (penjualan, diskon, HPP, waste, konsumsi internal,
 *   selisih stok, beban operasional per kategori, selisih kas yang sudah di-review).
 * - Posisi saldo per tanggal akhir (kas laci, uang belanja di karyawan, persediaan, DP, utang, modal, prive).
 * - Buku jurnal (bisa diunduh CSV untuk akuntan).
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import {
  ACCOUNTS,
  accountName,
  financeRangeSchema,
  isDebitNormal,
  profitAndLoss,
  toScaled,
  fromScaled,
  VALUE_DP,
  type FinanceReportResponse,
  type JournalEntryRow,
} from '@pos/shared';
import type { Deps } from '../app';
import type { Db } from '../db/client';
import { cashPeriods, goodsReceipts, journalEntries, journalLines, pettyCash, reimbursements } from '../db/schema';
import { badRequest } from '../lib/errors';
import { outletTimezone } from '../lib/pos';
import { localDateOf, pendingClosingReviews, postJournals, type PostResult } from '../lib/finance';

const PERM = { config: { permission: 'finance.reports.view' } };

async function range(db: Db, req: FastifyRequest<{ Querystring: { from?: string; to?: string } }>) {
  const tz = await outletTimezone(db, req.auth!.outletId);
  const today = localDateOf(new Date(), tz);
  const r = financeRangeSchema.safeParse({ from: req.query.from ?? `${today.slice(0, 8)}01`, to: req.query.to ?? today });
  if (!r.success) throw badRequest('VALIDATION_ERROR', r.error.issues[0]?.message ?? 'Tanggal tidak valid.');
  return { ...r.data, tz };
}

async function post(db: Db, outletId: string): Promise<PostResult> {
  return db.transaction((tx) => postJournals(tx, outletId));
}

async function entries(db: Db, outletId: string, from: string, to: string, limit: number): Promise<JournalEntryRow[]> {
  const es = await db
    .select()
    .from(journalEntries)
    .where(and(eq(journalEntries.outletId, outletId), gte(journalEntries.entryDate, from), lte(journalEntries.entryDate, to)))
    .orderBy(asc(journalEntries.occurredAt), asc(journalEntries.id))
    .limit(limit);
  const ids = es.map((e) => e.id);
  const ls = ids.length ? await db.select().from(journalLines).where(inArray(journalLines.entryId, ids)).orderBy(asc(journalLines.lineNo)) : [];
  return es
    .map((e) => ({
      id: e.id,
      entryDate: e.entryDate,
      occurredAt: e.occurredAt.toISOString(),
      sourceType: e.sourceType,
      kind: e.kind,
      memo: e.memo,
      lines: ls
        .filter((l) => l.entryId === e.id)
        .map((l) => ({ account: l.accountCode, accountName: accountName(l.accountCode), debit: l.debit, credit: l.credit, category: l.category })),
    }))
    .filter((e) => e.lines.length > 0);
}

const csvCell = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export const financeReportRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.get<{ Querystring: { from?: string; to?: string } }>('/finance/report', PERM, async (req): Promise<FinanceReportResponse> => {
    const outletId = req.auth!.outletId;
    const { from, to } = await range(db, req);
    const posted = await post(db, outletId);
    const sums = await db.execute<{ code: string; category: string | null; period: string; total: string }>(sql`
      select l.account_code as code, l.category,
        coalesce(sum(case when e.entry_date >= ${from}::date then l.debit - l.credit else 0 end), 0) as period,
        coalesce(sum(l.debit - l.credit), 0) as total
      from journal_lines l join journal_entries e on e.id = l.entry_id
      where e.outlet_id = ${outletId} and e.entry_date <= ${to}::date
      group by l.account_code, l.category`);
    const periodByAccount = new Map<string, bigint>();
    const totalByAccount = new Map<string, bigint>();
    const opByCategory = new Map<string, bigint>();
    for (const r of sums) {
      const p = toScaled(r.period, VALUE_DP);
      periodByAccount.set(r.code, (periodByAccount.get(r.code) ?? 0n) + p);
      totalByAccount.set(r.code, (totalByAccount.get(r.code) ?? 0n) + toScaled(r.total, VALUE_DP));
      if (r.code === '5401') opByCategory.set(r.category ?? 'LAINNYA', (opByCategory.get(r.category ?? 'LAINNYA') ?? 0n) + p);
    }
    const pl = profitAndLoss(
      new Map([...periodByAccount].map(([k, v]) => [k, fromScaled(v, VALUE_DP)])),
      [...opByCategory].map(([category, v]) => ({ category, amount: fromScaled(v, VALUE_DP) })),
    );
    const balances = ACCOUNTS.filter((a) => a.type === 'ASSET' || a.type === 'LIABILITY' || a.type === 'EQUITY').map((a) => {
      const raw = totalByAccount.get(a.code) ?? 0n;
      return { code: a.code, name: a.name, type: a.type, balance: fromScaled(isDebitNormal(a.code) ? raw : -raw, VALUE_DP) };
    });
    const count = async (q: Promise<Array<{ n: number }>>) => (await q)[0]?.n ?? 0;
    const n = sql<number>`count(*)::int`;
    const [start] = await db.select({ at: cashPeriods.openedAt }).from(cashPeriods).where(and(eq(cashPeriods.outletId, outletId), eq(cashPeriods.seq, 1)));
    return {
      from,
      to,
      pl,
      balances,
      notes: {
        pendingReceiptAmounts: await count(db.select({ n }).from(goodsReceipts).where(and(eq(goodsReceipts.outletId, outletId), eq(goodsReceipts.amountStatus, 'PENDING')))),
        openPetty: await count(db.select({ n }).from(pettyCash).where(and(eq(pettyCash.outletId, outletId), eq(pettyCash.status, 'OPEN')))),
        pendingClosingReviews: await pendingClosingReviews(db, outletId),
        unpaidReimbursements: await count(db.select({ n }).from(reimbursements).where(and(eq(reimbursements.outletId, outletId), eq(reimbursements.status, 'APPROVED_UNPAID')))),
        pendingReimbursements: await count(db.select({ n }).from(reimbursements).where(and(eq(reimbursements.outletId, outletId), eq(reimbursements.status, 'PENDING')))),
        postingProblems: posted.problems,
      },
      cashBookStartedAt: start?.at.toISOString() ?? null,
    };
  });

  app.get<{ Querystring: { from?: string; to?: string } }>('/finance/journal', PERM, async (req): Promise<JournalEntryRow[]> => {
    const outletId = req.auth!.outletId;
    const { from, to } = await range(db, req);
    await post(db, outletId);
    return entries(db, outletId, from, to, 1000);
  });

  app.get<{ Querystring: { from?: string; to?: string } }>('/finance/journal.csv', PERM, async (req, reply) => {
    const outletId = req.auth!.outletId;
    const { from, to } = await range(db, req);
    await post(db, outletId);
    const rows = await entries(db, outletId, from, to, 20000);
    const lines = ['Tanggal,Waktu,Keterangan,Kode akun,Nama akun,Kategori,Debit,Kredit'];
    for (const e of rows) {
      for (const l of e.lines) {
        lines.push([e.entryDate, e.occurredAt, e.memo, l.account, l.accountName, l.category ?? '', l.debit, l.credit].map((v) => csvCell(String(v))).join(','));
      }
    }
    reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="jurnal-${from}-sd-${to}.csv"`)
      .header('Cache-Control', 'no-store');
    return `﻿${lines.join('\n')}\n`;
  });
};
