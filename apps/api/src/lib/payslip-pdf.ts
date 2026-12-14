/**
 * Slip gaji PDF (Blueprint §10.4: slip PDF setelah disetujui). Dibuat di server dari angka yang sudah
 * dibekukan (payslip_lines), jadi isinya sama persis dengan yang disetujui Owner.
 */
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import { DEDUCTION_KINDS, formatDuration, formatRupiah, payMethodLabel, type PayslipLine, type PayslipSummary } from '@pos/shared';

export interface PayslipPdfInput {
  cafeName: string;
  periodLabel: string;
  employeeName: string;
  position: string | null;
  status: 'APPROVED' | 'PAID';
  approvedAt: string;
  paidOn: string | null;
  paidMethod: string | null;
  lines: PayslipLine[];
  totals: { earnings: number; salaryDeductions: number; kasbon: number; net: number };
  summary: PayslipSummary | null;
  printedAt: string;
  documentId: string;
}

/** Huruf bawaan PDF hanya mengenal Latin-1; karakter lain diganti supaya PDF tetap jadi. */
const safe = (t: string) =>
  t
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');

const rp = (n: number) => `Rp ${formatRupiah(n)}`;

export async function payslipPdf(d: PayslipPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(safe(`Slip gaji ${d.employeeName} - ${d.periodLabel}`));
  doc.setAuthor(safe(d.cafeName));
  doc.setCreator('POS The Five');
  const page = doc.addPage([595.28, 841.89]); // A4
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const left = 56;
  const right = 595.28 - 56;
  let y = 841.89 - 64;

  const text = (p: PDFPage, s: string, x: number, yy: number, f: PDFFont, size: number, color = rgb(0.1, 0.1, 0.1)) => p.drawText(safe(s), { x, y: yy, size, font: f, color });
  const textRight = (p: PDFPage, s: string, x: number, yy: number, f: PDFFont, size: number) => {
    const w = f.widthOfTextAtSize(safe(s), size);
    text(p, s, x - w, yy, f, size);
  };
  const rule = (yy: number, thick = 0.6) => page.drawLine({ start: { x: left, y: yy }, end: { x: right, y: yy }, thickness: thick, color: rgb(0.75, 0.72, 0.6) });

  // Kepala
  page.drawRectangle({ x: 0, y: 841.89 - 18, width: 595.28, height: 18, color: rgb(0.99, 0.92, 0.62) });
  text(page, d.cafeName, left, y, bold, 18);
  textRight(page, 'SLIP GAJI', right, y, bold, 18);
  y -= 20;
  text(page, `Periode ${d.periodLabel}`, left, y, font, 11);
  textRight(page, 'RAHASIA', right, y, bold, 9);
  y -= 26;
  rule(y + 10, 1);

  text(page, 'Nama', left, y, font, 10);
  text(page, d.employeeName, left + 90, y, bold, 11);
  y -= 16;
  text(page, 'Jabatan', left, y, font, 10);
  text(page, d.position || '-', left + 90, y, font, 10);
  y -= 16;
  text(page, 'Status', left, y, font, 10);
  text(
    page,
    d.status === 'PAID' ? `Sudah dibayar ${d.paidOn ?? ''} (${payMethodLabel(d.paidMethod)})` : `Disetujui ${d.approvedAt.slice(0, 10)}, belum dibayar`,
    left + 90,
    y,
    font,
    10,
  );
  y -= 26;

  // Ringkasan kehadiran
  if (d.summary) {
    const s = d.summary;
    text(page, 'Ringkasan kehadiran', left, y, bold, 11);
    y -= 16;
    const items: Array<[string, string]> = [
      ['Hari kerja terjadwal', `${s.daysScheduled} hari`],
      ['Hadir', `${s.daysPresent} hari`],
      ['Telat', s.lateDays > 0 ? `${s.lateDays} kali (${formatDuration(s.lateMinutes)})` : '-'],
      ['Tidak masuk dibayar', s.paidAbsenceDays > 0 ? `${s.paidAbsenceDays} hari` : '-'],
      ['Tidak masuk dipotong', s.unpaidAbsenceDays > 0 ? `${s.unpaidAbsenceDays} hari` : '-'],
      ['Lembur', s.overtimeMinutes > 0 ? formatDuration(s.overtimeMinutes) : '-'],
    ];
    for (let i = 0; i < items.length; i += 2) {
      for (let j = 0; j < 2; j++) {
        const it = items[i + j];
        if (!it) continue;
        const x = left + j * 245;
        text(page, it[0], x, y, font, 9.5, rgb(0.35, 0.35, 0.35));
        text(page, it[1], x + 120, y, font, 9.5);
      }
      y -= 14;
    }
    text(page, `Dihitung sampai ${s.countedThrough}.`, left, y, font, 8.5, rgb(0.45, 0.45, 0.45));
    y -= 24;
  }

  // Rincian
  const earnings = d.lines.filter((l) => !DEDUCTION_KINDS.includes(l.kind));
  const deductions = d.lines.filter((l) => DEDUCTION_KINDS.includes(l.kind));
  const section = (title: string, rows: PayslipLine[], total: number, totalLabel: string) => {
    text(page, title, left, y, bold, 11);
    y -= 6;
    rule(y);
    y -= 14;
    if (rows.length === 0) {
      text(page, '-', left + 8, y, font, 10);
      y -= 15;
    }
    for (const l of rows) {
      text(page, l.label, left + 8, y, font, 10);
      textRight(page, rp(l.amount), right, y, font, 10);
      y -= 15;
    }
    rule(y + 9);
    y -= 4;
    text(page, totalLabel, left + 8, y, bold, 10);
    textRight(page, rp(total), right, y, bold, 10);
    y -= 26;
  };
  section('Pendapatan', earnings, d.totals.earnings, 'Total pendapatan');
  section('Potongan', deductions, d.totals.salaryDeductions + d.totals.kasbon, 'Total potongan');

  page.drawRectangle({ x: left, y: y - 10, width: right - left, height: 30, color: rgb(0.99, 0.92, 0.62) });
  text(page, 'GAJI BERSIH DITERIMA', left + 10, y, bold, 12);
  textRight(page, rp(d.totals.net), right - 10, y, bold, 13);
  y -= 50;

  text(page, 'Slip ini dibuat otomatis dari data yang disetujui Owner. Rahasia: hanya untuk karyawan yang bersangkutan.', left, y, font, 8.5, rgb(0.4, 0.4, 0.4));
  y -= 12;
  text(page, `Dicetak ${d.printedAt} - No. dokumen ${d.documentId}`, left, y, font, 8.5, rgb(0.4, 0.4, 0.4));

  return doc.save();
}
