# Kebutuhan server (VPS) The Five — hasil uji

> Diuji 14 Des 2026 untuk menjawab: "VPS spek apa yang cocok supaya tidak over budget?"
> Dokumen ini **tidak** menyebut harga: harga berbeda per penyedia dan berubah-ubah. Bandingkan sendiri harga paket dengan spek di bawah.

## 1. Kesimpulan

| Pilihan | Spek | Cocok untuk | Catatan |
|---|---|---|---|
| **Disarankan** | **2 vCPU, 2 GB RAM, 40 GB SSD** | The Five sekarang dan beberapa tahun ke depan | Tetap cepat bahkan saat dicoba 3× lebih ramai dari perkiraan jam ramai. Ruang disk cukup ± 5 tahun |
| Hemat (minimum) | 1 vCPU, 1 GB RAM, 25 GB SSD | Mulai dulu dengan biaya kecil | Berjalan tanpa error di semua uji. Saat sangat ramai CPU sempat penuh (layar kasir melambat dari ± 0,04 detik ke ± 0,2 detik, masih bisa dipakai). **Wajib** tambah swap 2 GB ([runbook](runbook.md) §3.1). Naik ke 2 vCPU/2 GB bila menu **Cek Tablet** sering menunjukkan "waktu jawab server" lambat |
| Tidak perlu | 4 GB RAM atau lebih | — | Seluruh sistem hanya memakai ± 110–280 MB RAM saat ramai. Usulan awal di [08](analisis/08-keputusan-yang-dibutuhkan.md) K2 (2 vCPU/4 GB) diganti hasil uji ini |

**Lokasi data center:** Jakarta, atau Singapura bila Jakarta tidak ada. Makin dekat, makin cepat layar terasa.

**Saran hemat:** pilih penyedia yang bisa **menaikkan spek tanpa pasang ulang** (resize/upgrade). Dengan begitu Owner bisa mulai dari paket kecil dan naik bila perlu, tanpa memindahkan data.

## 2. Yang wajib ada di paket VPS (cek sebelum membeli)

- Sistem operasi **Ubuntu 24.04 LTS** bisa dipilih.
- Virtualisasi **KVM** (bukan OpenVZ/LXC). Di OpenVZ/LXC Docker sering tidak bisa jalan. Biasanya tertulis di halaman paket; tanyakan ke penjual bila tidak ada.
- **Akses root penuh** dan login dengan **SSH key**.
- **IPv4 publik** (untuk domain dan HTTPS).
- Disk **SSD/NVMe**.
- Kuota transfer data minimal **100 GB/bulan** (pemakaian terukur ± 10–20 GB/bulan, lihat §4). Kebanyakan paket memberi jauh lebih besar.
- Akun panel penyedia mendukung **verifikasi 2 langkah (2FA)**.
- Bonus, tidak wajib: snapshot/backup dari penyedia. Backup aplikasi sendiri tetap berjalan ke Google Drive/S3 ([runbook](runbook.md) §7).

## 3. Cara uji

- Database diisi **data setahun**: 54.750 tagihan (± 150 tagihan/hari), 109.500 entri jurnal, total ± 243 MB.
- Sistem lengkap dijalankan persis seperti di VPS (Docker Compose: database, aplikasi, Caddy/HTTPS, backup) dengan **batas CPU dan RAM seperti VPS**. Untuk VPS 1 GB, batas RAM 700 MB (sisanya untuk Ubuntu dan Docker). Untuk VPS 2 GB, batasnya 1.700 MB.
- Simulasi pemakaian 3 menit per skenario: tablet kasir membuka meja → pesan → tambah pesanan → bayar; layar kasir dan dapur/bar memperbarui diri tiap 5 detik; HP dapur/bar mencentang pesanan; Owner membuka beranda, kas, riwayat, laporan keuangan, **Cek Data**, laporan setahun, dan jurnal sebulan. Di skenario "ramai", backup harian dijalankan di tengah jam ramai.
- Catatan: satu inti CPU komputer uji kemungkinan lebih cepat daripada vCPU VPS murah. Karena itu spek yang disarankan diberi ruang lebih.

| Skenario | Isi |
|---|---|
| Normal | 2 tablet, 3 HP dapur/bar, 1 Owner, ± 60 tagihan/jam |
| Ramai | 3 tablet, 6 HP, 2 Owner, ± 150 tagihan/jam, Owner membuka laporan berat, backup berjalan |
| Ekstrem (uji batas) | 10 tablet, 20 HP, 3 Owner, ± 600 tagihan/jam |

## 4. Hasil

Waktu jawab di bawah diukur di server, **belum termasuk** perjalanan internet tablet ↔ VPS. "p95" artinya 95 dari 100 permintaan selesai secepat itu atau lebih cepat.

| VPS | Skenario | Error | CPU rata-rata / p95 | RAM terpakai (maks) | Layar kasir p95 | Bayar tagihan p95 | Cek Data |
|---|---|---|---|---|---|---|---|
| 1 vCPU / 1 GB | Normal | 0 | 8% / 15% | 112 MB | 0,04 dtk | 0,03 dtk | — |
| 1 vCPU / 1 GB | Ramai + backup | 0 | 17% / 33% | 275 MB | 0,11 dtk | 0,03 dtk | 4,2 dtk |
| 1 vCPU / 1 GB | Ekstrem | 0 | 40% / 64% | 252 MB | 0,18 dtk | 0,14 dtk | 2,4 dtk |
| 2 vCPU / 2 GB | Ramai + backup | 0 | 8% / 14% | 278 MB | 0,04 dtk | 0,03 dtk | 1,5 dtk |
| 2 vCPU / 2 GB | Ekstrem | 0 | 17% / 28% | 246 MB | 0,04 dtk | 0,04 dtk | 1,3 dtk |

CPU dihitung dari seluruh kapasitas VPS (100% = semua vCPU penuh). Sesaat (beberapa detik, saat laporan berat atau backup) CPU bisa naik tinggi; itu wajar. Di 1 vCPU skenario ekstrem, CPU sempat penuh 100% dan permintaan sedikit mengantre. RAM adalah memori yang benar-benar dipakai program; sisanya dipakai Linux sebagai cache disk dan otomatis dilepas bila perlu.

Hasil lain:

- **Tidak ada program yang mati kehabisan memori** di semua skenario, termasuk saat backup.
- **Backup harian saat jam ramai** berhasil: ± 6 detik di 2 vCPU, ± 11 detik di 1 vCPU. Di 1 vCPU, saat backup dan laporan berat Owner berjalan bersamaan, beberapa permintaan kasir sempat ± 0,8 detik (di 2 vCPU tetap di bawah 0,15 detik).
- **Memasang versi baru (build) di VPS saat aplikasi berjalan** berhasil di 1 vCPU/1 GB (± 22 detik, tanpa kehabisan memori) dan 2 vCPU/2 GB (± 15 detik). Di vCPU yang lebih lambat bisa beberapa menit.
- Laporan berat Owner: laporan keuangan bulan 0,2–0,7 detik, laporan setahun 0,2–0,4 detik, jurnal sebulan 0,2–0,7 detik. Laporan pertama setelah server baru dinyalakan bisa ± 4 detik (database belum "hangat"), berikutnya cepat.
- Saat diam, seluruh sistem memakai ± 255 MB (database ± 180 MB, aplikasi ± 45 MB, Caddy ± 20 MB).
- **Log server** sekarang ± 25 KB per 3 menit jam ramai (sebelumnya ± 1,2 MB, atau beberapa GB per bulan). Lihat P97 di [keamanan](keamanan.md).

### Kuota internet

| Keadaan | Data keluar dari VPS | Bila seperti ini sepanjang hari buka (± 14 jam) |
|---|---|---|
| Normal (5 layar terbuka) | ± 22 MB/jam | ± 9 GB/bulan |
| Ramai (9 layar) | ± 45 MB/jam | ± 19 GB/bulan |
| Ekstrem (30 layar) | ± 140 MB/jam | ± 59 GB/bulan |

Angka yang sama juga **dipakai oleh internet cafe** (tablet dan HP mengunduh data yang sama). Satu layar kasir/dapur yang terbuka memakai ± 4–5 MB/jam. Bila tablet memakai paket data seluler berkuota, hitung kuotanya dari angka ini. Backup harian ke Google Drive/S3 menambah paling banyak ± 30 MB/hari.

## 5. Disk

| Isi | Perkiraan | Dasar |
|---|---|---|
| Ubuntu + Docker | ± 4–5 GB | Ukuran umum Ubuntu 24.04 server + Docker (perkiraan) |
| Image aplikasi (versi sekarang + sebelumnya untuk rollback) | ± 1,5–2 GB | Terukur. `deploy.sh` sekarang menghapus versi lebih lama otomatis |
| Cache build | ± 1–4 GB | Terukur 3,6 GB setelah banyak build. `deploy.sh` sekarang menghapus cache build berumur > 7 hari |
| Database | ± 250 MB/tahun | Terukur 243 MB untuk ± 150 tagihan/hari setahun penuh |
| Catatan database (WAL) | sampai ± 1 GB | Batas bawaan PostgreSQL |
| Foto nota, bukti transfer & kerusakan aset | ± 1,5 GB/tahun | **Perkiraan:** 10 foto/hari × ± 400 KB (foto otomatis diperkecil di HP sebelum dikirim, maks 2 MB). Foto disimpan di dalam database, jadi ikut backup. Angka sebenarnya tergantung kebiasaan memotret |
| Log | maks ± 200 MB | Dibatasi 50 MB per layanan (lihat [keamanan](keamanan.md)) |
| Ruang uji pemulihan bulanan | ± ukuran database | Database sementara dibuat lalu dihapus |

**Total tahun pertama ± 10–15 GB.** Dengan 25 GB, disk cukup ± 2–3 tahun; dengan 40 GB, ± 5 tahun atau lebih. Isi disk terlihat di akhir setiap `deploy.sh` ("Disk terpakai: …") dan di pemeriksaan rutin ([runbook](runbook.md) §14). Bila sudah di atas 80%, naikkan ukuran disk di panel penyedia.

## 6. Yang belum bisa diukur dari sini

- Kecepatan vCPU penyedia yang dipilih (berbeda-beda). Setelah VPS jalan, buka **Cek Tablet** di tablet cafe: "waktu jawab server" ≤ 300 ms berarti siap.
- Jaringan internet cafe ke data center.
- Jumlah foto sebenarnya per hari.
