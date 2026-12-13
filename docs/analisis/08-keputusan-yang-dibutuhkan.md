# 08 — Keputusan yang Dibutuhkan dari Owner

> **Status 13 Des 2026:** Owner sudah menjawab K1–K12. Ringkasan jawaban ada di [01-ringkasan-sistem](01-ringkasan-sistem.md) §Jawaban Owner (G1–G12).
>
> **Jawaban tambahan (sebelum Fase 5, lihat G17–G21 di dokumen 01):**
> - K2 VPS & domain: **belum**, Owner masih mencari penyedia dan belum membeli domain. Tetap dibutuhkan sebelum aplikasi bisa dipakai dari internet.
> - Tempat backup: Owner bertanya apakah bisa GitHub atau harus langganan Google Cloud. Jawaban: GitHub tidak cocok; **tidak perlu** langganan Google Cloud. Aplikasi sekarang mendukung **Google Drive** (gratis 15 GB) selain object storage S3. Pilihan akhir saat VPS dibeli ([runbook](../runbook.md) §7.1).
> - K6 printer: merek **EPPOS**. Model, lebar kertas (58/80 mm), dan cara sambung (Bluetooth/USB) masih perlu dicek.
> - K9 diskon: **persen atau nominal yang diketik manual**. Sudah tersedia sejak Fase 1, bisa per item atau per tagihan.
> - K13 brand: nama **The Five** (Coffee & Resto), logo TF emas di atas cokelat. Sudah dipasang sebagai ikon aplikasi, tanda di bilah atas, dan logo halaman masuk. Font usulan tetap Plus Jakarta Sans.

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
| P48 | Refund tunai | Belum ada fitur refund (K12: transaksi lunas tidak bisa diubah), jadi bagian refund di rumus §9.1 selalu 0 | Menunggu keputusan K12 |
| P49 | Laporan keuangan | Laba rugi per rentang tanggal (bawaan: awal bulan s.d. hari ini). Penjualan makanan/minuman dipisah menurut stasiun dapur/bar. Saldo akun per tanggal akhir. Jurnal bisa diunduh CSV untuk akuntan | — |
| P50 | Izin bawaan | Laporan keuangan: **Owner saja**. Lihat kas & closing: Supervisor dan Kasir/Ops. Catat kas kecil: Supervisor, Kasir/Ops, Stok/Gudang. Ajukan penggantian: semua. Wewenang review closing & setujui penggantian: Owner saja dulu | Hak Akses |

Sudah disiapkan tetapi **belum dipakai** sampai fasenya: aturan jurnal DP booking (Fase 5), kasbon dan gaji (Fase 6). Aturannya sudah diuji otomatis (`packages/shared/test/finance.test.ts`).

---

Masih terbuka dari daftar sebelumnya: **K2** VPS & domain, pilihan akhir tempat backup (Google Drive atau S3, [runbook](../runbook.md) §7.1), **K6** model/lebar kertas/cara sambung printer EPPOS, server staging. K9 dan K13 sudah dijawab (G19, G20).
