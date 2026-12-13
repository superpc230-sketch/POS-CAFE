# BLUEPRINT SISTEM CAFE POS + MINI-ERP
## Spesifikasi kebutuhan, workflow, akun, arsitektur, dan instruksi implementasi untuk Claude Code
**Versi 2.0 — Konsolidasi keputusan diskusi**

# 0. Instruksi utama untuk Claude Code

Anda bertindak sebagai Lead Software Architect, Product Engineer, UI/UX Engineer, Backend Engineer, dan QA Engineer. Baca seluruh dokumen sebelum coding.

Aturan kerja:
1. Bedakan **CONFIRMED** (keputusan Owner yang sudah disetujui) dari **TBD/PROPOSED** (belum diputuskan). Jangan mengubah TBD menjadi aturan final.
2. Jangan mengarang tarif, nominal gaji, pajak, batas approval, jadwal, atau harga.
3. Prioritaskan keamanan, konsistensi transaksi, audit trail, kemudahan operasional, dan pemulihan saat internet putus.
4. Jangan membangun semua modul sekaligus. Mulai dari arsitektur, database, workflow, risiko, fase, dan test plan; tunggu persetujuan Owner sebelum implementasi.
5. Jelaskan istilah teknis dengan bahasa praktis. Owner bukan programmer profesional.
6. Dokumentasikan instalasi VPS, domain/HTTPS, backup/restore, setup Owner pertama, dan prosedur operasional.
7. Jangan menimpa data produksi saat migrasi. Gunakan migrasi berversi dan backup sebelum perubahan berisiko.

Prinsip produk:
- Owner adalah manusia/pemilik cafe.
- Satu cafe saat ini, arsitektur disiapkan untuk ekspansi cabang di masa depan.
- Data utama berada di VPS.
- PWA responsif untuk tablet, laptop, dan ponsel; POS terutama dipakai di tablet.
- Offline mode hanya dijamin pada satu tablet POS yang sudah pernah login dan tersinkron.
- Tidak ada server lokal/LAN server tambahan di cafe.
- Data gaji, slip gaji, bonus, potongan, dan kasbon bersifat privat.

# 1. Arsitektur sistem

## 1.1 Keputusan CONFIRMED: VPS + offline POS pada satu tablet

**Online:** perangkat terhubung ke aplikasi di VPS melalui HTTPS. Backend dan database VPS menjadi sumber data utama. Tablet memperbarui cache lokal.

**Internet cafe putus:** PWA tablet memakai data menu, harga, meja, dan konfigurasi operasional terakhir yang tersinkron. Pesanan, item, checklist dapur/bar, pembatalan, dan pembayaran tunai disimpan secara lokal. HP/laptop Owner dari luar cafe tidak mendapat pembaruan terbaru. Tidak ada sinkronisasi antarperangkat melalui Wi-Fi lokal.

**Internet pulih:** tablet mengirim antrean transaksi offline ke VPS. Server memvalidasi dan menyimpan setiap event. Transaksi sukses menjadi `SYNCED`; kegagalan sementara tetap di antrean; konflik menjadi `CONFLICT` dan perlu pemeriksaan. Tidak boleh overwrite diam-diam atau membuat transaksi ganda.

## 1.2 Matriks kemampuan offline

| Modul | Offline tablet |
|---|---|
| POS: membuat transaksi/pesanan | Bisa, memakai cache |
| Tambah pesanan pada sesi meja lokal | Bisa |
| Antrean makanan/minuman | Bisa |
| Checklist selesai / uncheck | Bisa |
| Batalkan item dan isi alasan | Bisa |
| Pembayaran tunai dan hitung kembalian | Bisa |
| QRIS | Jangan tandai lunas tanpa verifikasi sah |
| Booking baru/perubahan booking | Dibatasi; data bisa tidak terbaru |
| Manajemen akun/karyawan | Tidak tersedia |
| Payroll/kasbon/absensi server | Tidak tersedia |
| Dashboard Owner dari luar cafe | Tidak real-time |
| Perubahan menu/harga/master stok | Tidak tersedia |

Offline POS bukan berarti seluruh Mini-ERP offline.

## 1.3 Persyaratan teknis offline

- PWA + Service Worker untuk asset aplikasi.
- IndexedDB untuk data operasional lokal dan antrean; jangan hanya localStorage/browser cache.
- Outbox pattern untuk event POS yang menunggu sinkronisasi.
- UUID/ULID unik untuk transaksi dan event.
- Idempotency key pada endpoint sinkronisasi agar retry tidak menggandakan transaksi.
- Simpan waktu server dan waktu perangkat secara terpisah.
- Simpan snapshot nama item, harga, pajak, dan detail transaksi saat dibuat.
- Indikator online/offline, jumlah pending, waktu sinkron terakhir, dan error.
- Jangan hapus antrean lokal sebelum server mengonfirmasi penyimpanan.
- Uji browser refresh, tab ditutup, tablet restart, koneksi putus saat upload, retry, dan sinkronisasi parsial.
- Satu tablet POS adalah satu-satunya perangkat offline yang dijamin.

## 1.4 Keamanan dan operasi VPS

HTTPS wajib; password di-hash dengan Argon2id atau bcrypt yang aman; session/token dapat dicabut; rate limit login; validasi input backend; RBAC; audit log; secret disimpan di environment variables; staging terpisah dari production; backup otomatis dan prosedur restore harus diuji. Jangan menaruh credential di repository atau membuat password default universal.

# 2. Akun, login, dan hak akses

## 2.1 Initial Owner Setup — CONFIRMED

Pada instalasi baru, sistem belum memiliki akun. Setelah migrasi database, sistem memeriksa apakah sudah ada Owner.

Jika belum:
1. Tampilkan halaman **Initial Owner Setup**.
2. Form: nama Owner, username/email login (identifier yang dipilih), password kuat, konfirmasi password.
3. Buat akun Owner pertama dengan password hash.
4. Setelah berhasil, kunci setup awal secara permanen untuk database tersebut.
5. Owner tambahan hanya dapat dibuat oleh Owner yang sudah login.
6. Jangan sediakan password default universal atau endpoint backdoor.
7. Sediakan prosedur pemulihan akun Owner yang aman dan terdokumentasi.

Jika sudah ada Owner, setup awal tidak boleh dapat membuat Owner lagi.

## 2.2 Owner membuat akun karyawan

Navigasi: `Owner Dashboard → Manajemen Karyawan → pilih/tambah karyawan → Akun & Akses → Buat Akun`.

Form: employee profile yang ditautkan, username unik, role awal, status aktif/nonaktif, credential sementara atau PIN aktivasi, dan opsi wajib ganti credential pada login pertama.

Alur:
1. Owner membuat profil karyawan.
2. Owner menekan Buat Akun.
3. Sistem membuat akun terkait `employee_id`.
4. Sistem menghasilkan credential aktivasi sementara.
5. Owner menyampaikannya secara pribadi.
6. Karyawan login dan mengganti credential sementara.
7. Sistem mencatat pembuat dan waktu pembuatan.
8. Owner dapat reset credential, menonaktifkan akun, atau mencabut sesi.
9. Password tidak dapat dilihat kembali; gunakan reset, bukan fitur melihat password.

## 2.3 Login multi-perangkat dan tablet bersama

- PWA/browser dapat dibuka di tablet, HP, dan laptop selama online.
- Owner dapat login dari HP/laptop.
- Karyawan memiliki akun individual.
- Catat akun, perangkat/sesi, waktu login, dan aktivitas penting.
- Owner dapat melihat dan mencabut sesi.
- Login baru dari perangkat lain tidak dijamin ketika internet mati.
- Tablet cafe adalah perangkat bersama, tetapi aktivitas tetap harus memiliki identitas pelaku.
- Sediakan pergantian pengguna cepat (Quick Switch/PIN individual) setelah autentikasi awal, dengan pembatasan percobaan dan audit. Ini bukan akun bersama.
- Saat offline, hanya pengguna yang sudah diotorisasi pada tablet yang boleh melakukan tindakan sesuai kebijakan lokal. Tidak boleh membuat akun baru secara offline.

Akses Akun Saya dari perangkat pribadi adalah kebijakan yang belum final; jangan memaksa staf memiliki HP pribadi untuk operasional.

## 2.4 Role dan otorisasi

Role awal yang dapat disesuaikan:
- **Owner:** akses penuh.
- **Supervisor/akun terverifikasi:** approval khusus yang diberikan Owner.
- **Kasir/Operasional:** POS, meja, transaksi sesuai izin.
- **Stok/Gudang:** penerimaan dan pengajuan pembelian sesuai izin.
- **Karyawan:** halaman Akun Saya miliknya.

Role dan approval bukan hal yang sama. Semua karyawan dapat mengajukan laporan tertentu, tetapi hanya Owner atau akun yang diverifikasi Owner dapat menyetujui. Owner dapat mencabut verifikasi.

## 2.5 Privasi

Gaji pokok, slip gaji, lembur, bonus, insentif, potongan, dan kasbon hanya dapat dilihat karyawan pemilik data, Owner, dan akun khusus yang diberi kewenangan. Karyawan tidak boleh melihat nominal karyawan lain. Jangan tampilkan informasi sensitif pada dashboard/layar bersama.

# 3. Peta modul

Navigasi utama yang disarankan:
- Dashboard.
- POS & Meja.
- Booking & Karaoke.
- Inventaris.
- Pembelian.
- Keuangan.
- Karyawan.
- Aset.
- Laporan.
- Pengaturan.
- Akun Saya.

Akun Saya berisi Profil, Jadwal Kerja, Riwayat Absensi, Informasi Gaji, Slip Gaji, Kasbon & Riwayat, dan Ganti Password/PIN.

# 4. POS, meja, transaksi, dan antrean dapur/bar

## 4.1 Meja dan sesi

- Pelanggan memilih tempat duduk sendiri dan memanggil staf untuk memesan.
- Staf memilih lantai/meja.
- Satu sesi meja = satu tagihan berjalan.
- Pesanan tambahan masuk ke tagihan yang sama.
- Pindah meja mempertahankan sesi dan riwayat, bukan membuat transaksi baru.
- Status meja: tersedia, terisi, dipesan, perlu dibersihkan.
- Setelah paid, transaksi ditutup; perubahan status cleaning tidak wajib otomatis.

## 4.2 Satu halaman POS terpadu

Hanya ada satu tablet. Jangan buat dua mode terpisah untuk kasir dan dapur/bar. Dalam satu halaman tampilkan fungsi kasir dan antrean makanan/minuman sekaligus. Makanan dan minuman dipisahkan secara visual (misalnya makanan di atas, minuman di bawah). Layout tablet-first dan dapat di-scroll. Tidak perlu suara; gunakan indikator visual item baru.

Antrean:
- FIFO: item lama di atas, item baru di bawah.
- Makanan dan minuman punya bagian sendiri.
- Setiap baris item memiliki checklist sendiri.
- `Nasi Goreng x 2` memakai satu checklist untuk dua porsi pada baris tersebut.
- Item selesai tetap pada posisi awal dengan centang; jangan pindah ke bawah.
- Item selesai tetap terlihat sampai sesi meja ditutup.
- Pesanan tambahan tetap pada sesi yang sama dan memiliki timestamp sendiri.
- Item baru selalu belum dicentang.
- Checklist dapat di-uncheck jika salah tekan; catat pelaku dan waktu.

## 4.3 Pembatalan item

Kasir boleh membatalkan item tanpa approval Supervisor/Owner, termasuk item yang sudah dicentang/terantar. Item tidak dihapus; tampilkan `DIBATALKAN`. Item batal tidak masuk tagihan tetapi tetap terlihat di antrean/riwayat.

Alasan wajib: salah input, pelanggan berubah pikiran, stok habis, terlalu lama, kesalahan operasional, lainnya. Jika lainnya, catatan wajib. Audit: akun, waktu, item, jumlah, nilai, alasan. Pembatalan tidak otomatis mengembalikan stok; stok yang masih bisa digunakan dikembalikan melalui penyesuaian terpisah.

Rekomendasi kontrol (bukan approval wajib): pembatalan item yang sudah ditandai selesai diberi peringatan dan masuk laporan pengecualian Owner.

## 4.4 Pembayaran dan riwayat

Sebelum pembayaran tampilkan item, kuantitas, harga satuan, subtotal, waktu order, diskon/promo, PBJT/PB1, total akhir, dan histori pembatalan (tidak masuk total).

Metode reguler: tunai, QRIS, dan split payment. Debit/kredit bukan metode utama. Transfer bank untuk DP booking, bukan POS reguler.

Tunai: input nominal diterima, hitung kekurangan/kelebihan/kembalian otomatis. Split payment dapat menggabungkan beberapa metode; transaksi paid hanya jika seluruh nominal terpenuhi. QRIS harus diverifikasi sebelum paid; offline jangan otomatis dianggap berhasil.

Setelah lunas, tutup transaksi. Riwayat transaksi read-only: detail order, waktu, pembatalan, pembayaran, metode, nominal, kembalian, dan cetak ulang. Cetak struk hanya jika kasir menekan tombol; tidak perlu kirim struk digital. Reopen/edit transaksi tertutup memerlukan izin khusus dan audit; detail kebijakan masih TBD.

# 5. Booking, DP, lantai 2, karaoke

## 5.1 Model booking

- Booking meja individual mengunci satu meja.
- Booking acara/karaoke rombongan mengunci seluruh lantai 2 (`FULL_FLOOR_EVENT`) karena tamu bebas memilih tempat duduk di lantai tersebut.
- Lantai 2 boleh dipakai reguler jika tidak reserved.
- Lantai 1 tetap beroperasi saat acara lantai 2.
- Channel: WhatsApp Owner, Instagram cafe, walk-in, telepon, lainnya.
- Tidak wajib integrasi WhatsApp/Instagram. Semua booking wajib dimasukkan ke aplikasi; aplikasi adalah sumber kebenaran.
- Estimasi jumlah tamu opsional; kapasitas tidak wajib pada rancangan awal.

## 5.2 Karaoke

- Minimum order gratis karaoke Rp200.000 per booking/kelompok, sebelum pajak.
- Durasi gratis 1 jam.
- Jika minimum tidak terpenuhi, aktivasi perlu persetujuan Owner/Supervisor; durasi fleksibel.
- Ekstensi biasanya per jam; tarif dapat diatur, tidak hard-code.
- Staf mencatat durasi dan tarif sebelum waktu tambahan dimulai.
- Biaya ekstensi ditambahkan ke tagihan POS akhir; penggunaan dan status pembayarannya tetap tercatat terpisah.
- Timer + peringatan 10 menit; tidak ada pemutusan otomatis.
- Ekstensi dapat berulang selama tidak bentrok dengan booking berikutnya.
- Aktivasi karaoke manual oleh staf.

## 5.3 Persiapan, DP, dan status

- Booking karaoke/acara minimal H-1.
- Buffer persiapan 30 menit.
- Status persiapan: belum disiapkan, sedang disiapkan, siap, terlambat.
- Konflik jadwal dan buffer harus diperiksa.
- DP standar 50% estimasi tagihan.
- Metode DP: transfer ke Owner, QRIS, atau tunai di cafe.
- Confirmed hanya setelah uang diterima/diverifikasi. Screenshot hanya bukti pendukung, bukan verifikasi final.
- DP terkait booking, nomor transaksi, staf, metode, nominal, bukti opsional.
- DP tunai menambah kas tetapi juga mencatat liabilitas uang muka pelanggan.
- DP bukan pendapatan penjualan sebelum diterapkan ke tagihan akhir atau diakui sebagai pendapatan pembatalan.
- DP diterapkan sebagai pembayaran terdahulu, bukan diskon.
- Jika estimasi berubah, DP awal tetap; selisih diselesaikan saat tagihan final.
- Status booking: Draft, Confirmed, Completed, Cancelled.
- Status DP terpisah: belum diverifikasi / terverifikasi.
- Slot tidak dikunci sebelum Confirmed.

## 5.4 Pembatalan, pindah tanggal, keterlambatan

Owner menangani pembatalan/refund case-by-case. Jika dekat acara DP dapat hangus; jika jauh hari dapat dipindahkan. Ambang hari dan keputusan ditentukan Owner. Pindah tanggal mempertahankan DP awal. Kasir boleh pindah tanggal jika slot tersedia; cek konflik dan audit. Refund/pembatalan final hanya Owner.

Jika pelanggan terlambat, staf memutuskan mempertahankan booking atau melepas slot sesuai kondisi dan mencatat alasan. DP hangus dicatat sebagai `Pendapatan Pembatalan Booking`, terpisah dari penjualan makanan/minuman namun masuk pendapatan; kurangi liabilitas DP sampai nol.

Saat pelanggan datang, buka booking dan tautkan sesi POS; semua order masuk satu tagihan. DP mengurangi saldo tagihan akhir sebagai pembayaran terdahulu.

# 6. Aset karaoke dan kerusakan

Aset awal: TV tetap lantai 2, satu speaker JBL portable, empat mikrofon portable. Simpan identitas, lokasi normal, status tersedia/digunakan/rusak, booking terkait, jumlah mic tersedia/terpakai. Cegah speaker portable dibooking ganda.

Karyawan dapat melaporkan kerusakan dengan aset, deskripsi, foto/video opsional, pelapor, waktu. Owner mencatat tindakan perbaikan, spare part, biaya, status out-of-service, selesai, dan histori.

Jika alat rusak saat booking, staf membahas solusi dengan pelanggan. Catat booking, perangkat, masalah, solusi, kompensasi/penyesuaian, staf, dan approval Owner bila perlu. Tidak ada pembatalan/kompensasi otomatis.

# 7. Inventaris, satuan, BOM, waste

## 7.1 Item stok dan penerimaan

Semua karyawan boleh membuat item stok baru dengan nama, kategori, satuan. Item masuk inventaris dengan status `NEEDS_OWNER_SETUP`; belum bisa dipakai di BOM/menu sampai Owner melengkapi dan menyetujui konfigurasi. Harga beli/master cost hanya Owner/akun berizin.

Semua karyawan boleh mencatat barang datang. Nama supplier tidak wajib. Catat item, jumlah, satuan/kemasan, timestamp otomatis, akun penerima, foto nota opsional. Harga historis/master cost tidak terlihat oleh karyawan tanpa izin. Stok bertambah setelah barang benar-benar diterima.

## 7.2 Satuan fleksibel

Setiap bahan memiliki satuan dasar dan konversi per item:
- Chicken Pop: 1 bungkus = 1 porsi, berat tetap 200 g; 20 bungkus = 4.000 g ekuivalen.
- Kentang: gram.
- Minyak: ml.
- Saus: gram/ml.
- Air mineral: botol.

Dukung satuan sederhana (gula 5 kg), pack tetap (20 × 200 g), pack berat variabel, dan konversi kg↔g, L↔ml, pack↔gram bila dikonfigurasi. Jangan mengasumsikan semua barang memakai satuan sama.

## 7.3 BOM dan pengurangan stok

Stok berkurang ketika pesanan dikonfirmasi/dikirim ke dapur/bar, bukan saat dibayar. Pengurangan berdasarkan BOM yang disetujui Owner. Jika stok kurang, beri peringatan tetapi jangan otomatis blokir order. Item batal tidak otomatis mengembalikan stok. Pengembalian bahan yang masih layak dilakukan lewat adjustment terpisah dengan alasan/audit. Simpan snapshot resep/cost yang relevan.

## 7.4 Waste dan konsumsi internal

Kategori: kedaluwarsa, rusak/busuk, tumpah/jatuh, gagal produksi, makanan karyawan, sampel/promo, pemakaian internal, lainnya.

Pisahkan waste/kerugian dari konsumsi internal. Form: item, jumlah/satuan, kategori, catatan, foto opsional, pelapor, waktu.

Semua karyawan boleh melapor. Laporan `PENDING_APPROVAL`; stok resmi belum berkurang sampai disetujui. Jika barang rusak, boleh ditandai sementara tidak tersedia agar tidak dipakai. Hanya Owner/akun terverifikasi yang approve/reject. Setelah approve, stok berkurang dan klasifikasi loss/internal use dicatat. Owner melihat jumlah, nilai berdasarkan HPP, item dan alasan terbanyak.

## 7.5 Minimum stock dan stock opname

Setiap item dapat memiliki batas minimum. Alert minimum dapat menambah Shopping List otomatis. Karyawan juga dapat menambah item manual. Metode stock opname/blind count belum diputuskan; rancang agar dapat menyimpan hitung fisik, selisih, alasan, pelaku, dan approval.

# 8. Pembelian

Shopping List berasal dari alert stok minimum atau input manual. Karyawan dapat mengajukan pembelian; Owner approve/reject. Tidak ada budget cap tetap.

Setelah pembelian, catat jumlah aktual, penerimaan fisik, nota, nominal, metode pembayaran, dan tautkan ke keuangan. Stok bertambah hanya setelah barang diterima. Hindari double-count antara pembelian persediaan dan beban/HPP.

**TBD penting: input harga pembelian oleh karyawan.**
- Opsi A: karyawan mengisi nominal dari nota (write-only), tetapi tidak dapat melihat harga historis/master cost/HPP.
- Opsi B: karyawan mengisi item/jumlah/foto nota; Owner/akun terverifikasi memasukkan atau memvalidasi nominal final.
Jangan memilih sendiri; struktur data sebaiknya mendukung keduanya.

# 9. Kas, pengeluaran, reimbursement, akuntansi

## 9.1 Kas laci dan closing

Owner ingin estimasi uang tunai laci real-time.

`Kas ekspektasi = saldo awal + penerimaan tunai - pengeluaran tunai - refund tunai - penarikan Owner + setoran/penyesuaian sah`

Semua pergerakan tercatat. Closing hanya akhir hari, bukan setiap pergantian shift. Kasir hitung uang fisik; sistem bandingkan dengan ekspektasi dan tampilkan cocok/kurang/lebih. Jika selisih, alasan wajib. Kasir tetap boleh menyelesaikan closing; selisih disimpan untuk review Owner, bukan otomatis dianggap biaya/pendapatan.

## 9.2 Kas kecil

Staf boleh mengambil uang dahulu untuk kebutuhan kecil (air galon, es, dll.), lalu mencatat pembelian karena harga bisa berubah. Catat siapa pengambil uang, uang yang diambil, jumlah aktual dibelanjakan, uang kembali, kategori/alasan, waktu, nota opsional. Hitung pengurangan kas bersih. Akun tablet boleh menginput, tetapi `taken_by` mencatat orang yang mengambil. Pisahkan pengeluaran operasional, pembelian inventaris, dan penarikan pribadi Owner.

## 9.3 Reimbursement

Karyawan mengajukan tujuan, nominal, bukti. Owner dapat mengubah nominal sebelum approval; nominal awal tetap tersimpan dan alasan perubahan dicatat. Status: pending approval, approved/unpaid, paid, rejected. Pembayaran dapat menyusul; saat paid catat nominal final, metode, tanggal, bukti opsional. Jika pembelian inventaris, tautkan ke stok agar tidak double-count.

## 9.4 Klasifikasi akuntansi

- DP booking: liabilitas sampai dipakai untuk tagihan atau diakui sebagai pendapatan pembatalan.
- Pembelian inventaris: menambah persediaan; jangan otomatis menjadi beban penuh bila memakai HPP.
- HPP: sesuai barang terjual/pemakaian dan metode biaya yang dipilih.
- Kasbon: piutang karyawan, bukan beban.
- Gaji: beban gaji.
- Penarikan Owner: bukan beban operasional.
- Waste dan konsumsi internal dipisah.
- Pendapatan pembatalan booking terpisah dari penjualan makanan/minuman.

Metode valuasi (misalnya Moving Average Cost) belum dikunci.

# 10. Karyawan, absensi, payroll, kasbon

## 10.1 Profil dan jadwal

Gaji pokok ditetapkan per karyawan, bukan otomatis sama untuk jabatan yang sama. Profil mencakup identitas, jabatan, status, tanggal mulai, gaji pokok, jadwal, dan akun terkait.

Owner mengatur jadwal tetap/shift, hari kerja, jam masuk/pulang, hari libur, serta perubahan jadwal untuk periode mendatang.

## 10.2 Absensi

- Absensi hanya di lokasi cafe; geofence/GPS adalah pendekatan yang disarankan, detail akurasi TBD.
- Terlambat dihitung berdasarkan durasi dan rentang konfigurasi, bukan potongan flat.
- Owner mengatur rentang telat dan nominal potongan.
- Lupa absen pulang menjadi `BELUM ABSEN PULANG`; Owner verifikasi dan isi waktu aktual. Karyawan tidak mengedit sendiri.
- Kategori: izin, sakit, cuti, tanpa keterangan/alpa.
- Hari libur terjadwal bukan alpa.
- Setiap ketidakhadiran memiliki pilihan dibayar/tidak dipotong atau tidak dibayar/dipotong.
- Saldo cuti otomatis belum dibutuhkan pada rancangan awal.
- Karyawan melihat absensi, keterlambatan, izin, dan potongan miliknya.

## 10.3 Lembur dan bonus

Hanya Owner mencatat lembur: karyawan, tanggal, durasi; sistem hitung memakai aturan yang dikonfigurasi. Perubahan diaudit.

Owner dapat memberi bonus nominal fleksibel per bulan dengan alasan bebas (kehadiran, kinerja, tanggung jawab tambahan, bonus khusus).

## 10.4 Payroll dan slip

Komponen: gaji pokok, lembur, bonus/insentif, potongan telat/absen, potongan kasbon, potongan lain, gaji bersih.

Status: Draft, Approved, Paid.

Alur: sistem siapkan payroll bulanan → Owner review → approve → tanggal gajian/pengingat → bayar penuh sekaligus per karyawan (tidak parsial) → catat nominal, metode, tanggal, bukti opsional. Metode tiap orang bisa tunai atau transfer. Jika belum dibayar, tetap approved/unpaid. Pembayaran tunai mengurangi kas laci; transfer menjadi arus kas bank keluar.

Slip PDF tersedia setelah Owner approve. Karyawan hanya dapat melihat slip sendiri: gaji pokok, lembur, bonus, potongan, kasbon, gaji bersih, status, tanggal bayar.

## 10.5 Kasbon

Karyawan melihat saldo dan histori sendiri. Owner/akun berwenang melihat sesuai izin. Kasbon adalah piutang karyawan, bukan beban. Pelunasan hanya melalui potongan payroll bulanan. Owner boleh memberi kasbon baru walau saldo sebelumnya belum lunas. Tidak ada batas maksimum tetap; beri peringatan jika saldo tinggi/menumpuk. Catat pencairan, potongan, tanggal, pelaku, dan saldo.

# 11. Dashboard dan laporan Owner

Dashboard: omzet hari ini, jumlah transaksi, menu terlaris, penjualan makanan/minuman, transaksi terbuka, aktivitas kasir, metode pembayaran, estimasi kas laci, status sinkronisasi tablet/waktu sinkron terakhir, stok minimum, waste, booking hari ini/persiapan karaoke, permintaan/reimbursement menunggu, kerusakan aset. Profit hanya untuk Owner/akun berwenang.

Laporan: penjualan harian/mingguan/bulanan, menu/kategori, pembayaran, pembatalan item, pergerakan kas, pembelian/stok, waste/internal use, HPP/laba kotor setelah costing ditentukan, laba rugi setelah klasifikasi disepakati, payroll/absensi sesuai hak akses.

# 12. Audit dan integritas data

Setiap aksi penting menyimpan actor_user_id, employee_id bila relevan, action, entity_type/id, nilai sebelum/sesudah, alasan, waktu server, waktu perangkat bila offline, device/session, sumber online/offline, sync status dan event ID.

Audit minimal: login/logout/reset credential; akun/role/permission; menu/harga/resep; pesanan/checklist/cancel; pembayaran/refund; booking/DP/ekstensi; stok/penerimaan/adjustment; waste/approval; pembelian/approval; kas/closing; absensi/lembur/bonus/payroll/kasbon; aset/perbaikan.

Data transaksi keuangan tidak boleh dihapus permanen melalui UI biasa. Gunakan reversal/void dengan alasan dan audit.

# 13. Workflow ringkas

**Setup akun:** Deploy VPS → migrasi DB → Initial Owner Setup → Owner login → buat profil karyawan → buat akun → aktivasi karyawan → Owner atur role/otorisasi.

**POS online:** pilih lantai/meja → buka sesi → tambah makanan/minuman → kirim order → stok berkurang sesuai BOM → dapur/bar checklist → tambah order bila perlu → tampilkan tagihan → pembayaran → tutup transaksi → riwayat.

**POS offline:** internet putus → PWA offline → gunakan cache lokal → buat transaksi UUID → simpan IndexedDB/outbox → pembayaran tunai → Pending Sync → internet pulih → upload → idempotency check → Synced atau Conflict.

**Booking:** permintaan → Draft → catat DP → verifikasi uang → Confirmed/slot terkunci → persiapan → pelanggan datang → tautkan sesi POS → order → terapkan DP → pembayaran akhir → Completed.

**Waste:** karyawan lapor → Pending Approval → Owner/akun terverifikasi review → approve/reject → jika approve stok berkurang dan klasifikasi tercatat.

**Pembelian:** alert/manual shopping list → request → Owner approval → beli → catat nota dan barang diterima → stok bertambah → keuangan terhubung.

**Payroll:** absensi + jadwal + lembur + bonus + potongan + kasbon → Draft → Owner review → Approve → slip → bayar penuh → Paid.

# 14. Daftar TBD — jangan diasumsikan

1. Nama cafe, logo, warna, font.
2. Jumlah/lokasi meja dan layout final.
3. Tarif ekstensi karaoke.
4. Ambang DP hangus/refund dan aturan rinci.
5. PBJT/PB1 dan penerapannya.
6. Menu, harga, BOM, dan satuan setiap bahan.
7. Metode valuasi stok (Moving Average atau lainnya).
8. Opsi input harga pembelian A atau B.
9. Metode stock opname dan approver.
10. Rentang keterlambatan dan nominal potongan.
11. Aturan lembur.
12. Jadwal kerja dan tanggal gajian.
13. Akses Akun Saya dari perangkat pribadi atau perangkat yang diizinkan.
14. Validasi lokasi absensi dan toleransi GPS.
15. Kebijakan reopen/koreksi transaksi paid.
16. Printer struk dan integrasi.
17. Penyedia QRIS dan metode verifikasi.
18. Backup, retensi, target pemulihan.
19. Batas approval Supervisor/akun terverifikasi.
20. Apakah takeaway/ojol akan diaktifkan.

# 15. Tahapan implementasi

**Fase 0 — Fondasi:** stack, repo, environment, database/migration, auth, VPS staging, domain/HTTPS, Initial Owner Setup, RBAC, audit, backup/restore, PWA shell.

**Fase 1 — POS online:** menu, meja/sesi, POS terpadu, FIFO, checklist, tambahan order, cancel/reason, tunai/QRIS online terverifikasi/split payment, riwayat, print manual, dashboard dasar.

**Fase 2 — Offline POS:** Service Worker, IndexedDB, outbox, UUID, idempotent sync, pending/synced/conflict/failed, test offline/restart/refresh/retry/koneksi putus.

**Fase 3 — Inventaris/pembelian:** item, approval setup item, satuan/konversi, penerimaan, BOM, waste/internal use, minimum stock, shopping list, purchase request, penerimaan pembelian, stock opname setelah aturan disepakati.

**Fase 4 — Kas/keuangan:** estimasi laci, kas kecil, closing, reimbursement, DP/pembelian/HPP/kasbon/gaji/penarikan Owner, laporan setelah costing disepakati.

**Fase 5 — Booking/karaoke/aset:** kalender, DP/verifikasi, meja vs full floor, buffer, timer/ekstensi, aset, kerusakan/perbaikan.

**Fase 6 — HR/payroll:** profil, akun, jadwal/absensi, telat/potongan, lembur/bonus, kasbon, payroll, pembayaran, slip PDF, Akun Saya.

**Fase 7 — Go-live:** security test, backup/restore, performa tablet, offline scenario, audit/rekonsiliasi, pelatihan, checklist go-live.

# 16. Acceptance test wajib

**Akun:** Owner pertama hanya sekali; akun karyawan tidak melihat data orang lain; akun biasa tidak dapat approval khusus; password tidak plaintext; Owner dapat revoke sesi.

**POS:** order tambahan tidak membuat bill baru; pindah meja mempertahankan sesi; cancel tidak masuk total; cancel tetap terlihat dan beralasan; checklist toggle diaudit; split payment harus terpenuhi; kembalian benar; riwayat read-only tanpa izin.

**Offline:** POS tetap dapat dibuka; transaksi bertahan setelah refresh/restart; retry tidak menggandakan; outbox tidak hilang saat sync parsial; konflik tidak overwrite; QRIS tidak otomatis paid; perangkat lain tidak diklaim ikut offline.

**Inventaris/keuangan:** stok berkurang saat order dikirim sesuai BOM; cancel tidak auto-restore; waste pending belum mengurangi stok; approval menghasilkan satu mutasi; pembelian tidak double-count; DP bukan penjualan langsung; kasbon bukan beban; penarikan Owner bukan biaya.

**Booking/payroll:** slot belum terkunci sebelum confirmed; full-floor mencegah konflik booking meja lantai 2; buffer 30 menit diperiksa; DP adalah pembayaran terdahulu; slip hanya untuk pemilik data/otorisasi; gaji dibayar penuh.

# 17. Arahan UI/UX

Bahasa Indonesia sederhana; tablet-first untuk POS; tombol besar dan mudah disentuh; status koneksi dan transaksi terlihat; makanan/minuman jelas terpisah; form panjang dibagi; aksi berisiko dikonfirmasi; histori/alasan mudah dilihat; dashboard Owner kaya informasi, layar operasional ringkas; jangan tampilkan gaji/kasbon di layar bersama; responsif untuk tablet landscape dan ponsel.

# 18. Prompt awal untuk Claude Code

Saya ingin Anda membangun Cafe POS + Mini-ERP berdasarkan dokumen ini. Mulailah dengan membaca seluruh dokumen. Jangan langsung coding.

Pertama:
1. Rangkum pemahaman sistem dan bedakan CONFIRMED vs TBD.
2. Usulkan stack dengan alasan terkait biaya VPS, keamanan, PWA tablet, offline POS, maintenance, dan ekspansi.
3. Buat diagram arsitektur, Initial Owner Setup/akun, POS online, POS offline-sync, booking, inventaris/pembelian, payroll.
4. Buat ERD dan rancangan database.
5. Buat matriks role-permission dan privasi.
6. Daftar risiko teknis, terutama offline sync dan transaksi keuangan.
7. Buat fase implementasi, deliverable, dan acceptance test.
8. Tanyakan hanya keputusan TBD yang menghalangi fase pertama.
9. Setelah analisis, berhenti dan tunggu persetujuan saya sebelum implementasi.

Saya pemilik cafe dan bukan programmer profesional. Jelaskan keputusan teknis secara praktis. Jangan mengubah keputusan CONFIRMED tanpa persetujuan saya.
