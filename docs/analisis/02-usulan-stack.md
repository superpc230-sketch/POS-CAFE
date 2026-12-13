# 02 — Usulan Stack Teknologi (PROPOSED)

> Status: **usulan, menunggu persetujuan Owner.**

## Ringkasan untuk Owner

| Bagian | Pilihan | Alasan praktis |
|---|---|---|
| Bahasa pemrograman | **TypeScript** di seluruh aplikasi | Satu bahasa untuk tablet dan server: aturan hitung (total, pajak, kembalian) ditulis sekali dan dipakai di keduanya, jadi hasil offline dan online selalu sama. |
| Tampilan (frontend) | **React + Vite**, PWA via **vite-plugin-pwa (Workbox)** | Standar industri untuk PWA offline; banyak pengembang menguasainya, jadi mudah dirawat orang lain nanti. |
| Penyimpanan offline | **IndexedDB lewat Dexie.js** | Wajib menurut blueprint §1.3; Dexie membuat IndexedDB aman dipakai (transaksi, versi skema). |
| Server (backend) | **Node.js + Fastify** | Ringan (hemat RAM VPS), cepat, validasi input bawaan. |
| Database | **PostgreSQL 16** | Paling aman untuk data uang: transaksi atomik, constraint, dan fitur yang mencegah booking bentrok langsung di database. |
| Akses database & migrasi | **Drizzle ORM + drizzle-kit** | Migrasi berversi (blueprint §0.7); skema ditulis dalam TypeScript. |
| Validasi | **Zod** (dipakai bersama frontend & backend) | Satu definisi aturan input untuk kedua sisi. |
| Login | Sesi di database + cookie `HttpOnly`/`Secure`, hash **Argon2id** | Sesi bisa dicabut Owner kapan saja (§1.4, §2.3). |
| Penyajian & HTTPS | **Caddy** | Sertifikat HTTPS otomatis dan perpanjangan sendiri; konfigurasi sederhana. |
| Pengemasan | **Docker Compose** | Satu perintah untuk menjalankan semua bagian; staging dan production identik. |
| Backup | **pg_dump** terjadwal + **restic** ke penyimpanan di luar VPS | Backup terenkripsi, ada versi harian, dan bisa diuji pemulihannya. |
| Tes | **Vitest** (logika), **Playwright** (simulasi tablet, offline, restart) | Playwright bisa mensimulasikan internet putus dan refresh, sesuai §1.3. |

## Biaya VPS

Perkiraan kebutuhan: **2 vCPU, 4 GB RAM, 40–80 GB SSD** untuk production (app + database + Caddy). Staging bisa berjalan di VPS yang sama sebagai proyek Docker terpisah dengan database terpisah, atau VPS kecil kedua (1 vCPU/2 GB) jika anggaran memungkinkan. Harga VPS dan penyedianya belum saya tentukan (TBD T3); pilihan ada di tangan Owner.

Penyimpanan backup di luar VPS (object storage S3-compatible) dibutuhkan supaya data selamat jika VPS rusak. Penyedianya juga keputusan Owner.

## Latensi dan error (pertanyaan Owner, 13 Des 2026)

**Apakah akan terasa lambat (latensi)?**

| Situasi | Yang terjadi |
|---|---|
| Kasir menekan tombol di tablet POS | Data **disimpan dulu di tablet**, baru dikirim ke server di belakang layar. Tombol terasa langsung merespons, tidak menunggu internet. |
| Pengiriman tablet → server | Bergantung pada internet cafe dan lokasi VPS. Karena itu VPS sebaiknya berada di **data center Jakarta atau Singapura**, bukan Amerika/Eropa. |
| Owner membuka dashboard dari HP | Sama seperti membuka situs web biasa. Angka mengikuti data terakhir yang sudah dikirim tablet; jika internet cafe putus, dashboard menampilkan waktu sinkron terakhir. |
| Internet cafe lambat atau putus | POS tetap jalan (mode offline). Yang tertunda hanya pengiriman ke server. |

Pilihan bahasa pemrograman (TypeScript, PostgreSQL) hampir tidak berpengaruh pada kecepatan yang dirasakan. Faktor terbesar adalah jarak ke VPS dan kualitas internet. Desain "simpan di tablet dulu" dipilih justru agar kasir tidak bergantung pada keduanya.

**Apakah akan ada error?**

Tidak ada aplikasi yang bebas bug. Yang bisa dijamin adalah error tidak merusak data dan cepat ketahuan:

1. **Tes otomatis** untuk setiap aturan penting (setup Owner sekali, hak akses, perhitungan uang, transaksi ganda) dijalankan setiap kali kode berubah.
2. **Staging**: setiap perubahan dicoba di salinan terpisah sebelum dipasang di aplikasi yang dipakai cafe.
3. **Transaksi database atomik**: penyimpanan berhasil seluruhnya atau tidak sama sekali. Tidak ada pembayaran yang tersimpan setengah.
4. **Outbox + coba ulang otomatis**: jika server sedang bermasalah, tablet menyimpan transaksi dan mengirim ulang nanti, tanpa transaksi ganda.
5. **Catatan aktivitas (audit log) dan log error server**: jika ada masalah, bisa dilacak apa yang terjadi, kapan, dan oleh siapa.
6. **Backup harian + uji restore**: jika terjadi kerusakan terburuk, data bisa dikembalikan.

## Kenapa bukan pilihan lain

| Alternatif | Kenapa tidak dipilih |
|---|---|
| **Laravel (PHP) + Blade/Inertia** | Bagus dan populer di Indonesia, tapi logika offline tetap harus ditulis dalam JavaScript. Hasilnya dua bahasa dan aturan hitung ganda yang bisa berbeda hasil. |
| **Next.js (SSR)** | Fitur render di server tidak berguna untuk POS offline dan menambah kerumitan Service Worker. SPA biasa lebih cocok. |
| **Firebase/Supabase (BaaS)** | Bertentangan dengan keputusan "data utama di VPS" (A1) dan sulit diaudit penuh. |
| **Aplikasi native Android** | Blueprint meminta PWA; native menambah biaya distribusi dan perawatan. |
| **MySQL** | Bisa, tapi PostgreSQL punya *exclusion constraint* yang mencegah booking bentrok di tingkat database (§5). |
| **SQLite di server** | Cukup untuk satu cafe, tapi lemah untuk akses bersamaan dan ekspansi cabang. |

## Prinsip teknis yang mengikat

1. **Uang disimpan sebagai bilangan bulat Rupiah** (`BIGINT`). Tidak ada angka desimal untuk uang.
2. **ID dibuat di perangkat** dengan UUIDv7 (berurutan waktu), supaya transaksi offline sudah punya ID final sebelum sampai server.
3. **Setiap tabel bisnis punya `outlet_id`** sejak hari pertama, untuk ekspansi cabang (A7).
4. **Waktu disimpan dalam UTC**; ditampilkan sesuai zona waktu outlet (TBD T4).
5. **Snapshot saat transaksi**: nama item, harga, pajak, versi resep disalin ke baris transaksi.
6. **Tidak ada hapus permanen** untuk data keuangan; koreksi lewat reversal/void beralasan (§12).
7. **Hak akses diperiksa di server**, bukan hanya disembunyikan di tampilan.
8. **Secret di environment variable**, tidak pernah di repository (§1.4).

## Struktur repository (rencana)

```
pos-cafe/
├─ apps/
│  ├─ web/            # PWA React (POS, dashboard, Akun Saya)
│  └─ api/            # Server Fastify
├─ packages/
│  ├─ shared/         # Skema Zod, tipe data, fungsi hitung uang/pajak
│  └─ design-tokens/  # Dari design-system/tokens.json
├─ design-system/     # Token, panduan, pratinjau (sudah ada)
├─ infra/             # docker-compose, Caddyfile, skrip backup/restore
└─ docs/              # Blueprint, analisis, runbook operasional
```

## Hal yang perlu Owner siapkan nanti (tidak sekarang)

- Akun penyedia VPS dan domain (mis. `pos.namacafe.id`).
- Akun object storage untuk backup.
- Untuk QRIS: keputusan penyedia (lihat [08-keputusan-yang-dibutuhkan](08-keputusan-yang-dibutuhkan.md)).
