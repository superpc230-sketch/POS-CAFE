/**
 * Foto nota pembelian & foto waste (Blueprint §7.1, §7.4). Disimpan di database (ikut backup harian).
 * - Isi berkas dicek dari tanda tangan bytes (bukan dari nama/jenis yang dikirim).
 * - Foto nota memuat harga → hanya bisa dibuka pengunggah, Owner, atau yang berizin melihat nominal.
 * - Foto waste → pelapor, Owner, atau pemegang wewenang menyetujui waste.
 * - Bukti DP booking (Fase 5) → yang mengelola booking / memverifikasi DP. Hanya pendukung, bukan verifikasi.
 * - Foto kerusakan aset (Fase 5) → yang boleh melapor/mengelola booking.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { and, eq, or } from 'drizzle-orm';
import { FILE_MAX_BYTES, fileUploadSchema, sniffImageMime, type FilePurpose, type FileUploadResponse } from '@pos/shared';
import type { Deps } from '../app';
import type { DbOrTx } from '../db/client';
import { bookingDeposits, damageReports, files, goodsReceipts, payslips, pettyCash, reimbursements, wasteReports } from '../db/schema';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { parse } from '../lib/validate';
import { canSeeReceiptAmount, hasScope } from '../lib/inventory';

type IdParams = { Params: { id: string } };

/** Pastikan foto yang dilampirkan milik pengunggah ini, sesuai jenisnya, dan belum dipakai dokumen lain. */
export async function checkAttachablePhoto(db: DbOrTx, req: FastifyRequest, fileId: string, purpose: FilePurpose): Promise<void> {
  const [f] = await db
    .select({ id: files.id, purpose: files.purpose, uploadedBy: files.uploadedBy })
    .from(files)
    .where(and(eq(files.id, fileId), eq(files.outletId, req.auth!.outletId)));
  if (!f || f.purpose !== purpose) throw badRequest('PHOTO_INVALID', 'Foto tidak ditemukan. Ambil foto lagi.', { photoFileId: 'Foto tidak ditemukan.' });
  if (f.uploadedBy !== req.auth!.userId && !req.auth!.isOwner) throw forbidden('Foto ini diunggah orang lain.');
  const [usedR] = await db.select({ id: goodsReceipts.id }).from(goodsReceipts).where(eq(goodsReceipts.photoFileId, fileId)).limit(1);
  const [usedW] = await db.select({ id: wasteReports.id }).from(wasteReports).where(eq(wasteReports.photoFileId, fileId)).limit(1);
  const [usedP] = await db.select({ id: pettyCash.id }).from(pettyCash).where(eq(pettyCash.receiptFileId, fileId)).limit(1);
  const [usedB] = await db
    .select({ id: reimbursements.id })
    .from(reimbursements)
    .where(or(eq(reimbursements.proofFileId, fileId), eq(reimbursements.paidProofFileId, fileId)))
    .limit(1);
  const [usedD] = await db.select({ id: bookingDeposits.id }).from(bookingDeposits).where(eq(bookingDeposits.proofFileId, fileId)).limit(1);
  const [usedK] = await db.select({ id: damageReports.id }).from(damageReports).where(eq(damageReports.photoFileId, fileId)).limit(1);
  const [usedS] = await db.select({ id: payslips.id }).from(payslips).where(eq(payslips.paidProofFileId, fileId)).limit(1);
  if (usedR || usedW || usedP || usedB || usedD || usedK || usedS) throw badRequest('PHOTO_USED', 'Foto ini sudah dipakai di catatan lain. Ambil foto lagi.', { photoFileId: 'Sudah dipakai.' });
}

export const fileRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.post(
    '/files',
    {
      bodyLimit: 3 * 1024 * 1024,
      config: { anyPermission: ['inventory.receive', 'inventory.waste.report', 'cash.petty.record', 'reimbursement.request', 'booking.manage', 'asset.damage.report'] },
    },
    async (req, reply): Promise<FileUploadResponse> => {
      const input = parse(fileUploadSchema, req.body);
      const a = req.auth!;
      if (input.purpose === 'RECEIPT_PHOTO' && !a.isOwner && !a.permissions.has('inventory.receive')) throw forbidden();
      if (input.purpose === 'WASTE_PHOTO' && !a.isOwner && !a.permissions.has('inventory.waste.report')) throw forbidden();
      if (input.purpose === 'FINANCE_PROOF' && !a.isOwner && !a.permissions.has('cash.petty.record') && !a.permissions.has('reimbursement.request')) {
        throw forbidden();
      }
      if (input.purpose === 'BOOKING_PROOF' && !a.isOwner && !a.permissions.has('booking.manage')) throw forbidden();
      if (input.purpose === 'DAMAGE_PHOTO' && !a.isOwner && !a.permissions.has('asset.damage.report')) throw forbidden();
      // Bukti transfer gaji: hanya Owner, dan tidak dari tablet bersama (data gaji privat, §2.5).
      if (input.purpose === 'PAYROLL_PROOF' && (!a.isOwner || req.device)) throw forbidden('Bukti transfer gaji hanya diunggah Owner dari HP/laptop pribadi.');
      const bytes = Buffer.from(input.dataBase64, 'base64');
      if (bytes.length === 0 || bytes.length > FILE_MAX_BYTES) throw badRequest('FILE_TOO_LARGE', 'Foto terlalu besar (maksimal 2 MB).');
      const sniffed = sniffImageMime(bytes);
      if (!sniffed) throw badRequest('FILE_TYPE', 'Berkas bukan foto JPG, PNG, atau WEBP.');
      const id = newId();
      await db.insert(files).values({
        id,
        outletId: a.outletId,
        purpose: input.purpose,
        mime: sniffed,
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        data: bytes,
        uploadedBy: a.userId,
      });
      reply.status(201);
      return { id, purpose: input.purpose, size: bytes.length };
    },
  );

  app.get<IdParams>('/files/:id', async (req, reply) => {
    const a = req.auth!;
    const [f] = await db
      .select()
      .from(files)
      .where(and(eq(files.id, req.params.id), eq(files.outletId, a.outletId)));
    if (!f) throw notFound('Foto tidak ditemukan.');
    let allowed = a.isOwner || f.uploadedBy === a.userId;
    if (!allowed && f.purpose === 'RECEIPT_PHOTO') {
      allowed = canSeeReceiptAmount(req);
      if (!allowed) {
        // Penerima barang boleh melihat foto nota yang ia lampirkan sendiri (sudah tercakup uploadedBy).
        const [r] = await db
          .select({ id: goodsReceipts.id })
          .from(goodsReceipts)
          .where(and(eq(goodsReceipts.photoFileId, f.id), eq(goodsReceipts.receivedBy, a.userId)))
          .limit(1);
        allowed = !!r;
      }
    }
    if (!allowed && f.purpose === 'WASTE_PHOTO') {
      allowed = hasScope(req, 'inventory.waste.approve');
      if (!allowed) {
        const [w] = await db
          .select({ id: wasteReports.id })
          .from(wasteReports)
          .where(and(eq(wasteReports.photoFileId, f.id), or(eq(wasteReports.reportedBy, a.userId))))
          .limit(1);
        allowed = !!w;
      }
    }
    if (!allowed && f.purpose === 'FINANCE_PROOF') {
      // Nota kas kecil: pemegang buku kas. Bukti reimbursement: pengaju sendiri & penyetuju.
      allowed = hasScope(req, 'reimbursement.approve') || a.permissions.has('finance.reports.view');
      if (!allowed && (a.permissions.has('cash.view') || a.permissions.has('cash.petty.record'))) {
        const [p] = await db.select({ id: pettyCash.id }).from(pettyCash).where(eq(pettyCash.receiptFileId, f.id)).limit(1);
        allowed = !!p;
      }
      if (!allowed) {
        const [r] = await db
          .select({ id: reimbursements.id })
          .from(reimbursements)
          .where(and(eq(reimbursements.requestedBy, a.userId), or(eq(reimbursements.proofFileId, f.id), eq(reimbursements.paidProofFileId, f.id))))
          .limit(1);
        allowed = !!r;
      }
    }
    if (!allowed && f.purpose === 'BOOKING_PROOF') {
      allowed = hasScope(req, 'booking.deposit.verify') || a.permissions.has('booking.manage') || a.permissions.has('booking.deposit.verify_own_cash');
    }
    if (!allowed && f.purpose === 'DAMAGE_PHOTO') {
      allowed = a.permissions.has('asset.damage.report') || a.permissions.has('booking.manage') || a.permissions.has('karaoke.operate');
    }
    if (f.purpose === 'PAYROLL_PROOF') {
      // Bukti transfer gaji: Owner/payroll.view_all dan karyawan pemilik slip; tidak di tablet bersama.
      if (req.device) throw forbidden('Data gaji tidak dibuka di tablet bersama.');
      if (!allowed) allowed = hasScope(req, 'payroll.view_all');
      if (!allowed && a.employeeId) {
        const [p] = await db.select({ id: payslips.id }).from(payslips).where(and(eq(payslips.paidProofFileId, f.id), eq(payslips.employeeId, a.employeeId))).limit(1);
        allowed = !!p;
      }
    }
    if (!allowed) throw forbidden('Anda tidak punya izin melihat foto ini.');
    reply
      .header('Content-Type', f.mime)
      .header('Cache-Control', 'private, max-age=3600')
      .header('Content-Disposition', 'inline')
      .header('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    return reply.send(f.data);
  });
};
