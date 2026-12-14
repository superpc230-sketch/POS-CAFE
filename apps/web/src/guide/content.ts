/**
 * Panduan singkat bergambar per peran (Fase 7: pelatihan staf).
 * Satu sumber untuk halaman Panduan di aplikasi dan untuk docs/panduan/Panduan-The-Five.md
 * (dibuat ulang dengan: cd apps/web && npx tsx scripts/export-guide.ts).
 * Gambar: apps/web/public/panduan/<img>.webp, diambil dari foto layar uji otomatis (scripts/guide-images.py).
 * Nama tombol di sini harus sama persis dengan yang tampil di aplikasi.
 */

export interface GuideStep {
  text: string;
  /** Nama file gambar (tanpa .webp) di /panduan/. */
  img?: string;
  caption?: string;
}

export interface GuideTopic {
  id: string;
  title: string;
  steps: GuideStep[];
  /** Hal penting yang sering terlupa. */
  notes?: string[];
}

export type GuideAudience = 'semua' | 'kasir' | 'dapur' | 'stok' | 'supervisor' | 'owner';

export interface GuideSection {
  id: GuideAudience;
  title: string;
  who: string;
  topics: GuideTopic[];
}

export const GUIDE: GuideSection[] = [
  {
    id: 'semua',
    title: 'Semua karyawan',
    who: 'Untuk setiap orang yang punya akun.',
    topics: [
      {
        id: 'masuk-pertama',
        title: 'Masuk pertama kali',
        steps: [
          { text: 'Owner memberi Anda username dan password sementara. Buka alamat aplikasi cafe, isi Username dan Password, lalu tekan Masuk.' },
          { text: 'Aplikasi langsung meminta Anda membuat password sendiri. Pakai password yang hanya Anda yang tahu (minimal 10 karakter).', img: '08-wajib-ganti-password' },
        ],
        notes: ['Jangan memberi tahu password kepada siapa pun, termasuk teman kerja.', 'Lupa password? Minta Owner membuat password sementara baru.'],
      },
      {
        id: 'absen',
        title: 'Absen masuk dan pulang',
        steps: [
          { text: 'Saat sudah di cafe, buka Akun Saya. Di kartu Absensi hari ini tekan Absen masuk. Bila diminta izin lokasi, izinkan. Jadwal Anda hari ini tampil di kartu yang sama.', img: '63-hp-absen-masuk' },
          { text: 'Saat selesai kerja, buka lagi lalu tekan Absen pulang.' },
        ],
        notes: ['Absen hanya bisa di lokasi cafe.', 'Lupa absen pulang? Laporkan ke Supervisor/Owner agar dicatat.'],
      },
      {
        id: 'akun-saya',
        title: 'Akun Saya: slip gaji, kasbon, PIN',
        steps: [
          { text: 'Menu Akun Saya berisi data Anda sendiri: jadwal, gaji & kasbon saya, slip gaji, dan PIN tablet.', img: '64-hp-akun-saya' },
          { text: 'Slip gaji bisa dilihat dan diunduh (PDF). Hanya Anda dan Owner yang bisa melihat nominal gaji Anda.', img: '70-hp-slip-saya' },
        ],
        notes: ['Gaji & kasbon sengaja disembunyikan di tablet bersama. Buka dari HP Anda sendiri.'],
      },
      {
        id: 'pin-tablet',
        title: 'Masuk cepat di tablet dengan PIN',
        steps: [
          { text: 'Di tablet kasir, masuk sekali dengan username & password, lalu buka Akun Saya → Buat PIN (6 angka).', img: '71-tablet-akun-saya' },
          { text: 'Berikutnya cukup tekan Ganti pengguna, pilih nama Anda, lalu ketik PIN. Setiap transaksi tercatat atas nama yang sedang masuk.', img: '31-pilih-pengguna' },
        ],
        notes: ['PIN yang sama dipakai untuk masuk saat internet mati.', 'Selalu ganti pengguna ke nama Anda sendiri sebelum mencatat apa pun.'],
      },
    ],
  },
  {
    id: 'kasir',
    title: 'Kasir',
    who: 'Untuk yang melayani pesanan dan pembayaran di tablet kasir.',
    topics: [
      {
        id: 'pesan',
        title: 'Buka meja dan catat pesanan',
        steps: [
          { text: 'Buka menu Kasir. Tekan meja yang kosong, lalu Buka meja & pesan. Untuk bungkus, tekan Takeaway baru.', img: '22-kasir-kosong' },
          { text: 'Pilih menu (tekan lagi untuk menambah jumlah), tambahkan catatan bila perlu, lalu tekan Kirim ke dapur/bar.', img: '23-pilih-menu' },
          { text: 'Meja berubah menjadi terisi. Pesanan tambahan: buka meja itu lalu Tambah pesanan.', img: '24-kasir-meja-terisi' },
        ],
      },
      {
        id: 'batal',
        title: 'Membatalkan item',
        steps: [{ text: 'Buka tagihan, tekan item yang dibatalkan, pilih jumlah dan alasannya, lalu Batalkan. Item tidak hilang: tetap tampil bertanda DIBATALKAN dan tidak ditagihkan.', img: '25-batal-item' }],
        notes: ['Membatalkan item yang sudah dicentang selesai tetap boleh, tetapi masuk laporan pengecualian Owner.'],
      },
      {
        id: 'bayar',
        title: 'Menerima pembayaran',
        steps: [
          { text: 'Tekan Bayar Rp…. Untuk tunai, tekan nominal uang yang diterima (atau Uang pas), lalu Terima tunai. Kembalian tampil di layar.', img: '26-bayar-tunai' },
          { text: 'Setelah lunas, cetak struk bila diminta lalu tekan Selesai.', img: '27-lunas' },
          { text: 'QRIS: catat pembayaran QRIS. Tagihan baru lunas setelah uangnya dicek masuk (Sudah masuk) oleh yang berwenang.', img: '28-qris-menunggu' },
        ],
        notes: ['Satu tagihan boleh dibayar sebagian tunai dan sebagian QRIS.'],
      },
      {
        id: 'booking-datang',
        title: 'Pelanggan booking datang',
        steps: [
          { text: 'Meja yang dipesan booking diberi tanda di layar Kasir. Buka tagihannya dari menu Booking (tombol Pelanggan datang), bukan dari meja kosong.', img: '73-kasir-meja-dipesan' },
          { text: 'Saat membayar, DP booking dipakai sebagai pembayaran: tekan Pakai DP.', img: '74-kasir-pakai-dp' },
        ],
      },
      {
        id: 'offline',
        title: 'Saat internet mati',
        steps: [
          { text: 'Di Tablet POS offline, kasir tetap bisa membuka meja, mencatat pesanan, membatalkan, dan menerima tunai. Tanda Offline dan jumlah antrean tampil di atas.', img: '42-kasir-offline' },
          { text: 'Bila aplikasi ditutup, buka lagi: pilih nama Anda dan masuk dengan PIN.', img: '43-masuk-offline' },
          { text: 'Saat internet kembali, antrean terkirim sendiri. Biarkan tablet tetap di halaman Kasir sampai angka antrean hilang.' },
        ],
        notes: ['QRIS tidak bisa dicatat saat offline: terima tunai saja.', 'Jangan hapus data browser atau aplikasi di tablet: antrean offline tersimpan di sana.'],
      },
    ],
  },
  {
    id: 'dapur',
    title: 'Dapur & bar',
    who: 'Untuk yang membuat pesanan makanan dan minuman.',
    topics: [
      {
        id: 'antrean',
        title: 'Antrean makanan dan minuman',
        steps: [
          { text: 'Antrean ada di halaman Kasir yang sama: makanan di atas, minuman di bawah. Item baru diberi tanda.', img: '24-kasir-meja-terisi' },
          { text: 'Tekan item saat sudah selesai/diantar untuk mencentangnya. Salah centang? Tekan lagi untuk membatalkan centang.', img: '34-ponsel-antrean' },
        ],
        notes: [
          'Item yang sudah selesai tetap di posisinya sampai tagihan ditutup.',
          'Takeaway yang sudah dibayar tetap tampil sampai semua itemnya dicentang (paling lama 12 jam setelah lunas).',
        ],
      },
    ],
  },
  {
    id: 'stok',
    title: 'Stok & gudang',
    who: 'Untuk yang menerima barang, mencatat waste, dan menghitung stok.',
    topics: [
      {
        id: 'stok-daftar',
        title: 'Melihat stok',
        steps: [{ text: 'Menu Stok & Pembelian → Stok menampilkan sisa setiap barang. Barang di bawah batas minimum diberi tanda.', img: '54-peringatan-stok' }],
      },
      {
        id: 'barang-datang',
        title: 'Barang datang',
        steps: [
          { text: 'Buka Barang datang → Catat barang datang. Pilih barang dan jumlahnya, lalu foto nota.', img: '52-barang-datang' },
          { text: 'Nominal nota diisi oleh yang berwenang (Nominal belum diisi). Stok langsung bertambah walau nominal belum diisi.', img: '53-isi-nominal' },
        ],
      },
      {
        id: 'waste',
        title: 'Waste dan pemakaian internal',
        steps: [{ text: 'Buka Waste → Laporkan waste / pemakaian internal. Pilih barang, jumlah, dan alasannya, lalu Kirim laporan. Laporan diperiksa Supervisor/Owner.', img: '55-waste-periksa' }],
      },
      {
        id: 'opname',
        title: 'Stock opname',
        steps: [{ text: 'Buka Stock opname → Mulai stock opname. Hitung fisik setiap barang dan isi hitungannya. Bila ada selisih, tulis keterangannya agar mudah diperiksa. Lalu Kirim untuk disetujui.', img: '57-opname-hitung' }],
      },
      {
        id: 'belanja',
        title: 'Pengajuan belanja',
        steps: [{ text: 'Buka Belanja. Tambahkan barang ke daftar belanja, lalu Ajukan pembelian. Owner/yang berwenang menyetujui atau menolak.', img: '56-pengajuan' }],
      },
    ],
  },
  {
    id: 'supervisor',
    title: 'Supervisor',
    who: 'Untuk yang mengawasi operasional harian. Persetujuan hanya bisa dilakukan bila Owner memberi wewenangnya.',
    topics: [
      {
        id: 'kas',
        title: 'Kas laci dan closing',
        steps: [
          { text: 'Menu Kas & Keuangan → Kas laci menunjukkan uang yang seharusnya ada di laci. Ambil uang belanja atau tambah uang lewat tombol di halaman ini, jangan diam-diam.', img: '62-kas-laci' },
          { text: 'Akhir hari: tekan Closing kas, hitung uang fisik, isi Uang dihitung di laci. Bila ada selisih, isi alasannya. Selisih diperiksa Owner.', img: '65-closing' },
        ],
      },
      {
        id: 'persetujuan',
        title: 'Memeriksa laporan dan pengajuan',
        steps: [{ text: 'Beranda menampilkan yang menunggu keputusan (waste, pengajuan belanja, penggantian uang). Tekan Periksa, lalu Setujui atau tolak dengan alasan.', img: '55-waste-periksa' }],
      },
      {
        id: 'absensi',
        title: 'Absensi hari ini',
        steps: [{ text: 'Menu Absensi & Jadwal → Absensi hari ini menunjukkan siapa yang sudah masuk, telat, atau belum absen.', img: '65-absensi-hari-ini' }],
      },
    ],
  },
  {
    id: 'owner',
    title: 'Owner',
    who: 'Pengaturan, laporan, gaji, dan pemeriksaan rutin.',
    topics: [
      {
        id: 'karyawan',
        title: 'Karyawan dan akun',
        steps: [
          { text: 'Menu Karyawan & Akun: tambah karyawan, pilih perannya, lalu buat akun. Aplikasi memberi password sementara satu kali; berikan langsung ke orangnya.', img: '04-password-sementara' },
          { text: 'Karyawan berhenti? Nonaktifkan akunnya: semua sesi login langsung berakhir. Data lama tetap tersimpan.' },
        ],
      },
      {
        id: 'menu-meja',
        title: 'Menu, harga, dan meja',
        steps: [
          { text: 'Menu: tambah kategori dan menu beserta harganya. Perubahan harga tercatat di Riwayat harga.', img: '21-menu' },
          { text: 'Meja & Lantai: atur lantai/area dan meja.', img: '20-meja' },
        ],
      },
      {
        id: 'tablet',
        title: 'Tablet POS dan Cek Tablet',
        steps: [
          { text: 'Di tablet kasir, buka menu Tablet POS → Jadikan perangkat ini Tablet POS. Pilih satu tablet sebagai Tablet POS offline.', img: '40-pilih-tablet-offline' },
          { text: 'Buka Cek Tablet di tablet itu sebelum mulai dipakai: semua baris harus "Siap". Ikuti petunjuk pada baris yang "Perlu dicek".', img: 'fase7-cek-tablet' },
          { text: 'Masalah sinkron dari tablet diputuskan di menu Sinkron Tablet.', img: '45-sinkron-owner' },
        ],
      },
      {
        id: 'laporan',
        title: 'Laporan',
        steps: [
          { text: 'Laporan Penjualan: penjualan harian, menu terlaris, pembatalan dan diskon.', img: '30-laporan' },
          { text: 'Kas & Keuangan → Laporan keuangan: pendapatan, pengeluaran, dan laba rugi sederhana per periode.', img: '66-laporan-keuangan' },
        ],
      },
      {
        id: 'gaji',
        title: 'Gaji bulanan',
        steps: [
          { text: 'Menu Gaji & Kasbon: pilih bulan, periksa hitungan sementara tiap karyawan (gaji pokok, telat, lembur, bonus, potongan kasbon).', img: '67-payroll-bulan' },
          { text: 'Setujui slip, lalu Bayar gaji setelah uangnya ditransfer/diberikan. Slip yang sudah disetujui tidak bisa diubah.', img: '68-slip-draft' },
        ],
      },
      {
        id: 'booking',
        title: 'Booking dan karaoke',
        steps: [
          { text: 'Booking & Karaoke → Booking baru: isi pemesan, tanggal, jam, meja, dan DP.', img: '70-booking-baru' },
          { text: 'Karaoke berjalan terlihat beserta waktunya; ekstensi dicatat dari tagihan.', img: '75-karaoke-berjalan' },
        ],
      },
      {
        id: 'cek-data',
        title: 'Cek Data setiap hari',
        steps: [{ text: 'Setelah closing, buka Cek Data. Semua harus "Cocok". Bila ada "Tidak cocok", jangan ubah apa pun; catat rinciannya dan hubungi tim teknis.', img: 'fase7-cek-data' }],
        notes: ['Backup otomatis berjalan setiap hari. Uji pemulihan backup sebulan sekali (lihat runbook).'],
      },
    ],
  },
];

/** Semua nama gambar yang dipakai panduan (untuk skrip pembuat gambar). */
export const GUIDE_IMAGES: string[] = [...new Set(GUIDE.flatMap((s) => s.topics.flatMap((t) => t.steps.flatMap((x) => (x.img ? [x.img] : [])))))];
