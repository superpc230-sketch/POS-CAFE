/**
 * Cek data (Fase 7: audit & rekonsiliasi). Server menghitung ulang angka penting dari catatan rinciannya
 * dan membandingkannya dengan angka yang tersimpan / saldo di jurnal. Tidak mengubah data apa pun
 * (selain membukukan jurnal yang memang belum dibukukan, sama seperti saat laporan keuangan dibuka).
 */

export type DataCheckStatus = 'OK' | 'WARNING' | 'ERROR';

export type DataCheckGroup = 'SALES' | 'STOCK' | 'FINANCE' | 'BOOKING' | 'PAYROLL' | 'SYNC';

export const DATA_CHECK_GROUP_LABEL: Record<DataCheckGroup, string> = {
  SALES: 'Penjualan (kasir)',
  STOCK: 'Stok',
  FINANCE: 'Kas & pembukuan',
  BOOKING: 'Booking & DP',
  PAYROLL: 'Gaji & kasbon',
  SYNC: 'Tablet POS & sinkron',
};

export const DATA_CHECK_STATUS_LABEL: Record<DataCheckStatus, string> = {
  OK: 'Cocok',
  WARNING: 'Perlu dicek',
  ERROR: 'Tidak cocok',
};

export interface DataCheckResult {
  id: string;
  group: DataCheckGroup;
  title: string;
  status: DataCheckStatus;
  /** Satu kalimat hasil, mis. "1.245 tagihan dicek, semua cocok." */
  summary: string;
  /** Contoh yang bermasalah (paling banyak 10). */
  details: string[];
  /** Saran tindakan bila bermasalah. */
  hint: string | null;
}

export interface DataCheckReport {
  checkedAt: string;
  durationMs: number;
  status: DataCheckStatus;
  /** Jumlah jurnal yang baru dibukukan sebelum pengecekan. */
  journalsPosted: number;
  results: DataCheckResult[];
}

/** Status keseluruhan = yang terburuk. */
export function worstStatus(list: readonly { status: DataCheckStatus }[]): DataCheckStatus {
  if (list.some((r) => r.status === 'ERROR')) return 'ERROR';
  if (list.some((r) => r.status === 'WARNING')) return 'WARNING';
  return 'OK';
}
