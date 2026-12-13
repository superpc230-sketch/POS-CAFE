/**
 * Barang datang (Blueprint §7.1, §8) dengan Opsi B (keputusan Owner G14):
 * - Semua karyawan mencatat barang, jumlah, satuan, foto nota (opsional), pemasok (opsional). Tanpa nominal.
 * - Stok bertambah saat dicatat (barang benar-benar diterima). Nilai sementara = jumlah × modal rata-rata saat itu.
 * - Owner / akun berizin `inventory.receipt.amount.enter` mengisi nominal final + sumber uang.
 *   Selisih nilai dibukukan sebagai mutasi "nominal nota diisi" (COST_ADJUSTMENT), riwayatnya di goods_receipt_amount_log.
 * - Pembelian menambah persediaan, bukan beban (Blueprint §9.4). HPP muncul saat bahan terpakai.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  compareQty,
  goodsReceiptCreateSchema,
  receiptAmountSchema,
  sumValues,
  toScaled,
  trimDecimal,
  VALUE_DP,
  fromScaled,
  type GoodsReceiptListResponse,
  type GoodsReceiptRow,
  type PaidFrom,
} from '@pos/shared';
import type { Deps } from '../app';
import type { DbOrTx } from '../db/client';
import {
  goodsReceiptAmountLog,
  goodsReceiptLines,
  goodsReceipts,
  purchaseRequests,
  shoppingListItems,
  stockItems,
  users,
} from '../db/schema';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { isUniqueViolation } from '../lib/pos';
import { activeUnits, applyMovements, canEnterAmount, canSeeReceiptAmount, isLow, lockStockItems, resolveQty, whoFromRequest } from '../lib/inventory';
import { checkAttachablePhoto } from './files';

type IdParams = { Params: { id: string } };
const VIEW = ['inventory.receive', 'inventory.receipt.amount.enter', 'inventory.cost.view'] as const;

async function receiptRows(db: DbOrTx, req: FastifyRequest, where: ReturnType<typeof and>, limit = 100): Promise<GoodsReceiptRow[]> {
  const seeAmount = canSeeReceiptAmount(req);
  const me = req.auth!.userId;
  const receiver = alias(users, 'receiver');
  const enterer = alias(users, 'enterer');
  const rows = await db
    .select({ r: goodsReceipts, receivedByName: receiver.displayName, amountEnteredByName: enterer.displayName, prNo: purchaseRequests.requestNo })
    .from(goodsReceipts)
    .leftJoin(receiver, eq(receiver.id, goodsReceipts.receivedBy))
    .leftJoin(enterer, eq(enterer.id, goodsReceipts.amountEnteredBy))
    .leftJoin(purchaseRequests, eq(purchaseRequests.id, goodsReceipts.purchaseRequestId))
    .where(where)
    .orderBy(desc(goodsReceipts.receivedAt), desc(goodsReceipts.id))
    .limit(limit);
  if (rows.length === 0) return [];
  const lines = await db
    .select({ l: goodsReceiptLines, name: stockItems.name, status: stockItems.status, baseUnit: stockItems.baseUnit })
    .from(goodsReceiptLines)
    .innerJoin(stockItems, eq(stockItems.id, goodsReceiptLines.stockItemId))
    .where(inArray(goodsReceiptLines.goodsReceiptId, rows.map((r) => r.r.id)))
    .orderBy(asc(goodsReceiptLines.lineNo));
  return rows.map(({ r, receivedByName, amountEnteredByName, prNo }) => {
    const own = lines.filter((x) => x.l.goodsReceiptId === r.id);
    const amounts = own.map((x) => x.l.amountFinal);
    const total = amounts.every((v) => v !== null) ? amounts.reduce<number>((s, v) => s + (v ?? 0), 0) : null;
    return {
      id: r.id,
      receivedAt: r.receivedAt.toISOString(),
      receivedByName,
      supplierName: r.supplierName,
      note: r.note,
      purchaseRequestId: r.purchaseRequestId,
      purchaseRequestNo: prNo,
      hasPhoto: r.photoFileId !== null,
      ...(seeAmount || r.receivedBy === me ? { photoFileId: r.photoFileId } : {}),
      amountStatus: r.amountStatus,
      lines: own.map(({ l, name, status, baseUnit }) => ({
        id: l.id,
        stockItemId: l.stockItemId,
        stockItemName: name,
        stockItemStatus: status,
        unitName: l.unitName,
        qty: trimDecimal(l.qty),
        qtyBase: trimDecimal(l.qtyBase),
        baseUnit,
        ...(seeAmount ? { amount: l.amountFinal } : {}),
      })),
      ...(seeAmount
        ? {
            totalAmount: total,
            paidFrom: (r.paidFrom as PaidFrom | null) ?? null,
            amountEnteredByName: r.amountEnteredBy ? amountEnteredByName : null,
            amountEnteredAt: r.amountEnteredAt?.toISOString() ?? null,
          }
        : {}),
    };
  });
}

export const inventoryReceiptRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  const one = async (req: FastifyRequest, id: string): Promise<GoodsReceiptRow> => {
    const [row] = await receiptRows(db, req, and(eq(goodsReceipts.outletId, req.auth!.outletId), eq(goodsReceipts.id, id)), 1);
    if (!row) throw notFound('Catatan barang datang tidak ditemukan.');
    return row;
  };

  app.get<{ Querystring: { state?: string } }>('/inventory/receipts', { config: { anyPermission: VIEW } }, async (req): Promise<GoodsReceiptListResponse> => {
    const outletId = req.auth!.outletId;
    const pendingOnly = req.query.state === 'pending';
    const receipts = await receiptRows(
      db,
      req,
      and(eq(goodsReceipts.outletId, outletId), pendingOnly ? eq(goodsReceipts.amountStatus, 'PENDING') : undefined),
      pendingOnly ? 200 : 100,
    );
    const [{ n }] = (await db
      .select({ n: sql<number>`count(*)::int` })
      .from(goodsReceipts)
      .where(and(eq(goodsReceipts.outletId, outletId), eq(goodsReceipts.amountStatus, 'PENDING')))) as [{ n: number }];
    return { receipts, canEnterAmount: canEnterAmount(req), pendingAmountCount: n };
  });

  app.get<IdParams>('/inventory/receipts/:id', { config: { anyPermission: VIEW } }, async (req) => one(req, req.params.id));

  /** Semua karyawan: catat barang datang. Dikirim ulang dengan clientId yang sama → tidak dobel. */
  app.post('/inventory/receipts', { config: { permission: 'inventory.receive' } }, async (req, reply): Promise<GoodsReceiptRow> => {
    const input = parse(goodsReceiptCreateSchema, req.body);
    const outletId = req.auth!.outletId;
    const who = whoFromRequest(req);

    const [dup] = await db
      .select({ id: goodsReceipts.id })
      .from(goodsReceipts)
      .where(and(eq(goodsReceipts.outletId, outletId), eq(goodsReceipts.clientId, input.clientId)));
    if (dup) return one(req, dup.id);

    const receiptId = newId();
    try {
      await db.transaction(async (tx) => {
        if (input.photoFileId) await checkAttachablePhoto(tx, req, input.photoFileId, 'RECEIPT_PHOTO');
        if (input.purchaseRequestId) {
          const [pr] = await tx
            .select({ status: purchaseRequests.status })
            .from(purchaseRequests)
            .where(and(eq(purchaseRequests.id, input.purchaseRequestId), eq(purchaseRequests.outletId, outletId)))
            .for('update');
          if (!pr) throw badRequest('PR_INVALID', 'Pengajuan pembelian tidak ditemukan.', { purchaseRequestId: 'Tidak ditemukan.' });
          if (pr.status !== 'APPROVED' && pr.status !== 'RECEIVED') {
            throw badRequest('PR_NOT_APPROVED', 'Pengajuan pembelian ini belum disetujui atau sudah ditutup.', { purchaseRequestId: 'Belum disetujui.' });
          }
        }
        const items = await lockStockItems(tx, outletId, input.lines.map((l) => l.stockItemId));
        const units = await activeUnits(tx, [...items.keys()]);
        const resolved = input.lines.map((l, i) => {
          const item = items.get(l.stockItemId)!;
          if (item.status === 'INACTIVE') {
            throw badRequest('ITEM_INACTIVE', `"${item.name}" sudah tidak dipakai. Minta Owner mengaktifkannya lagi.`, { [`lines.${i}.stockItemId`]: 'Tidak dipakai.' });
          }
          return { line: l, item, q: resolveQty(item, units.get(item.id) ?? [], l, `lines.${i}`) };
        });

        await tx.insert(goodsReceipts).values({
          id: receiptId,
          outletId,
          clientId: input.clientId,
          purchaseRequestId: input.purchaseRequestId,
          supplierName: input.supplierName,
          note: input.note,
          photoFileId: input.photoFileId,
          receivedBy: req.auth!.userId,
          receivedAt: who.at,
        });
        const lineIds = resolved.map(() => newId());
        // Nilai sementara dihitung di applyMovements; baris dicatat dulu agar mutasi bisa merujuknya.
        await tx.insert(goodsReceiptLines).values(
          resolved.map(({ item, q }, i) => ({
            id: lineIds[i]!,
            goodsReceiptId: receiptId,
            lineNo: i + 1,
            stockItemId: item.id,
            unitId: q.unitId,
            unitName: q.unitName,
            factorToBase: q.factorToBase,
            qty: q.qty,
            qtyBase: q.qtyBase,
            bookedValue: '0',
          })),
        );
        const { applied, items: after } = await applyMovements(
          tx,
          who,
          resolved.map(({ item, q }, i) => ({ kind: 'RECEIPT' as const, stockItemId: item.id, refType: 'goods_receipt_line', refId: lineIds[i]!, qty: q.qtyBase, value: null })),
          items,
        );
        for (const [i, m] of applied.entries()) {
          await tx.update(goodsReceiptLines).set({ bookedValue: m.valueDelta }).where(eq(goodsReceiptLines.id, lineIds[i]!));
        }
        // Barang yang sudah tidak di bawah minimum: entri otomatis di Shopping List dianggap selesai.
        const recovered = [...after.values()].filter((it) => it.status === 'ACTIVE' && !isLow(it)).map((it) => it.id);
        if (recovered.length) {
          await tx
            .update(shoppingListItems)
            .set({ status: 'DONE', closedAt: who.at })
            .where(and(inArray(shoppingListItems.stockItemId, recovered), eq(shoppingListItems.status, 'OPEN'), eq(shoppingListItems.source, 'AUTO_MIN_STOCK')));
        }
        if (input.purchaseRequestId) {
          await tx
            .update(purchaseRequests)
            .set({ status: 'RECEIVED', closedAt: who.at, closedBy: who.userId })
            .where(and(eq(purchaseRequests.id, input.purchaseRequestId), eq(purchaseRequests.status, 'APPROVED')));
          await tx
            .update(shoppingListItems)
            .set({ status: 'DONE', closedAt: who.at, closedBy: who.userId })
            .where(and(eq(shoppingListItems.purchaseRequestId, input.purchaseRequestId), eq(shoppingListItems.status, 'REQUESTED')));
        }
        await writeAudit(tx, req, {
          action: 'inventory.receipt.created',
          entityType: 'goods_receipt',
          entityId: receiptId,
          after: {
            supplierName: input.supplierName,
            purchaseRequestId: input.purchaseRequestId,
            hasPhoto: !!input.photoFileId,
            lines: resolved.map(({ item, q }) => ({ name: item.name, qty: q.qty, unit: q.unitName, qtyBase: q.qtyBase })),
          },
        });
      });
    } catch (err) {
      // Kiriman ganda bersamaan: yang kedua kalah di indeks unik → kembalikan yang sudah tercatat.
      if (isUniqueViolation(err, 'goods_receipts_client_uq')) {
        const [r] = await db.select({ id: goodsReceipts.id }).from(goodsReceipts).where(and(eq(goodsReceipts.outletId, outletId), eq(goodsReceipts.clientId, input.clientId)));
        if (r) return one(req, r.id);
      }
      throw err;
    }
    reply.status(201);
    return one(req, receiptId);
  });

  /** Owner / akun berizin: isi atau koreksi nominal final nota (Opsi B). */
  app.post<IdParams>('/inventory/receipts/:id/amount', async (req): Promise<GoodsReceiptRow> => {
    if (!canEnterAmount(req)) throw forbidden('Hanya Owner atau yang diberi izin yang bisa mengisi nominal nota.');
    const input = parse(receiptAmountSchema, req.body);
    const outletId = req.auth!.outletId;
    const who = whoFromRequest(req);
    await db.transaction(async (tx) => {
      const [r] = await tx
        .select()
        .from(goodsReceipts)
        .where(and(eq(goodsReceipts.id, req.params.id), eq(goodsReceipts.outletId, outletId)))
        .for('update');
      if (!r) throw notFound('Catatan barang datang tidak ditemukan.');
      if (r.amountStatus === 'FINAL' && !input.reason) {
        throw badRequest('REASON_REQUIRED', 'Nominal nota ini sudah pernah diisi. Tulis alasan koreksi.', { reason: 'Wajib untuk koreksi.' });
      }
      const lines = await tx.select().from(goodsReceiptLines).where(eq(goodsReceiptLines.goodsReceiptId, r.id)).orderBy(asc(goodsReceiptLines.lineNo));
      const byId = new Map(input.lines.map((l) => [l.lineId, l.amount]));
      if (byId.size !== input.lines.length || lines.length !== byId.size || lines.some((l) => !byId.has(l.id))) {
        throw badRequest('LINES_MISMATCH', 'Isi nominal untuk semua barang di nota ini.', { lines: 'Lengkapi semua baris.' });
      }
      const items = await lockStockItems(tx, outletId, lines.map((l) => l.stockItemId));
      const changes: Array<{ line: (typeof lines)[number]; amount: number; logId: string; delta: string }> = [];
      for (const line of lines) {
        const amount = byId.get(line.id)!;
        const delta = fromScaled(toScaled(amount, VALUE_DP) - toScaled(line.bookedValue, VALUE_DP), VALUE_DP);
        if (line.amountFinal === amount && compareQty(delta, 0) === 0) continue;
        changes.push({ line, amount, logId: newId(), delta });
      }
      for (const c of changes) {
        await tx.insert(goodsReceiptAmountLog).values({
          id: c.logId,
          goodsReceiptId: r.id,
          lineId: c.line.id,
          previousAmount: c.line.amountFinal,
          amount: c.amount,
          paidFrom: input.paidFrom,
          reason: input.reason,
          enteredBy: req.auth!.userId,
          enteredAt: who.at,
        });
      }
      const moving = changes.filter((c) => toScaled(c.delta, VALUE_DP) !== 0n);
      await applyMovements(
        tx,
        who,
        moving.map((c) => ({
          kind: 'COST_ADJUSTMENT' as const,
          stockItemId: c.line.stockItemId,
          refType: 'receipt_amount',
          refId: c.logId,
          delta: c.delta,
          receiptQty: c.line.qtyBase,
          reason: input.reason ?? 'Nominal nota diisi',
        })),
        items,
      );
      for (const c of changes) {
        await tx.update(goodsReceiptLines).set({ amountFinal: c.amount, bookedValue: String(c.amount) }).where(eq(goodsReceiptLines.id, c.line.id));
      }
      await tx
        .update(goodsReceipts)
        .set({ amountStatus: 'FINAL', paidFrom: input.paidFrom, amountEnteredBy: req.auth!.userId, amountEnteredAt: who.at })
        .where(eq(goodsReceipts.id, r.id));
      await writeAudit(tx, req, {
        action: r.amountStatus === 'FINAL' ? 'inventory.receipt.amount.corrected' : 'inventory.receipt.amount.entered',
        entityType: 'goods_receipt',
        entityId: r.id,
        before: { amountStatus: r.amountStatus, paidFrom: r.paidFrom, lines: lines.map((l) => ({ lineId: l.id, amount: l.amountFinal })) },
        after: { paidFrom: input.paidFrom, lines: input.lines, total: sumValues(input.lines.map((l) => l.amount)) },
        reason: input.reason,
      });
    });
    return one(req, req.params.id);
  });

};
