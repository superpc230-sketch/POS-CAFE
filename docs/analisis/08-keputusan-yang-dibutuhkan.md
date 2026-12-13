# 08 — Keputusan yang Dibutuhkan dari Owner

> **Status 13 Des 2026:** Owner sudah menjawab K1–K12. Ringkasan jawaban ada di [01-ringkasan-sistem](01-ringkasan-sistem.md) §Jawaban Owner (G1–G12). Yang masih terbuka:
> - K2: membeli VPS (data center Jakarta/Singapura) dan domain. Dibutuhkan sebelum aplikasi bisa dipakai dari internet.
> - K6: cek merek/model dan koneksi printer (Bluetooth/USB) sebelum fitur cetak struk di Fase 1.
> - K9: bentuk diskon (persen/nominal, per item/per tagihan). Aplikasi akan mendukung keduanya.
> - K13: nama cafe dan logo.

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
| P7 | Nomor tagihan | `YYMMDD-NNN` per hari (mis. `261213-001`), menurut zona waktu cafe | — |
| P8 | Printer (K6/TBD 16) | Cetak lewat **dialog cetak tablet** (layanan cetak Android) dengan lebar 58/80 mm sesuai Pengaturan. Diatur ulang setelah model printer diketahui | Pengaturan → Printer |
| P9 | Takeaway | Nama pelanggan **opsional** | — |

Masih terbuka dari daftar sebelumnya: **K2** VPS & domain, penyedia penyimpanan backup, **K6** model printer, **K9** bentuk diskon/promo, **K13** nama & logo cafe untuk struk, server staging.
