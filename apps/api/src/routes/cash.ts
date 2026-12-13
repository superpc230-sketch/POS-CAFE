/**
 * Kas laci, kas kecil, closing (Blueprint §9.1, §9.2).
 * - Buku kas dimulai Owner sekali (hitung uang di laci). Sesudahnya saldo awal = hitungan closing sebelumnya.
 * - Kas ekspektasi real-time = saldo awal + penjualan tunai − pengeluaran tunai − refund − penarikan Owner
 *   + setoran/penyesuaian. Penjualan tunai dibaca langsung dari pembayaran.
 * - Closing hanya akhir hari; selisih wajib alasan; kasir tetap boleh closing; selisih masuk antrean review Owner.
 * - Kas kecil: catat siapa mengambil, berapa, untuk apa; lalu berapa dibelanjakan & kembali.
 * Semua aksi online saja (Blueprint §1.2: offline hanya untuk POS).
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  cashMovementCreateSchema,
  cashStartSchema,
  closingReviewSchema,
  closingSchema,
  formatRupiah,
  pettyCreateSchema,
  pettySettleSchema,
  type CashBookResponse,
  type ClosingResponse,
  type ClosingRow,
  type FinanceHomeSummary,
  type PersonOption,
  type PettyRow,
} from '@pos/shared';
import type { Deps } from '../app';
import type { Tx } from '../db/client';
import { cashClosingReviews, reimbursements, users } from '../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { isUniqueViolation } from '../lib/pos';
import { hasScope } from '../lib/inventory';
import {
  bookBalance,
  can,
  cashMovements,
  cashPeriods,
  closingRows,
  openPeriod,
  pendingClosingReviews,
  periodExpected,
  periodView,
  pettyCash,
  pettyRows,
  postJournals,
  syncWarning,
} from '../lib/finance';
import { checkAttachablePhoto } from './files';

type IdParams = { Params: { id: string } };
const CASH_ANY = ['cash.view', 'cash.closing', 'cash.petty.record'];
const REVIEW_SCOPE = 'cash.closing.review';
const rp = (n: number) => `Rp${formatRupiah(n)}`;

async function requireOpenPeriod(tx: Tx, outletId: string) {
  const p = await openPeriod(tx, outletId, true);
  if (!p) throw conflict('CASH_NOT_STARTED', 'Buku kas belum dimulai. Owner perlu mengisi saldo awal kas laci dulu.');
  return p;
}

async function onePetty(tx: Tx, req: FastifyRequest, id: string): Promise<PettyRow> {
  const [row] = await pettyRows(tx, and(eq(pettyCash.id, id), eq(pettyCash.outletId, req.auth!.outletId)), 1);
  if (!row) throw notFound('Catatan kas kecil tidak ditemukan.');
  return row;
}

export const cashRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.get('/cash/current', { config: { anyPermission: CASH_ANY } }, async (req): Promise<CashBookResponse> => {
    const a = req.auth!;
    const seeCash = can(req, 'cash.view');
    const [any] = await db.select({ id: cashPeriods.id }).from(cashPeriods).where(eq(cashPeriods.outletId, a.outletId)).limit(1);
    const p = await openPeriod(db, a.outletId);
    const last = seeCash ? (await closingRows(db, a.outletId, undefined, 1))[0] ?? null : null;
    return {
      started: !!any,
      canSeeCash: seeCash,
      canClose: can(req, 'cash.closing'),
      canMoveCash: can(req, 'cash.closing'),
      canRecordPetty: can(req, 'cash.petty.record'),
      canStart: a.isOwner && !any,
      isOwner: a.isOwner,
      period: p && seeCash ? await periodView(db, p) : null,
      openPetty: can(req, 'cash.petty.record') || seeCash ? await pettyRows(db, and(eq(pettyCash.outletId, a.outletId), eq(pettyCash.status, 'OPEN'))) : [],
      syncWarning: seeCash ? await syncWarning(db, a.outletId) : null,
      lastClosing: last,
    };
  });

  app.get('/cash/summary', async (req): Promise<FinanceHomeSummary> => {
    const a = req.auth!;
    const p = await openPeriod(db, a.outletId);
    const [any] = await db.select({ id: cashPeriods.id }).from(cashPeriods).where(eq(cashPeriods.outletId, a.outletId)).limit(1);
    const count = async (where: ReturnType<typeof and>) => (await db.select({ n: sql<number>`count(*)::int` }).from(reimbursements).where(where))[0]?.n ?? 0;
    const approver = hasScope(req, 'reimbursement.approve');
    const [petty] = can(req, 'cash.petty.record') || can(req, 'cash.view')
      ? await db.select({ n: sql<number>`count(*)::int` }).from(pettyCash).where(and(eq(pettyCash.outletId, a.outletId), eq(pettyCash.status, 'OPEN')))
      : [];
    return {
      cashStarted: !!any,
      cashExpected: p && can(req, 'cash.view') ? (await periodExpected(db, p)).expected : null,
      openPetty: petty?.n ?? 0,
      pendingClosingReviews: hasScope(req, REVIEW_SCOPE) ? await pendingClosingReviews(db, a.outletId) : 0,
      pendingReimbursements: approver ? await count(and(eq(reimbursements.outletId, a.outletId), eq(reimbursements.status, 'PENDING'))) : 0,
      unpaidReimbursements: approver ? await count(and(eq(reimbursements.outletId, a.outletId), eq(reimbursements.status, 'APPROVED_UNPAID'))) : 0,
      myOpenReimbursements: can(req, 'reimbursement.request')
        ? await count(and(eq(reimbursements.requestedBy, a.userId), inArray(reimbursements.status, ['PENDING', 'APPROVED_UNPAID'])))
        : 0,
    };
  });

  /** Owner memulai buku kas: hitung uang di laci sekarang. Sekali saja. */
  app.post('/cash/start', { config: { access: 'owner' } }, async (req, reply) => {
    const input = parse(cashStartSchema, req.body);
    const a = req.auth!;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`cash:${a.outletId}`}))`);
      const [any] = await tx.select({ id: cashPeriods.id }).from(cashPeriods).where(eq(cashPeriods.outletId, a.outletId)).limit(1);
      if (any) throw conflict('CASH_ALREADY_STARTED', 'Buku kas sudah dimulai.');
      // Bukukan dulu semua penjualan sebelumnya, lalu samakan Kas laci di jurnal dengan hitungan fisik.
      await postJournals(tx, a.outletId);
      const adjustment = input.openingBalance - (await bookBalance(tx, a.outletId, '1101'));
      const id = newId();
      await tx.insert(cashPeriods).values({
        id,
        outletId: a.outletId,
        seq: 1,
        openedAt: new Date(),
        openedBy: a.userId,
        openingBalance: input.openingBalance,
        openingAdjustment: adjustment,
        openingNote: input.note,
      });
      await writeAudit(tx, req, { action: 'cash.book.started', entityType: 'cash_period', entityId: id, after: { openingBalance: input.openingBalance, note: input.note } });
    });
    reply.status(201);
    return { ok: true };
  });

  /** Tambah uang ke laci, pindahkan uang dari laci, atau penarikan Owner. */
  app.post('/cash/movements', { config: { anyPermission: ['cash.closing'] } }, async (req, reply) => {
    const input = parse(cashMovementCreateSchema, req.body);
    const a = req.auth!;
    if (input.kind === 'OWNER_WITHDRAWAL' && !a.isOwner) throw forbidden('Penarikan Owner hanya bisa dicatat oleh Owner.');
    try {
      await db.transaction(async (tx) => {
        const p = await requireOpenPeriod(tx, a.outletId);
        const id = newId();
        const amount = input.kind === 'CASH_ADD' ? input.amount : -input.amount;
        await tx.insert(cashMovements).values({
          id,
          outletId: a.outletId,
          periodId: p.id,
          kind: input.kind,
          amount,
          counterpart: input.kind === 'OWNER_WITHDRAWAL' ? null : input.counterpart,
          clientId: input.clientId,
          note: input.note,
          recordedBy: a.userId,
        });
        await writeAudit(tx, req, { action: `cash.movement.${input.kind.toLowerCase()}`, entityType: 'cash_movement', entityId: id, after: { amount, counterpart: input.counterpart, note: input.note } });
      });
    } catch (err) {
      if (!isUniqueViolation(err, 'cash_movements_client_uq')) throw err; // kiriman ulang: sudah tercatat
    }
    reply.status(201);
    return { ok: true };
  });

  /** Daftar orang untuk "diambil oleh" (kas kecil). */
  app.get('/cash/people', { config: { anyPermission: ['cash.petty.record'] } }, async (req): Promise<PersonOption[]> => {
    const rows = await db
      .select({ id: users.id, name: users.displayName })
      .from(users)
      .where(and(eq(users.outletId, req.auth!.outletId), eq(users.status, 'ACTIVE')))
      .orderBy(asc(users.displayName));
    return rows;
  });

  app.get<{ Querystring: { state?: string } }>('/cash/petty', { config: { anyPermission: ['cash.petty.record', 'cash.view'] } }, async (req): Promise<PettyRow[]> => {
    const a = req.auth!;
    const state = req.query.state === 'all' ? 'all' : 'open';
    return pettyRows(db, and(eq(pettyCash.outletId, a.outletId), state === 'open' ? eq(pettyCash.status, 'OPEN') : undefined), state === 'open' ? 200 : 100);
  });

  app.post('/cash/petty', { config: { permission: 'cash.petty.record' } }, async (req, reply): Promise<PettyRow> => {
    const input = parse(pettyCreateSchema, req.body);
    const a = req.auth!;
    const [taker] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, input.takenByUserId), eq(users.outletId, a.outletId), eq(users.status, 'ACTIVE')));
    if (!taker) throw badRequest('VALIDATION_ERROR', 'Pilih orang yang mengambil uang.', { takenByUserId: 'Tidak ditemukan.' });
    // Kiriman ulang (kunci sama): kembalikan catatan yang sudah ada, uang tidak diambil dua kali.
    const [dup] = await db.select({ id: pettyCash.id }).from(pettyCash).where(and(eq(pettyCash.outletId, a.outletId), eq(pettyCash.clientId, input.clientId)));
    if (dup) {
      reply.status(200);
      return db.transaction((tx) => onePetty(tx, req, dup.id));
    }
    if (input.receiptFileId) await checkAttachablePhoto(db, req, input.receiptFileId, 'FINANCE_PROOF');
    let id = newId();
    try {
      await db.transaction(async (tx) => {
        const p = await requireOpenPeriod(tx, a.outletId);
        const now = new Date();
        const settle = input.amountSpent !== null;
        const spent = input.amountSpent ?? 0;
        await tx.insert(pettyCash).values({
          id,
          outletId: a.outletId,
          clientId: input.clientId,
          takenBy: input.takenByUserId,
          recordedBy: a.userId,
          takenAt: now,
          amountTaken: input.amountTaken,
          purpose: input.purpose,
          category: input.category,
          reason: input.reason,
          receiptFileId: input.receiptFileId,
          ...(settle
            ? { status: 'SETTLED' as const, amountSpent: spent, amountReturned: input.amountTaken - spent, settledBy: a.userId, settledAt: now }
            : {}),
        });
        await tx.insert(cashMovements).values({ id: newId(), outletId: a.outletId, periodId: p.id, kind: 'PETTY_OUT', amount: -input.amountTaken, refType: 'petty_cash', refId: id, recordedBy: a.userId, at: now });
        if (settle && input.amountTaken - spent !== 0) {
          await tx.insert(cashMovements).values({ id: newId(), outletId: a.outletId, periodId: p.id, kind: 'PETTY_RETURN', amount: input.amountTaken - spent, refType: 'petty_cash', refId: id, recordedBy: a.userId, at: now });
        }
        await writeAudit(tx, req, {
          action: settle ? 'cash.petty.paid' : 'cash.petty.taken',
          entityType: 'petty_cash',
          entityId: id,
          after: { takenBy: input.takenByUserId, amountTaken: input.amountTaken, purpose: input.purpose, category: input.category, reason: input.reason, amountSpent: input.amountSpent },
        });
      });
    } catch (err) {
      if (!isUniqueViolation(err, 'petty_cash_client_uq')) throw err;
      const [ex] = await db.select({ id: pettyCash.id }).from(pettyCash).where(and(eq(pettyCash.outletId, a.outletId), eq(pettyCash.clientId, input.clientId)));
      id = ex!.id;
    }
    reply.status(201);
    return db.transaction((tx) => onePetty(tx, req, id));
  });

  /** Kas kecil dipertanggungjawabkan: berapa dibelanjakan; sisa kembali ke laci (minus = kekurangan dibayar dari laci). */
  app.post<IdParams>('/cash/petty/:id/settle', { config: { permission: 'cash.petty.record' } }, async (req): Promise<PettyRow> => {
    const input = parse(pettySettleSchema, req.body);
    const a = req.auth!;
    if (input.receiptFileId) await checkAttachablePhoto(db, req, input.receiptFileId, 'FINANCE_PROOF');
    return db.transaction(async (tx) => {
      const [row] = await tx.select().from(pettyCash).where(and(eq(pettyCash.id, req.params.id), eq(pettyCash.outletId, a.outletId))).for('update');
      if (!row) throw notFound('Catatan kas kecil tidak ditemukan.');
      if (row.status !== 'OPEN') throw conflict('ALREADY_SETTLED', 'Kas kecil ini sudah dipertanggungjawabkan.');
      const category = input.category ?? row.category;
      if (row.purpose === 'OPERASIONAL' && !category) throw badRequest('VALIDATION_ERROR', 'Pilih kategori.', { category: 'Pilih kategori.' });
      const p = await requireOpenPeriod(tx, a.outletId);
      const returned = row.amountTaken - input.amountSpent;
      const now = new Date();
      await tx
        .update(pettyCash)
        .set({
          status: 'SETTLED',
          amountSpent: input.amountSpent,
          amountReturned: returned,
          category,
          settledBy: a.userId,
          settledAt: now,
          settleNote: input.note,
          receiptFileId: input.receiptFileId ?? row.receiptFileId,
        })
        .where(eq(pettyCash.id, row.id));
      if (returned !== 0) {
        await tx.insert(cashMovements).values({ id: newId(), outletId: a.outletId, periodId: p.id, kind: 'PETTY_RETURN', amount: returned, refType: 'petty_cash', refId: row.id, recordedBy: a.userId, at: now });
      }
      await writeAudit(tx, req, { action: 'cash.petty.settled', entityType: 'petty_cash', entityId: row.id, after: { amountSpent: input.amountSpent, returned, category, note: input.note } });
      return onePetty(tx, req, row.id);
    });
  });

  /** Closing akhir hari. */
  app.post('/cash/closing', { config: { permission: 'cash.closing' } }, async (req, reply): Promise<ClosingResponse> => {
    const input = parse(closingSchema, req.body);
    const a = req.auth!;
    const periodId = await db.transaction(async (tx) => {
      const p = await requireOpenPeriod(tx, a.outletId);
      const { expected, sales } = await periodExpected(tx, p);
      if (expected !== input.expectedSeen) {
        throw conflict('EXPECTED_CHANGED', `Kas ekspektasi berubah menjadi ${rp(expected)} karena ada transaksi baru. Cek lagi lalu simpan.`);
      }
      const difference = input.countedAmount - expected;
      if (difference !== 0 && (!input.reason || input.reason.length < 3)) {
        throw badRequest('REASON_REQUIRED', 'Ada selisih. Tulis alasannya (minimal 3 karakter).', { reason: 'Wajib karena ada selisih.' });
      }
      const now = new Date();
      await tx
        .update(cashPeriods)
        .set({
          status: 'CLOSED',
          closedAt: now,
          closedBy: a.userId,
          expectedAmount: expected,
          cashSalesSnapshot: sales.total,
          countedAmount: input.countedAmount,
          difference,
          differenceReason: difference !== 0 ? input.reason : input.reason || null,
        })
        .where(eq(cashPeriods.id, p.id));
      await tx.insert(cashPeriods).values({
        id: newId(),
        outletId: a.outletId,
        seq: p.seq + 1,
        openedAt: now,
        openedBy: a.userId,
        openingBalance: input.countedAmount,
      });
      await writeAudit(tx, req, {
        action: 'cash.closing',
        entityType: 'cash_period',
        entityId: p.id,
        after: { seq: p.seq, expected, counted: input.countedAmount, difference, reason: input.reason },
      });
      return p.id;
    });
    const [closing] = await closingRows(db, a.outletId, [periodId]);
    reply.status(201);
    return { closing: closing!, nextOpeningBalance: input.countedAmount };
  });

  app.get<{ Querystring: { state?: string } }>('/cash/closings', async (req): Promise<ClosingRow[]> => {
    const a = req.auth!;
    const reviewer = hasScope(req, REVIEW_SCOPE);
    if (!reviewer && !can(req, 'cash.closing') && !can(req, 'cash.view')) throw forbidden();
    const rows = await closingRows(db, a.outletId);
    return req.query.state === 'pending' ? rows.filter((r) => r.reviewPending) : rows;
  });

  app.get<IdParams>('/cash/periods/:id', { config: { anyPermission: ['cash.view'] } }, async (req) => {
    const [p] = await db.select().from(cashPeriods).where(and(eq(cashPeriods.id, req.params.id), eq(cashPeriods.outletId, req.auth!.outletId)));
    if (!p) throw notFound('Periode kas tidak ditemukan.');
    return periodView(db, p);
  });

  /** Owner/pemegang wewenang me-review selisih closing. Selisih baru diakui sebagai kurang/lebih kas setelah review. */
  app.post<IdParams>('/cash/closings/:id/review', async (req): Promise<ClosingRow> => {
    if (!hasScope(req, REVIEW_SCOPE)) throw forbidden('Anda tidak punya wewenang review selisih closing.');
    const input = parse(closingReviewSchema, req.body);
    const a = req.auth!;
    await db.transaction(async (tx) => {
      const [p] = await tx.select().from(cashPeriods).where(and(eq(cashPeriods.id, req.params.id), eq(cashPeriods.outletId, a.outletId))).for('update');
      if (!p || p.status !== 'CLOSED') throw notFound('Closing tidak ditemukan.');
      if (!a.isOwner && p.closedBy === a.userId) throw forbidden('Selisih closing Anda sendiri harus di-review orang lain.');
      const [row] = await closingRows(tx, a.outletId, [p.id]);
      const amount = row!.effectiveDifference - row!.reviewedAmount;
      if (amount === 0) throw conflict('NOTHING_TO_REVIEW', 'Tidak ada selisih yang perlu di-review.');
      const id = newId();
      await tx.insert(cashClosingReviews).values({ id, periodId: p.id, amount, note: input.note, reviewedBy: a.userId });
      await writeAudit(tx, req, { action: 'cash.closing.reviewed', entityType: 'cash_period', entityId: p.id, after: { amount, note: input.note } });
    });
    const [row] = await closingRows(db, a.outletId, [req.params.id]);
    return row!;
  });
};

