# 08 — Keputusan yang Dibutuhkan dari Owner

> **Status 13 Des 2026:** Owner sudah menjawab K1–K12. Ringkasan jawaban ada di [01-ringkasan-sistem](01-ringkasan-sistem.md) §Jawaban Owner (G1–G12).
>
> **Jawaban tambahan (sebelum Fase 5, lihat G17–G21 di dokumen 01):**
> - K2 VPS & domain: **belum**, Owner masih mencari penyedia dan belum membeli domain. Tetap dibutuhkan sebelum aplikasi bisa dipakai dari internet.
> - Tempat backup: Owner bertanya apakah bisa GitHub atau harus langganan Google Cloud. Jawaban: GitHub tidak cocok; **tidak perlu** langganan Google Cloud. Aplikasi sekarang mendukung **Google Drive** (gratis 15 GB) selain object storage S3. Pilihan akhir saat VPS dibeli ([runbook](../runbook.md) §7.1).
> - K6 printer: merek **EPPOS**. Model, lebar kertas (58/80 mm), dan cara sambung (Bluetooth/USB) masih perlu dicek.
> - K9 diskon: **persen atau nominal yang diketik manual**. Sudah tersedia sejak Fase 1, bisa per item atau per tagihan.
> - K13 brand: nama **The Five** (Coffee & Resto), logo TF emas di atas cokelat. Sudah dipasang sebagai ikon aplikasi, tanda di bilah atas, dan logo halaman masuk. Font usulan tetap Plus Jakarta Sans.

> **Jawaban sebelum Fase 6 (lihat G22–G26 di dokumen 01):** rentang telat & potongan, lembur, jadwal kerja, dan tanggal gajian **diisi manual oleh Owner**; Akun Saya **boleh** dari HP pribadi; cara cek lokasi absensi diserahkan ke tim teknis (tablet cafe atau GPS dalam radius).

Sesuai blueprint §18 no. 8, hanya keputusan yang **menghalangi Fase 0 dan Fase 1** yang ditanyakan sekarang. TBD lain menunggu fasenya.

## Untuk memulai Fase 0 (fondasi)

### K1. Persetujuan stack teknologi
Usulan lengkap di [02-usulan-stack](02-usulan-stack.md): TypeScript, React PWA, Node.js/Fastify, PostgreSQL, Docker Compose, Caddy.
- **Pertanyaan:** Setuju?

### K2. VPS dan domain (TBD T3)
- **Pertanyaan:** Apakah Anda sudah punya VPS dan domain? Jika belum, apakah Anda ingin saya buatkan perbandingan beberapa penyedia (spesifikasi minimum 2 vCPU / 4 GB RAM)?
- Catatan: saya tidak bisa membeli atau masuk ke akun penyedia atas nama Anda. Saya akan menyiapkan semua file dan panduan langkah demi langkah.

### K3. Backup (TBD 18)
Usulan awal untuk disetujui atau diubah:

| Hal | Usulan |
|---|---|
| Frekuensi | Setiap hari pukul 03:00 waktu cafe + otomatis sebelum setiap update |
| Retensi | 14 harian, 8 mingguan, 12 bulanan |
| Lokasi | Object storage di luar VPS (penyedia dipilih Owner), terenkripsi |
| Uji restore | Sebulan sekali, hasilnya dicatat |
| Target | Data hilang maksimum 24 jam untuk data di VPS (data tablet terlindungi outbox) |

- **Pertanyaan:** Setuju dengan usulan ini? Apakah 24 jam kehilangan data maksimum bisa diterima, atau perlu lebih ketat (lebih mahal)?

## Untuk Fase 1 (POS online)

### K4. Pajak PBJT/PB1 (TBD 5)
- **Pertanyaan:**
  1. Apakah cafe memungut PBJT/PB1 dari pelanggan?
  2. Jika ya, berapa persen (sesuai Perda daerah cafe)?
  3. Harga di menu **sudah termasuk** pajak, atau pajak **ditambahkan** di struk?
  4. Pajak dihitung setelah diskon?
  5. Pembulatan: ke rupiah terdekat, atau ke Rp100?

### K5. QRIS (TBD 17)
| Opsi | Cara kerja | Plus | Minus |
|---|---|---|---|
| **A. QRIS statis + verifikasi manual** | Pelanggan scan QR cetak dari bank. Kasir mengecek notifikasi di aplikasi merchant, lalu menekan "Terverifikasi" dan mengisi nomor referensi. | Tanpa biaya integrasi, bisa langsung dipakai. | Bergantung ketelitian kasir; verifikasi tercatat siapa yang menekan. |
| **B. QRIS dinamis lewat payment gateway** | Aplikasi membuat QR berisi nominal tepat; gateway mengirim konfirmasi otomatis ke server. | Verifikasi otomatis, nominal tidak bisa salah. | Ada biaya per transaksi dan proses pendaftaran merchant; hanya jalan saat online. |
- **Pertanyaan:** Saat ini QRIS cafe dari bank/penyedia apa? Opsi A atau B? (Rekomendasi: mulai dengan **A** agar Fase 1 tidak tertahan, siapkan struktur untuk B.)

### K6. Tablet dan printer (TBD T1, TBD 16)
- **Pertanyaan:**
  1. Tablet POS: Android atau iPad? Merek/model jika sudah ada. (Rekomendasi: **Android dengan Chrome**, alasan di [06-risiko-teknis](06-risiko-teknis.md) R3.)
  2. Printer struk: sudah punya? Jenisnya (Bluetooth / USB / LAN), lebar kertas 58 mm atau 80 mm, merek/model?

### K7. Meja dan lantai (TBD 2)
- **Pertanyaan:** Berapa meja di Lantai 1 dan Lantai 2, dan bagaimana penomorannya (mis. 01–08 di Lantai 1, 21–28 di Lantai 2)? Layout final bisa diubah sendiri lewat Pengaturan.

### K8. Menu dan harga (TBD 6)
- **Pertanyaan:** Bisakah Anda mengirim daftar menu (nama, kategori makanan/minuman, harga), misalnya dalam Excel atau foto daftar menu? Saya akan membuat fitur impor. BOM/resep belum diperlukan sampai Fase 3.

### K9. Diskon/promo (TBD T2)
- **Pertanyaan:** Apakah diskon/promo dibutuhkan saat POS pertama dipakai? Jika ya: bentuknya (persen / nominal / per item / per tagihan) dan siapa yang boleh memberi (kasir bebas, kasir dengan alasan, atau hanya Owner/akun terverifikasi)?

### K10. Takeaway/ojol (TBD 20)
- **Pertanyaan:** Apakah takeaway dibutuhkan di Fase 1? Struktur data sudah mendukung sesi tanpa meja, jadi ini hanya soal tampilan dan prioritas. Ojol bisa menunggu.

### K11. Zona waktu dan pembulatan tunai (TBD T4, T5)
- **Pertanyaan:** Cafe berada di zona WIB, WITA, atau WIT? Apakah pembayaran tunai dibulatkan (mis. ke Rp500 terdekat), atau persis sesuai total?

### K12. Kebijakan sementara untuk transaksi lunas (TBD 15)
- **Usulan sementara Fase 1:** transaksi yang sudah lunas **tidak bisa diubah sama sekali** oleh siapa pun lewat aplikasi; koreksi dicatat di luar sistem sampai kebijakan reopen diputuskan.
- **Pertanyaan:** Setuju sebagai aturan sementara?

### K13. Identitas brand (TBD 1)
- **Tidak menghalangi**, tapi dibutuhkan sebelum go-live: nama cafe (untuk header aplikasi dan struk), file logo, dan persetujuan font usulan (Plus Jakarta Sans). Pratinjau tampilan ada di [design-system/preview.html](../../design-system/preview.html).


---

## Untuk Fase 3 (stok & pembelian) — sudah dijawab Owner

| No | Pertanyaan | Jawaban Owner |
|---|---|---|
| K14 | Siapa yang mengisi nominal nota pembelian (TBD 8)? | **Opsi B:** karyawan mengisi barang, jumlah, foto nota; nominal diisi/dicek Owner atau orang yang diberi izin (G14) |
| K15 | Cara menghitung modal bahan (TBD 7)? | **Rata-rata bergerak** (G13) |
| K16 | Stock opname: penghitung boleh melihat stok sistem (TBD 9)? | **Boleh** (G15) |
| K17 | Siapa yang menyetujui waste, penyesuaian, opname, pembelian (TBD 19)? | **Owner saja dulu**, wewenang bisa diberikan per orang tanpa batas nominal (G16) |

## Keputusan sementara di Fase 1 (PROPOSED) — mohon dicek Owner

Hal-hal di bawah **belum ditentukan blueprint/Owner**, jadi saya pakai usulan yang aman dan **mudah diubah**. Tidak ada tarif, harga, gaji, atau batas approval yang dikarang.

| No | Hal | Usulan yang dipakai sekarang | Bisa diubah di |
|---|---|---|---|
| P1 | Pajak dihitung dari harga sebelum/sesudah diskon (TBD 5) | **Setelah diskon**. Pajak tetap nonaktif (G3) | Pengaturan → Pajak |
| P2 | Batas diskon kasir (K9) | **Tidak dibatasi** selain tidak boleh melebihi harga; **alasan wajib** dan tercatat | Menunggu keputusan Owner |
| P3 | Status "perlu dibersihkan" | Ditandai **manual** oleh kasir; hilang otomatis saat meja dipakai lagi | — |
| P4 | PIN ganti pengguna | **6 angka**, tidak boleh angka sama/berurutan; salah 5× → kunci 5 menit, lalu 10, 20, … maks. 60 menit; **Owner tidak memakai PIN**; reset password menghapus PIN | — |
| P5 | Antrean dapur/bar | Pesanan yang sudah dibayar **tetap tampil** sampai dicentang selesai; item selesai tetap di tempatnya (bisa disembunyikan) | — |
| P6 | Penanda "BARU" di antrean | Selama **3 menit** setelah dikirim, **tanpa suara** | — |
| P7 | Nomor tagihan | `YYMMDD-NNN` per hari (mis. `261213-001`), menurut zona waktu cafe. Dari Tablet POS offline: `YYMMDD-<huruf tablet><NNN>` (lihat P11) | — |
| P8 | Printer (K6/TBD 16) | Cetak lewat **dialog cetak tablet** (layanan cetak Android) dengan lebar 58/80 mm sesuai Pengaturan. Diatur ulang setelah model printer diketahui | Pengaturan → Printer |
| P9 | Takeaway | Nama pelanggan **opsional** | — |

---

## Keputusan sementara di Fase 2 (PROPOSED) — mohon dicek Owner

Blueprint menetapkan: offline hanya dijamin di **satu** tablet yang sudah login dan sinkron, QRIS tidak otomatis lunas, konflik tidak menimpa, dan tidak ada pembuatan akun saat offline. Detail di bawah ini **belum ditentukan**, jadi saya pakai usulan yang aman. Tidak ada nominal/harga/tarif yang dikarang.

| No | Hal | Usulan yang dipakai sekarang | Bisa diubah di |
|---|---|---|---|
| P10 | Tablet mana yang bisa offline | **Satu per cafe.** Tablet pertama yang didaftarkan otomatis; Owner bisa memindahkan. Tablet lama tetap boleh mengirim sisa antrean, tapi tidak bisa bekerja offline lagi | Tablet POS → **Jadikan Tablet POS offline** |
| P11 | Nomor tagihan dari tablet | `YYMMDD-<huruf><NNN>`, huruf per tablet sesuai urutan daftar (A, B, …), supaya nomor dari tablet offline tidak bentrok dengan nomor dari server. Tablet POS offline selalu memakai nomor berhuruf (online maupun offline) | — |
| P12 | Siapa yang bisa masuk saat offline | Hanya karyawan yang **pernah masuk dengan PIN di tablet itu** saat online, akunnya aktif, dan PIN-nya masih ada. Salah PIN 5× → terkunci **5 menit** di tablet itu (tanpa server, tidak bertingkat seperti P4) | — |
| P13 | Owner saat offline | Owner **tidak memakai PIN** (P4), jadi Owner hanya bisa bekerja offline bila sudah masuk sebelum internet mati dan tab tidak ditutup | — |
| P14 | Yang bisa dilakukan saat offline | Hanya layar **Kasir**: buka meja/takeaway, pesan, centang antrean, batal item, diskon, bayar **tunai**, cetak, pindah meja. Menu/harga/meja/akun/pengaturan/riwayat/laporan menunggu online | — |
| P15 | QRIS saat offline | **Tidak bisa dicatat maupun dicek** (tombol nonaktif). Bila tetap terkirim dari tablet offline → konflik `QRIS_OFFLINE` untuk Owner | — |
| P16 | Siapa yang menyelesaikan konflik | **Owner**, atau orang yang diberi wewenang "Selesaikan konflik sinkronisasi tablet". Pilihan: kirim ulang, terapkan paksa (hanya untuk total berbeda, harga tidak dikenal, nomor tagihan terpakai, akun nonaktif), atau buang dengan **alasan wajib**. Aksi berikutnya di tagihan/meja yang sama ditahan sampai diputuskan | Hak Akses → wewenang approval |
| P17 | Harga berubah selama offline | Tagihan memakai **harga yang dilihat kasir di tablet** bila harga itu pernah berlaku (diberi catatan untuk Owner). Harga yang tidak pernah ada di riwayat harga → konflik `PRICE_INVALID` | — |
| P18 | Jam tablet salah | Waktu transaksi = jam tablet + koreksi selisih jam server; tidak boleh di masa depan dan paling lama 7 hari ke belakang. Selisih > 5 menit diberi catatan | — |
| P19 | Keluar saat offline | Pengguna langsung keluar di tablet; sesi di server ditutup otomatis begitu internet kembali | — |
| P20 | Seberapa sering sinkron | Tiap aksi langsung dikirim; antrean dicoba lagi tiap 5 detik; data menu/meja/tagihan diperbarui tiap 5 detik saat layar Kasir terbuka (30 detik bila tidak) | — |

**Batasan yang perlu Owner ketahui (bukan keputusan, tapi risiko sisa):**
- Bila Tablet POS offline **hilang atau di-reset sebelum antreannya terkirim**, transaksi itu tidak bisa dipulihkan. Uang tunai di laci tetap jadi pegangan.
- Kunci masuk offline disimpan di tablet terkunci PIN. Batas salah 5× hanya berlaku di aplikasi; orang yang menyalin isi penyimpanan tablet bisa mencoba semua kombinasi PIN di komputer lain. Penanganan: **cabut tablet** di menu Tablet POS (semua kirimannya ditolak), aktifkan kunci layar Android. Data gaji tidak pernah disimpan di tablet.

---

## Keputusan sementara di Fase 3 (PROPOSED) — mohon dicek Owner

Yang **sudah pasti** (blueprint + jawaban Owner G13–G16): modal rata-rata bergerak; karyawan mengisi barang + foto nota, nominal diisi Owner/orang berizin; penghitung opname boleh melihat stok sistem; penyetuju hanya Owner dulu; stok berkurang saat pesanan dikirim ke dapur/bar dan pesanan **tidak diblokir** walau stok kurang (§7.3); batal item tidak mengembalikan stok otomatis. Detail di bawah **belum ditentukan**, jadi saya pakai usulan yang aman. Tidak ada harga, nominal, atau batas approval yang dikarang.

| No | Hal | Usulan yang dipakai sekarang | Bisa diubah di |
|---|---|---|---|
| P21 | Klasifikasi waste kategori "Lainnya" | Dianggap **kerugian** dulu (catatan wajib). Saat menyetujui, Owner bisa mengubahnya jadi **pemakaian internal** | Saat menyetujui waste |
| P22 | Pilihan "dibayar dari" saat mengisi nominal nota | Kas laci kasir, Kas kecil, Uang Owner, Transfer/rekening cafe, Uang karyawan (diganti nanti), Lainnya. **Hanya dicatat**. Belum memotong kas/membuat jurnal (itu Fase 4) | Menunggu Fase 4 |
| P23 | Menandai bahan "habis sementara" | Siapa pun yang boleh lapor waste bisa menandai. Yang boleh **menghapus tanda** hanya Owner atau yang punya wewenang setujui waste / penyesuaian stok | Hak Akses |
| P24 | Daftar belanja otomatis | Bahan yang turun **di bawah stok minimum** otomatis masuk daftar belanja **tanpa jumlah** (jumlah diisi saat diajukan). Hilang sendiri bila stok naik lagi di atas minimum lewat barang datang | — |
| P25 | Pengajuan pembelian selesai | Status jadi **"Sudah datang"** begitu ada nota barang datang pertama yang ditautkan, walau jumlahnya belum lengkap | — |
| P26 | Stock opname | Hanya **satu opname berjalan** per cafe. Opname yang **ditolak tidak bisa dibuka lagi**; buat opname baru | — |
| P27 | Rincian modal rata-rata (G13) | Barang datang tanpa nominal → nilai **sementara** = jumlah × modal rata-rata saat itu. Saat nominal diisi, selisihnya dibagi: bagian barang yang masih ada → nilai persediaan; bagian yang sudah terpakai → **koreksi HPP**. Modal rata-rata tidak pernah di bawah 0 | — |
| P28 | Koreksi nominal nota yang sudah diisi | Boleh, **alasan wajib**, tercatat di riwayat dan audit | — |
| P29 | Satuan di resep | Resep **tidak boleh** memakai satuan yang beratnya tidak tetap (mis. "ekor" ayam). Pakai satuan dasar (gram) | — |
| P30 | Satuan dasar barang | **Terkunci** setelah barang punya riwayat stok atau dipakai di resep (supaya angka lama tetap benar) | — |
| P31 | Foto nota & foto waste | Disimpan di database (ikut backup). Dikecilkan otomatis di perangkat (sisi terpanjang ±1600 px, maks 2 MB) | — |
| P32 | Izin bawaan peran Supervisor | Izin "isi nominal nota" **tidak** diberikan bawaan (sesuai G14: hanya Owner/orang yang Owner beri). Owner bisa memberikannya per orang | Hak Akses |
| P33 | Peringatan stok menipis di kasir | Muncul 4 detik setelah pesanan terkirim (online). **Tablet offline tidak menampilkannya**; peringatan muncul di Stok/Beranda setelah sinkron | — |

---

## Keputusan sementara di Fase 4 (PROPOSED) — mohon dicek Owner

Yang **sudah pasti** dari blueprint (§9): rumus kas ekspektasi §9.1; selisih closing wajib alasan dan di-review Owner; kas kecil mencatat siapa yang mengambil; reimbursement bisa diubah nominalnya dengan alasan dan nominal awal tetap tersimpan; DP bukan penjualan, kasbon bukan biaya, penarikan Owner bukan biaya, pembelian persediaan tidak dicatat dua kali; data keuangan tidak bisa dihapus lewat aplikasi. Detail di bawah **belum ditentukan**, jadi saya pakai usulan yang aman. **Tidak ada nominal, batas approval, atau tarif yang dikarang.**

| No | Hal | Usulan yang dipakai sekarang | Bisa diubah di |
|---|---|---|---|
| P34 | Satuan buku kas laci | Per **periode closing** (dari closing ke closing), bukan per tanggal. Closing boleh lewat tengah malam atau lebih dari sekali sehari | — |
| P35 | Mulai buku kas | **Owner saja, sekali**. Saldo awal = hitungan fisik laci. Perbedaan dengan catatan penjualan sebelumnya dicatat sebagai penyesuaian modal Owner | — |
| P36 | Daftar akun (bagan akun) | 27 akun sederhana (kas laci, uang belanja, brankas, bank, QRIS, persediaan, utang ke karyawan, modal/prive Owner, penjualan makanan/minuman, HPP, waste, biaya operasional, selisih kas, dll.). **Sebaiknya dicek akuntan** | Kode (perlu migrasi) |
| P37 | Kategori biaya operasional | Air galon & es, Gas & bahan bakar, Kebersihan, Perlengkapan & alat kecil, Transport & ongkos kirim, Perbaikan & perawatan, Listrik/air/internet, Lainnya | Kode |
| P38 | Asal kas kecil | Uang belanja diambil **dari laci kasir** (tidak ada dana kas kecil terpisah). Sisa uang dikembalikan ke laci saat diselesaikan | — |
| P39 | Belanja bahan pakai kas kecil | Nilai bahan diambil dari **nota barang datang** (dibayar dari: Kas kecil / Kas laci), **bukan** dari kas kecil, supaya tidak tercatat dua kali. Uang laci untuk belanja **wajib** lewat "Ambil uang belanja"; bila tidak, laporan menampilkan peringatan | — |
| P40 | Uang keluar/masuk laci lainnya | **Penarikan Owner** hanya oleh Owner. **Tambah/pindah uang** (brankas, bank, uang pribadi Owner) oleh pemegang izin closing. Uang laci untuk pribadi Owner wajib dicatat sebagai Penarikan Owner | Hak Akses |
| P41 | Review selisih closing | Selisih masuk **akun penampung** sampai di-review. Yang me-review: Owner atau yang diberi wewenang, **bukan** orang yang melakukan closing. Kasir melihat angka "uang seharusnya" saat menghitung (bukan hitung buta) | Hak Akses |
| P42 | Angka berubah saat closing | Bila ada transaksi baru sebelum closing disimpan, kasir diminta cek ulang. Pembayaran tunai dari tablet offline yang masuk **setelah** closing tidak mengubah closing; closing itu ditandai **perlu dicek lagi** | — |
| P43 | Penjualan sebelum buku kas dimulai | Tidak masuk periode kas mana pun; ikut disamakan saat Owner memulai buku kas | — |
| P44 | Persetujuan & pembayaran penggantian | Pengaju **tidak boleh** menyetujui miliknya sendiri (kecuali Owner). Dibayar **penuh sebesar nominal disetujui** (tidak ada bayar sebagian). Cara bayar: kas laci, transfer rekening cafe, atau uang pribadi Owner | — |
| P45 | Penggantian untuk belanja bahan | Ditautkan ke nota barang datang "dibayar dari: uang karyawan". Nominal **mengikuti nota** dan tidak dicatat sebagai biaya lagi. Yang bisa mengajukan: pencatat nota (atau Owner), nota 60 hari terakhir | — |
| P46 | Kapan biaya penggantian diakui | Saat **disetujui** (menjadi utang ke karyawan), bukan saat dibayar | — |
| P47 | Nota "dibayar dari: Uang Owner / Lainnya" | Dicatat sebagai **setoran modal Owner** | — |
| P48 | Refund tunai | Tagihan yang sudah lunas tetap tidak bisa di-refund (K12). Sejak Fase 5, bagian refund di rumus §9.1 hanya berisi **pengembalian DP booking tunai** dari laci (P58) | Menunggu keputusan K12 |
| P49 | Laporan keuangan | Laba rugi per rentang tanggal (bawaan: awal bulan s.d. hari ini). Penjualan makanan/minuman dipisah menurut stasiun dapur/bar. Saldo akun per tanggal akhir. Jurnal bisa diunduh CSV untuk akuntan | — |
| P50 | Izin bawaan | Laporan keuangan: **Owner saja**. Lihat kas & closing: Supervisor dan Kasir/Ops. Catat kas kecil: Supervisor, Kasir/Ops, Stok/Gudang. Ajukan penggantian: semua. Wewenang review closing & setujui penggantian: Owner saja dulu | Hak Akses |

Sudah disiapkan tetapi **belum dipakai** sampai fasenya: aturan jurnal kasbon dan gaji (Fase 6). Aturan jurnal DP booking dipakai sejak Fase 5. Aturannya sudah diuji otomatis (`packages/shared/test/finance.test.ts`).

---

## Keputusan sementara di Fase 5 (PROPOSED) — mohon dicek Owner

Yang **sudah pasti** dari blueprint (§5, §6, §16) dan dipakai apa adanya: booking meja mengunci satu meja; acara/karaoke mengunci satu lantai penuh; buffer persiapan **30 menit**; acara/karaoke minimal **H-1**; DP standar **50%** dari estimasi tagihan; Confirmed hanya setelah DP diverifikasi dan slot belum dikunci sebelum Confirmed; screenshot bukti hanya pendukung; DP = uang muka pelanggan (bukan penjualan) dan dipakai sebagai pembayaran terdahulu, bukan diskon; karaoke gratis **1 jam** dengan minimum order **Rp200.000** per kelompok sebelum pajak; peringatan **10 menit** sebelum habis; tidak ada pemutusan otomatis; ekstensi dicatat (durasi + tarif) sebelum dimulai; aset awal (TV lantai 2, speaker JBL portable, 4 mikrofon); semua karyawan bisa melapor kerusakan disertai foto. Angka-angka itu tersimpan di **Pengaturan → Aturan booking & karaoke** dan bisa diubah Owner.

Yang **belum ditentukan** saya isi dengan usulan aman di bawah. **Tarif ekstensi karaoke (TBD 3) tidak saya isi**: kolomnya kosong sampai Owner mengisinya, dan selama kosong staf tidak bisa mencatat ekstensi. **Ambang DP hangus/dikembalikan (TBD 4) juga tidak saya isi**: Owner memutuskan per kasus.

| No | Hal | Usulan yang dipakai sekarang | Bisa diubah di |
|---|---|---|---|
| P51 | Kapan slot dikunci | Hanya saat **Confirmed**. Saat DP diverifikasi, booking Draft otomatis menjadi Confirmed bila slot masih bebas. Bila slot sudah diambil booking lain, DP tetap terverifikasi tetapi booking **tetap Draft** dengan peringatan; staf memindah jadwal lalu menekan "Confirm sekarang" | — |
| P52 | Apa yang dikunci | Booking meja → meja itu. Satu lantai penuh (acara/karaoke) → lantai itu **dan setiap meja aktif** di lantai itu, jadi booking meja di lantai itu ditolak. Aset portable yang ikut dipesan (mis. speaker JBL) ikut dikunci. Jendela kunci = jam mulai − 30 menit s.d. jam selesai | Pengaturan (buffer) |
| P53 | Booking acara/karaoke kurang dari H-1 | Ditolak, kecuali **Owner** mencentang pengecualian saat membuat booking | Pengaturan (H-n) |
| P54 | DP tunai | Uang dianggap sudah masuk laci **saat dicatat**, jadi langsung tampil di buku kas laci sebagai "DP booking tunai" (bukan penjualan). Bila salah catat, pencatat (atau Owner) menekan "Salah catat" dengan alasan, dan uang laci seharusnya ikut turun | — |
| P55 | DP transfer / QRIS | Masuk pembukuan **saat diverifikasi** (Owner mengecek mutasi rekening / aplikasi merchant). "Transfer ke Owner" dicatat masuk **rekening bank cafe** (akun 1104). Bila uangnya masuk rekening pribadi Owner, perlu dibedakan | — (perlu konfirmasi) |
| P56 | Siapa memverifikasi DP | Owner dan pemegang **wewenang verifikasi DP** (bawaan: Owner saja). Izin "verifikasi DP tunai yang diterima sendiri" tersedia untuk kasir, tetapi **bawaan tidak diberikan** ke siapa pun | Hak Akses |
| P57 | DP dipakai membayar | Di layar Kasir, tombol **"Pakai DP booking"** mencatat DP sebagai cara bayar "DP booking" (bukan diskon), maksimal sebesar sisa tagihan. Hanya DP terverifikasi. Butuh koneksi ke server; Tablet POS yang sedang offline belum bisa memakai DP | — |
| P58 | Sisa DP | Sisa DP setelah tagihan lunas, booking dibatalkan, atau slot dilepas karena terlambat **diputuskan Owner**: dikembalikan (tunai dari laci atau transfer) atau hangus (masuk "Pendapatan pembatalan booking", terpisah dari penjualan). Booking muncul di "Perlu tindakan" sampai diputuskan | Menunggu TBD 4 |
| P59 | Pembatalan | Staf hanya bisa membatalkan booking **Draft tanpa DP**. Booking yang sudah ada DP hanya dibatalkan Owner, dan Owner wajib memutuskan **seluruh** sisa DP saat itu. Alasan selalu wajib | — |
| P60 | Pelanggan terlambat | Pemegang izin booking: **tetap ditunggu** atau **lepas slot** (alasan wajib). Bila dilepas, meja bisa dipakai tamu lain dan DP menunggu keputusan Owner | Hak Akses |
| P61 | Meja yang sedang dipesan di layar Kasir | Meja dalam jendela kunci tampil **"Dipesan"** dan tidak bisa dibuka untuk tamu lain; yang bisa: tombol "Pelanggan datang" di halaman Booking. Penjagaan ini berlaku untuk layar yang **online**; pesanan dari Tablet POS offline tetap diterima saat sinkron (lihat R40) | — |
| P62 | Minimum order karaoke | Dicek **saat aktivasi** dari nilai menu setelah diskon, sebelum pajak, tanpa biaya karaoke. Di bawah minimum hanya bisa dimulai oleh Owner atau pemegang wewenang (bawaan: Owner saja) dengan alasan | Hak Akses |
| P63 | Biaya ekstensi karaoke | Tarif dari Pengaturan; hanya Owner yang bisa memakai tarif lain. Masuk tagihan sebagai baris "biaya" terpisah, **tidak kena pajak dan tidak ikut diskon**, dan dicatat sebagai "Pendapatan karaoke". Ekstensi tidak boleh bentrok dengan booking Confirmed berikutnya, tetapi **tidak memperpanjang kunci booking** itu sendiri | Pengaturan (tarif) |
| P64 | Ekstensi salah catat | Bisa dibatalkan (alasan wajib) oleh pencatatnya selama belum mulai berjalan; yang sudah berjalan atau dicatat orang lain hanya oleh Owner. Hanya selama tagihan masih terbuka | — |
| P65 | Karaoke berjalan | **Satu karaoke** berjalan dalam satu waktu (cafe punya satu TV karaoke di lantai 2). Bisa dimulai pada tagihan mana pun yang terbuka, **dengan atau tanpa booking** (walk-in). Selesai ditekan manual | — |
| P66 | Status aset | Dihitung otomatis dari laporan kerusakan yang belum selesai dan pemakaian yang sedang berjalan. Laporan baru berstatus "Dilaporkan" dan aset **masih bisa dipakai** sampai Owner menandai "Tidak bisa dipakai". Speaker/mikrofon portable hanya bisa dipakai di satu tempat dalam satu waktu | — |
| P67 | Bukti kerusakan | **Satu foto** per laporan, dianjurkan tetapi tidak wajib (supaya laporan tetap bisa dibuat saat kamera bermasalah). Video belum didukung karena ukurannya besar untuk VPS kecil | — |
| P68 | Perbaikan & biaya | Hanya Owner yang mencatat tindakan, suku cadang, biaya, dan status perbaikan. Biaya perbaikan saat ini **hanya catatan riwayat**, belum masuk laporan keuangan; bila dibayar dari laci, catat lewat kas kecil (Fase 4) | — |
| P69 | Kejadian saat booking (insiden) | Staf mencatat masalah, solusi, dan kompensasi. Bila ditandai perlu persetujuan, Owner menyetujui. Kompensasi **tidak otomatis** memotong tagihan; bila berupa potongan harga, kasir memberi diskon di tagihan seperti biasa | — |
| P70 | Izin bawaan | Booking (buat, ubah, catat DP, pindah jadwal, persiapan, pelanggan datang) dan karaoke (mulai, ekstensi, selesai): **Supervisor dan Kasir/Ops**. Lapor kerusakan: **semua** akun. Wewenang verifikasi DP dan izin karaoke di bawah minimum: Owner saja dulu. Daftar aset & perbaikan, keputusan sisa DP, pengaturan: **Owner** | Hak Akses |

---

## Keputusan sementara di Fase 6 (PROPOSED) — mohon dicek Owner

Yang **sudah pasti** dari blueprint (§2.5, §10, §12, §16) dan jawaban Owner (G22–G26) dipakai apa adanya: gaji pokok per karyawan; absensi hanya di lokasi cafe; lupa absen pulang → "Belum absen pulang" lalu diisi Owner/penanggung jawab; telat dihitung dari durasi dan rentang yang diatur Owner (bukan potongan flat); izin/sakit/cuti/alpa, dan hari libur terjadwal **bukan** alpa; tiap ketidakhadiran dibayar atau dipotong; lembur hanya dicatat Owner; bonus fleksibel per bulan dengan alasan; payroll Draft → Disetujui → Dibayar, **dibayar penuh** per karyawan; kasbon boleh walau yang lama belum lunas dan hanya berkurang lewat potongan gaji; slip hanya untuk pemilik data dan yang berwenang; Akun Saya boleh dari HP pribadi.

**Tidak ada nominal yang saya isi.** Rentang telat & potongannya, potongan per hari tidak hadir, tarif lembur, dan tanggal gajian **kosong** sampai Owner mengisinya di **Pengaturan → Karyawan & gaji**. Selama kosong, Owner mengetik nominalnya langsung di slip (boleh 0) dan slip tidak bisa disetujui sebelum diisi.

| No | Hal | Usulan yang dipakai sekarang | Bisa diubah di |
|---|---|---|---|
| P71 | Cara cek lokasi absensi (G26) | Dua cara, bisa dinyalakan/dimatikan: (1) **tablet cafe terdaftar** (Tablet POS/absen di cafe) dianggap sudah di lokasi; (2) **HP pribadi dengan GPS** harus dalam **radius 100 m** dari titik cafe dengan akurasi GPS **≤ 100 m**. Owner harus menyimpan titik cafe dulu (tombol "Pakai lokasi saya sekarang" saat berada di cafe); selama titik kosong, absen dari HP ditolak | Pengaturan (radius, akurasi, cara absen) |
| P72 | Satu absensi per hari | Satu kali absen masuk dan satu kali absen pulang per karyawan per hari. Absen masuk ditolak bila hari itu sudah tercatat izin/sakit/cuti/alpa | — |
| P73 | Menghitung telat | Telat = menit penuh antara jam masuk jadwal dan jam absen masuk. Jadwal **dicatat saat absen** (perubahan jadwal sesudahnya tidak mengubah telat hari itu). Penanggung jawab/Owner bisa memberi **keterangan telat** (alasan wajib) supaya hari itu tidak dipotong | Pengaturan (rentang telat) |
| P74 | Batas absen pulang sendiri | Sampai **4 jam** setelah jadwal pulang. Lewat dari itu statusnya "Belum absen pulang" dan jam pulang diisi Owner atau pemegang wewenang **verifikasi absensi** (alasan wajib). Tidak ada yang bisa membereskan absensinya **sendiri** (kecuali Owner) | Pengaturan (jam) |
| P75 | Jadwal kerja | Jadwal mingguan (7 hari, jam masuk–pulang atau libur) berlaku **mulai hari ini atau nanti**; jadwal lama tetap tersimpan untuk hitungan bulan lalu. Jadwal khusus satu hari (ganti jam atau libur) boleh untuk bulan lalu, bulan ini, atau nanti | Absensi & Jadwal |
| P76 | Hari kerja tanpa absen dan tanpa keterangan | **Tidak otomatis alpa.** Tampil di "Hari kerja tanpa keterangan" dan **menghalangi persetujuan slip** sampai dicatat izin/sakit/cuti/alpa (dibayar atau dipotong) atau jadwalnya diubah | — |
| P77 | Periode payroll | **Satu bulan kalender** (tanggal 1 s.d. akhir bulan). Gaji pokok = nilai yang berlaku di **akhir bulan** itu (bisa diganti untuk satu slip saja, dengan catatan) | — |
| P78 | Komponen yang aturannya kosong (G22–G24) | Telat, tidak hadir yang dipotong, dan lembur tanpa tarif: Owner mengisi nominal di slip/catatan lembur. Bila karyawan punya sisa kasbon, **potongan kasbon wajib diisi** tiap bulan (boleh 0) dan tidak boleh melebihi sisa kasbon. Gaji bersih tidak boleh minus | Pengaturan |
| P79 | Persetujuan slip | Disetujui **per slip** oleh Owner (ada tombol "Setujui semua slip yang siap"). Setelah disetujui angka **terkunci** dan dibukukan: beban gaji (5301), potongan kasbon (1301), utang gaji (2106). **Tidak ada pembatalan persetujuan**; koreksi lewat tambahan/potongan di slip bulan berikutnya. Menyetujui sebelum bulan selesai boleh, dengan peringatan bahwa absensi sesudah hari ini tidak ikut dihitung | — |
| P80 | Kunci periode | Setelah slip seseorang disetujui, absensi manual, keterangan telat, izin, lembur, bonus, dan jadwal khusus orang itu **di bulan itu tidak bisa diubah** lagi. Mengisi jam pulang yang terlupa tetap bisa (tidak mengubah gaji) | — |
| P81 | Pembayaran gaji | **Penuh** (tidak parsial), dari **kas laci** atau **transfer**, dengan tanggal bayar dan foto bukti opsional. Gaji tunai tampil di buku kas laci sebagai "Gaji dibayar tunai" | — |
| P82 | Kasbon | Hanya **Owner** yang mencatat. **Tidak ada batas tetap**: hanya peringatan bila kasbon lama belum lunas atau total kasbon ≥ gaji pokok. Diberikan dari kas laci atau transfer. Salah catat bisa dibatalkan (alasan wajib) selama **belum dipotong di slip**; kasbon tunai hanya selama kas laci tempat uangnya keluar belum di-closing | — |
| P83 | Slip PDF | Tersedia setelah slip **disetujui**, untuk pemilik slip (Akun Saya) dan yang berwenang. Karyawan hanya melihat slip yang sudah disetujui | — |
| P84 | Akun Saya di tablet bersama | Di tablet bersama, Akun Saya menampilkan absensi dan jadwal saja; **gaji & kasbon disembunyikan** (dokumen 05 dulu mengusulkan PIN ulang + 60 detik; yang dibangun lebih ketat). Dibuka dari HP/laptop pribadi | — |
| P85 | Privasi gaji | Data gaji, slip, lembur, bonus, kasbon **tidak dibuka di perangkat bersama**, juga untuk Owner. Setiap kali selain Owner melihat data gaji orang lain, tercatat di jejak audit. Di jurnal, baris gaji/kasbon **digabung per hari** bagi yang tidak berwenang payroll. Catatan buku kas laci tidak menyebut nama karyawan | — |
| P86 | Izin bawaan | Absen masuk/pulang: **semua** akun yang terhubung ke data karyawan. Kelola jadwal, verifikasi absensi, catat izin/sakit/cuti/alpa, lihat gaji karyawan lain: **Owner saja dulu** (bisa diberikan lewat Hak Akses). Gaji pokok, lembur, bonus, kasbon, payroll, pengaturan: **Owner** | Hak Akses |
| P87 | Pengingat gajian | Muncul di Beranda Owner **3 hari** sebelum tanggal gajian (setelah tanggal gajian diisi), plus jumlah slip disetujui yang belum dibayar. Beranda tidak menampilkan nominal | Pengaturan (hari) |

## Keputusan sementara di Fase 7 (PROPOSED) — mohon dicek Owner

**Disetujui Owner (14 Des 2026)** bersama hasil Fase 7. Tetap bisa diubah kapan saja.

Fase 7 tidak menambah aturan uang. Usulan di bawah hanya soal pemeriksaan, batas teknis, dan cara kerja saat go-live. Dasarnya hasil uji Fase 7 ([07](07-fase-deliverable-acceptance.md#fase-7--go-live)).

| No | Hal | Usulan yang dipakai sekarang | Bisa diubah di |
|---|---|---|---|
| P88 | Antrean dapur/bar untuk tagihan yang sudah lunas | Item yang belum dicentang dari tagihan **lunas** (mis. takeaway bayar di depan) tetap tampil di antrean paling lama **12 jam** setelah tagihan ditutup, lalu hilang sendiri dari antrean dan foto data tablet. Tagihan tetap ada di riwayat. Alasan: uji data setahun menunjukkan item yang lupa dicentang menumpuk selamanya (layar kasir 5,8 MB, foto tablet 12 MB setelah 30 hari) | Kode (`PAID_QUEUE_HOURS`) |
| P89 | Tanda "perlu dicek" di Cek Data | Tagihan masih terbuka **> 24 jam**; QRIS menunggu dicek **> 2 jam**; tablet punya antrean yang belum terkirim dan tidak sinkron **> 1 jam**; aksi tablet yang menunggu keputusan; uang seharusnya di laci minus. Ini peringatan, bukan "tidak cocok" | Kode |
| P90 | Batas Cek Tablet | Ruang penyimpanan sisa **≥ 200 MB** siap (< 50 MB belum siap); selisih jam tablet **≤ 60 detik** siap (> 5 menit belum siap); waktu jawab server **≤ 300 ms**; skor kecepatan **≤ 30** siap, ≤ 60 perlu dicek (dikalibrasi: 30 ≈ tablet 6× lebih lambat dari komputer uji, layar kasir masih terasa cepat); lebar layar **≥ 900 titik** (tablet mendatar) | Kode |
| P91 | Siapa yang bisa membuka | **Cek Data**: Owner saja (berisi angka keuangan). **Cek Tablet** dan **Panduan**: semua akun (tidak berisi data cafe). Panduan menampilkan bagian sesuai izin orangnya; Owner melihat semua | — |
| P92 | Pemeriksaan rutin | **Cek Data** setiap hari setelah closing (Owner). **Uji pemulihan lengkap** (`infra/scripts/restore-test.sh`: pulihkan backup ke database sementara + Cek Data) sebulan sekali dan sebelum go-live; uji pemulihan tabel tetap otomatis tiap tanggal 1. Backup tetap harian pukul 03.00 | Runbook §14 |
| P93 | Target pemulihan | Data yang bisa hilang bila VPS hilang total: **≤ 24 jam** (backup harian). Pulih bila database rusak: **± 5 menit**; VPS hilang: **beberapa jam**; rollback update: **± 1 menit**. Lihat [go-live §5](../go-live.md#5-target-pemulihan-proposed) | Jadwal backup |
| P94 | Cara darurat tanpa tablet | Bila server mati **dan** Tablet POS offline tidak bisa dipakai: catat di kertas "nota darurat" (jam, meja, item, jumlah, total, cara bayar, kasir), lalu dimasukkan Owner/Supervisor sebagai tagihan biasa dengan catatan "input susulan nota darurat" setelah aplikasi pulih | — |
| P95 | Gambar panduan | Tidak disimpan untuk offline (tablet tetap ringan); panduan dibuka saat ada internet. Gambar diambil dari uji otomatis dengan data contoh | — |


## Usulan dari pemeriksaan server & keamanan (14 Des 2026) — menunggu persetujuan Owner

Dasarnya: [kebutuhan-server](../kebutuhan-server.md) dan [keamanan](../keamanan.md).

| No | Hal | Usulan | Status |
|---|---|---|---|
| K2 (pembaruan) | Spek VPS | Hasil uji dengan data setahun: **disarankan 2 vCPU, 2 GB RAM, 40 GB SSD**; minimum **1 vCPU, 1 GB RAM, 25 GB SSD** + swap 2 GB. Menggantikan usulan awal 2 vCPU / 4 GB. Data center Jakarta/Singapura, KVM, Ubuntu 24.04 | PROPOSED, pilihan paket tetap di Owner |
| P96 | 2FA untuk akun Owner aplikasi | Setelah password, Owner memasukkan kode 6 angka dari aplikasi authenticator di HP (mis. Google Authenticator), plus kode cadangan sekali pakai yang dicetak/disimpan. Hanya akun Owner dulu. **Belum dibangun**: fitur baru, perlu persetujuan | PROPOSED, belum dibangun |
| P97 | Aturan log server | Dicatat hanya: perubahan data, permintaan ditolak/gagal, permintaan > 1 detik (waktu, alamat internet, alamat halaman, kode hasil). Tidak mencatat password, cookie, isi tagihan. Maks 50 MB per layanan. Jejak audit aplikasi tidak berubah | PROPOSED, sudah dipakai |

---

Masih terbuka dari daftar sebelumnya: **TBD 3** tarif ekstensi karaoke (kolom kosong di Pengaturan), **TBD 4** ambang DP hangus/dikembalikan, **K2** VPS & domain, pilihan akhir tempat backup (Google Drive atau S3, [runbook](../runbook.md) §7.1), **K6** model/lebar kertas/cara sambung printer EPPOS, server staging, **tanggal go-live**. Owner (14 Des 2026): belum siap menjawab; ditunda sampai Owner siap, pemasangan di server sungguhan menunggu jawaban ini. K9 dan K13 sudah dijawab (G19, G20). Untuk Fase 6: isi titik lokasi cafe, rentang telat, potongan tidak hadir, tarif lembur, dan tanggal gajian di **Pengaturan → Karyawan & gaji** (tanpa itu aplikasi tetap jalan; Owner mengetik nominal di slip).
