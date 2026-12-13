/**
 * Katalog izin (permission), role bawaan, dan wewenang approval.
 * Sumber: docs/analisis/05-role-permission-privasi.md.
 *
 * - Owner (users.is_owner = true) selalu punya akses penuh dan tidak memakai daftar ini.
 * - Izin role = pekerjaan sehari-hari, dapat diubah Owner.
 * - Wewenang approval diberikan per orang oleh Owner (tabel approval_grants), terpisah dari role.
 */

export const MODULES = {
  system: 'Sistem',
  pos: 'POS & Meja',
  booking: 'Booking, Karaoke & Aset',
  inventory: 'Inventaris & Pembelian',
  finance: 'Kas & Keuangan',
  hr: 'Karyawan & Absensi',
} as const;
export type ModuleCode = keyof typeof MODULES;

export const ROLE_CODES = ['SUPERVISOR', 'KASIR', 'STOK', 'KARYAWAN'] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

export interface PermissionDef {
  code: string;
  module: ModuleCode;
  label: string;
  /** Fase implementasi saat fitur ini mulai tersedia. */
  phase: number;
  /** Role yang mendapat izin ini secara bawaan. */
  defaultRoles: readonly RoleCode[];
}

const ALL: readonly RoleCode[] = ROLE_CODES;
const OPS: readonly RoleCode[] = ['SUPERVISOR', 'KASIR'];

export const PERMISSIONS = [
  // Sistem
  { code: 'audit.view', module: 'system', label: 'Lihat catatan aktivitas (tanpa data privat)', phase: 0, defaultRoles: [] },

  // POS
  { code: 'pos.order.manage', module: 'pos', label: 'Buka sesi meja/takeaway, tambah pesanan, pindah meja', phase: 1, defaultRoles: OPS },
  { code: 'pos.queue.check', module: 'pos', label: 'Centang/uncheck antrean dapur/bar', phase: 1, defaultRoles: OPS },
  { code: 'pos.item.cancel', module: 'pos', label: 'Batalkan item dengan alasan', phase: 1, defaultRoles: OPS },
  { code: 'pos.payment.take', module: 'pos', label: 'Terima pembayaran tunai dan split', phase: 1, defaultRoles: OPS },
  { code: 'pos.qris.verify', module: 'pos', label: 'Tandai pembayaran QRIS sudah diterima (verifikasi manual)', phase: 1, defaultRoles: OPS },
  { code: 'pos.discount.give', module: 'pos', label: 'Beri diskon/promo', phase: 1, defaultRoles: OPS },
  { code: 'pos.history.view', module: 'pos', label: 'Lihat riwayat transaksi dan cetak ulang struk', phase: 1, defaultRoles: OPS },
  { code: 'pos.reports.view', module: 'pos', label: 'Lihat dashboard penjualan dan laporan pembatalan', phase: 1, defaultRoles: [] },

  // Booking, karaoke, aset
  { code: 'booking.manage', module: 'booking', label: 'Buat/ubah booking Draft, catat DP, pindah tanggal', phase: 5, defaultRoles: OPS },
  { code: 'booking.deposit.verify_own_cash', module: 'booking', label: 'Verifikasi DP tunai yang diterima sendiri', phase: 5, defaultRoles: [] },
  { code: 'karaoke.operate', module: 'booking', label: 'Aktivasi karaoke dan catat ekstensi', phase: 5, defaultRoles: OPS },
  { code: 'asset.damage.report', module: 'booking', label: 'Laporkan kerusakan aset', phase: 5, defaultRoles: ALL },

  // Inventaris & pembelian
  { code: 'inventory.item.create', module: 'inventory', label: 'Buat item stok baru (menunggu setup Owner)', phase: 3, defaultRoles: ALL },
  { code: 'inventory.receive', module: 'inventory', label: 'Catat barang datang', phase: 3, defaultRoles: ALL },
  { code: 'inventory.waste.report', module: 'inventory', label: 'Laporkan waste / konsumsi internal', phase: 3, defaultRoles: ALL },
  { code: 'inventory.cost.view', module: 'inventory', label: 'Lihat harga beli, master cost, HPP', phase: 3, defaultRoles: [] },
  // Keputusan Owner G14 (Opsi B): nominal final nota diisi/divalidasi Owner atau orang yang diberi izin ini.
  { code: 'inventory.receipt.amount.enter', module: 'inventory', label: 'Isi & validasi nominal nota pembelian (tanpa melihat modal rata-rata/HPP)', phase: 3, defaultRoles: [] },
  { code: 'inventory.opname.count', module: 'inventory', label: 'Hitung fisik stock opname', phase: 3, defaultRoles: ['SUPERVISOR', 'STOK'] },
  { code: 'purchase.request', module: 'inventory', label: 'Tambah shopping list dan ajukan pembelian', phase: 3, defaultRoles: ALL },

  // Kas & keuangan
  { code: 'cash.view', module: 'finance', label: 'Lihat estimasi kas laci', phase: 4, defaultRoles: OPS },
  { code: 'cash.petty.record', module: 'finance', label: 'Catat kas kecil', phase: 4, defaultRoles: ['SUPERVISOR', 'KASIR', 'STOK'] },
  { code: 'cash.closing', module: 'finance', label: 'Closing kas akhir hari', phase: 4, defaultRoles: OPS },
  { code: 'reimbursement.request', module: 'finance', label: 'Ajukan reimbursement', phase: 4, defaultRoles: ALL },
  { code: 'finance.reports.view', module: 'finance', label: 'Lihat laporan keuangan dan profit', phase: 4, defaultRoles: [] },

  // Karyawan
  { code: 'attendance.self', module: 'hr', label: 'Absen masuk/pulang', phase: 6, defaultRoles: ALL },
  { code: 'schedule.manage', module: 'hr', label: 'Kelola jadwal kerja karyawan', phase: 6, defaultRoles: [] },
] as const satisfies readonly PermissionDef[];

export type PermissionCode = (typeof PERMISSIONS)[number]['code'];
export const PERMISSION_CODES: readonly string[] = PERMISSIONS.map((p) => p.code);

export interface ApprovalScopeDef {
  code: string;
  module: ModuleCode;
  label: string;
  phase: number;
}

/** Wewenang approval khusus (🔑 di matriks). Diberikan/dicabut Owner per orang. */
export const APPROVAL_SCOPES = [
  { code: 'pos.void_paid', module: 'pos', label: 'Void/koreksi transaksi lunas (saat ini dinonaktifkan oleh kebijakan Owner)', phase: 1 },
  { code: 'pos.sync_conflict.resolve', module: 'pos', label: 'Selesaikan konflik sinkronisasi tablet', phase: 2 },
  { code: 'booking.deposit.verify', module: 'booking', label: 'Verifikasi DP booking → Confirmed', phase: 5 },
  { code: 'karaoke.min_order_override', module: 'booking', label: 'Izinkan karaoke di bawah minimum order', phase: 5 },
  { code: 'inventory.waste.approve', module: 'inventory', label: 'Setujui/tolak laporan waste', phase: 3 },
  { code: 'inventory.adjustment', module: 'inventory', label: 'Penyesuaian stok', phase: 3 },
  { code: 'inventory.opname.approve', module: 'inventory', label: 'Setujui selisih stock opname', phase: 3 },
  { code: 'purchase.approve', module: 'inventory', label: 'Setujui/tolak pembelian', phase: 3 },
  { code: 'cash.closing.review', module: 'finance', label: 'Review selisih closing kas', phase: 4 },
  { code: 'reimbursement.approve', module: 'finance', label: 'Setujui, ubah nominal, dan bayar reimbursement', phase: 4 },
  { code: 'attendance.verify', module: 'hr', label: 'Verifikasi absensi dan isi jam pulang yang terlupa', phase: 6 },
  { code: 'absence.record', module: 'hr', label: 'Catat izin/sakit/cuti/alpa', phase: 6 },
  { code: 'payroll.view_all', module: 'hr', label: 'Lihat gaji, slip, dan kasbon karyawan lain', phase: 6 },
] as const satisfies readonly ApprovalScopeDef[];

export type ApprovalScopeCode = (typeof APPROVAL_SCOPES)[number]['code'];
export const APPROVAL_SCOPE_CODES: readonly string[] = APPROVAL_SCOPES.map((s) => s.code);

export const DEFAULT_ROLES: readonly { code: RoleCode; name: string; description: string }[] = [
  { code: 'SUPERVISOR', name: 'Supervisor', description: 'Operasional harian. Wewenang approval diberikan Owner per orang.' },
  { code: 'KASIR', name: 'Kasir / Operasional', description: 'POS, meja, pembayaran, diskon, booking harian.' },
  { code: 'STOK', name: 'Stok / Gudang', description: 'Penerimaan barang, waste, shopping list, stock opname.' },
  { code: 'KARYAWAN', name: 'Karyawan', description: 'Akun Saya, absensi, laporan kerusakan/waste, pengajuan.' },
];

export function defaultPermissionsFor(role: RoleCode): string[] {
  return PERMISSIONS.filter((p) => (p.defaultRoles as readonly RoleCode[]).includes(role)).map((p) => p.code);
}
