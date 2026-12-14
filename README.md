# The Five POS + Mini-ERP (Cafe POS)

Aplikasi kasir (POS) dan Mini-ERP untuk cafe: PWA tablet-first dengan offline mode di satu tablet POS, data utama di VPS.

> **Status: Fase 7 (persiapan go-live) selesai dan disetujui Owner (14 Des 2026).** Semua fase blueprint sudah dibangun. Pemasangan di server sungguhan menunggu keputusan Owner yang tersisa (VPS & domain, lokasi backup, printer, staging, tanggal go-live). Checklist hari H: [**docs/go-live.md**](docs/go-live.md). Spek VPS hasil uji: [**docs/kebutuhan-server.md**](docs/kebutuhan-server.md). Hasil cek keamanan: [**docs/keamanan.md**](docs/keamanan.md).
>
> Fase 7 berisi: **uji keamanan** atas semua endpoint, menu **Cek Data** (Owner) yang mencocokkan ulang tagihan, stok, kas, jurnal, DP, gaji, dan antrean tablet, **uji backup & pemulihan** menyeluruh (81 tabel identik, latihan otomatis di CI), **uji performa** dengan tablet lambat dan data setahun (54.750 tagihan), **simulasi sehari tanpa internet**, menu **Cek Tablet** untuk memeriksa kesiapan setiap tablet, menu **Panduan** bergambar per tugas (versi cetak: [docs/panduan/Panduan-The-Five.md](docs/panduan/Panduan-The-Five.md)), serta **checklist go-live dan rencana rollback** yang sudah diuji.
>
> Fase 6 berisi: **gaji pokok** per karyawan dengan riwayat, **jadwal kerja** mingguan + jadwal khusus per hari, **absen masuk/pulang** dari tablet cafe atau HP pribadi dengan **GPS dalam radius** cafe, telat dihitung dari jadwal, "belum absen pulang" yang diisi penanggung jawab, **izin/sakit/cuti/alpa** (dibayar atau dipotong, tanpa alpa otomatis), **lembur & bonus** oleh Owner, **kasbon** dengan peringatan, **payroll bulanan** per slip (nominal yang aturannya kosong diisi Owner, tidak dikarang), persetujuan yang mengunci angka dan membuat jurnal, **bayar penuh** dari kas laci atau transfer, **slip PDF**, dan **Akun Saya** yang hanya menampilkan data milik sendiri. Data gaji tidak pernah dibuka di tablet bersama, termasuk untuk Owner.
>
> Fase 5 berisi: **jadwal booking** meja atau satu lantai penuh (acara/karaoke, minimal H-1), **DP** yang dicatat lalu **diverifikasi** Owner sebelum booking Confirmed, **kunci slot** termasuk 30 menit persiapan yang dijaga database (tidak bisa booking ganda), status persiapan, meja "Dipesan" di layar kasir, **"Pakai DP booking"** sebagai pembayaran (bukan diskon), keputusan sisa DP oleh Owner (dikembalikan / hangus), **karaoke** dengan minimum order, timer gratis + peringatan tanpa pemutusan otomatis, ekstensi berbayar yang masuk tagihan (tarif diisi Owner), serta **aset & laporan kerusakan** dengan foto dan catatan perbaikan Owner. DP masuk sebagai uang muka (bukan penjualan) dan DP tunai ikut buku kas laci.
>
> Fase 4 berisi: **buku kas laci** yang menghitung uang seharusnya di laci (rumus §9.1), **uang belanja/kas kecil** dengan siapa yang mengambil dan sisa yang kembali, tambah/pindah uang dan **penarikan Owner**, **closing** dengan selisih wajib alasan dan **review Owner**, **penggantian uang karyawan** (foto bukti, ubah nominal dengan alasan, bayar), **jurnal otomatis** yang selalu seimbang dan tidak dobel, serta **laporan keuangan** (laba rugi, saldo akun, jurnal, unduh CSV). Data kas dan jurnal tidak bisa dihapus atau diubah.
>
> Fase 3 berisi: daftar **stok** dengan satuan fleksibel (beli per kg/karton, pakai per gram/ml), **resep** per menu yang disetujui Owner, stok berkurang otomatis saat pesanan dikirim ke dapur/bar (tidak diblokir walau stok kurang, ada peringatan), **barang datang** dengan foto nota (karyawan isi barang & jumlah, Owner isi nominal), **waste** & pemakaian internal dengan persetujuan, **daftar belanja** otomatis dari batas minimum + pengajuan pembelian, **stock opname** dengan selisih yang harus disetujui, **modal rata-rata bergerak** (HPP per menu), riwayat stok yang tidak bisa dihapus, dan data modal yang hanya dikirim ke akun berizin.
>
> Fase 2 berisi: satu **Tablet POS offline** yang tetap bisa dipakai kasir saat internet mati (pesan, antrean, batal, diskon, bayar tunai, cetak), masuk dengan PIN tanpa internet, antrean di tablet yang terkirim otomatis dan aman dikirim ulang (tidak dobel), QRIS nonaktif saat offline, penanda sinkron (online/offline, antrean, sinkron terakhir), menu **Sinkron Tablet** untuk Owner memeriksa konflik tanpa ada data yang ditimpa, serta status tablet di menu Tablet POS dan Laporan.
>
> Fase 1 berisi: meja & lantai, menu & riwayat harga, layar kasir terpadu (meja | tagihan | antrean makanan & minuman), pesanan tambahan, pindah meja, takeaway, batal item dengan alasan, diskon dengan alasan, bayar tunai (kembalian tanpa pembulatan), QRIS yang dicek manual, split, cetak tagihan/struk 58/80 mm dengan tanda cetak ulang, riwayat hanya-baca, laporan penjualan harian & laporan pembatalan, Tablet POS bersama dengan PIN ganti pengguna.
>
> Fase 0 (fondasi) berisi: pendaftaran Owner pertama, login aman, akun karyawan dengan password sementara, hak akses, sesi login yang bisa dicabut, catatan aktivitas yang tidak bisa diubah, pengaturan, PWA, Docker + HTTPS, dan backup harian terenkripsi yang sudah diuji pemulihannya.
>
> Keputusan sementara yang perlu dicek Owner: [08 — PROPOSED Fase 1](docs/analisis/08-keputusan-yang-dibutuhkan.md#keputusan-sementara-di-fase-1-proposed--mohon-dicek-owner), [PROPOSED Fase 2](docs/analisis/08-keputusan-yang-dibutuhkan.md#keputusan-sementara-di-fase-2-proposed--mohon-dicek-owner), [PROPOSED Fase 3](docs/analisis/08-keputusan-yang-dibutuhkan.md#keputusan-sementara-di-fase-3-proposed--mohon-dicek-owner), [PROPOSED Fase 4](docs/analisis/08-keputusan-yang-dibutuhkan.md#keputusan-sementara-di-fase-4-proposed--mohon-dicek-owner), [PROPOSED Fase 5](docs/analisis/08-keputusan-yang-dibutuhkan.md#keputusan-sementara-di-fase-5-proposed--mohon-dicek-owner), [PROPOSED Fase 6](docs/analisis/08-keputusan-yang-dibutuhkan.md#keputusan-sementara-di-fase-6-proposed--mohon-dicek-owner), dan [PROPOSED Fase 7](docs/analisis/08-keputusan-yang-dibutuhkan.md#keputusan-sementara-di-fase-7-proposed--mohon-dicek-owner).

## Isi repository

| Lokasi | Isi |
|---|---|
| [`docs/blueprint/`](docs/blueprint/Blueprint_Cafe_POS_Mini_ERP_v2.md) | Blueprint v2.0 dari Owner (sumber kebutuhan) |
| [`docs/analisis/01-ringkasan-sistem.md`](docs/analisis/01-ringkasan-sistem.md) | Pemahaman sistem, CONFIRMED vs TBD |
| [`docs/analisis/02-usulan-stack.md`](docs/analisis/02-usulan-stack.md) | Usulan teknologi dan alasannya |
| [`docs/analisis/03-diagram-arsitektur-workflow.md`](docs/analisis/03-diagram-arsitektur-workflow.md) | Diagram arsitektur, setup Owner, POS online/offline, booking, inventaris, payroll |
| [`docs/analisis/04-erd-database.md`](docs/analisis/04-erd-database.md) | ERD dan rancangan database |
| [`docs/analisis/05-role-permission-privasi.md`](docs/analisis/05-role-permission-privasi.md) | Matriks role, approval, privasi |
| [`docs/analisis/06-risiko-teknis.md`](docs/analisis/06-risiko-teknis.md) | Risiko teknis dan penanganannya |
| [`docs/analisis/07-fase-deliverable-acceptance.md`](docs/analisis/07-fase-deliverable-acceptance.md) | Fase, deliverable, acceptance test |
| [`docs/analisis/08-keputusan-yang-dibutuhkan.md`](docs/analisis/08-keputusan-yang-dibutuhkan.md) | **Pertanyaan untuk Owner** |
| [`docs/runbook.md`](docs/runbook.md) | **Panduan operasional**: pasang di VPS, domain/HTTPS, Owner pertama, tablet kasir & PIN, kasir saat internet mati, cetak struk, pemakaian harian stok/kas/booking & karaoke/absensi & gaji, Cek Data & Cek Tablet, backup/restore, update, rollback, pemulihan akun Owner |
| [`docs/kebutuhan-server.md`](docs/kebutuhan-server.md) | **Spek VPS** hasil uji beban dengan data setahun: rekomendasi, disk, kuota internet |
| [`docs/keamanan.md`](docs/keamanan.md) | **Hasil pemeriksaan keamanan**, celah yang sudah ditutup, dan yang perlu dilakukan Owner |
| [`docs/go-live.md`](docs/go-live.md) | **Checklist go-live**: H-7 s.d. H-1, hari H, minggu pertama, rencana rollback, target pemulihan, hasil uji Fase 7 |
| [`docs/panduan/`](docs/panduan/Panduan-The-Five.md) | Panduan staf bergambar per tugas (versi cetak dari menu Panduan; dibuat ulang dengan `cd apps/web && npx tsx scripts/export-guide.ts`) |
| [`design-system/`](design-system/README.md) | Design system warna dasar #FDEB9E: token, panduan, pratinjau visual |
| `apps/api/` | Server API (Node.js + Fastify + PostgreSQL). Migrasi database berversi di `apps/api/drizzle/` |
| `apps/web/` | Tampilan web/PWA (React). Mesin offline (IndexedDB + antrean sinkron) di `apps/web/src/offline/`. Tes browser di `apps/web/e2e/` |
| `packages/shared/` | Aturan bersama server & tampilan: daftar izin, validasi isian, bentuk data |
| `infra/`, `compose.yaml`, `Dockerfile` | Docker Compose, Caddy (HTTPS), layanan backup (restic), skrip update |
| `.github/workflows/ci.yml` | Pemeriksaan otomatis di GitHub: typecheck, tes, build, Docker, pemindai secret |

## Melihat pratinjau tampilan

Buka `design-system/preview.html` di browser (cukup klik dua kali file-nya setelah diunduh).

## Untuk pengembang

Kebutuhan: Node.js 22, PostgreSQL 16 (lokal), npm.

1. Pasang dependensi:

   ```bash
   npm ci
   ```

2. Buat database lokal (contoh nama: `pos_dev`, `pos_test`, `pos_e2e`), lalu buat file `apps/api/.env` (tidak masuk git):

   ```bash
   DATABASE_URL=postgres://USER:PASSWORD@127.0.0.1:5432/pos_dev
   SETUP_TOKEN=kode-setup-lokal
   TEST_DATABASE_URL=postgres://USER:PASSWORD@127.0.0.1:5432/pos_test
   E2E_DATABASE_URL=postgres://USER:PASSWORD@127.0.0.1:5432/pos_e2e
   ```

   Database tes **dikosongkan** setiap kali tes berjalan, jadi namanya wajib berakhiran `_test` atau `_e2e` (tes menolak berjalan di database lain).

3. Jalankan server API dan tampilan web (dua terminal):

   ```bash
   npm run dev:api
   ```

   ```bash
   npm run dev:web
   ```

   Buka `http://localhost:5173`.

### Menjalankan tes

```bash
npm run typecheck && npm test
```

Tes browser (Playwright) memakai hasil build produksi:

```bash
npm run build && npm run e2e
```

### Mengubah warna/token desain

Ubah `design-system/tokens.json`, lalu:

```bash
npm run tokens
```

### Mengubah struktur database

Ubah `apps/api/src/db/schema.ts`, lalu buat file migrasi baru (jangan mengedit migrasi lama yang sudah dipakai):

```bash
npm run db:generate
```
