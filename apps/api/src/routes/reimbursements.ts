/**
 * Reimbursement (Blueprint §9.3).
 * - Karyawan mengajukan tujuan, nominal, bukti. Bisa ditautkan ke nota barang datang (pembelian stok).
 * - Penyetuju (Owner / wewenang `reimbursement.approve`) boleh mengubah nominal SEBELUM menyetujui;
 *   nominal awal tetap tersimpan dan alasan perubahan dicatat.
 * - Status: PENDING → APPROVED_UNPAID → PAID, atau REJECTED / CANCELLED (oleh pengaju selama PENDING).
 * - Pembayaran boleh menyusul: catat cara bayar, tanggal, bukti opsional. Dari kas laci → tercatat di buku kas.
 * - Tertaut nota barang datang: nominal mengikuti nota (dibayar dari "uang karyawan"), jadi tidak ada beban kedua.
 * Karyawan hanya melihat pengajuannya sendiri.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  formatRupiah,
  reimbursementCreateSchema,
  reimbursementDecisionSchema,
  reimbursementPaySchema,
  type LinkableReceipt,
  type ReimbursementListResponse,
  type ReimbursementPayMethod,
  type ReimbursementRow,
  type ReimbursementStatus,
} from '@pos/shared';
import type { Deps } from '../app';
import type { DbOrTx } from '../db/client';
import { goodsReceipts, reimbursementChanges, reimbursements, users } from '../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { isUniqueViolation, outletTimezone } from '../lib/pos';
import { hasScope } from '../lib/inventory';
import { cashMovements, localDateOf, openPeriod } from '../lib/finance';
import { checkAttachablePhoto } from './files';

type IdParams = { Params: { id: string } };
const SCOPE = 'reimbursement.approve';
const ACTIVE = ['PENDING', 'APPROVED_UNPAID', 'PAID'] as const;

function receiptLabel(r: { receivedAt: Date; supplierName: string | null }, tz: string): string {
  const d = new Intl.DateTimeFormat('id-ID', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(r.receivedAt);
  return `Barang datang ${d}${r.supplierName ? ` — ${r.supplierName}` : ''}`;
}

async function receiptTotals(db: DbOrTx, ids: string[]) {
  if (!ids.length) return new Map<string, { total: number | null; paidFrom: string | null; receivedAt: Date; supplierName: string | null }>();
  const rows = await db
    .select({
      id: goodsReceipts.id,
      receivedAt: goodsReceipts.receivedAt,
      supplierName: goodsReceipts.supplierName,
      status: goodsReceipts.amountStatus,
      paidFrom: goodsReceipts.paidFrom,
      total: sql<string | null>`(select sum(l.amount_final) from goods_receipt_lines l where l.goods_receipt_id = "goods_receipts"."id")`,
    })
    .from(goodsReceipts)
    .where(inArray(goodsReceipts.id, ids));
  return new Map(rows.map((r) => [r.id, { total: r.status === 'FINAL' ? Number(r.total ?? 0) : null, paidFrom: r.status === 'FINAL' ? r.paidFrom : null, receivedAt: r.receivedAt, supplierName: r.supplierName }]));
}

async function rowsFor(db: DbOrTx, req: FastifyRequest, where: ReturnType<typeof and>, limit = 100): Promise<ReimbursementRow[]> {
  const requester = alias(users, 'requester');
  const decider = alias(users, 'decider');
  const payer = alias(users, 'payer');
  const rows = await db
    .select({ r: reimbursements, requester: requester.displayName, decider: decider.displayName, payer: payer.displayName })
    .from(reimbursements)
    .leftJoin(requester, eq(requester.id, reimbursements.requestedBy))
    .leftJoin(decider, eq(decider.id, reimbursements.decidedBy))
    .leftJoin(payer, eq(payer.id, reimbursements.paidBy))
    .where(where)
    .orderBy(desc(reimbursements.requestedAt), desc(reimbursements.id))
    .limit(limit);
  const ids = rows.map((x) => x.r.id);
  const changer = alias(users, 'changer');
  const changes = ids.length
    ? await db
        .select({ c: reimbursementChanges, by: changer.displayName })
        .from(reimbursementChanges)
        .leftJoin(changer, eq(changer.id, reimbursementChanges.changedBy))
        .where(inArray(reimbursementChanges.reimbursementId, ids))
    : [];
  const tz = await outletTimezone(db, req.auth!.outletId);
  const receipts = await receiptTotals(db, rows.map((x) => x.r.goodsReceiptId).filter((v): v is string => !!v));
  return rows.map(({ r, requester: rq, decider: dc, payer: py }) => {
    const gr = r.goodsReceiptId ? receipts.get(r.goodsReceiptId) : undefined;
    return {
      id: r.id,
      requestedById: r.requestedBy,
      requestedByName: rq ?? '-',
      requestedAt: r.requestedAt.toISOString(),
      purpose: r.purpose,
      category: r.category,
      amountRequested: r.amountRequested,
      amountApproved: r.amountApproved,
      status: r.status as ReimbursementStatus,
      proofFileId: r.proofFileId,
      goodsReceiptId: r.goodsReceiptId,
      goodsReceiptLabel: gr ? receiptLabel(gr, tz) : null,
      goodsReceiptTotal: gr?.total ?? null,
      goodsReceiptPaidFrom: gr?.paidFrom ?? null,
      decidedByName: dc ?? null,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decisionNote: r.decisionNote,
      paidMethod: (r.paidMethod as ReimbursementPayMethod | null) ?? null,
      paidOn: r.paidOn,
      paidByName: py ?? null,
      paidProofFileId: r.paidProofFileId,
      payNote: r.payNote,
      changes: changes
        .filter((c) => c.c.reimbursementId === r.id)
        .map((c) => ({ fromAmount: c.c.fromAmount, toAmount: c.c.toAmount, reason: c.c.reason, changedByName: c.by ?? '-', changedAt: c.c.changedAt.toISOString() })),
    };
  });
}

async function one(db: DbOrTx, req: FastifyRequest, id: string): Promise<ReimbursementRow> {
  const a = req.auth!;
  const [row] = await rowsFor(db, req, and(eq(reimbursements.id, id), eq(reimbursements.outletId, a.outletId)), 1);
  if (!row) throw notFound('Pengajuan tidak ditemukan.');
  if (!hasScope(req, SCOPE) && row.requestedById !== a.userId) throw notFound('Pengajuan tidak ditemukan.');
  return row;
}

export const reimbursementRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.get<{ Querystring: { view?: string } }>('/reimbursements', async (req): Promise<ReimbursementListResponse> => {
    const a = req.auth!;
    const canApprove = hasScope(req, SCOPE);
    if (!canApprove && !a.permissions.has('reimbursement.request')) throw forbidden();
    const view = req.query.view ?? (canApprove ? 'pending' : 'mine');
    const base = eq(reimbursements.outletId, a.outletId);
    let where;
    if (view === 'mine' || !canApprove) where = and(base, eq(reimbursements.requestedBy, a.userId));
    else if (view === 'pending') where = and(base, eq(reimbursements.status, 'PENDING'));
    else if (view === 'unpaid') where = and(base, eq(reimbursements.status, 'APPROVED_UNPAID'));
    else where = and(base, inArray(reimbursements.status, ['PAID', 'REJECTED', 'CANCELLED']));
    return { canApprove, rows: await rowsFor(db, req, where) };
  });

  /** Nota barang datang yang bisa ditautkan: dicatat oleh pengaju, 60 hari terakhir, belum punya pengajuan aktif. */
  app.get('/reimbursements/receipts', { config: { permission: 'reimbursement.request' } }, async (req): Promise<LinkableReceipt[]> => {
    const a = req.auth!;
    const since = new Date(Date.now() - 60 * 24 * 3600 * 1000);
    const rows = await db
      .select({ id: goodsReceipts.id, receivedAt: goodsReceipts.receivedAt, supplierName: goodsReceipts.supplierName })
      .from(goodsReceipts)
      .where(
        and(
          eq(goodsReceipts.outletId, a.outletId),
          eq(goodsReceipts.receivedBy, a.userId),
          gte(goodsReceipts.receivedAt, since),
          sql`not exists (select 1 from reimbursements r where r.goods_receipt_id = "goods_receipts"."id" and r.status in ('PENDING','APPROVED_UNPAID','PAID'))`,
        ),
      )
      .orderBy(desc(goodsReceipts.receivedAt))
      .limit(30);
    const tz = await outletTimezone(db, a.outletId);
    return rows.map((r) => ({ id: r.id, label: receiptLabel(r, tz), receivedAt: r.receivedAt.toISOString() }));
  });

  app.post('/reimbursements', { config: { permission: 'reimbursement.request' } }, async (req, reply): Promise<ReimbursementRow> => {
    const input = parse(reimbursementCreateSchema, req.body);
    const a = req.auth!;
    const [dup] = await db.select({ id: reimbursements.id }).from(reimbursements).where(and(eq(reimbursements.outletId, a.outletId), eq(reimbursements.clientId, input.clientId)));
    if (dup) {
      reply.status(200);
      return one(db, req, dup.id);
    }
    if (input.proofFileId) await checkAttachablePhoto(db, req, input.proofFileId, 'FINANCE_PROOF');
    let id = newId();
    try {
      await db.transaction(async (tx) => {
        if (input.goodsReceiptId) {
          const [gr] = await tx
            .select({ id: goodsReceipts.id, receivedBy: goodsReceipts.receivedBy })
            .from(goodsReceipts)
            .where(and(eq(goodsReceipts.id, input.goodsReceiptId), eq(goodsReceipts.outletId, a.outletId)))
            .for('update');
          if (!gr) throw badRequest('VALIDATION_ERROR', 'Nota barang datang tidak ditemukan.', { goodsReceiptId: 'Tidak ditemukan.' });
          if (gr.receivedBy !== a.userId && !a.isOwner) throw forbidden('Hanya pencatat nota itu yang bisa mengajukan penggantiannya.');
          const [dup] = await tx
            .select({ id: reimbursements.id })
            .from(reimbursements)
            .where(and(eq(reimbursements.goodsReceiptId, gr.id), inArray(reimbursements.status, [...ACTIVE])));
          if (dup) throw conflict('ALREADY_REQUESTED', 'Nota ini sudah punya pengajuan penggantian.');
        }
        await tx.insert(reimbursements).values({
          id,
          outletId: a.outletId,
          clientId: input.clientId,
          requestedBy: a.userId,
          purpose: input.purpose,
          category: input.goodsReceiptId ? null : input.category,
          amountRequested: input.amount,
          proofFileId: input.proofFileId,
          goodsReceiptId: input.goodsReceiptId,
        });
        await writeAudit(tx, req, { action: 'reimbursement.requested', entityType: 'reimbursement', entityId: id, after: { purpose: input.purpose, amount: input.amount, category: input.category, goodsReceiptId: input.goodsReceiptId } });
      });
    } catch (err) {
      if (!isUniqueViolation(err, 'reimbursements_client_uq')) throw err;
      const [ex] = await db.select({ id: reimbursements.id }).from(reimbursements).where(and(eq(reimbursements.outletId, a.outletId), eq(reimbursements.clientId, input.clientId)));
      id = ex!.id;
    }
    reply.status(201);
    return one(db, req, id);
  });

  app.post<IdParams>('/reimbursements/:id/cancel', async (req): Promise<ReimbursementRow> => {
    const a = req.auth!;
    await db.transaction(async (tx) => {
      const [r] = await tx.select().from(reimbursements).where(and(eq(reimbursements.id, req.params.id), eq(reimbursements.outletId, a.outletId))).for('update');
      if (!r || r.requestedBy !== a.userId) throw notFound('Pengajuan tidak ditemukan.');
      if (r.status !== 'PENDING') throw conflict('NOT_PENDING', 'Pengajuan ini sudah diputuskan.');
      await tx.update(reimbursements).set({ status: 'CANCELLED', decidedAt: new Date(), decidedBy: a.userId, decisionNote: 'Dibatalkan pengaju' }).where(eq(reimbursements.id, r.id));
      await writeAudit(tx, req, { action: 'reimbursement.cancelled', entityType: 'reimbursement', entityId: r.id });
    });
    return one(db, req, req.params.id);
  });

  app.post<IdParams>('/reimbursements/:id/decision', async (req): Promise<ReimbursementRow> => {
    if (!hasScope(req, SCOPE)) throw forbidden('Anda tidak punya wewenang menyetujui reimbursement.');
    const input = parse(reimbursementDecisionSchema, req.body);
    const a = req.auth!;
    await db.transaction(async (tx) => {
      const [r] = await tx.select().from(reimbursements).where(and(eq(reimbursements.id, req.params.id), eq(reimbursements.outletId, a.outletId))).for('update');
      if (!r) throw notFound('Pengajuan tidak ditemukan.');
      if (r.status !== 'PENDING') throw conflict('NOT_PENDING', 'Pengajuan ini sudah diputuskan.');
      if (!a.isOwner && r.requestedBy === a.userId) throw forbidden('Pengajuan Anda sendiri harus diputuskan orang lain.');
      const now = new Date();
      if (input.decision === 'REJECT') {
        await tx.update(reimbursements).set({ status: 'REJECTED', decidedBy: a.userId, decidedAt: now, decisionNote: input.note }).where(eq(reimbursements.id, r.id));
        await writeAudit(tx, req, { action: 'reimbursement.rejected', entityType: 'reimbursement', entityId: r.id, after: { note: input.note } });
        return;
      }
      let amount = input.amount ?? r.amountRequested;
      let category = input.category ?? r.category;
      if (r.goodsReceiptId) {
        // Nominal mengikuti nota barang datang yang dibayar dari uang karyawan (satu sumber kebenaran → tidak dobel).
        const gr = (await receiptTotals(tx, [r.goodsReceiptId])).get(r.goodsReceiptId);
        if (!gr || gr.total === null) throw conflict('RECEIPT_AMOUNT_PENDING', 'Nominal nota barang datang belum diisi. Isi dulu di Stok → Barang datang (dibayar dari: uang karyawan).');
        if (gr.paidFrom !== 'EMPLOYEE') throw conflict('RECEIPT_NOT_EMPLOYEE', 'Nota ini tidak tercatat dibayar dengan uang karyawan. Koreksi "Dibayar dari" di nota dulu.');
        if (input.amount !== null && input.amount !== gr.total) {
          throw badRequest('AMOUNT_FOLLOWS_RECEIPT', `Nominal mengikuti nota (Rp${formatRupiah(gr.total)}). Untuk mengubahnya, koreksi nominal nota.`, { amount: 'Mengikuti nota.' });
        }
        amount = gr.total;
        category = null;
      } else if (!category) {
        throw badRequest('VALIDATION_ERROR', 'Pilih kategori pengeluaran.', { category: 'Pilih kategori.' });
      }
      if (amount !== r.amountRequested) {
        if (!input.note || input.note.length < 3) throw badRequest('REASON_REQUIRED', 'Nominal diubah. Tulis alasannya.', { note: 'Wajib karena nominal diubah.' });
        await tx.insert(reimbursementChanges).values({ id: newId(), reimbursementId: r.id, fromAmount: r.amountRequested, toAmount: amount, reason: input.note, changedBy: a.userId, changedAt: now });
      }
      await tx
        .update(reimbursements)
        .set({ status: 'APPROVED_UNPAID', amountApproved: amount, category, decidedBy: a.userId, decidedAt: now, decisionNote: input.note })
        .where(eq(reimbursements.id, r.id));
      await writeAudit(tx, req, { action: 'reimbursement.approved', entityType: 'reimbursement', entityId: r.id, before: { amount: r.amountRequested }, after: { amount, category, note: input.note } });
    });
    return one(db, req, req.params.id);
  });

  app.post<IdParams>('/reimbursements/:id/pay', async (req): Promise<ReimbursementRow> => {
    if (!hasScope(req, SCOPE)) throw forbidden('Anda tidak punya wewenang membayar reimbursement.');
    const input = parse(reimbursementPaySchema, req.body);
    const a = req.auth!;
    if (input.proofFileId) await checkAttachablePhoto(db, req, input.proofFileId, 'FINANCE_PROOF');
    const tz = await outletTimezone(db, a.outletId);
    if (input.paidOn > localDateOf(new Date(), tz)) throw badRequest('VALIDATION_ERROR', 'Tanggal bayar tidak boleh di masa depan.', { paidOn: 'Tidak boleh di masa depan.' });
    await db.transaction(async (tx) => {
      const [r] = await tx.select().from(reimbursements).where(and(eq(reimbursements.id, req.params.id), eq(reimbursements.outletId, a.outletId))).for('update');
      if (!r) throw notFound('Pengajuan tidak ditemukan.');
      if (r.status !== 'APPROVED_UNPAID') throw conflict('NOT_APPROVED', r.status === 'PAID' ? 'Sudah dibayar.' : 'Pengajuan ini belum disetujui.');
      const now = new Date();
      if (input.method === 'CASH_DRAWER') {
        const p = await openPeriod(tx, a.outletId, true);
        if (!p) throw conflict('CASH_NOT_STARTED', 'Buku kas belum dimulai, jadi tidak bisa bayar dari kas laci.');
        await tx.insert(cashMovements).values({ id: newId(), outletId: a.outletId, periodId: p.id, kind: 'REIMBURSEMENT_PAY', amount: -r.amountApproved!, refType: 'reimbursement', refId: r.id, note: r.purpose, recordedBy: a.userId, at: now });
      }
      await tx
        .update(reimbursements)
        .set({ status: 'PAID', paidMethod: input.method, paidOn: input.paidOn, paidBy: a.userId, paidAt: now, paidProofFileId: input.proofFileId, payNote: input.note })
        .where(eq(reimbursements.id, r.id));
      await writeAudit(tx, req, { action: 'reimbursement.paid', entityType: 'reimbursement', entityId: r.id, after: { amount: r.amountApproved, method: input.method, paidOn: input.paidOn } });
    });
    return one(db, req, req.params.id);
  });
};
