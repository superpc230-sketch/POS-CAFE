# 01 — Ringkasan Pemahaman Sistem

Sumber: [Blueprint v2.0](../blueprint/Blueprint_Cafe_POS_Mini_ERP_v2.md). Penanda yang dipakai di semua dokumen:

- **CONFIRMED**: keputusan Owner, tidak diubah tanpa izin.
- **TBD**: belum diputuskan Owner. Tidak dijadikan aturan.
- **PROPOSED**: usulan teknis dari pengembang, menunggu persetujuan.

## Gambaran dalam satu paragraf

Aplikasi web (PWA) untuk satu cafe dengan dua lantai. Satu tablet di cafe menjalankan layar POS terpadu: kasir, meja, dan antrean dapur/bar dalam satu halaman. Data utama tersimpan di server VPS. Kalau internet cafe putus, tablet itu tetap bisa menerima pesanan dan pembayaran tunai, lalu mengirim semuanya ke server saat internet pulih, tanpa transaksi ganda. Di luar POS, aplikasi menjadi Mini-ERP: inventaris dengan resep (BOM), pembelian, kas laci, booking dan karaoke lantai 2, aset, karyawan, absensi, payroll, kasbon, dan dashboard Owner. Semua aksi penting tercatat siapa, kapan, dan dari perangkat mana.

## Yang sudah CONFIRMED

### Arsitektur
| # | Keputusan |
|---|---|
| A1 | Data utama di VPS, akses lewat HTTPS. Tidak ada server lokal di cafe. |
| A2 | PWA responsif: tablet (utama untuk POS), laptop, ponsel. |
| A3 | Offline hanya dijamin di **satu tablet POS** yang pernah login dan tersinkron. |
| A4 | Offline memakai IndexedDB + outbox + UUID + idempotency key. Antrean lokal tidak dihapus sebelum server mengonfirmasi. |
| A5 | Hasil sinkron: `SYNCED`, tetap di antrean (gagal sementara), atau `CONFLICT`. Tidak ada overwrite diam-diam. |
| A6 | Offline tidak mencakup: akun, payroll, perubahan menu/harga/stok master, dashboard real-time. |
| A7 | Satu cafe sekarang, siap untuk cabang di masa depan. |
| A8 | Warna dasar tampilan **#FDEB9E** (pesan Owner, 13 Des 2026). |

### Akun dan akses
| # | Keputusan |
|---|---|
| B1 | Initial Owner Setup hanya sekali per database, lalu terkunci permanen. Tanpa password default, tanpa backdoor. |
| B2 | Owner membuat profil karyawan → akun → credential sementara → karyawan wajib ganti saat login pertama. Password tidak bisa dilihat, hanya di-reset. |
| B3 | Akun individual. Tablet bersama memakai Quick Switch/PIN per orang, bukan akun bersama. |
| B4 | Role ≠ approval. Approval khusus diberikan dan dicabut oleh Owner. |
| B5 | Data gaji, slip, bonus, potongan, kasbon hanya untuk pemilik data, Owner, dan akun yang diberi izin. |

### POS
| # | Keputusan |
|---|---|
| C1 | Satu sesi meja = satu tagihan berjalan. Pesanan tambahan masuk tagihan yang sama. Pindah meja mempertahankan sesi. |
| C2 | Satu halaman POS terpadu; makanan dan minuman dipisah visual; tanpa suara. |
| C3 | Antrean FIFO, satu checklist per baris, item selesai tidak pindah posisi, bisa di-uncheck (diaudit). |
| C4 | Kasir boleh batalkan item tanpa approval, wajib alasan (6 pilihan; "lainnya" wajib catatan). Item tidak dihapus, tampil DIBATALKAN, tidak masuk tagihan, stok tidak otomatis kembali. |
| C5 | Pembayaran: tunai, QRIS, split. QRIS wajib terverifikasi; offline tidak boleh dianggap lunas. |
| C6 | Transaksi lunas ditutup dan riwayat read-only. Struk dicetak hanya jika tombol ditekan. |

### Booking, karaoke, aset
| # | Keputusan |
|---|---|
| D1 | Booking meja mengunci satu meja; acara/karaoke mengunci seluruh lantai 2 (`FULL_FLOOR_EVENT`). |
| D2 | Karaoke gratis 1 jam dengan minimum order **Rp200.000** per kelompok, sebelum pajak. Di bawah itu perlu persetujuan Owner/Supervisor. |
| D3 | Timer + peringatan 10 menit, tanpa pemutusan otomatis. Ekstensi per jam, tarif dapat diatur. |
| D4 | Booking karaoke/acara minimal H-1, buffer persiapan 30 menit. |
| D5 | DP standar 50% estimasi tagihan. Confirmed hanya setelah uang diverifikasi. DP = liabilitas, diterapkan sebagai pembayaran terdahulu. |
| D6 | Refund/pembatalan final hanya Owner. Kasir boleh pindah tanggal jika slot tersedia. |
| D7 | Aset awal: TV lantai 2, 1 speaker JBL portable, 4 mikrofon. Speaker tidak boleh dibooking ganda. |

### Inventaris, pembelian, keuangan
| # | Keputusan |
|---|---|
| E1 | Semua karyawan boleh membuat item stok (status `NEEDS_OWNER_SETUP`) dan mencatat barang datang. |
| E2 | Satuan fleksibel per item dengan konversi. |
| E3 | Stok berkurang saat order dikirim ke dapur/bar sesuai BOM yang disetujui. Stok kurang = peringatan, tidak memblokir. |
| E4 | Waste: laporan `PENDING_APPROVAL`, stok berkurang hanya setelah disetujui. Waste dipisah dari konsumsi internal. |
| E5 | Pembelian: diajukan karyawan, disetujui Owner, stok bertambah saat barang diterima. Tidak ada batas anggaran tetap. |
| E6 | Kas ekspektasi real-time; closing hanya akhir hari; selisih wajib alasan, kasir tetap bisa closing. |
| E7 | Kas kecil mencatat `taken_by`, uang diambil, dibelanjakan, dikembalikan. |
| E8 | Klasifikasi: DP = liabilitas; kasbon = piutang karyawan; penarikan Owner bukan beban; pendapatan pembatalan booking terpisah. |

### Karyawan
| # | Keputusan |
|---|---|
| F1 | Gaji pokok per karyawan. Absensi hanya di lokasi cafe. Lupa absen pulang → `BELUM ABSEN PULANG`, Owner yang mengisi. |
| F2 | Lembur hanya dicatat Owner. Bonus fleksibel per bulan. |
| F3 | Payroll: Draft → Approved → Paid; dibayar penuh per karyawan, tidak parsial. Slip PDF setelah approve. |
| F4 | Kasbon hanya dilunasi lewat potongan payroll; boleh kasbon baru walau belum lunas, dengan peringatan. |

## Yang masih TBD (Blueprint §14)

| # | Topik | Menghalangi fase |
|---|---|---|
| 1 | Nama cafe, logo, font (warna sudah CONFIRMED) | Fase 1 (header struk, judul aplikasi). Bisa diisi belakangan. |
| 2 | Jumlah/lokasi meja, layout final | Fase 1 (data awal). Bisa diatur lewat menu Pengaturan. |
| 3 | Tarif ekstensi karaoke | Fase 5 |
| 4 | Ambang DP hangus/refund | Fase 5 |
| 5 | **PBJT/PB1 dan penerapannya** | **Fase 1** (perhitungan total) |
| 6 | Menu, harga, BOM, satuan | Fase 1 (menu & harga), Fase 3 (BOM) |
| 7 | Metode valuasi stok | Fase 3–4 |
| 8 | Opsi input harga pembelian A/B | Fase 3 (data model mendukung keduanya) |
| 9 | Metode stock opname | Fase 3 |
| 10 | Rentang telat dan potongan | Fase 6 |
| 11 | Aturan lembur | Fase 6 |
| 12 | Jadwal kerja, tanggal gajian | Fase 6 |
| 13 | Akses Akun Saya dari perangkat pribadi | Fase 6 |
| 14 | Validasi lokasi absensi, toleransi GPS | Fase 6 |
| 15 | Kebijakan reopen/koreksi transaksi paid | Fase 1 (sementara: tidak bisa diubah sama sekali) |
| 16 | **Printer struk** | **Fase 1** (cetak manual) |
| 17 | **Penyedia QRIS dan cara verifikasi** | **Fase 1** |
| 18 | **Backup, retensi, target pemulihan** | **Fase 0** |
| 19 | Batas approval Supervisor | Fase 3–5 |
| 20 | Takeaway/ojol | Fase 1 (memengaruhi struktur sesi tanpa meja) |

TBD yang **tidak** ada di §14 tetapi ditemukan saat analisis:

| # | Topik | Kenapa penting |
|---|---|---|
| T1 | Jenis tablet POS (Android/iPad) | iPad/Safari punya batasan penyimpanan offline dan printer Bluetooth. Lihat [06-risiko-teknis](06-risiko-teknis.md) R3. |
| T2 | Diskon/promo: ada di Fase 1? Siapa yang boleh memberi? | Blueprint §4.4 menyebut diskon di tagihan, tapi aturannya belum ada. |
| T3 | Penyedia VPS dan domain | Dibutuhkan untuk staging di Fase 0. |
| T4 | Zona waktu cafe (WIB/WITA/WIT) | Laporan harian dan closing bergantung pada batas hari. Akan disimpan sebagai pengaturan, tidak di-hardcode. |
| T5 | Pembulatan uang tunai (mis. ke Rp100/Rp500) | Memengaruhi kembalian dan rekonsiliasi kas. |

## Yang saya usulkan (PROPOSED)

Semua usulan dijelaskan di dokumen berikut dan **belum berlaku** sampai Owner menyetujui:

- Stack teknologi → [02-usulan-stack](02-usulan-stack.md)
- Turunan warna, font, komponen → [design-system](../../design-system/README.md)
- Jurnal akuntansi otomatis di belakang layar → [04-erd-database](04-erd-database.md) §Keuangan
- Pendaftaran perangkat "Tablet POS" oleh Owner → [03-diagram](03-diagram-arsitektur-workflow.md) §POS offline
- Kebijakan sementara Fase 1 untuk TBD 15 (transaksi lunas tidak bisa diubah; koreksi menunggu kebijakan Owner)
