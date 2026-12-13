import { Link } from 'react-router';
import { useMe } from '../lib/auth';
import { Icon, type IconName } from '../components/icons';
import { Alert, Badge, PageHeader } from '../components/ui';

const COMING: { icon: IconName; title: string; desc: string; phase: number }[] = [
  { icon: 'table', title: 'POS & Meja', desc: 'Meja, pesanan, antrean dapur/bar, pembayaran tunai, QRIS (verifikasi manual), split, takeaway, struk.', phase: 1 },
  { icon: 'wifiOff', title: 'Kasir saat internet mati', desc: 'Transaksi tetap jalan di tablet, lalu dikirim otomatis saat internet kembali.', phase: 2 },
  { icon: 'box', title: 'Stok & Pembelian', desc: 'Barang datang, waste, shopping list, stock opname, persetujuan pembelian.', phase: 3 },
  { icon: 'wallet', title: 'Kas & Keuangan', desc: 'Kas laci, kas kecil, closing harian, reimbursement, laporan.', phase: 4 },
  { icon: 'calendar', title: 'Booking & Karaoke', desc: 'Booking dengan DP, ruang karaoke, laporan kerusakan aset.', phase: 5 },
  { icon: 'clock', title: 'Karyawan & Gaji', desc: 'Absensi, jadwal, izin/cuti, slip gaji (data gaji bersifat privat).', phase: 6 },
];

export function HomePage() {
  const me = useMe();
  const owner = me.user.isOwner;
  return (
    <>
      <PageHeader title={`Halo, ${me.user.displayName}`} description="Fondasi aplikasi sudah aktif: akun, hak akses, catatan aktivitas, dan pengaturan." />

      {owner && (
        <section className="quick-grid" aria-label="Pintasan Owner">
          <Link to="/karyawan" className="quick-card">
            <Icon name="users" />
            <span>
              <strong>Karyawan & Akun</strong>
              <small>Tambah karyawan, buat akun, reset password</small>
            </span>
          </Link>
          <Link to="/akses" className="quick-card">
            <Icon name="shield" />
            <span>
              <strong>Hak Akses</strong>
              <small>Atur izin role dan wewenang approval</small>
            </span>
          </Link>
          <Link to="/pengaturan" className="quick-card">
            <Icon name="settings" />
            <span>
              <strong>Pengaturan</strong>
              <small>Nama cafe, zona waktu, pajak, kertas struk</small>
            </span>
          </Link>
          <Link to="/aktivitas" className="quick-card">
            <Icon name="list" />
            <span>
              <strong>Catatan Aktivitas</strong>
              <small>Siapa melakukan apa dan kapan</small>
            </span>
          </Link>
        </section>
      )}

      {!owner && (
        <Alert tone="info" title="Modul kerja belum tersedia">
          Saat ini aplikasi baru berisi fondasi. Menu kerja Anda (POS, stok, absensi, dan lainnya) akan muncul di sini setelah fase berikutnya selesai dan disetujui Owner.
        </Alert>
      )}

      <h2 className="section-title">Segera hadir</h2>
      <div className="module-grid">
        {COMING.map((m) => (
          <article key={m.title} className="module-card" aria-disabled="true">
            <div className="module-icon">
              <Icon name={m.icon} />
            </div>
            <div>
              <h3>{m.title}</h3>
              <p className="muted small">{m.desc}</p>
              <Badge tone="neutral">Fase {m.phase}</Badge>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
