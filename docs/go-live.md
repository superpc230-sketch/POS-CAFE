# Go-live The Five — checklist, rencana rollback, dan target pemulihan

Dokumen ini dipakai Owner dan tim teknis untuk mulai memakai aplikasi di cafe sungguhan (Fase 7, Blueprint §15).
Perintah teknis lengkap ada di [runbook](runbook.md). Panduan untuk karyawan ada di aplikasi (menu **Panduan**)
dan versi dokumennya di [panduan/Panduan-The-Five.md](panduan/Panduan-The-Five.md).

Tanda: **CONFIRMED** = sudah diputuskan Owner. **PROPOSED** = usulan, menunggu persetujuan Owner. **TBD** = belum diputuskan.

---

## 0. Yang masih harus diputuskan sebelum go-live

Tanpa ini aplikasi belum bisa dipasang di server sungguhan. **Status 14 Des 2026:** hasil Fase 7 disetujui Owner; keputusan di bawah belum siap dan ditunggu dari Owner.

| Keputusan | Status | Kenapa penting |
|---|---|---|
| VPS dan nama domain (K2) | **TBD** | Alamat aplikasi dan sertifikat HTTPS. Spek hasil uji: disarankan 2 vCPU / 2 GB / 40 GB, minimum 1 vCPU / 1 GB / 25 GB ([kebutuhan-server](kebutuhan-server.md)) |
| Tempat menyimpan backup di luar VPS (Google Drive / S3 / lainnya) | **TBD** | Bila VPS hilang, backup harus ada di tempat lain |
| Printer struk EPPOS: model, lebar kertas, cara sambung (K6) | **TBD** | Tagihan & struk dicoba sebelum hari H |
| Server staging (VPS kecil terpisah) | **PROPOSED** | Mencoba update sebelum dipasang di cafe |
| Tanggal go-live | **TBD** | Disarankan hari yang sepi |

Pengaturan yang **diisi Owner sendiri** di aplikasi (tidak dikarang aplikasi): harga menu, pajak, tarif ekstensi karaoke (TBD 3), aturan DP hangus (TBD 4), gaji pokok, aturan telat/lembur, tanggal gajian.

---

## 1. Checklist H-7 sampai H-1

### Server (tim teknis)

- [ ] VPS dipasang sesuai runbook bagian 3–4; `https://<domain>/api/health` menampilkan `"ok":true`.
- [ ] `.env` berisi password acak yang hanya ada di VPS (tidak di repository, tidak dikirim lewat chat).
- [ ] Backup ke tempat di luar VPS berhasil: `docker compose run --rm backup backup.sh manual`, lalu `docker compose run --rm backup restic snapshots` menampilkan backup hari ini.
- [ ] **Uji pemulihan lengkap** berhasil: `sh infra/scripts/restore-test.sh` → `UJI PEMULIHAN LENGKAP BERHASIL` (runbook bagian 8). Catat tanggalnya.
- [ ] Latihan rollback sekali di staging (atau di VPS sebelum data asli diisi): runbook bagian 11.
- [ ] Login SSH hanya dengan SSH key; login password dan root dimatikan; firewall hanya membuka SSH, 80, 443; fail2ban terpasang (runbook bagian 3.2).
- [ ] VPS RAM 1 GB: swap 2 GB aktif (`free -h`, runbook bagian 3.1).
- [ ] Dari luar: `https://<domain>/.env` menjawab "tidak ditemukan" dan `http://<domain>` pindah ke `https://` ([keamanan](keamanan.md) §6).

### Akun & keamanan (Owner)

- [ ] **Verifikasi 2 langkah (2FA)** aktif di email Google cafe, panel VPS, akun domain, dan GitHub ([keamanan](keamanan.md) §4).
- [ ] Semua password tersimpan di password manager; `RESTIC_PASSWORD` juga punya salinan kertas di tempat aman.
- [ ] Password Owner aplikasi panjang dan tidak dipakai di tempat lain; akun Owner tidak dipinjamkan.

### Data awal (Owner)

- [ ] Owner pertama dibuat (runbook bagian 5); nama cafe dan zona waktu benar.
- [ ] **Pengaturan**: pajak, printer struk, aturan booking & karaoke, aturan karyawan & gaji (titik lokasi cafe disimpan saat berada di cafe).
- [ ] **Meja & Lantai** dan **Menu** beserta harga.
- [ ] **Karyawan & Akun**: semua karyawan, peran, akun, dan wewenang persetujuan per orang (**Hak Akses**).
- [ ] **Stok**: barang, satuan, batas minimum, jumlah awal; **resep** tiap menu disetujui.
- [ ] Gaji pokok dan jadwal kerja tiap karyawan.
- [ ] Daftar aset awal (meja, sound system, mikrofon, dll.).

### Tablet (Owner + tim teknis, di cafe)

- [ ] Tablet kasir: aplikasi dipasang ke layar utama ("Instal aplikasi"), tanggal & jam **otomatis**.
- [ ] Tablet didaftarkan di menu **Tablet POS**; satu tablet dijadikan **Tablet POS offline**.
- [ ] Menu **Cek Tablet** dibuka di tablet itu: semua baris **Siap** (atau yang "Perlu dicek" sudah dipahami).
- [ ] Printer dicoba: cetak tagihan dan struk dari layar kasir.
- [ ] Setiap kasir sudah masuk sekali di tablet dan membuat **PIN**.

### Pelatihan (semua karyawan)

- [ ] Setiap karyawan masuk pertama kali, membuat password sendiri, dan membaca bagian **Panduan** untuk perannya.
- [ ] Latihan kasir dengan data contoh: buka meja, pesan, tambah pesanan, batal item, diskon, bayar tunai, QRIS, cetak struk.
- [ ] Latihan **internet mati**: matikan Wi-Fi tablet ±10 menit, catat 2 tagihan tunai, nyalakan lagi, pastikan antrean sinkron menjadi 0.
- [ ] Latihan closing kas dan absen masuk/pulang.
- [ ] Data latihan dihapus sebelum hari H (pakai staging, atau pasang ulang database produksi **sebelum** data asli diisi).

---

## 2. Hari H

**Sebelum buka**
1. Buka aplikasi di tablet kasir: tanda **Online**, Cek Tablet **Siap**.
2. Owner menekan **Mulai buku kas** dan mengisi uang yang benar-benar ada di laci (sekali saja).
3. Karyawan absen masuk.

**Selama buka**
- Perhatikan tanda sinkron di atas layar kasir. Bila **Offline**, kasir tetap bekerja (tunai saja); QRIS ditunda sampai online.
- QRIS dicek masuk oleh yang berwenang sebelum tagihan dianggap lunas.

**Setelah tutup**
1. **Closing kas**: hitung uang, isi, beri alasan bila ada selisih.
2. Owner membuka **Cek Data**: semua harus **Cocok**.
3. Menu **Sinkron Tablet** kosong; tablet tidak punya antrean.
4. Backup otomatis berjalan pukul 03.00. Besok pagi cek: `docker compose logs backup --tail 30`.

---

## 3. Minggu pertama

| Kapan | Apa |
|---|---|
| Setiap hari | Closing kas → **Cek Data** → review selisih closing; Sinkron Tablet kosong; backup semalam berhasil |
| Hari ke-3 | Stock opname kecil (5–10 barang yang paling sering dipakai) untuk memastikan resep & stok masuk akal |
| Hari ke-7 | **Uji pemulihan lengkap** (`sh infra/scripts/restore-test.sh`); kumpulkan keluhan karyawan; Owner memutuskan usulan PROPOSED yang masih terbuka |
| Akhir bulan pertama | Payroll pertama; unduh jurnal (CSV) untuk akuntan; ukuran database & ruang disk (runbook bagian 14) |

---

## 4. Rencana rollback

### 4.1 Update aplikasi bermasalah → kembali ke versi sebelumnya

Dipakai bila setelah update aplikasi tidak bisa dibuka, tidak bisa login, atau transaksi gagal.
Langkah lengkap: runbook bagian 11 (hentikan aplikasi → pulihkan backup **sebelum-update** → jalankan versi sebelumnya).

- Setiap update otomatis membuat backup **sebelum-update** lebih dulu (`infra/scripts/deploy.sh`).
- **Diuji 14 Des 2026:** versi lama (Fase 0, 2 migrasi database) → backup sebelum-update → update ke versi sekarang (15 migrasi, 6 detik) → rollback (pulihkan + jalankan versi lama) **8 detik** → login & health OK → update lagi berhasil, Cek Data **Cocok**.
- Data yang dimasukkan **setelah** update dan sebelum rollback ikut hilang. Karena itu update dipasang saat cafe tutup, dan rollback diputuskan Owner.

### 4.2 Server mati saat cafe buka

1. Kasir tetap bekerja di **Tablet POS offline** (tunai). Antrean terkirim sendiri saat server kembali. Diuji: 30 tagihan sehari tanpa internet, aplikasi di-refresh dan ditutup-dibuka, internet putus-sambung saat mengirim → semua tagihan tercatat tepat sekali.
2. Tim teknis memulihkan server (runbook bagian 9).
3. **PROPOSED — cara darurat bila Tablet POS offline juga tidak bisa dipakai** (tablet rusak/hilang): catat di kertas "nota darurat" (jam, meja, item, jumlah, total, cara bayar, nama kasir). Setelah aplikasi pulih, Owner/Supervisor memasukkannya sebagai tagihan biasa dengan catatan "input susulan nota darurat" agar laporan dan stok tetap lengkap.

### 4.3 Kembali ke cara lama (berhenti memakai aplikasi)

Hanya Owner yang memutuskan. Data di aplikasi tetap tersimpan dan tetap di-backup; tidak ada yang dihapus. Laporan dan jurnal (CSV) bisa diunduh untuk dipindah ke cara lama.

---

## 5. Target pemulihan (PROPOSED)

| Ukuran | Usulan | Dasar |
|---|---|---|
| **Data terlama yang bisa hilang** (RPO) | **≤ 24 jam** bila VPS hilang total | Backup harian pukul 03.00 (keputusan Owner: harian). Bila ingin lebih kecil, backup bisa dijadwalkan lebih sering (misalnya tiap 6 jam) |
| Data di tablet saat internet mati | **Tidak hilang** selama tablet tidak direset | Antrean tersimpan di tablet sampai server mengonfirmasi |
| **Waktu pulih** (RTO) — database rusak, VPS masih ada | **± 5 menit** | Uji: pemulihan penuh 26 detik (termasuk menyalakan container) untuk data uji; data lebih besar butuh lebih lama |
| Waktu pulih — VPS hilang | **beberapa jam** | Sewa VPS baru, pasang ulang (runbook 3–5), pulihkan dari backup (runbook 9.2) |
| Waktu rollback update | **± 1 menit** | Uji: 8 detik |

---

## 6. Hasil uji Fase 7 (ringkas)

Rincian lengkap: [07 — Fase 7](analisis/07-fase-deliverable-acceptance.md#fase-7--go-live).

- **Keamanan:** semua endpoint API diuji otomatis (tanpa login → ditolak, tanpa izin → ditolak, input rusak tidak membuat server error, pesan error tidak membocorkan detail, header keamanan, cookie aman, password & PIN tersimpan sebagai hash Argon2id).
- **Backup & pemulihan:** semua 81 tabel dibandingkan → identik; Cek Data atas hasil pulih → Cocok; simulasi VPS hilang dipulihkan 26 detik; latihan backup → pulih → login berjalan otomatis di CI setiap perubahan.
- **Data setahun** (54.750 tagihan): layar kasir 39 ms, foto data tablet 81 ms (44 KB), laporan keuangan ± 0,25 detik, Cek Data seluruh riwayat ± 1,1 detik.
- **Tablet lambat** (CPU 4× lebih lambat, Wi-Fi 10 Mbps): tambah menu ke pesanan ± 0,13 detik, kirim pesanan ± 0,4 detik, membuka aplikasi pertama kali 30% lebih ringan (unduhan 1.018 KB → 721 KB).
- **Sehari tanpa internet:** 30 tagihan, refresh & buka-tutup aplikasi, internet putus-sambung saat mengirim → tidak ada yang ganda atau hilang; total penjualan cocok.
- **Rekonsiliasi:** Cek Data atas seluruh data uji fase 0–6 → semua Cocok.
