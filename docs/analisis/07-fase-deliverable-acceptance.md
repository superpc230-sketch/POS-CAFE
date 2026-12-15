# 07 — Fase Implementasi, Deliverable, dan Acceptance Test

Urutan fase mengikuti blueprint §15. Prinsip: **satu fase disetujui Owner → dibangun → diuji di staging → dipakai → baru fase berikutnya.** Acceptance test dari §16 dipetakan ke fase tempat ia pertama kali harus lulus.

## Fase 0 — Fondasi

**Tujuan:** aplikasi kosong yang aman, bisa dipasang di VPS, punya Owner pertama, login, role, audit, dan backup yang teruji.

| Deliverable | Keterangan |
|---|---|
| Repository monorepo | `apps/web`, `apps/api`, `packages/shared`, `infra`, CI (typecheck, test, build, Docker, pemindai secret) |
| Database + migrasi berversi | Tabel inti (§1 ERD), `system_setup`, audit log append-only |
| Initial Owner Setup | Sekali per database, terkunci permanen, tanpa password default |
| Login, logout, sesi bisa dicabut | Argon2id, rate limit, cookie aman |
| Manajemen akun karyawan dasar | Profil karyawan, buat akun, credential sementara, wajib ganti, reset, nonaktifkan |
| RBAC + approval grants | Matriks [05](05-role-permission-privasi.md) sebagai data, bisa diatur Owner |
| Audit log | Semua aksi akun/izin tercatat |
| PWA shell | Bisa dipasang ke Home Screen, tema #FDEB9E, halaman offline sederhana |
| Design tokens terpasang | `design-system/tokens.json` → `tokens.css` → dipakai `apps/web` |
| Infra | Docker Compose (Caddy + API + PostgreSQL), staging terpisah, HTTPS otomatis |
| Backup & restore | Backup harian terenkripsi ke luar VPS + **uji restore** yang didokumentasikan |
| Runbook (bahasa Indonesia) | Instalasi VPS, domain/HTTPS, setup Owner pertama, backup/restore, pemulihan akun Owner |

**Acceptance test Fase 0** (status 13 Des 2026, lingkungan pengembangan):
- [x] Setup Owner hanya bisa dijalankan sekali; percobaan kedua (termasuk dua permintaan bersamaan) ditolak. — `apps/api/test/setup.test.ts` (8 permintaan bersamaan → tepat 1 berhasil)
- [x] Password tersimpan sebagai hash Argon2id, tidak ada plaintext di database maupun log. — `setup.test.ts`, `auth.test.ts`
- [x] Owner dapat melihat dan mencabut sesi; sesi yang dicabut langsung tidak bisa dipakai. — `auth.test.ts` + tes browser `apps/web/e2e/fase0.spec.ts`
- [x] Akun biasa tidak dapat mengakses endpoint approval/pengaturan (diuji langsung ke API, bukan hanya UI). — `rbac.test.ts`
- [x] Login gagal berulang dibatasi (rate limit). — `auth.test.ts`
- [x] Restore backup ke server kosong berhasil dan datanya sama. — diuji dengan Docker Compose lengkap: sistem dihapus total lalu dipulihkan; sidik data (md5) sama persis. Langkahnya di [runbook §8–9](../runbook.md). **Wajib diulang di VPS sungguhan** setelah penyimpanan backup dipilih.
- [x] Tidak ada secret di repository. — pemindai gitleaks dijalankan lokal; juga berjalan di CI GitHub.

**Belum bisa dikerjakan (menunggu Owner):** pemasangan di VPS & domain (K2), lokasi penyimpanan backup di luar VPS, server staging.

## Fase 1 — POS online

| Deliverable | Keterangan |
|---|---|
| Master meja & lantai | Diatur dari Pengaturan (jumlah meja TBD 2) |
| Master menu & harga | Kategori makanan/minuman, riwayat harga (data menu TBD 6) |
| Layar POS terpadu | Meja + tagihan + antrean makanan (atas) dan minuman (bawah), sesuai [preview](../../design-system/preview.html) |
| Sesi meja | Buka, pesanan tambahan, pindah meja |
| Antrean | FIFO, checklist per baris, uncheck, item baru ditandai |
| Pembatalan item | 6 alasan, catatan wajib untuk "lainnya", tetap terlihat, laporan pengecualian |
| Pembayaran | Tunai + kembalian, QRIS terverifikasi (cara TBD 17), split |
| Pajak | Sesuai keputusan TBD 5 |
| Riwayat transaksi | Read-only, cetak ulang |
| Cetak struk manual | Sesuai printer TBD 16 |
| Quick Switch PIN | Untuk tablet bersama |
| Dashboard dasar | Omzet hari ini, jumlah transaksi, transaksi terbuka, metode bayar, menu terlaris |

**Acceptance test Fase 1 (§16 POS):** semua lulus tes otomatis (status: dibangun, menunggu pemeriksaan Owner).
- [x] Pesanan tambahan tidak membuat tagihan baru. — `apps/api/test/pos.test.ts`, `apps/web/e2e/fase1.spec.ts`
- [x] Pindah meja mempertahankan sesi dan riwayat. — `pos.test.ts`
- [x] Item batal tidak masuk total, tetap terlihat dengan alasan. — `pos.test.ts`, `fase1.spec.ts`
- [x] Centang/uncheck tercatat pelaku dan waktunya. — `pos.test.ts` (audit + tabel `order_item_checks`)
- [x] Split payment hanya lunas jika seluruh nominal terpenuhi. — `pos.test.ts`, `fase1.spec.ts`
- [x] Kembalian tunai benar (tes unit untuk banyak kombinasi). — `packages/shared/test/money.test.ts`
- [x] QRIS yang belum terverifikasi tidak membuat transaksi lunas. — `pos.test.ts`, `fase1.spec.ts`
- [x] Riwayat tidak bisa diubah tanpa izin. — `pos.test.ts`: tagihan lunas menolak semua perubahan (409), dan trigger database menolak UPDATE/DELETE langsung

**Tambahan yang ikut diuji:** pembayaran ganda dari dua tablet bersamaan tidak membuat kelebihan bayar; kirim ulang pesanan/pembayaran saat koneksi putus tidak membuat data ganda; total yang berubah di tablet lain menolak pembayaran (`TOTAL_CHANGED`); PIN salah 5× terkunci sementara; cetak ulang bertanda "CETAK ULANG"; tampilan ponsel tanpa geser ke samping.

## Fase 2 — POS offline

| Deliverable | Keterangan |
|---|---|
| Tablet POS offline | Satu tablet per outlet (tablet pertama otomatis; Owner bisa memindahkan di menu **Tablet POS**). Tablet lain tetap online-only |
| Service Worker + foto data | Aset aplikasi di service worker; menu, harga, meja, tagihan terbuka, pengguna yang boleh masuk disimpan di IndexedDB ("foto data") |
| IndexedDB outbox | Di Tablet POS offline semua aksi kasir lewat antrean (online maupun offline), ditandatangani kunci per pengguna |
| Masuk PIN tanpa internet | Hanya pengguna yang pernah masuk dengan PIN di tablet itu; Owner tidak (tidak memakai PIN) |
| Endpoint sinkron idempoten | `POST /api/pos/sync`: batch ≤ 50, urutan per perangkat, hasil per event (diterapkan / konflik / tertahan / ditolak) |
| Status & penanganan konflik | Penanda sinkron di tablet; menu **Sinkron Tablet** untuk Owner (kirim ulang / terapkan paksa / buang dengan alasan); status tablet di Tablet POS & Laporan |
| Tes ketahanan | API: `apps/api/test/sync.test.ts`; browser: `apps/web/e2e/fase2.spec.ts` |

**Acceptance test Fase 2 (§16 Offline):** semua lulus tes otomatis (status: dibangun, menunggu pemeriksaan Owner).
- [x] POS tetap bisa dibuka tanpa internet. — `fase2.spec.ts`: refresh dan buka tab baru saat offline, aplikasi terbuka dari service worker, masuk dengan PIN tanpa server
- [x] Transaksi bertahan setelah refresh dan restart tablet. — `fase2.spec.ts`: tagihan & jumlah antrean sama setelah refresh dan setelah tab ditutup lalu dibuka lagi (IndexedDB)
- [x] Retry tidak menggandakan transaksi. — `fase2.spec.ts`: kiriman pertama sampai ke server tapi jawabannya diputus → dikirim ulang → tagihan muncul sekali di Riwayat, penjualan naik tepat sebesar transaksinya; `sync.test.ts`: kirim ulang menghasilkan jawaban yang sama
- [x] Outbox tidak hilang saat sinkron parsial. — `sync.test.ts`: batch terpotong lalu dikirim ulang bersama sisanya → semua tepat sekali; aksi tetap di antrean sampai server menjawab
- [x] Konflik tidak menimpa data; muncul untuk diperiksa. — `fase2.spec.ts`: meja dibuka di tablet (offline) dan oleh Owner (online) → tagihan Owner tetap, aksi tablet jadi Konflik + Tertahan, Owner membuang dengan alasan; `sync.test.ts`: total berubah, harga tidak dikenal, akun nonaktif, tanda tangan salah
- [x] QRIS offline tidak otomatis lunas. — `fase2.spec.ts`: pilihan QRIS nonaktif saat offline; `sync.test.ts`: QRIS dari tablet offline selalu konflik `QRIS_OFFLINE`, QRIS online tetap menunggu dicek
- [x] Perangkat selain Tablet POS tidak diklaim bisa offline. — `fase2.spec.ts`: perangkat lain tanpa internet hanya menampilkan "Tidak tersambung"; `sync.test.ts`: foto data & kunci hanya untuk Tablet POS offline

**Tambahan yang ikut diuji:** audit mencatat sumber OFFLINE/SYNCED, waktu menurut tablet, dan id event; jam tablet yang salah dikoreksi dengan catatan; tablet lama tetap bisa mengirim sisa antrean setelah peran offline dipindah; perangkat yang dicabut tidak bisa mengirim; lanjut sesi setelah masuk PIN offline wajib tanda tangan kunci pengguna; PIN offline salah 5× terkunci 5 menit.

## Fase 3 — Inventaris dan pembelian

Keputusan Owner yang dipakai: **G13** modal rata-rata bergerak, **G14** Opsi B (karyawan mencatat barang + jumlah + foto nota; nominal diisi/divalidasi Owner atau yang diberi izin), **G15** penghitung opname boleh melihat jumlah sistem, **G16** penyetuju = Owner saja dulu (Owner bisa memberi wewenang per orang, tanpa batas nominal).

| Deliverable | Keterangan |
|---|---|
| Item stok + setup Owner | Karyawan membuat item → `Menunggu setup Owner`; Owner melengkapi satuan dasar, satuan beli/pakai (konversi, berat tidak tetap), batas minimum, lalu mengaktifkan. Satuan dasar terkunci setelah ada riwayat stok/dipakai resep |
| Buku stok (mutasi) | Setiap perubahan stok = satu baris mutasi yang tidak bisa diubah/dihapus (dijaga trigger database); kiriman ulang tidak dobel |
| Barang datang (Opsi B) | Barang + jumlah + foto nota (dikecilkan di perangkat, disimpan di database, ikut backup). Stok langsung bertambah; nilai sementara memakai modal rata-rata saat itu; nominal final mengoreksi nilai (koreksi wajib alasan) |
| Resep berversi (BOM) | Owner menyusun draf → disetujui jadi versi baru; versi lama tidak berubah. Pesanan mengunci versi resep saat dikirim |
| Potong stok saat pesanan dikirim | Termasuk dari Tablet POS offline (saat sinkron). Stok kurang → peringatan ke kasir, pesanan tidak diblokir |
| Waste & pemakaian internal | 8 kategori; stok baru berkurang setelah disetujui; bisa menandai bahan "tidak tersedia"; ringkasan nilai untuk Owner |
| Daftar belanja & pengajuan pembelian | Otomatis saat stok ≤ minimum; manual; ajukan → setujui/tolak → catat barang datang dari pengajuan |
| Stock opname | Mulai (semua/kategori) → hitung → kirim → setujui/tolak; selisih jadi mutasi |
| Privasi biaya | Harga beli, modal, nilai stok, HPP hanya dikirim server ke Owner / izin `inventory.cost.view`; nominal nota ke izin `inventory.receipt.amount.enter` (tanpa modal/HPP) |
| Layar web | Menu **Stok & Pembelian** (tab Stok, Barang datang, Waste, Belanja, Stock opname, Resep sesuai izin) + daftar "Perlu tindakan" di Beranda |

**Acceptance test Fase 3 (§16 Inventaris):** semua lulus tes otomatis (status: dibangun, menunggu pemeriksaan Owner).
- [x] Stok berkurang saat order dikirim, sesuai BOM versi saat itu. — `apps/api/test/inventory.test.ts` ("stok berkurang saat pesanan dikirim, bukan saat dibayar…", "resep baru tidak mengubah pesanan lama…"); browser `apps/web/e2e/fase3.spec.ts` (Es Kopi Susu memotong 150 ml susu + 18 g kopi)
- [x] Pembatalan tidak mengembalikan stok otomatis. — `inventory.test.ts` (bahan yang masih layak dikembalikan lewat Penyesuaian stok dengan alasan)
- [x] Waste pending belum mengurangi stok; approval menghasilkan tepat satu mutasi. — `inventory.test.ts` (dua persetujuan bersamaan → tepat satu mutasi); `fase3.spec.ts`
- [x] Item `NEEDS_OWNER_SETUP` tidak bisa dipakai di BOM. — `inventory.test.ts` (ditolak `ITEM_NEEDS_SETUP`)
- [x] Karyawan tanpa izin tidak menerima data harga beli/HPP dari API. — `inventory.test.ts` ("daftar stok, detail, barang datang, dan waste tanpa harga/modal/nilai"); `fase3.spec.ts` (karyawan tidak melihat nilai stok maupun isian nominal)

**Tambahan yang ikut diuji:** kiriman ulang barang datang/penyesuaian dengan kunci yang sama tidak dobel; satuan berat tidak tetap wajib hasil timbang; nominal diisi belakangan → modal rata-rata dan koreksi HPP sesuai rumus (`packages/shared/test/inventory.test.ts`); foto nota hanya untuk pengunggah, Owner, atau yang berizin; stok ≤ minimum masuk daftar belanja sekali saja; pengajuan ditolak → barang kembali ke daftar; opname tidak menghitung penjualan setelah barang dihitung sebagai selisih; jumlah & nilai stok selalu sama dengan jumlah semua mutasi; buku stok dan dokumen tidak bisa dihapus langsung di database; tampilan ponsel tanpa geser ke samping.

## Fase 4 — Kas dan keuangan

Owner meminta melanjutkan dengan usulan aman lalu melaporkan yang kurang. Semua detail yang belum ditentukan blueprint tercatat sebagai PROPOSED **P34–P50** di [08](08-keputusan-yang-dibutuhkan.md).

| Deliverable | Keterangan |
|---|---|
| Buku kas laci | Owner memulai sekali dengan hitungan fisik. Uang seharusnya di laci dihitung ulang setiap saat dengan rumus §9.1: saldo awal + penjualan tunai − uang belanja/penggantian − refund (0) − penarikan Owner ± tambah/pindah uang |
| Kas kecil (uang belanja) | Ambil uang dari laci (siapa, berapa, untuk apa) → selesaikan (terpakai, sisa kembali, foto nota). Bayar langsung untuk jumlah pasti. Belanja bahan dinilai dari nota barang datang (tidak dobel) |
| Tambah / pindah uang, penarikan Owner | Pindah ke brankas/bank, tambah dari brankas/bank/modal Owner. Penarikan Owner hanya oleh Owner dan bukan biaya |
| Closing | Hitung uang fisik → cocok / kurang / lebih; selisih wajib alasan; saldo awal berikutnya = hitungan. Angka berubah sebelum disimpan → diminta cek ulang |
| Review selisih | Owner (atau yang diberi wewenang, bukan yang closing) me-review; baru setelah itu selisih masuk laba rugi. Pembayaran tablet offline yang masuk setelah closing menandai closing itu perlu dicek lagi |
| Penggantian uang (reimbursement) | Ajukan + foto, atau tautkan ke nota barang datang "dibayar dari: uang karyawan". Setujui (ubah nominal = alasan wajib, riwayat tersimpan) / tolak / bayar (kas laci, transfer, uang Owner) |
| Jurnal otomatis | Pembayaran, penjualan, mutasi stok, nominal nota, kas kecil, penggantian, uang laci, closing, review → jurnal seimbang, sekali saja. Aturan DP, kasbon, gaji sudah siap untuk Fase 5/6 |
| Laporan keuangan | Laba rugi (penjualan makanan/minuman, diskon, HPP, waste, pemakaian internal, selisih stok, biaya operasional per kategori, selisih kas), saldo akun, jurnal, unduh CSV |
| Pengaman data | Semua tabel kas/jurnal tidak bisa dihapus; closing, review, jurnal tidak bisa diubah; jurnal tidak seimbang ditolak database |
| Layar web | Menu **Kas & Keuangan** (tab Kas laci, Riwayat closing, Penggantian uang, Laporan keuangan sesuai izin) + daftar "Perlu tindakan" di Beranda |

**Acceptance test Fase 4 (§16 Keuangan):** semua lulus tes otomatis (status: dibangun, menunggu pemeriksaan Owner).
- [x] Pembelian persediaan tidak tercatat dua kali. — `apps/api/test/finance.test.ts` ("pembelian persediaan tidak tercatat dua kali: masuk persediaan, penampung & uang belanja kembali nol", "reimbursement nota barang datang: nominal mengikuti nota…"); `packages/shared/test/finance.test.ts` ("kas kecil untuk belanja bahan tidak dibebankan lagi; reimbursement nota juga tidak")
- [x] DP bukan penjualan langsung; kasbon bukan beban; penarikan Owner bukan biaya. — `packages/shared/test/finance.test.ts` ("DP bukan penjualan langsung", "kasbon bukan beban…", "penarikan Owner = prive (bukan biaya)…"); `finance.test.ts` ("penarikan Owner bukan biaya; kas laci di buku = hitungan fisik closing"). DP dan kasbon baru dipakai layar di Fase 5/6
- [x] Kas ekspektasi = rumus §9.1 untuk skenario uji. — `finance.test.ts` ("kas ekspektasi = rumus §9.1 untuk skenario uji": penjualan tunai, QRIS, kas kecil, nota, bayar langsung, penarikan Owner, pindah/tambah uang, bayar penggantian); browser `apps/web/e2e/fase4.spec.ts` (angka di layar setiap langkah)
- [x] Closing dengan selisih wajib alasan dan masuk antrean review. — `finance.test.ts` ("angka berubah sebelum disimpan → diminta cek ulang; selisih wajib alasan", "kasir tetap boleh closing; selisih masuk antrean review Owner…", "Owner me-review selisih"); `fase4.spec.ts`

**Tambahan yang ikut diuji:** akun tanpa izin lihat kas tidak menerima nominal kas laci; karyawan hanya melihat pengajuannya sendiri dan tidak bisa menyetujui; nominal diubah = alasan wajib, nominal awal tersimpan; pembayaran tunai tablet offline yang masuk setelah closing ditandai perlu dicek; setiap jurnal seimbang dan pembukuan ulang tidak menambah jurnal; CSV jurnal; data kas & jurnal tidak bisa dihapus/diubah langsung di database; laporan hanya untuk Owner/izin; tampilan ponsel tanpa geser ke samping.

## Fase 5 — Booking, karaoke, aset

Owner menjawab K2/K6/K9/K13 lalu meminta lanjut Fase 5. Angka dari blueprint (buffer 30 menit, H-1, DP 50%, minimum order Rp200.000, gratis 1 jam, peringatan 10 menit) dipakai apa adanya dan bisa diubah Owner di Pengaturan. Detail yang belum ditentukan tercatat sebagai PROPOSED **P51–P70** di [08](08-keputusan-yang-dibutuhkan.md). **Tarif ekstensi karaoke (TBD 3) dibiarkan kosong** sampai Owner mengisinya; **ambang DP hangus/dikembalikan (TBD 4)** diputuskan Owner per kasus.

| Deliverable | Keterangan |
|---|---|
| Jadwal booking | Daftar per tanggal (1 hari / 7 hari / 30 hari) dengan status Draft / Confirmed / Selesai / Dibatalkan, status persiapan (Belum / Sedang / Siap / Terlambat), dan status DP. Nomor booking `BK-YYMMDD-NN` |
| Buat / ubah / pindah booking | Meja tertentu, atau satu lantai penuh untuk acara/karaoke (minimal H-1, Owner bisa memberi pengecualian). Saran DP 50% dari estimasi tagihan. Aset portable bisa ikut dipesan. Pindah jadwal mengecek bentrok lebih dulu |
| DP & verifikasi | Catat DP (transfer ke Owner / QRIS / tunai di cafe) + foto bukti sebagai pendukung. Owner (atau yang diberi wewenang) memverifikasi → booking otomatis Confirmed dan slot dikunci. DP salah catat dibatalkan dengan alasan. Nomor DP `DP-YYMMDD-NN` |
| Kunci slot | Meja / lantai + semua mejanya / aset portable, dari jam mulai − 30 menit s.d. jam selesai. Bentrok ditolak aplikasi **dan** PostgreSQL |
| Hari H | Meja yang dipesan tampil "Dipesan" di layar Kasir dan tidak bisa dibuka tamu lain. "Pelanggan datang" membuka tagihan di meja booking dengan nama pemesan. Tombol "Pakai DP booking" di tagihan. Tagihan lunas → booking Selesai dan kunci dilepas. Pelanggan terlambat: tetap ditunggu atau lepas slot |
| Sisa DP & pembatalan | Owner memutuskan sisa DP: dikembalikan (tunai dari laci / transfer) atau hangus. Staf hanya membatalkan Draft tanpa DP. Kejadian/kompensasi dicatat dan disetujui Owner |
| Karaoke | Mulai karaoke pada tagihan yang terbuka (dari booking atau walk-in); minimum order dicek saat mulai (di bawah minimum: izin Owner + alasan). Timer gratis 1 jam, peringatan 10 menit sebelum habis, lewat waktu tetap berjalan (tidak diputus). Ekstensi 30/60/120 menit/lainnya dicatat sebelum mulai → biaya masuk tagihan (tanpa pajak/diskon). Selesai ditekan manual |
| Aset & kerusakan | Daftar aset awal (TV karaoke, speaker JBL portable, 4 mikrofon) diisi Owner satu tombol. Pakai/kembalikan aset portable (satu tempat dalam satu waktu). Lapor kerusakan + foto oleh semua akun. Owner mencatat tindakan, suku cadang, biaya, status (tidak bisa dipakai / sedang diperbaiki / selesai) |
| Keuangan | DP masuk "Uang muka pelanggan" (bukan penjualan). DP tunai masuk buku kas laci; pengembalian DP tunai mengurangi uang seharusnya di laci. DP hangus → "Pendapatan pembatalan booking". Ekstensi → "Pendapatan karaoke" (akun baru 4104), tampil di laba rugi |
| Pengaman data | Booking, DP, karaoke, aset, dan laporan kerusakan tidak bisa dihapus. Status hanya maju; DP tidak bisa diubah nominalnya; DP terpakai + dikembalikan + hangus tidak bisa melebihi DP terverifikasi; ekstensi tidak bisa diubah setelah tagihan lunas (dicek database) |
| Layar web | Menu **Booking & Karaoke** (tab Jadwal booking, Perlu tindakan, Karaoke, Aset & kerusakan; akun yang hanya bisa melapor melihat menu "Lapor kerusakan aset"), kartu "Aturan booking & karaoke" di Pengaturan (Owner), tugas booking di Beranda |

**Acceptance test Fase 5 (§16 Booking):** semua lulus tes otomatis (status: dibangun, menunggu pemeriksaan Owner).
- [x] Slot belum terkunci sebelum Confirmed. — `apps/api/test/booking.test.ts` ("Draft dibuat; slot belum dikunci", "database menolak bentrok, kunci untuk Draft, dan Confirmed tanpa DP")
- [x] Booking lantai penuh mencegah booking meja lantai 2 yang bentrok (dicegah oleh database). — `booking.test.ts` ("DP tunai masuk buku kas laci…; lantai 2 dikunci seluruhnya", "booking meja di lantai yang dipesan penuh ditolak; lantai lain boleh", "database menolak bentrok…": INSERT langsung ke database ditolak constraint `booking_locks_no_overlap`)
- [x] Buffer 30 menit diperiksa. — `booking.test.ts` ("buffer persiapan 30 menit ikut dikunci (§16)"); `packages/shared/test/booking.test.ts` ("booking yang mulai kurang dari 30 menit setelah booking lain selesai dianggap bentrok")
- [x] DP diterapkan sebagai pembayaran terdahulu, bukan diskon. — `booking.test.ts` ("DP dipakai sebagai pembayaran (bukan diskon); lunas → booking Selesai & kunci dilepas", "jurnal: penjualan diakui saat lunas; DP mengurangi liabilitas"); `packages/shared/test/booking.test.ts` ("DP tunai = liabilitas, bukan penjualan; dipakai bayar tagihan sebagai pembayaran terdahulu"); browser `apps/web/e2e/fase5.spec.ts` (tagihan Rp22.000 dilunasi dengan DP)
- [x] Speaker portable tidak bisa dibooking ganda. — `booking.test.ts` ("speaker portable dipakai di satu tempat dalam satu waktu", "aset portable ikut dipesan & dikunci bersama booking")

**Tambahan yang ikut diuji:** kirim ulang tidak membuat booking ganda; hanya Owner/wewenang yang memverifikasi DP transfer; DP terverifikasi di slot yang sudah diambil tetap Draft; minimal H-1 dan pengecualian hanya Owner; meja yang dipesan tidak bisa dibuka tamu lain; staf hanya membatalkan Draft tanpa DP; Owner wajib memutuskan seluruh sisa DP; terlambat → slot dilepas; karaoke di bawah minimum hanya dengan izin + alasan; tarif ekstensi kosong → staf ditolak; biaya ekstensi tanpa pajak/diskon dan masuk pendapatan karaoke; ekstensi salah catat dibatalkan dan tagihan dihitung ulang; hanya Owner mengubah daftar aset dan melihat biaya perbaikan; uang seharusnya di laci ikut DP tunai masuk dan pengembalian DP tunai; semua jurnal seimbang; tampilan ponsel tanpa geser ke samping.

## Fase 6 — HR dan payroll

Owner menjawab TBD 10–14 (G22–G26): rentang telat & potongan, lembur, jadwal kerja, dan tanggal gajian **diisi manual oleh Owner**; Akun Saya **boleh** dari HP pribadi; cara cek lokasi diserahkan ke tim teknis. **Tidak ada nominal yang diisi aplikasi**: selama aturan kosong, Owner mengetik nominal langsung di slip (boleh 0). Detail yang belum ditentukan tercatat sebagai PROPOSED **P71–P87** di [08](08-keputusan-yang-dibutuhkan.md).

| Deliverable | Keterangan |
|---|---|
| Pengaturan karyawan & gaji | Kartu "Karyawan & gaji" di Pengaturan (Owner): cara absen (tablet cafe / HP dengan GPS), titik lokasi cafe ("Pakai lokasi saya sekarang"), radius, akurasi GPS, batas absen pulang, rentang telat → potongan, potongan per hari tidak hadir, tarif lembur per jam, tanggal gajian, pengingat |
| Gaji pokok | Kartu "Gaji pokok" di halaman karyawan (Owner): nominal per bulan + berlaku mulai, riwayat perubahan tersimpan. Yang diberi wewenang "lihat gaji karyawan lain" bisa melihat (tercatat di jejak audit) |
| Jadwal kerja | Jadwal mingguan per karyawan (jam masuk–pulang atau libur per hari, berlaku mulai hari ini/nanti) + jadwal khusus satu hari. Tampilan minggu (Senin–Minggu) dengan tombol minggu lalu/depan |
| Absensi | Akun Saya → "Absen masuk" / "Absen pulang" dari tablet cafe terdaftar atau HP pribadi (GPS dalam radius). Telat dihitung dari jadwal. Lewat batas → "Belum absen pulang", diisi Owner/penanggung jawab dengan alasan. Papan absensi harian: belum absen pulang, hari kerja tanpa keterangan, catat izin/sakit/cuti/alpa (dibayar atau dipotong), absensi manual, keterangan telat, riwayat per karyawan |
| Lembur & bonus | Dicatat Owner per karyawan. Lembur: tanggal + durasi + nominal (saran dari tarif bila diisi). Bonus: bulan + nominal + alasan. Salah catat dibatalkan dengan alasan |
| Kasbon | Dicatat Owner (dari kas laci atau transfer), nomor `KB-YYMMDD-NN`, peringatan bila kasbon lama belum lunas atau total ≥ gaji pokok. Saldo per karyawan, riwayat, dan potongan per slip |
| Payroll | Buat payroll per bulan → slip Draft per karyawan aktif. Slip menghitung gaji pokok, lembur, bonus, telat, tidak hadir, tambahan/potongan lain, potongan kasbon. Komponen tanpa aturan wajib diisi Owner. "Setujui slip" per orang atau "Setujui N slip yang siap" → angka terkunci, jurnal dibuat. Bayar penuh dari kas laci atau transfer + foto bukti |
| Slip PDF | Unduh setelah disetujui (A4/kertas biasa): rincian pendapatan, potongan, kasbon, gaji bersih, status bayar |
| Akun Saya | Absen masuk/pulang, jadwal 7 hari, rekap absensi bulan ini, gaji pokok, sisa kasbon, slip (lihat + PDF) — **hanya data sendiri**. Di tablet bersama gaji & kasbon disembunyikan |
| Keuangan | Slip disetujui: beban gaji (5301), kasbon berkurang (1301), utang gaji (2106). Dibayar: utang gaji lunas dari laci/bank. Kasbon: piutang karyawan (bukan beban). Gaji/kasbon tunai tampil di buku kas laci tanpa nama karyawan; di jurnal digabung per hari bagi yang tidak berwenang payroll |
| Pengaman data | Data absensi, gaji, kasbon, dan payroll tidak bisa dihapus; riwayat gaji pokok hanya bisa ditambah; izin/lembur/bonus/kasbon hanya bisa dibatalkan dengan alasan; perubahan jadwal tercatat di jejak audit; jam masuk tidak bisa diubah; slip disetujui tidak bisa kembali ke Draft dan angkanya tidak bisa diubah; slip dibayar penuh; potongan kasbon tidak boleh melebihi sisa; bulan yang slipnya sudah disetujui terkunci (dicek database) |
| Layar web | Menu **Absensi & Jadwal** (tab Absensi, Jadwal kerja) dan **Gaji & Kasbon** (tab Slip gaji, Lembur & bonus, Kasbon), kartu di Pengaturan dan halaman karyawan, bagian absensi & gaji di Akun Saya, tugas karyawan & gaji di Beranda (tanpa nominal) |

**Acceptance test Fase 6 (§16 Payroll):** semua lulus tes otomatis (status: dibangun, menunggu pemeriksaan Owner).
- [x] Slip hanya terbuka untuk pemilik data dan akun berwenang. — `apps/api/test/hr.test.ts` ("slip Draft tidak terlihat oleh karyawan; slip orang lain tidak pernah terlihat", "karyawan melihat slipnya sendiri (setelah disetujui) dan mengunduh PDF; tidak di tablet bersama", "gaji pokok: … payroll.view_all bisa (dicatat)"); browser `apps/web/e2e/fase6.spec.ts` ("karyawan melihat slip & kasbon miliknya di HP…", "tablet bersama: data gaji tidak dibuka, bahkan untuk Owner…")
- [x] Gaji dibayar penuh (tidak bisa parsial). — `hr.test.ts` ("dibayar penuh (tidak parsial); jurnal: beban gaji, kasbon, utang gaji", "bayar dari kas laci: buku kas berkurang, catatan tanpa nama"); constraint database `paid_amount = net_pay`; `fase6.spec.ts` (slip Rp2.940.000 dibayar lewat transfer)
- [x] Akun karyawan tidak bisa melihat data karyawan lain. — `hr.test.ts` ("gaji pokok: Owner mengisi; karyawan lain & kasir tidak bisa melihat…", "karyawan biasa tidak bisa membuka papan absensi", "slip … orang lain tidak pernah terlihat"); `fase6.spec.ts` (halaman /gaji tertutup, API payroll & kasbon menjawab 403)
- [x] Kasbon hanya berkurang lewat potongan payroll. — `hr.test.ts` ("disetujui: angka dibekukan, kasbon berkurang, bulan itu terkunci": saldo turun hanya saat slip disetujui; kasbon yang sudah dipotong tidak bisa dibatalkan; "Penjaga database absensi": nominal kasbon tidak bisa diubah langsung di database); `packages/shared/test/hr.test.ts` ("kasbon: ada saldo → potongan wajib diisi (boleh 0) dan tidak boleh melebihi saldo"). Pembatalan hanya untuk kasbon salah catat yang belum dipotong

**Tambahan yang ikut diuji:** pengaturan bawaan tanpa nominal; data gaji ditolak di tablet bersama walau yang login Owner; jadwal mingguan tidak berlaku mundur; absen dari HP ditolak bila titik cafe belum dipasang, terlalu jauh, atau GPS tidak akurat; telat dihitung dari jadwal; tidak bisa absen dua kali; absen di tablet cafe tanpa GPS; lupa absen pulang diisi penanggung jawab (bukan diri sendiri); hari kerja tanpa absensi tidak otomatis alpa dan menahan persetujuan; lembur, bonus, kasbon hanya Owner; nominal tidak dikarang (telat tanpa aturan & kasbon wajib diisi); "setujui yang siap" melewati slip yang belum siap; jurnal gaji digabung per hari untuk pembaca tanpa wewenang payroll; beranda Owner tanpa nominal; data HR tidak bisa dihapus/diubah langsung di database; tampilan ponsel tanpa geser ke samping.

## Fase 7 — Go-live

Fase ini tidak menambah modul baru dan **tidak mengubah struktur database** (tidak ada migrasi). Isinya: menguji semua yang sudah dibangun seperti saat dipakai sungguhan, menambah alat pemeriksaan untuk Owner, dan menyiapkan hari H. Keputusan sementara tercatat sebagai PROPOSED **P88–P95** di [08](08-keputusan-yang-dibutuhkan.md). Checklist hari H dan rencana kembali ke versi lama: [go-live.md](../go-live.md).

| Deliverable | Keterangan |
|---|---|
| Uji keamanan | Tes otomatis atas **semua** endpoint API (daftar endpoint dicocokkan dengan aturan aksesnya): tanpa login → 401, tanpa izin → 403, input/ID rusak tidak pernah membuat server error, pesan error tanpa detail internal, header keamanan di setiap respons, cookie HttpOnly + SameSite=Strict + Secure, password & PIN tersimpan sebagai hash Argon2id. Endpoint publik hanya yang memang disengaja |
| Cek Data (rekonsiliasi) | Menu **Cek Data** (Owner): mencocokkan total tagihan dengan item & pembayaran, stok dengan riwayat mutasi, saldo persediaan & kas laci di jurnal dengan sumbernya, DP, gaji & kasbon, keseimbangan jurnal, dan antrean tablet. Hasil: Cocok / Perlu dicek / Tidak cocok + rincian. Tidak mengubah data. Juga bisa dijalankan di server (`check-data`, kode keluar 1 bila ada yang tidak cocok) |
| Backup & pemulihan | Pemulihan dibandingkan per tabel (81 tabel) dengan database asal + Cek Data atas hasil pulih. `restore-test.sh` untuk latihan bulanan. Latihan backup → pulih → login berjalan otomatis di CI. Setelah pulih, statistik database diperbarui (`ANALYZE`) supaya layar tidak lambat |
| Performa | Aplikasi dipecah per halaman (unduhan pertama 1.018 KB → 721 KB). Uji data setahun (`apps/api/scripts/perf-volume.ts`): pembukuan jurnal 12× lebih cepat (dikirim per kelompok), antrean dapur/bar dan foto data tablet tidak lagi membesar terus (item lunas yang tidak dicentang keluar dari antrean setelah 12 jam, P88) |
| Cek Tablet | Menu **Cek Tablet** (Owner & Tablet POS): penyimpanan, kunci keamanan, aplikasi tersimpan, data offline tidak dihapus otomatis, ruang kosong, koneksi, jam tablet, pendaftaran, data kasir offline, skor kecepatan, ukuran layar. Masing-masing Siap / Perlu dicek / Belum siap + apa yang perlu dilakukan (P90) |
| Panduan bergambar | Menu **Panduan** (semua akun): langkah singkat bergambar per peran — Semua karyawan, Kasir, Dapur & bar, Stok & gudang, Supervisor, Owner; tiap orang hanya melihat bagian sesuai tugasnya. Gambar dari uji otomatis (data contoh). Versi cetak: [docs/panduan/Panduan-The-Five.md](../panduan/Panduan-The-Five.md) |
| Checklist & rollback | [go-live.md](../go-live.md): H-7 s.d. H-1, hari H, minggu pertama, kembali ke versi lama (diuji: 8 detik), server mati (nota darurat, P94), kembali ke cara lama, target RPO/RTO (P93) |

**Acceptance Fase 7:** semua lulus tes otomatis (status: **disetujui Owner 14 Des 2026**; pemasangan di server sungguhan menunggu keputusan di go-live.md §0).
- [x] Uji keamanan menyeluruh. — `apps/api/test/security.test.ts` (15 tes: inventaris endpoint, 401/403 untuk semua endpoint, input rusak tanpa 500, error tanpa bocoran, header, cookie, hash Argon2id)
- [x] Uji backup/restore terakhir. — `infra/scripts/ci-backup-drill.sh` (CI: backup → pulih ke database baru → 81 tabel identik → Cek Data cocok → login); `infra/scripts/restore-test.sh`; latihan manual: pulih 26 detik, kembali ke versi lama 8 detik
- [x] Uji performa (tablet lambat & data banyak). — CPU 4× lebih lambat + Wi-Fi 10 Mbps: tambah menu ± 0,13 detik, kirim pesanan ± 0,4 detik. Data setahun (54.750 tagihan, 219.000 item): layar kasir 39 ms (21 KB), foto data tablet 81 ms (44 KB), laporan keuangan setahun 0,25 detik, Cek Data 1,1 detik, pembukuan jurnal pertama 19,6 detik lalu 0,15 detik; `apps/api/test/pos.test.ts` ("item belum dicentang dari tagihan lunas hilang dari antrean & foto tablet setelah PAID_QUEUE_HOURS jam"); `packages/shared/test/pos-local.test.ts`
- [x] Simulasi offline seharian. — `apps/web/e2e/fase7.spec.ts` ("simulasi sehari tanpa internet: 30 tagihan, refresh & buka ulang aplikasi, internet putus-sambung saat kirim → tidak ada yang ganda atau hilang"), lalu Cek Tablet di tablet yang sama: 0 belum siap
- [x] Rekonsiliasi audit. — `apps/api/test/data-check.test.ts` (10 tes: data yang diubah tanpa lewat aplikasi terdeteksi "tidak cocok"; aman diulang; perintah server); `fase7.spec.ts` ("Owner: Cek Data atas seluruh data uji fase 0–6 → tidak ada yang tidak cocok", "Staf tidak melihat menu Cek Data")
- [x] Pelatihan staf (panduan singkat bergambar). — `fase7.spec.ts` ("Panduan: staf melihat bagian sesuai tugasnya dan gambarnya tampil", "Panduan: Owner melihat semua bagian"). Pelatihan langsung dengan staf: dijadwalkan Owner (go-live.md §1)
- [x] Checklist go-live & rencana rollback. — [go-live.md](../go-live.md); rollback diuji dengan latihan di atas

**Belum bisa diuji dari sini (perlu perangkat & server asli):** tablet kasir sungguhan (jalankan Cek Tablet di tiap tablet), printer struk (K6), VPS & domain (K2), lokasi backup di luar VPS, staging terpisah. Semua tercantum di go-live.md §0.

### Pemeriksaan menyeluruh semua fitur (15 Des 2026)

Permintaan Owner: "cek semua fitur jangan sampai ada kecacatan". Yang dijalankan:

| Pemeriksaan | Hasil |
|---|---|
| Semua tes otomatis (sebelum perbaikan) | Lulus: 143 tes shared, 230 tes API, 49 tes browser |
| Semua halaman × 5 peran (Owner, Supervisor, Kasir, Stok, Karyawan) × tablet & ponsel = 430 halaman, dicatat: error di layar/console, jawaban server gagal, halaman melebar ke samping, teks "undefined/NaN" | 0 masalah teknis. Dari tangkapan layar ditemukan **cacat 1** (di bawah) |
| Alamat halaman dengan ID tidak dikenal/rusak | Semua menampilkan pesan "tidak ditemukan"/"tidak valid", tidak ada layar kosong |
| Simulasi operasional acak (`apps/api/test/simulation.test.ts`): 160 tagihan (CI) dan 9 × 300 tagihan dengan urutan acak berbeda — buka meja/takeaway, pesanan bertahap, batal sebagian, diskon item/tagihan, hapus diskon, pindah meja, tunai/QRIS/split, QRIS diverifikasi/dibatalkan, batal bayar, tagihan Rp0, batal tagihan, pajak dinyalakan & diganti di tengah hari, resep diganti di tengah hari, barang datang, waste, kas kecil, uang keluar/masuk laci, closing | Setiap langkah cocok dengan hitungan model terpisah (total, diskon, pajak, sisa bayar, status, meja); aturan penolakan sama persis; dashboard, kas laci, stok bahan, dan laporan keuangan cocok; **Cek Data: 0 tidak cocok** |
| Nilai batas (96 percobaan): harga Rp0/Rp1/Rp1 miliar/lebih, jumlah 0/1/99/100, 60/61 baris pesanan, tagihan > Rp1 miliar, persen 0,001/0,01/100,01, uang diterima kurang, kas/kasbon/gaji negatif/pecahan/terlalu besar, stok 0/negatif/sangat besar/desimal, teks 20.000 huruf, emoji, kode HTML/SQL, JSON rusak | Semua ditolak/diterima dengan benar, angka besar aman (tidak meluap). Ditemukan **cacat 2** (di bawah) |
| Syarat wajib blueprint §16 | Semua punya tes; nama tes yang dirujuk di dokumen ini dicek otomatis masih ada |

**Cacat yang ditemukan dan sudah diperbaiki:**
1. **Papan kasir di HP/komputer (bukan Tablet POS) selalu menulis "0 item" untuk takeaway, dan tanda "QRIS" (menunggu verifikasi) tidak pernah muncul** di kotak meja/takeaway. Penyebab: kueri ringkasan merujuk kolom yang salah. Tablet POS tidak terdampak (menghitung dari data di tablet). Dikunci tes di `pos.test.ts`.
2. **Teks yang membawa karakter tak terlihat NUL** (bisa terbawa saat menempel teks dari aplikasi lain) membuat server menjawab error, dan bila dari tablet offline, **antrean sinkron tablet macet** (dikirim ulang terus). Sekarang karakter itu dibuang di tablet sebelum aksi ditandatangani dan di server sebelum diperiksa; kiriman tablet versi lama yang masih membawanya ditolak jelas dan tampil di Sinkron Tablet. Dikunci tes di `security.test.ts`, `sync.test.ts`, `packages/shared/test/shared.test.ts`.

## Catatan urutan

Blueprint menempatkan Kas (Fase 4) setelah Inventaris (Fase 3). Bagian kas laci sederhana (saldo awal + penerimaan tunai POS + closing) bisa saya majukan ke Fase 1–2, karena kasir langsung membutuhkannya saat POS dipakai. Ini **usulan**; urutan tetap mengikuti blueprint kecuali Owner menyetujui perubahan.
