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
| Pendaftaran Tablet POS | Token perangkat, bisa dicabut Owner |
| Service Worker + cache | Aset aplikasi, menu, harga, meja, pengguna terotorisasi |
| IndexedDB outbox | Semua aksi POS lewat outbox (online maupun offline) |
| Endpoint sinkron idempoten | Batch, urutan per perangkat, hasil per event |
| Status & penanganan konflik | Indikator, daftar konflik, layar penyelesaian untuk Owner |
| Tes ketahanan | Playwright: refresh, tab ditutup, restart, putus saat upload, retry, sinkron parsial |

**Acceptance test Fase 2 (§16 Offline):**
- [ ] POS tetap bisa dibuka tanpa internet.
- [ ] Transaksi bertahan setelah refresh dan restart tablet.
- [ ] Retry tidak menggandakan transaksi.
- [ ] Outbox tidak hilang saat sinkron parsial.
- [ ] Konflik tidak menimpa data; muncul untuk diperiksa.
- [ ] QRIS offline tidak otomatis lunas.
- [ ] Perangkat selain Tablet POS tidak diklaim bisa offline.

## Fase 3 — Inventaris dan pembelian

Item stok + approval setup, satuan & konversi, penerimaan barang, BOM berversi, pengurangan stok saat order dikirim, waste/internal use, minimum stock, shopping list, purchase request, penerimaan pembelian, stock opname (setelah TBD 9 diputuskan).

**Acceptance test:**
- [ ] Stok berkurang saat order dikirim, sesuai BOM versi saat itu.
- [ ] Pembatalan tidak mengembalikan stok otomatis.
- [ ] Waste pending belum mengurangi stok; approval menghasilkan tepat satu mutasi.
- [ ] Item `NEEDS_OWNER_SETUP` tidak bisa dipakai di BOM.
- [ ] Karyawan tanpa izin tidak menerima data harga beli/HPP dari API.

## Fase 4 — Kas dan keuangan

Estimasi kas laci real-time, kas kecil, closing harian, reimbursement, jurnal otomatis (DP, pembelian, HPP, kasbon, gaji, penarikan Owner), laporan setelah metode costing disepakati (TBD 7).

**Acceptance test:**
- [ ] Pembelian persediaan tidak tercatat dua kali.
- [ ] DP bukan penjualan langsung; kasbon bukan beban; penarikan Owner bukan biaya.
- [ ] Kas ekspektasi = rumus §9.1 untuk skenario uji.
- [ ] Closing dengan selisih wajib alasan dan masuk antrean review.

## Fase 5 — Booking, karaoke, aset

Kalender booking, DP + verifikasi, booking meja vs lantai penuh, buffer 30 menit, persiapan, timer + ekstensi karaoke, aset, laporan kerusakan, perbaikan.

**Acceptance test (§16 Booking):**
- [ ] Slot belum terkunci sebelum Confirmed.
- [ ] Booking lantai penuh mencegah booking meja lantai 2 yang bentrok (dicegah oleh database).
- [ ] Buffer 30 menit diperiksa.
- [ ] DP diterapkan sebagai pembayaran terdahulu, bukan diskon.
- [ ] Speaker portable tidak bisa dibooking ganda.

## Fase 6 — HR dan payroll

Profil, jadwal, absensi dengan validasi lokasi (TBD 14), telat/potongan (TBD 10), lembur (TBD 11), bonus, kasbon, payroll, pembayaran, slip PDF, Akun Saya.

**Acceptance test (§16 Payroll):**
- [ ] Slip hanya terbuka untuk pemilik data dan akun berwenang.
- [ ] Gaji dibayar penuh (tidak bisa parsial).
- [ ] Akun karyawan tidak bisa melihat data karyawan lain.
- [ ] Kasbon hanya berkurang lewat potongan payroll.

## Fase 7 — Go-live

Uji keamanan, uji backup/restore terakhir, uji performa di tablet asli, simulasi offline seharian, rekonsiliasi audit, pelatihan staf (panduan singkat bergambar), checklist go-live, rencana rollback.

## Catatan urutan

Blueprint menempatkan Kas (Fase 4) setelah Inventaris (Fase 3). Bagian kas laci sederhana (saldo awal + penerimaan tunai POS + closing) bisa saya majukan ke Fase 1–2, karena kasir langsung membutuhkannya saat POS dipakai. Ini **usulan**; urutan tetap mengikuti blueprint kecuali Owner menyetujui perubahan.
