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

### Jawaban Owner atas daftar keputusan (13 Des 2026)
| # | Keputusan |
|---|---|
| G1 | Belum punya VPS dan domain. Fase 0 dibangun dan diuji tanpa VPS; pemasangan ke VPS menunggu Owner membeli VPS + domain. |
| G2 | Backup harian, disimpan di luar VPS, kehilangan data maksimum 24 jam. Retensi 14 harian, 8 mingguan, 12 bulanan. |
| G3 | Harga menu **belum termasuk** pajak. Cafe **belum kena pajak**: pajak (PBJT/PB1) harus bisa diaktifkan/nonaktifkan dan persentasenya diubah Owner kapan saja (termasuk 0%). Bawaan: **nonaktif**. |
| G4 | QRIS diverifikasi **manual** oleh kasir (tanpa payment gateway berbayar). |
| G5 | Tablet POS: **Android**. Lebar kertas printer belum diketahui → dibuat **pengaturan** (58 mm / 80 mm) yang bisa diubah kapan saja. |
| G6 | Lantai dan meja **ditambah sendiri** oleh Owner lewat aplikasi. |
| G7 | Menu dan harga **diinput manual** lewat aplikasi, seperti POS pada umumnya. |
| G8 | **Kasir boleh memberi diskon/promo.** Bentuk diskon belum ditentukan. |
| G9 | **Takeaway dibutuhkan sejak awal** (sesi tanpa meja). Ojol belum dibahas. |
| G10 | Pembayaran tunai **tidak dibulatkan**. Zona waktu dipilih Owner saat setup (WIB/WITA/WIT). |
| G11 | Transaksi yang sudah lunas **tidak bisa diubah** (kebijakan sementara sampai TBD 15 diputuskan). |
| G12 | Stack teknologi: Owner bertanya soal latensi dan error; penjelasan di [02-usulan-stack](02-usulan-stack.md) §Latensi dan error. |

### Jawaban Owner untuk Fase 3 (stok & pembelian)
| # | Keputusan |
|---|---|
| G13 | Modal (harga pokok) bahan dihitung dengan **rata-rata bergerak** (moving average) — TBD 7. |
| G14 | Harga pembelian: **Opsi B** — karyawan mengisi barang, jumlah, dan foto nota; **nominal diisi/dicek Owner** atau orang yang diberi izin — TBD 8. |
| G15 | Stock opname: penghitung **boleh melihat angka stok sistem** saat menghitung (bukan blind count) — TBD 9. |
| G16 | Yang menyetujui waste, penyesuaian stok, selisih opname, dan pembelian: **Owner saja dulu**; Owner bisa memberi wewenang ke orang tertentu lewat Hak Akses, tanpa batas nominal — TBD 19 (untuk Fase 3). |

### Jawaban Owner sebelum Fase 5 (13 Des 2026)
| No | Jawaban |
|---|---|
| G17 | VPS dan domain (TBD T3): **belum dibeli**; Owner masih mencari penyedia. |
| G18 | Tempat backup (TBD 18): Owner bertanya soal GitHub dan Google Cloud. GitHub tidak cocok untuk backup database; tidak perlu langganan Google Cloud. Didukung dua pilihan: **Google Drive** akun cafe (gratis 15 GB) atau object storage S3. Pilihan akhir saat VPS dibeli. |
| G19 | Diskon (TBD T2): **persen atau nominal manual**, per item atau per tagihan. |
| G20 | Nama dan logo (TBD 1): **The Five** — *Coffee & Resto*; logo monogram TF dengan cangkir, emas di atas cokelat. File asli: `docs/brand/the-five-logo-asli.jpg`. Warna dasar aplikasi tetap #FDEB9E. |
| G21 | Printer (TBD 16): merek **EPPOS**; model, lebar kertas, dan koneksi belum dicek. |

### Jawaban Owner sebelum Fase 6 (13 Des 2026)
| No | Jawaban |
|---|---|
| G22 | Rentang telat dan potongan (TBD 10): **diisi manual oleh Owner** di aplikasi. Aplikasi tidak memakai angka bawaan; sebelum diisi, tidak ada potongan telat otomatis. |
| G23 | Aturan lembur (TBD 11): **diisi manual**. Owner mencatat tanggal, durasi, dan nominal lembur. |
| G24 | Jadwal kerja dan tanggal gajian (TBD 12): **diisi manual** oleh Owner (jadwal per karyawan, tanggal gajian di Pengaturan). |
| G25 | Akun Saya dari perangkat pribadi (TBD 13): **boleh** dibuka dari HP pribadi karyawan. |
| G26 | Validasi lokasi absensi (TBD 14): Owner menyerahkan caranya ke tim teknis. Usulan dipakai: absen di **tablet cafe yang terdaftar**, atau dari **HP pribadi dengan GPS** dalam radius dari titik lokasi cafe yang dipasang Owner (radius dan batas akurasi bisa diubah, lihat P71–P87 di dokumen 08). |

## Yang masih TBD (Blueprint §14)

| # | Topik | Menghalangi fase |
|---|---|---|
| 1 | ~~Nama cafe, logo~~ | **Selesai (G20):** The Five (Coffee & Resto), logo sudah dipasang. Font usulan Plus Jakarta Sans (belum ada keberatan). |
| 2 | ~~Jumlah/lokasi meja~~ | **Selesai (G6):** diatur sendiri lewat aplikasi. |
| 3 | Tarif ekstensi karaoke | **Masih terbuka.** Fase 5 sudah dibangun dengan kolom tarif **kosong** di Pengaturan; selama kosong staf tidak bisa mencatat ekstensi. Owner mengisinya sendiri. |
| 4 | Ambang DP hangus/refund | **Masih terbuka.** Sementara Owner memutuskan sisa DP per kasus (dikembalikan / hangus), lihat P58. |
| 5 | ~~PBJT/PB1~~ | **Selesai (G3):** opsional, bawaan nonaktif, persen bisa diubah. Sisa TBD: apakah pajak dihitung sebelum/sesudah diskon (diputuskan saat pajak diaktifkan). |
| 6 | Menu, harga, BOM, satuan | Menu & harga: **selesai (G7)**, diinput manual. BOM & satuan: diinput Owner di aplikasi (Fase 3). |
| 7 | ~~Metode valuasi stok~~ | **Selesai (G13):** rata-rata bergerak (moving average). |
| 8 | ~~Opsi input harga pembelian A/B~~ | **Selesai (G14):** Opsi B — karyawan mengisi barang, jumlah, foto nota; nominal diisi/dicek Owner atau orang yang diberi izin. Data model tetap mendukung keduanya. |
| 9 | ~~Metode stock opname~~ | **Selesai (G15):** penghitung **boleh melihat** stok sistem (bukan blind count); selisih disetujui Owner. |
| 10 | ~~Rentang telat dan potongan~~ | **Selesai (G22):** diisi manual oleh Owner di Pengaturan → Karyawan & gaji (Fase 6 dibangun; selama kosong Owner mengisi nominal di slip). |
| 11 | ~~Aturan lembur~~ | **Selesai (G23):** dicatat manual oleh Owner (tarif per jam opsional hanya untuk saran nominal). |
| 12 | ~~Jadwal kerja, tanggal gajian~~ | **Selesai (G24):** diisi manual oleh Owner (Absensi & Jadwal; tanggal gajian di Pengaturan). |
| 13 | ~~Akses Akun Saya dari perangkat pribadi~~ | **Selesai (G25):** boleh. |
| 14 | ~~Validasi lokasi absensi, toleransi GPS~~ | **Selesai (G26):** tablet cafe terdaftar atau GPS dalam radius 100 m dengan akurasi ≤ 100 m (usulan teknis P71, bisa diubah). Owner perlu memasang titik lokasi cafe. |
| 15 | Kebijakan reopen/koreksi transaksi paid | Sementara (G11): tidak bisa diubah sama sekali. |
| 16 | Printer struk | Sebagian (G5, G21): lebar kertas jadi pengaturan; merek **EPPOS**. Model dan koneksi (Bluetooth/USB) masih perlu dicek, lalu struk diuji di printer asli. |
| 17 | ~~Cara verifikasi QRIS~~ | **Selesai (G4):** manual oleh kasir. |
| 18 | ~~Backup~~ | **Selesai (G2).** Tempat penyimpanan: Google Drive atau S3, dipilih saat VPS dibeli (G18). |
| 19 | Batas approval Supervisor | Fase 3: **Owner saja (G16)** untuk waste, penyesuaian stok, opname, dan pembelian; Owner bisa memberi wewenang per orang tanpa batas nominal. Fase 4–5: wewenang review closing, setujui penggantian, verifikasi DP, dan izin karaoke di bawah minimum order juga **Owner saja** dulu (P50, P70). Fase 6: verifikasi absensi, catat izin/sakit/cuti/alpa, dan lihat gaji karyawan lain juga **Owner saja** dulu (P86). |
| 20 | Takeaway/ojol | Takeaway: **selesai (G9)**. Ojol: belum dibahas. |

TBD yang **tidak** ada di §14 tetapi ditemukan saat analisis:

| # | Topik | Kenapa penting |
|---|---|---|
| T1 | ~~Jenis tablet POS~~ | **Selesai (G5):** Android. |
| T2 | ~~Diskon/promo~~ | **Selesai:** kasir boleh (G8); bentuk persen atau nominal manual, per item atau per tagihan (G19). |
| T3 | Penyedia VPS dan domain | Owner belum punya (G1, G17); masih mencari penyedia. Dibutuhkan sebelum aplikasi bisa dipakai dari internet. |
| T4 | Zona waktu cafe | Dipilih Owner di halaman setup awal (G10). |
| T5 | ~~Pembulatan uang tunai~~ | **Selesai (G10):** tidak dibulatkan. |

## Yang saya usulkan (PROPOSED)

Semua usulan dijelaskan di dokumen berikut dan **belum berlaku** sampai Owner menyetujui:

- Stack teknologi → [02-usulan-stack](02-usulan-stack.md)
- Turunan warna, font, komponen → [design-system](../../design-system/README.md)
- Jurnal akuntansi otomatis di belakang layar → [04-erd-database](04-erd-database.md) §Keuangan
- Pendaftaran perangkat "Tablet POS" oleh Owner → [03-diagram](03-diagram-arsitektur-workflow.md) §POS offline
- Kebijakan sementara Fase 1 untuk TBD 15 (transaksi lunas tidak bisa diubah; koreksi menunggu kebijakan Owner)
