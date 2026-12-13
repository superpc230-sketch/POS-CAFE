# Design System — Cafe POS + Mini-ERP

**Versi 0.1 (draf, menunggu persetujuan Owner)**

Buka [`preview.html`](preview.html) di browser untuk melihat semua warna, huruf, komponen, dan contoh layar POS.

| Keputusan | Status |
|---|---|
| Warna dasar brand `#FDEB9E` | **CONFIRMED** (Owner) |
| Turunan warna, netral, warna status | PROPOSED |
| Font Plus Jakarta Sans | PROPOSED |
| Nama cafe, logo | **TBD** (Blueprint §14 no. 1) |

## File

| File | Isi |
|---|---|
| `tokens.json` | **Satu-satunya sumber nilai desain** (format W3C Design Tokens). Ubah nilai di sini. |
| `tokens.css` | Dibuat otomatis dari `tokens.json`. Jangan diedit manual. |
| `build-css.mjs` | Pembuat `tokens.css` dan penyalin token ke `preview.html`. Jalankan `node design-system/build-css.mjs`. |
| `preview.html` | Halaman pratinjau visual untuk Owner dan pengembang. |

## Arsitektur token (3 lapis)

```
global (palet mentah)      →  semantic (makna)                 →  component
--color-brand-200 #FDEB9E  →  --color-action-primary           →  tombol utama
--color-red-600            →  --color-feedback-danger-text     →  label DIBATALKAN
--space-4 16px             →  (dipakai langsung)               →  --card-padding
```

Aturan:
1. Kode aplikasi **hanya memakai token semantic atau component**, tidak pernah kode hex langsung.
2. Jika Owner nanti mengganti warna, cukup ubah lapis global. Seluruh aplikasi ikut berubah.
3. Saat cabang baru dibuka, tema per cabang cukup menimpa lapis global.

## Warna

### Cara pakai #FDEB9E

| Boleh | Jangan |
|---|---|
| Latar header aplikasi | Teks putih di atas #FDEB9E (kontras 1,2:1, tidak terbaca) |
| Tombol utama, dengan teks gelap `#241E17` (kontras 13,8:1) | #FDEB9E sebagai warna teks atau ikon di latar putih |
| Tile meja berstatus **Terisi** | Lebih dari satu tombol kuning dalam satu area layar |
| Sorotan item **BARU** di antrean (versi muda: brand-50) | Kuning untuk peringatan (pakai oranye agar tidak tertukar) |

Untuk garis, ikon, dan cincin fokus di atas latar terang dipakai versi gelap brand: `brand-600` (garis tombol), `brand-700` (fokus), dan `brand-800` (link).

### Warna bermakna

| Makna | Token | Dipakai untuk |
|---|---|---|
| Berhasil | `feedback-success-*` (hijau) | Lunas, tersinkron, checklist selesai |
| Peringatan | `feedback-warning-*` (oranye) | Stok minimum, menunggu sinkron/approval, waktu tunggu lama |
| Bahaya | `feedback-danger-*` (merah) | DIBATALKAN, konflik sinkron, selisih kas, aksi berisiko |
| Info | `feedback-info-*` (biru) | Meja dipesan, sedang menyinkron |
| Makanan | `station-food-*` (terakota) | Bagian antrean makanan |
| Minuman | `station-drink-*` (hijau-toska) | Bagian antrean minuman |

Semua pasangan teks/latar sudah dicek ≥ 4,5:1 (WCAG 2.2 AA). Warna **tidak pernah** menjadi satu-satunya penanda: selalu ada teks atau ikon.

## Huruf (PROPOSED)

- Keluarga: Plus Jakarta Sans, cadangan font sistem. File font **di-host sendiri** di VPS dan di-cache oleh Service Worker, supaya tampil saat offline.
- Skala: 12 / 14 / 16 / 18 / 20 / 24 / 30 / 36 px. Teks isi minimum 16 px; nama item di antrean 18 px (terbaca dari jarak ±1 m).
- Angka uang memakai `font-variant-numeric: tabular-nums` supaya kolom rapi.
- Format uang: `Rp133.000` (titik pemisah ribuan, tanpa desimal). Nilai disimpan sebagai bilangan bulat Rupiah di database.

## Ukuran sentuh

| Elemen | Minimum |
|---|---|
| Tombol biasa, input | 48 px |
| Tombol utama POS (Bayar, Kirim Pesanan) | 56 px |
| Checklist antrean dapur/bar | 40 px (36 px di layar POS terpadu) |
| Tile meja | 84 px persegi |

## Spesifikasi komponen inti

### 1. Button (Tombol)
- **Tujuan:** memicu satu aksi.
- **Varian:** `primary` (kuning, maksimal 1 per area), `secondary` (putih bergaris), `ghost` (tanpa garis, aksi ringan), `danger` (merah, aksi berisiko), `pos` (ukuran besar).
- **Status:** default, hover, active (turun 1 px), focus (cincin emas tua 3 px), disabled (abu-abu, teks tetap terbaca), loading (spinner + label tetap, tombol nonaktif agar tidak ditekan dua kali).
- **Perilaku:** aksi berisiko (batalkan item, tutup kas, approve) selalu membuka dialog konfirmasi. Tombol bayar nonaktif sampai nominal terpenuhi.
- **Teks:** kata kerja jelas ("Bayar", "Kirim Pesanan"), bukan "OK".

### 2. Table Tile (Tile Meja)
- **Tujuan:** memilih meja dan melihat statusnya sekilas.
- **Anatomi:** nomor meja, titik + teks status, info tambahan (lama duduk / jam booking).
- **Status:** Tersedia (putih), Terisi (#FDEB9E), Dipesan (biru muda), Perlu dibersihkan (oranye muda), Dipilih (garis hitam tebal).
- **Aksesibilitas:** `button` dengan label "Meja 05, terisi, 28 menit"; status juga tertulis, bukan hanya warna.

### 3. Queue Row (Baris Antrean Dapur/Bar)
- **Tujuan:** menandai satu baris pesanan selesai.
- **Anatomi:** checklist besar, nama × jumlah, meja, jam pesan, catatan, penanda (BARU / waktu tunggu / DIBATALKAN), siapa yang mencentang.
- **Aturan (CONFIRMED, Blueprint §4.2–4.3):**
  - Urutan FIFO, item lama di atas. Item selesai **tidak pindah posisi**.
  - Satu checklist per baris (`Nasi Goreng × 2` = satu centang).
  - Uncheck diperbolehkan; pelaku dan waktu dicatat.
  - Item batal tetap terlihat dengan coretan + label **DIBATALKAN**, checklist dinonaktifkan.
  - Item baru: latar brand-50, garis kiri kuning tua, label **BARU**. Tanpa suara.
- **Aksesibilitas:** `role="checkbox"` + `aria-checked`, label lengkap ("Tandai selesai: Nasi Goreng, 2 porsi, meja 05").

### 4. Sync Indicator (Status Sinkronisasi)
- **Tujuan:** kasir selalu tahu apakah transaksi sudah sampai ke server.
- **Status:** Online · sinkron HH:MM (hijau), Menyinkron… (biru), N menunggu (oranye), Offline · N menunggu (latar gelap), N konflik (merah).
- **Perilaku:** selalu tampil di header POS. Saat offline muncul banner gelap: data aman di tablet, QRIS tidak bisa diverifikasi, jangan hapus data browser.

### 5. Badge (Label Status)
- Varian: `new`, `success`, `warning`, `danger`, `info`, `neutral`. Teks kapital pendek (maks. ±20 karakter).

### 6. Form Field (Kolom Isian)
- Label selalu di atas (bukan placeholder saja), teks bantuan di bawah, pesan error merah + penjelasan cara memperbaiki.
- Input uang: `inputmode="numeric"`, otomatis memformat titik ribuan.

### 7. Segmented Control (Pilihan Lantai)
- Untuk 2–4 pilihan yang saling eksklusif (Lantai 1 / Lantai 2).

## Komponen berikutnya (dibuat saat fasenya tiba)

Dialog konfirmasi, Bottom sheet pembayaran, Keypad nominal, Toast, Empty state, Data table laporan, Kalender booking, Timer karaoke, Uploader foto nota, Kartu dashboard. Semua mengikuti token dan aturan di atas.

## Tata kelola

- Pemilik sistem desain: Owner (persetujuan visual) dan pengembang (implementasi).
- Perubahan dimulai di `tokens.json`, lalu jalankan `build-css.mjs`. Jangan menambah warna langsung di komponen.
- Setiap rilis mencatat perubahan desain di changelog.
