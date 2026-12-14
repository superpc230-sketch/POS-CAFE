# Panduan Singkat Bergambar — The Five

> Dibuat otomatis dari halaman **Panduan** di aplikasi (`apps/web/src/guide/content.ts`). Jangan diubah langsung di sini:
> ubah isinya di aplikasi lalu jalankan `cd apps/web && npx tsx scripts/export-guide.ts`.
> Gambar diambil dari uji otomatis dengan data contoh (bukan data cafe sebenarnya).

## Daftar isi

- [Semua karyawan](#semua) — Masuk pertama kali, Absen masuk dan pulang, Akun Saya: slip gaji, kasbon, PIN, Masuk cepat di tablet dengan PIN
- [Kasir](#kasir) — Buka meja dan catat pesanan, Membatalkan item, Menerima pembayaran, Pelanggan booking datang, Saat internet mati
- [Dapur & bar](#dapur) — Antrean makanan dan minuman
- [Stok & gudang](#stok) — Melihat stok, Barang datang, Waste dan pemakaian internal, Stock opname, Pengajuan belanja
- [Supervisor](#supervisor) — Kas laci dan closing, Memeriksa laporan dan pengajuan, Absensi hari ini
- [Owner](#owner) — Karyawan dan akun, Menu, harga, dan meja, Tablet POS dan Cek Tablet, Laporan, Gaji bulanan, Booking dan karaoke, Cek Data setiap hari

<a id="semua"></a>

## Semua karyawan

_Untuk setiap orang yang punya akun._

### Masuk pertama kali

1. Owner memberi Anda username dan password sementara. Buka alamat aplikasi cafe, isi Username dan Password, lalu tekan Masuk.
2. Aplikasi langsung meminta Anda membuat password sendiri. Pakai password yang hanya Anda yang tahu (minimal 10 karakter).

   ![Masuk pertama kali](../../apps/web/public/panduan/08-wajib-ganti-password.webp)

**Penting:**

- Jangan memberi tahu password kepada siapa pun, termasuk teman kerja.
- Lupa password? Minta Owner membuat password sementara baru.

### Absen masuk dan pulang

1. Saat sudah di cafe, buka Akun Saya. Di kartu Absensi hari ini tekan Absen masuk. Bila diminta izin lokasi, izinkan. Jadwal Anda hari ini tampil di kartu yang sama.

   ![Absen masuk dan pulang](../../apps/web/public/panduan/63-hp-absen-masuk.webp)

2. Saat selesai kerja, buka lagi lalu tekan Absen pulang.

**Penting:**

- Absen hanya bisa di lokasi cafe.
- Lupa absen pulang? Laporkan ke Supervisor/Owner agar dicatat.

### Akun Saya: slip gaji, kasbon, PIN

1. Menu Akun Saya berisi data Anda sendiri: jadwal, gaji & kasbon saya, slip gaji, dan PIN tablet.

   ![Akun Saya: slip gaji, kasbon, PIN](../../apps/web/public/panduan/64-hp-akun-saya.webp)

2. Slip gaji bisa dilihat dan diunduh (PDF). Hanya Anda dan Owner yang bisa melihat nominal gaji Anda.

   ![Akun Saya: slip gaji, kasbon, PIN](../../apps/web/public/panduan/70-hp-slip-saya.webp)

**Penting:**

- Gaji & kasbon sengaja disembunyikan di tablet bersama. Buka dari HP Anda sendiri.

### Masuk cepat di tablet dengan PIN

1. Di tablet kasir, masuk sekali dengan username & password, lalu buka Akun Saya → Buat PIN (6 angka).

   ![Masuk cepat di tablet dengan PIN](../../apps/web/public/panduan/71-tablet-akun-saya.webp)

2. Berikutnya cukup tekan Ganti pengguna, pilih nama Anda, lalu ketik PIN. Setiap transaksi tercatat atas nama yang sedang masuk.

   ![Masuk cepat di tablet dengan PIN](../../apps/web/public/panduan/31-pilih-pengguna.webp)

**Penting:**

- PIN yang sama dipakai untuk masuk saat internet mati.
- Selalu ganti pengguna ke nama Anda sendiri sebelum mencatat apa pun.

<a id="kasir"></a>

## Kasir

_Untuk yang melayani pesanan dan pembayaran di tablet kasir._

### Buka meja dan catat pesanan

1. Buka menu Kasir. Tekan meja yang kosong, lalu Buka meja & pesan. Untuk bungkus, tekan Takeaway baru.

   ![Buka meja dan catat pesanan](../../apps/web/public/panduan/22-kasir-kosong.webp)

2. Pilih menu (tekan lagi untuk menambah jumlah), tambahkan catatan bila perlu, lalu tekan Kirim ke dapur/bar.

   ![Buka meja dan catat pesanan](../../apps/web/public/panduan/23-pilih-menu.webp)

3. Meja berubah menjadi terisi. Pesanan tambahan: buka meja itu lalu Tambah pesanan.

   ![Buka meja dan catat pesanan](../../apps/web/public/panduan/24-kasir-meja-terisi.webp)

### Membatalkan item

1. Buka tagihan, tekan item yang dibatalkan, pilih jumlah dan alasannya, lalu Batalkan. Item tidak hilang: tetap tampil bertanda DIBATALKAN dan tidak ditagihkan.

   ![Membatalkan item](../../apps/web/public/panduan/25-batal-item.webp)

**Penting:**

- Membatalkan item yang sudah dicentang selesai tetap boleh, tetapi masuk laporan pengecualian Owner.

### Menerima pembayaran

1. Tekan Bayar Rp…. Untuk tunai, tekan nominal uang yang diterima (atau Uang pas), lalu Terima tunai. Kembalian tampil di layar.

   ![Menerima pembayaran](../../apps/web/public/panduan/26-bayar-tunai.webp)

2. Setelah lunas, cetak struk bila diminta lalu tekan Selesai.

   ![Menerima pembayaran](../../apps/web/public/panduan/27-lunas.webp)

3. QRIS: catat pembayaran QRIS. Tagihan baru lunas setelah uangnya dicek masuk (Sudah masuk) oleh yang berwenang.

   ![Menerima pembayaran](../../apps/web/public/panduan/28-qris-menunggu.webp)

**Penting:**

- Satu tagihan boleh dibayar sebagian tunai dan sebagian QRIS.

### Pelanggan booking datang

1. Meja yang dipesan booking diberi tanda di layar Kasir. Buka tagihannya dari menu Booking (tombol Pelanggan datang), bukan dari meja kosong.

   ![Pelanggan booking datang](../../apps/web/public/panduan/73-kasir-meja-dipesan.webp)

2. Saat membayar, DP booking dipakai sebagai pembayaran: tekan Pakai DP.

   ![Pelanggan booking datang](../../apps/web/public/panduan/74-kasir-pakai-dp.webp)

### Saat internet mati

1. Di Tablet POS offline, kasir tetap bisa membuka meja, mencatat pesanan, membatalkan, dan menerima tunai. Tanda Offline dan jumlah antrean tampil di atas.

   ![Saat internet mati](../../apps/web/public/panduan/42-kasir-offline.webp)

2. Bila aplikasi ditutup, buka lagi: pilih nama Anda dan masuk dengan PIN.

   ![Saat internet mati](../../apps/web/public/panduan/43-masuk-offline.webp)

3. Saat internet kembali, antrean terkirim sendiri. Biarkan tablet tetap di halaman Kasir sampai angka antrean hilang.

**Penting:**

- QRIS tidak bisa dicatat saat offline: terima tunai saja.
- Jangan hapus data browser atau aplikasi di tablet: antrean offline tersimpan di sana.

<a id="dapur"></a>

## Dapur & bar

_Untuk yang membuat pesanan makanan dan minuman._

### Antrean makanan dan minuman

1. Antrean ada di halaman Kasir yang sama: makanan di atas, minuman di bawah. Item baru diberi tanda.

   ![Antrean makanan dan minuman](../../apps/web/public/panduan/24-kasir-meja-terisi.webp)

2. Tekan item saat sudah selesai/diantar untuk mencentangnya. Salah centang? Tekan lagi untuk membatalkan centang.

   ![Antrean makanan dan minuman](../../apps/web/public/panduan/34-ponsel-antrean.webp)

**Penting:**

- Item yang sudah selesai tetap di posisinya sampai tagihan ditutup.
- Takeaway yang sudah dibayar tetap tampil sampai semua itemnya dicentang (paling lama 12 jam setelah lunas).

<a id="stok"></a>

## Stok & gudang

_Untuk yang menerima barang, mencatat waste, dan menghitung stok._

### Melihat stok

1. Menu Stok & Pembelian → Stok menampilkan sisa setiap barang. Barang di bawah batas minimum diberi tanda.

   ![Melihat stok](../../apps/web/public/panduan/54-peringatan-stok.webp)

### Barang datang

1. Buka Barang datang → Catat barang datang. Pilih barang dan jumlahnya, lalu foto nota.

   ![Barang datang](../../apps/web/public/panduan/52-barang-datang.webp)

2. Nominal nota diisi oleh yang berwenang (Nominal belum diisi). Stok langsung bertambah walau nominal belum diisi.

   ![Barang datang](../../apps/web/public/panduan/53-isi-nominal.webp)

### Waste dan pemakaian internal

1. Buka Waste → Laporkan waste / pemakaian internal. Pilih barang, jumlah, dan alasannya, lalu Kirim laporan. Laporan diperiksa Supervisor/Owner.

   ![Waste dan pemakaian internal](../../apps/web/public/panduan/55-waste-periksa.webp)

### Stock opname

1. Buka Stock opname → Mulai stock opname. Hitung fisik setiap barang dan isi hitungannya. Bila ada selisih, tulis keterangannya agar mudah diperiksa. Lalu Kirim untuk disetujui.

   ![Stock opname](../../apps/web/public/panduan/57-opname-hitung.webp)

### Pengajuan belanja

1. Buka Belanja. Tambahkan barang ke daftar belanja, lalu Ajukan pembelian. Owner/yang berwenang menyetujui atau menolak.

   ![Pengajuan belanja](../../apps/web/public/panduan/56-pengajuan.webp)

<a id="supervisor"></a>

## Supervisor

_Untuk yang mengawasi operasional harian. Persetujuan hanya bisa dilakukan bila Owner memberi wewenangnya._

### Kas laci dan closing

1. Menu Kas & Keuangan → Kas laci menunjukkan uang yang seharusnya ada di laci. Ambil uang belanja atau tambah uang lewat tombol di halaman ini, jangan diam-diam.

   ![Kas laci dan closing](../../apps/web/public/panduan/62-kas-laci.webp)

2. Akhir hari: tekan Closing kas, hitung uang fisik, isi Uang dihitung di laci. Bila ada selisih, isi alasannya. Selisih diperiksa Owner.

   ![Kas laci dan closing](../../apps/web/public/panduan/65-closing.webp)

### Memeriksa laporan dan pengajuan

1. Beranda menampilkan yang menunggu keputusan (waste, pengajuan belanja, penggantian uang). Tekan Periksa, lalu Setujui atau tolak dengan alasan.

   ![Memeriksa laporan dan pengajuan](../../apps/web/public/panduan/55-waste-periksa.webp)

### Absensi hari ini

1. Menu Absensi & Jadwal → Absensi hari ini menunjukkan siapa yang sudah masuk, telat, atau belum absen.

   ![Absensi hari ini](../../apps/web/public/panduan/65-absensi-hari-ini.webp)

<a id="owner"></a>

## Owner

_Pengaturan, laporan, gaji, dan pemeriksaan rutin._

### Karyawan dan akun

1. Menu Karyawan & Akun: tambah karyawan, pilih perannya, lalu buat akun. Aplikasi memberi password sementara satu kali; berikan langsung ke orangnya.

   ![Karyawan dan akun](../../apps/web/public/panduan/04-password-sementara.webp)

2. Karyawan berhenti? Nonaktifkan akunnya: semua sesi login langsung berakhir. Data lama tetap tersimpan.

### Menu, harga, dan meja

1. Menu: tambah kategori dan menu beserta harganya. Perubahan harga tercatat di Riwayat harga.

   ![Menu, harga, dan meja](../../apps/web/public/panduan/21-menu.webp)

2. Meja & Lantai: atur lantai/area dan meja.

   ![Menu, harga, dan meja](../../apps/web/public/panduan/20-meja.webp)

### Tablet POS dan Cek Tablet

1. Di tablet kasir, buka menu Tablet POS → Jadikan perangkat ini Tablet POS. Pilih satu tablet sebagai Tablet POS offline.

   ![Tablet POS dan Cek Tablet](../../apps/web/public/panduan/40-pilih-tablet-offline.webp)

2. Buka Cek Tablet di tablet itu sebelum mulai dipakai: semua baris harus "Siap". Ikuti petunjuk pada baris yang "Perlu dicek".

   ![Tablet POS dan Cek Tablet](../../apps/web/public/panduan/fase7-cek-tablet.webp)

3. Masalah sinkron dari tablet diputuskan di menu Sinkron Tablet.

   ![Tablet POS dan Cek Tablet](../../apps/web/public/panduan/45-sinkron-owner.webp)

### Laporan

1. Laporan Penjualan: penjualan harian, menu terlaris, pembatalan dan diskon.

   ![Laporan](../../apps/web/public/panduan/30-laporan.webp)

2. Kas & Keuangan → Laporan keuangan: pendapatan, pengeluaran, dan laba rugi sederhana per periode.

   ![Laporan](../../apps/web/public/panduan/66-laporan-keuangan.webp)

### Gaji bulanan

1. Menu Gaji & Kasbon: pilih bulan, periksa hitungan sementara tiap karyawan (gaji pokok, telat, lembur, bonus, potongan kasbon).

   ![Gaji bulanan](../../apps/web/public/panduan/67-payroll-bulan.webp)

2. Setujui slip, lalu Bayar gaji setelah uangnya ditransfer/diberikan. Slip yang sudah disetujui tidak bisa diubah.

   ![Gaji bulanan](../../apps/web/public/panduan/68-slip-draft.webp)

### Booking dan karaoke

1. Booking & Karaoke → Booking baru: isi pemesan, tanggal, jam, meja, dan DP.

   ![Booking dan karaoke](../../apps/web/public/panduan/70-booking-baru.webp)

2. Karaoke berjalan terlihat beserta waktunya; ekstensi dicatat dari tagihan.

   ![Booking dan karaoke](../../apps/web/public/panduan/75-karaoke-berjalan.webp)

### Cek Data setiap hari

1. Setelah closing, buka Cek Data. Semua harus "Cocok". Bila ada "Tidak cocok", jangan ubah apa pun; catat rinciannya dan hubungi tim teknis.

   ![Cek Data setiap hari](../../apps/web/public/panduan/fase7-cek-data.webp)

**Penting:**

- Backup otomatis berjalan setiap hari. Uji pemulihan backup sebulan sekali (lihat runbook).
