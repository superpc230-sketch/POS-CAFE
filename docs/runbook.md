# Runbook: Memasang dan Merawat The Five POS (Cafe POS)

Panduan langkah demi langkah untuk memasang aplikasi di server (VPS), membuat Owner pertama, mengatur backup, memulihkan data, dan memperbarui aplikasi.

Panduan ini ditulis untuk Owner. Beberapa langkah memakai perintah di terminal server; salin perintahnya persis seperti tertulis. Jika ragu, minta bantuan teknisi dan tunjukkan dokumen ini.

> **Status:** Fase 0 (fondasi). Bagian yang bertanda **(PROPOSED)** adalah usulan dan masih menunggu keputusan Owner.

---

## Daftar isi

1. [Gambaran sistem](#1-gambaran-sistem)
2. [Yang perlu disiapkan](#2-yang-perlu-disiapkan)
3. [Memasang di VPS pertama kali](#3-memasang-di-vps-pertama-kali)
4. [Domain dan HTTPS](#4-domain-dan-https)
5. [Membuat Owner pertama](#5-membuat-owner-pertama)
6. [Memasang aplikasi di tablet Android](#6-memasang-aplikasi-di-tablet-android) (termasuk 6.6 Stok & pembelian, 6.7 Kas & keuangan, 6.8 Booking, karaoke & aset, 6.9 Karyawan, absensi & gaji, 6.10 Cek Data, Cek Tablet & Panduan)
7. [Backup harian](#7-backup-harian) (termasuk 7.1 Memilih tempat penyimpanan backup)
8. [Uji restore (aman, tidak menyentuh data asli)](#8-uji-restore-aman-tidak-menyentuh-data-asli)
9. [Pemulihan penuh saat darurat](#9-pemulihan-penuh-saat-darurat)
10. [Memperbarui aplikasi](#10-memperbarui-aplikasi)
11. [Membatalkan update (rollback)](#11-membatalkan-update-rollback)
12. [Server staging (uji coba sebelum produksi)](#12-server-staging-uji-coba-sebelum-produksi)
13. [Pemulihan akun Owner (lupa password)](#13-pemulihan-akun-owner-lupa-password)
14. [Pemeriksaan rutin](#14-pemeriksaan-rutin)
15. [Larangan penting](#15-larangan-penting)

---

## 1. Gambaran sistem

```
Tablet/HP/Laptop ──HTTPS──▶ Caddy ──▶ Aplikasi (API + tampilan web) ──▶ Database PostgreSQL
                                                                        │
                                              Layanan backup (setiap hari) ──▶ Penyimpanan di luar VPS (terenkripsi)
```

Semua bagian berjalan di satu VPS dengan **Docker Compose**. Docker adalah alat yang menjalankan setiap bagian di "kotak" terpisah sehingga mudah dipasang ulang dan dipindah.

| Bagian | Fungsi |
|---|---|
| **Caddy** | Pintu masuk. Mengurus HTTPS (gembok di browser) secara otomatis, termasuk perpanjangan sertifikat. |
| **app** | Aplikasi Cafe POS: server API sekaligus tampilan web yang bisa dipasang di tablet (PWA). |
| **db** | Database PostgreSQL. **Tidak** dibuka ke internet; hanya aplikasi dan layanan backup yang bisa mengaksesnya. |
| **backup** | Membuat backup database setiap hari, mengenkripsinya, lalu mengirimnya ke penyimpanan di luar VPS. Setiap tanggal 1 juga menguji apakah backup bisa dipulihkan. |

File yang mengatur semuanya: `compose.yaml` (susunan layanan) dan `.env` (pengaturan rahasia, **tidak** masuk git).

---

## 2. Yang perlu disiapkan

| Kebutuhan | Keterangan |
|---|---|
| **VPS** | Server Linux **Ubuntu 24.04 LTS**, virtualisasi **KVM**. Hasil uji ([kebutuhan-server](kebutuhan-server.md)): disarankan **2 vCPU, 2 GB RAM, 40 GB SSD**; minimum **1 vCPU, 1 GB RAM, 25 GB SSD** dengan swap 2 GB (bagian 3.1). Pilih lokasi data center **Jakarta** (atau Singapura) agar respons cepat. |
| **Domain** | Misalnya `namacafe.com`. Aplikasi akan memakai subdomain, misalnya `pos.namacafe.com`. |
| **Penyimpanan backup di luar VPS** | Dua pilihan, lihat **bagian 7.1**: (a) **Google Drive** akun Google cafe yang sudah ada (gratis 15 GB, tanpa langganan Google Cloud), atau (b) object storage yang kompatibel dengan S3 dari penyedia mana pun (butuh alamat endpoint, nama bucket, access key, dan secret key). Pilihan akhir keputusan Owner. |
| **Password manager** | Untuk menyimpan isi file `.env`, terutama `RESTIC_PASSWORD`. **Tanpa `RESTIC_PASSWORD`, backup tidak bisa dibuka oleh siapa pun.** |
| **Akses GitHub** | Untuk mengambil kode aplikasi ke VPS (lihat langkah 3.4). |

---

## 3. Memasang di VPS pertama kali

Masuk ke VPS lewat SSH (data login diberikan penyedia VPS), lalu jalankan langkah berikut berurutan.

### 3.1 Perbarui sistem dan aktifkan update keamanan otomatis

```bash
sudo apt update && sudo apt upgrade -y
```

```bash
sudo apt install -y unattended-upgrades git
```

```bash
sudo dpkg-reconfigure -plow unattended-upgrades
```

Pastikan jam server tersinkron (baris `System clock synchronized: yes`):

```bash
timedatectl
```

**Khusus VPS dengan RAM 1 GB: tambahkan swap 2 GB** (cadangan memori di disk, supaya build saat update tidak gagal kehabisan memori). Cek dulu: bila `swapon --show` sudah menampilkan swap, lewati langkah ini.

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
```

```bash
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Pastikan `free -h` menampilkan baris `Swap:` sekitar 2.0Gi.

### 3.2 Login SSH dan firewall

Robot di internet mencoba menebak password SSH setiap VPS setiap hari. Karena itu login SSH **hanya memakai kunci (SSH key)**, tidak memakai password.

1. Saat membuat VPS di panel penyedia, pilih login dengan **SSH key** dan tempel kunci publik dari laptop admin. Belum punya kunci? Di laptop jalankan `ssh-keygen -t ed25519`, lalu tempel isi file `~/.ssh/id_ed25519.pub`.
2. Bila penyedia memberi akses sebagai `root`, buat pengguna admin sendiri dan salin kuncinya (ganti `admincafe` bila mau):

   ```bash
   sudo adduser admincafe
   ```

   ```bash
   sudo usermod -aG sudo admincafe && sudo rsync --archive --chown=admincafe:admincafe ~/.ssh /home/admincafe
   ```

3. **Buka jendela terminal baru** dan pastikan bisa masuk: `ssh admincafe@IP_VPS`. Jangan tutup jendela lama sebelum ini berhasil.
4. Matikan login dengan password dan login langsung sebagai `root` (file diberi awalan `00` supaya dibaca lebih dulu daripada pengaturan bawaan penyedia):

   ```bash
   printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\n' | sudo tee /etc/ssh/sshd_config.d/00-keamanan.conf
   ```

   ```bash
   sudo sshd -t && sudo systemctl restart ssh
   ```

   Coba lagi masuk dari jendela baru. Login dengan password sekarang ditolak (`Permission denied (publickey)`).
5. Pasang fail2ban (memblokir sementara alamat yang berulang kali gagal masuk SSH):

   ```bash
   sudo apt install -y fail2ban
   ```

**Firewall: hanya buka SSH, HTTP, dan HTTPS.**

```bash
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 443/udp
```

```bash
sudo ufw enable
```

Port database (5432) **tidak** dibuka. Penting: port yang dibuka Docker (`ports:` di `compose.yaml`) **tidak dijaga ufw**. Karena itu hanya Caddy yang punya `ports` (80 dan 443); jangan pernah menambah `ports` untuk `db` atau `app`.

**Akun di luar VPS juga harus aman.** Siapa pun yang menguasai akun panel VPS, akun domain, akun Google/penyimpanan backup, GitHub, atau email Owner bisa mengambil alih aplikasi. Aktifkan **verifikasi 2 langkah (2FA)** di semua akun itu dan simpan passwordnya di password manager.

### 3.3 Pasang Docker (cara resmi dari Docker)

```bash
curl -fsSL https://get.docker.com -o get-docker.sh && sudo sh get-docker.sh
```

```bash
sudo usermod -aG docker $USER
```

Keluar dari SSH lalu masuk lagi agar perubahan grup berlaku. Cek:

```bash
docker compose version
```

### 3.4 Ambil kode aplikasi

Repository bersifat privat. Cara paling aman adalah **deploy key**: kunci khusus VPS yang hanya bisa membaca repository ini.

1. Buat kunci di VPS:

   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/pos_deploy -N ""
   ```

2. Tampilkan kunci publiknya, lalu salin:

   ```bash
   cat ~/.ssh/pos_deploy.pub
   ```

3. Di GitHub, buka repository → **Settings → Deploy keys → Add deploy key**. Tempel kuncinya dan **jangan** centang "Allow write access".
4. Ambil kodenya:

   ```bash
   GIT_SSH_COMMAND="ssh -i ~/.ssh/pos_deploy" git clone git@github.com:superpc230-sketch/POS-CAFE.git ~/pos-cafe
   ```

   ```bash
   cd ~/pos-cafe && git config core.sshCommand "ssh -i ~/.ssh/pos_deploy"
   ```

### 3.5 Isi file pengaturan `.env`

```bash
cp .env.example .env && nano .env
```

Isi setiap baris mengikuti petunjuk di dalam file. Untuk nilai acak (password database, kode setup, password backup), buat dengan:

```bash
openssl rand -hex 32
```

Simpan `.env` agar hanya bisa dibaca pemiliknya:

```bash
chmod 600 .env
```

**Salin seluruh isi `.env` ke password manager Owner.** File ini dibutuhkan untuk memulihkan sistem jika VPS rusak.

### 3.6 Jalankan

```bash
sh infra/scripts/deploy.sh
```

Pemasangan pertama butuh beberapa menit. Setelah selesai, semua layanan harus berstatus `running` / `healthy`:

```bash
docker compose ps
```

---

## 4. Domain dan HTTPS

1. Di pengelola domain (tempat membeli domain), buat **DNS record**:
   - Tipe: `A`
   - Nama: `pos` (untuk `pos.namacafe.com`)
   - Nilai: alamat IP VPS
2. Tunggu beberapa menit sampai DNS aktif. Cek dari komputer mana pun:

   ```bash
   nslookup pos.namacafe.com
   ```

3. Pastikan `DOMAIN=pos.namacafe.com` di `.env`, lalu jalankan ulang Caddy:

   ```bash
   docker compose up -d caddy
   ```

Caddy otomatis meminta sertifikat HTTPS gratis (Let's Encrypt) dan memperpanjangnya sendiri. Jika gagal, lihat lognya:

```bash
docker compose logs caddy --tail 50
```

Penyebab paling umum: DNS belum mengarah ke IP VPS, atau port 80/443 tertutup.

---

## 5. Membuat Owner pertama

1. Buka `https://pos.namacafe.com` di browser.
2. Halaman **Selamat datang** muncul (hanya sekali seumur database).
3. Isi **Kode setup** dengan nilai `SETUP_TOKEN` dari file `.env`. Jika `SETUP_TOKEN` dikosongkan, kode acak tercetak di log aplikasi:

   ```bash
   docker compose logs app | grep -i "kode setup"
   ```

4. Isi nama cafe, **zona waktu** (WIB/WITA/WIT), nama Anda, username, dan password (minimal 10 karakter).
5. Setelah berhasil, halaman setup **terkunci permanen**. Tidak ada password bawaan dan tidak ada "pintu belakang".

Langkah berikutnya di aplikasi:

- **Karyawan & Akun**: tambah karyawan → buat akun. Sistem memberi **password sementara yang hanya tampil sekali**. Berikan langsung ke karyawan (jangan lewat grup chat). Karyawan wajib menggantinya saat login pertama.
- **Hak Akses**: atur izin tiap role dan beri **wewenang approval** ke orang tertentu.
- **Pengaturan**: pajak (bawaan **nonaktif**, bisa diaktifkan dengan persen berapa pun termasuk 0%), lebar kertas struk 58/80 mm.

---

## 6. Memasang aplikasi di tablet Android

1. Buka **Chrome** di tablet, lalu kunjungi `https://pos.namacafe.com`.
2. Ketuk menu **⋮** → **Instal aplikasi** (atau **Tambahkan ke layar utama**).
3. Ikon **The Five** (logo TF emas) muncul di layar utama dan terbuka layar penuh seperti aplikasi biasa.

Penting untuk tablet kasir (terutama Tablet POS offline, yang menyimpan transaksi saat internet mati):

- **Jangan menghapus data browser/Chrome** di tablet kasir.
- Saat ada pemberitahuan "Versi baru aplikasi tersedia", tekan **Muat ulang** ketika sedang tidak melayani pelanggan. Antrean yang belum terkirim tetap aman setelah muat ulang.
- Aktifkan **kunci layar** Android (PIN/pola) dan biarkan enkripsi perangkat menyala.

### 6.1 Menyiapkan kasir pertama kali (Fase 1)

1. Owner masuk → **Meja & Lantai** → tambah lantai/area (mis. "Lantai 1"), lalu **+ Meja**. Bisa sekaligus: `1-12`, `01-12`, atau `A1, A2, VIP`. Meja yang tidak dipakai cukup **dinonaktifkan** (tidak dihapus).
2. **Menu** → tambah **kategori** dulu (pilih antrean: Makanan → dapur, Minuman → bar), lalu tambah **menu** dan harganya (belum termasuk pajak). Mengubah harga hanya berlaku untuk pesanan berikutnya; harga lama tersimpan di **Riwayat harga**.
3. **Pengaturan** → periksa pajak (bawaan: nonaktif), lebar kertas struk (58/80 mm), dan tulisan bawah struk.
4. **Karyawan & Akun** → buat akun kasir dengan role **Kasir / Operasional**. Laporan penjualan bawaan hanya untuk Owner; bisa diberikan lewat **Hak Akses** (izin "Lihat dashboard penjualan dan laporan pembatalan").

### 6.2 Tablet kasir bersama dan PIN

1. Di **tablet kasir** (bukan HP pribadi), Owner masuk → **Tablet POS** → **Jadikan perangkat ini Tablet POS**.
2. Owner menekan **Ganti pengguna**. Setiap karyawan masuk sekali dengan password, lalu **Akun Saya → PIN tablet POS** → buat PIN 6 angka.
3. Sesudah itu, di layar masuk cukup **ketuk nama → ketik PIN**. Pengguna sebelumnya otomatis keluar, dan semua transaksi tercatat atas nama yang sedang masuk.
4. PIN salah 5 kali → terkunci sementara (5 menit, lalu makin lama sampai 60 menit). Karyawan tetap bisa masuk dengan password.
5. **Tablet hilang/diganti**: dari perangkat lain, Owner → **Tablet POS** → **Cabut**. Semua orang di tablet itu langsung keluar dan semua PIN-nya terhapus.
6. Owner **tidak** memakai PIN; Owner selalu masuk dengan password.

### 6.3 Mencetak tagihan dan struk

- Tombol **Cetak tagihan** (sebelum bayar) dan **Cetak struk** (sesudah lunas) membuka dialog cetak Android. Pilih printer struk lewat layanan cetak yang disediakan aplikasi printer (dipasang dari Play Store sesuai merek printer).
- Atur ukuran kertas di dialog cetak sama dengan Pengaturan (58 mm atau 80 mm), margin **tidak ada/none**.
- Setiap cetak dicatat. Cetak kedua dan seterusnya otomatis bertanda **\*\*\* CETAK ULANG \*\*\***. Cetak ulang struk lama ada di **Riwayat Transaksi**.
- Merek printer: **EPPOS** (jawaban Owner K6). Untuk mencetak dari tablet Android, pasang aplikasi cetak/print service dari pembuat printer (atau aplikasi print service umum untuk printer thermal ESC/POS) dari Play Store, sambungkan printer (Bluetooth/USB), lalu pilih printer itu di dialog cetak. Model, lebar kertas, dan cara sambung masih perlu dicek; setelah itu tata letak struk diuji di printer aslinya.

### 6.4 Aturan harian di layar kasir

- **QRIS**: catat dulu, lalu tekan **Sudah masuk** hanya bila uangnya sudah terlihat di aplikasi merchant/mutasi. Sebelum itu tagihan belum lunas.
- **Batal item** dan **diskon** wajib alasan; semuanya masuk catatan aktivitas, dan pembatalan muncul di **Laporan Penjualan → Laporan pembatalan item** (yang dibatalkan setelah selesai dibuat diberi tanda).
- **Tagihan lunas tidak bisa diubah** (G11). Data transaksi tidak bisa dihapus, termasuk lewat database langsung.
- Di **perangkat selain Tablet POS offline** (HP, laptop, tablet kedua): bila muncul "Data belum diperbarui" atau "Offline", **jangan menerima pembayaran dulu**; tunggu tersambung. Bila koneksi putus tepat saat mengirim, tekan **Kirim ulang**: aman, tidak akan tercatat dua kali.
- Di **Tablet POS offline**: kasir tetap bisa bekerja saat internet mati (lihat 6.5).

### 6.5 Tablet POS offline (Fase 2): kasir saat internet mati

**Siapa yang bisa offline.** Hanya **satu** tablet per cafe: **Tablet POS offline**. Tablet pertama yang didaftarkan otomatis menjadi Tablet POS offline (bertanda di menu **Tablet POS**). Tablet lain, HP, dan laptop tetap butuh internet.

**Persiapan (saat internet menyala), sekali per karyawan:**

1. Di Tablet POS offline, karyawan masuk lalu membuat PIN (**Akun Saya → PIN tablet POS**), kemudian **Ganti pengguna** dan masuk sekali dengan PIN itu.
2. Sesudah itu namanya muncul di layar masuk saat internet mati. Karyawan yang belum pernah masuk dengan PIN di tablet itu **tidak bisa** masuk saat offline.
3. **Owner tidak memakai PIN**, jadi Owner hanya bisa bekerja offline bila sudah masuk sebelum internet mati dan tab aplikasi tidak ditutup.
4. Buka layar **Kasir** sebentar saat online supaya menu, meja, dan tagihan terbaru tersimpan di tablet.

**Saat internet mati:**

- Di pojok kanan atas muncul tanda **Offline** dan angka antrean (aksi yang menunggu dikirim). Ketuk tanda itu untuk rincian: antrean, sinkron terakhir, gangguan terakhir.
- Yang bisa: buka meja/takeaway, kirim pesanan, centang antrean dapur/bar, batal item, diskon, **bayar tunai**, cetak tagihan/struk, pindah meja.
- Yang tidak bisa: **QRIS** (pilihannya nonaktif; terima tunai atau tunggu internet), mengubah menu/harga/meja, membuat akun, melihat Riwayat/Laporan. Halaman selain Kasir terbuka lagi setelah tersambung.
- Nomor tagihan dari tablet memakai huruf tablet, misalnya `261213-A004`.
- Refresh atau aplikasi tertutup **tidak** menghapus antrean. Bila aplikasi dibuka lagi tanpa internet, pilih nama lalu masukkan PIN. PIN salah 5× → terkunci 5 menit di tablet itu.
- **Jangan** menghapus data Chrome, mencopot aplikasi, atau mereset tablet selama angka antrean belum 0.

**Saat internet kembali:** antrean terkirim otomatis (tidak perlu menekan apa pun). Angka antrean turun ke 0 dan tanda kembali **Online**. Kiriman ulang aman; transaksi tidak tercatat dua kali.

**Bila ada masalah sinkron** (tanda segitiga di penanda sinkron, atau peringatan di Beranda Owner):

1. Owner → menu **Sinkron Tablet** → **Perlu dicek**. Setiap kartu menjelaskan aksi, kasir, waktu, dan masalahnya. Server **tidak pernah** menimpa data diam-diam.
2. Pilihan:
   - **Kirim ulang**: setelah penyebabnya diperbaiki (mis. tagihan lain di meja itu sudah ditutup).
   - **Terapkan paksa**: hanya untuk total berbeda, harga tidak dikenal, nomor tagihan terpakai, atau akun nonaktif, dan hanya bila aksinya memang terjadi di cafe.
   - **Buang**: alasan wajib. Bisa ikut membuang aksi berikutnya yang tertahan. Event tetap tersimpan (tidak dihapus) beserta alasannya.
3. Tab **Diterima dengan catatan** menampilkan aksi yang sudah diterapkan tapi perlu diketahui Owner, misalnya harga berubah selama offline atau jam tablet salah.
4. Semua keputusan tercatat di **Catatan Aktivitas**. Owner bisa memberi wewenang ini ke orang lain lewat **Hak Akses → wewenang "Selesaikan konflik sinkronisasi tablet"**.

**Memindahkan peran offline ke tablet lain** (tablet lama rusak/diganti): Owner → **Tablet POS** → di baris tablet baru tekan **Jadikan Tablet POS offline**. Tablet lama berhenti bisa offline, tapi **sisa antreannya tetap dikirim** begitu tablet lama tersambung internet, jadi jangan reset tablet lama sebelum antreannya 0. Ulangi langkah persiapan PIN di tablet baru.

**Tablet hilang:** Owner → **Tablet POS** → **Cabut**. Semua kiriman dari tablet itu ditolak dan kuncinya dihapus. Transaksi yang belum terkirim dari tablet yang hilang tidak bisa dipulihkan; uang tunai di laci tetap jadi pegangan saat menghitung kas.

**Memantau:** menu **Tablet POS** dan **Laporan Penjualan → Sinkron Tablet POS** menampilkan sinkron terakhir, antrean, dan masalah tiap tablet. Bila tablet masih punya antrean atau masalah, laporan diberi tanda "mungkin belum lengkap".


### 6.6 Stok & pembelian (Fase 3): pemakaian harian

Semua ada di menu **Stok & Pembelian**. Tab yang tampil tergantung izin tiap akun; angka kecil di tab = hal yang menunggu tindakan. Owner juga melihat ringkasannya di **Beranda → "Perlu tindakan di Stok & Pembelian"**.

**Persiapan sekali (Owner):**

1. **Stok → Barang baru**: isi nama, kategori, dan **satuan dasar** (satuan terkecil yang dipakai menghitung, mis. `g`, `ml`, `pcs`). Satuan dasar **terkunci** setelah barang dipakai, jadi pilih dengan teliti.
2. Buka barang → **Setup & aktifkan / Atur barang**: tambah satuan beli (mis. `kg = 1000 g`, `karton = 12 liter`), isi **batas minimum** bila perlu, lalu **Simpan & aktifkan**. Barang yang dibuat karyawan saat mencatat barang datang berstatus **Menunggu setup** sampai langkah ini selesai.
3. **Resep**: pilih menu → isi bahan dan jumlah per porsi → **Simpan & setujui**. Mulai saat itu stok bahan berkurang otomatis setiap pesanan menu itu dikirim ke dapur/bar. Mengubah resep = buat draf baru lalu **Setujui & pakai**; resep lama tetap tersimpan di riwayat.

**Harian (karyawan):**

- **Barang datang**: **Catat barang datang** → pilih barang, isi jumlah, ambil **foto nota** → simpan. Stok langsung bertambah. Karyawan **tidak** mengisi nominal (keputusan G14).
- **Waste**: **Laporkan waste** bila ada bahan rusak, kedaluwarsa, tumpah, makan karyawan, dll. Stok baru berkurang **setelah disetujui** Owner.
- **Belanja**: bahan di bawah batas minimum otomatis masuk **Daftar belanja**. Centang bahan → **Ajukan pembelian** → tunggu persetujuan. Setelah disetujui, tekan **Catat barang datang** dari pengajuan itu saat barang tiba.
- **Bahan habis mendadak**: buka barang → **Tandai tidak tersedia**, supaya tim tahu.

**Harian/mingguan (Owner):**

- **Barang datang → Nominal belum diisi**: buka nota, cocokkan dengan foto, isi **nominal per baris** dan **dibayar dari**, lalu simpan. Sampai diisi, modal memakai nilai sementara (rata-rata saat itu). Salah isi? **Koreksi nominal** dengan alasan.
- **Waste** dan **Belanja**: setujui atau tolak (alasan tercatat).
- **Stock opname** (disarankan rutin, mis. mingguan): **Mulai stock opname** → pilih semua barang atau per kategori → isi **hitungan fisik** → **Kirim untuk disetujui** → Owner **Periksa** selisihnya lalu setujui. Hanya selisih yang disetujui yang mengubah stok.
- Koreksi kecil di luar opname (mis. bahan batal yang masih layak dipakai): buka barang → **Penyesuaian stok** dengan alasan.

**Yang perlu diketahui:**

- Stok **boleh minus**: pesanan tidak pernah diblokir karena stok (blueprint §7.3). Stok minus ditandai merah, artinya ada barang datang/waste yang belum dicatat atau resep perlu dicek.
- Riwayat setiap barang (**Riwayat stok**) tidak bisa dihapus atau diubah; koreksi selalu berupa baris baru beralasan.
- Kolom **modal/nilai** hanya terlihat oleh Owner dan akun yang diberi izin "lihat modal". Server tidak mengirim angka itu ke akun lain.
- Di **Tablet POS offline**, peringatan "stok menipis" tidak muncul saat internet mati; stok tetap dipotong ketika antrean terkirim.
- Foto nota ikut tersimpan di database, jadi ukuran backup bertambah (perkiraan ±200–400 KB per foto). Pantau di **Pemeriksaan rutin** (bagian 14).

### 6.7 Kas & keuangan (Fase 4): pemakaian harian

Semua ada di menu **Kas & Keuangan**. Tab yang tampil tergantung izin; angka kecil di tab = hal yang menunggu tindakan. Ringkasannya juga ada di **Beranda → "Perlu tindakan di Kas & Keuangan"**.

**Sekali saja (Owner), sebelum dipakai:**

1. Hitung semua uang di laci kasir.
2. **Kas & Keuangan → Kas laci → Mulai buku kas**: isi hasil hitungan → **Mulai buku kas**. Sejak saat itu aplikasi menghitung **uang seharusnya di laci**.

**Aturan emas:** setiap uang yang **keluar atau masuk laci** selain pembayaran tunai pelanggan **dicatat saat itu juga**:

| Kejadian | Tombol | Siapa |
|---|---|---|
| Ambil uang untuk belanja bahan / keperluan cafe | **Ambil uang belanja** (pilih siapa yang mengambil) | Kasir, Supervisor, Stok/Gudang |
| Bayar sesuatu yang jumlahnya sudah pasti (galon, gas) | **Ambil uang belanja** → centang **Langsung dibayar** + kategori | sama |
| Pulang belanja | Di daftar **Uang belanja belum dipertanggungjawabkan** → **Selesaikan**: isi yang terpakai, kembalikan sisanya ke laci, foto nota | sama |
| Belanja **bahan** | Selain itu, catat barangnya di **Stok → Barang datang**, "Dibayar dari: **Kas kecil**". Nilai bahan dihitung dari nota ini (tidak dobel) | pencatat barang datang / Owner |
| Setor ke bank / simpan di brankas / tambah uang kembalian | **Tambah / pindah uang** | Kasir, Supervisor, Owner |
| Owner mengambil uang untuk pribadi | **Penarikan Owner** | Owner saja |

**Akhir hari (Kasir/Supervisor):**

1. Pastikan Tablet POS sudah tersambung dan antreannya 0 (bila ada peringatan kuning di Kas laci, tunggu sinkron dulu).
2. **Closing kas** → hitung semua uang fisik → isi **Uang dihitung di laci**.
3. Cocok → simpan. Kurang/lebih → **tulis alasannya** → simpan. Closing tidak bisa diubah setelah disimpan; hasil hitungan menjadi saldo awal berikutnya.

**Owner (harian/mingguan):**

- **Riwayat closing → Perlu review**: baca alasan, cek, lalu **Review** dengan catatan. Baru setelah di-review, kurang/lebih masuk laba rugi. Closing yang bertanda "ada pembayaran tunai yang masuk setelah closing" juga perlu di-review lagi.
- **Penggantian uang → Menunggu persetujuan**: cek foto bukti → **Setujui** (boleh ubah nominal, alasan wajib) atau **Tolak** (alasan wajib) → setelah uang diberikan, **Bayar** (dari kas laci, transfer, atau uang Owner).
- **Laporan keuangan**: pilih rentang tanggal; baca **Laba rugi** dan **Saldo akun**. Kotak kuning di atas laporan = hal yang belum selesai sehingga angka masih bisa berubah. **Unduh jurnal (CSV)** untuk akuntan.

**Karyawan yang memakai uang pribadi:** **Penggantian uang → Ajukan penggantian** → pilih kategori (atau nota barang datang yang dibayar dengan uang karyawan), isi nominal, foto nota.

**Yang perlu diketahui:**

- Data kas, closing, dan jurnal **tidak bisa dihapus atau diubah**. Salah catat diperbaiki dengan catatan baru (mis. **Tambah / pindah uang** dengan keterangan), dan selisih tetap terlihat di closing.
- Laporan keuangan adalah **laporan manajemen** untuk Owner, bukan laporan pajak. Daftar akun masih usulan; sebaiknya dicek akuntan.
- Bila Laporan keuangan menampilkan peringatan merah **"Ada transaksi yang gagal dibukukan"**, jangan ubah apa pun di database. Ambil log aplikasi (`docker compose logs app --tail 200`) dan hubungi admin teknis.

### 6.8 Booking, karaoke & aset (Fase 5): pemakaian harian

Semua ada di menu **Booking & Karaoke** (tab **Jadwal booking**, **Perlu tindakan**, **Karaoke**, **Aset & kerusakan**). Ringkasannya juga ada di **Beranda**.

**Sekali saja (Owner), sebelum dipakai:**

1. **Pengaturan → Aturan booking & karaoke**: cek angka dari blueprint (buffer 30 menit, acara/karaoke minimal H-1, DP 50%, minimum order karaoke Rp200.000, gratis 60 menit, peringatan 10 menit). **Isi tarif ekstensi karaoke per jam.** Selama tarif kosong, staf tidak bisa mencatat ekstensi.
2. **Booking & Karaoke → Aset & kerusakan → Isi daftar aset awal** (TV karaoke, speaker JBL portable, Mikrofon 1–4). Bisa diubah/ditambah kemudian.
3. **Hak Akses**: bila Supervisor perlu memverifikasi DP atau mengizinkan karaoke di bawah minimum order, berikan wewenangnya per orang. Bawaan: Owner saja.

**Saat ada pesanan booking (Kasir/Supervisor):**

1. **Jadwal booking → Booking baru**: pilih meja, atau **Satu lantai penuh** untuk acara/karaoke. Isi nama, nomor WA, tanggal, jam, perkiraan tagihan (aplikasi menyarankan DP 50%). Booking tersimpan sebagai **Draft**; meja **belum** dikunci.
2. Pelanggan membayar DP → buka booking → **Catat DP**: transfer ke Owner / QRIS / tunai di cafe, nomor referensi, foto bukti. DP tunai langsung masuk hitungan uang laci.
3. **Owner** mengecek mutasi rekening / aplikasi QRIS → **Perlu tindakan → Verifikasi**. Booking otomatis menjadi **Confirmed** dan meja/lantai terkunci (termasuk 30 menit persiapan). Bila slot sudah diambil booking lain, booking tetap Draft: pindah jadwal lalu **Confirm sekarang**.
4. Salah catat DP → **Salah catat** + alasan (tidak dihapus, tetap ada di riwayat).

**Hari H:**

1. Atur status persiapan: **Belum → Sedang → Siap**. Yang belum siap saat jam mulai tampil **Terlambat**.
2. Di layar Kasir, meja yang dipesan tampil **Dipesan** dan tidak bisa dibuka tamu lain.
3. Pelanggan datang → **Pelanggan datang** → tagihan dibuka di meja itu dengan nama pemesan → pesan seperti biasa.
4. Saat bayar → **Pakai DP booking** → sisa tagihan dibayar tunai/QRIS seperti biasa. Tagihan lunas → booking **Selesai**.
5. Pelanggan belum datang setelah jam mulai → **Pelanggan terlambat**: tetap ditunggu, atau lepas slot (alasan wajib) agar meja bisa dipakai tamu lain.

**Karaoke:**

1. Pastikan pesanan kelompok sudah mencapai minimum order (dihitung sebelum pajak).
2. **Karaoke → Mulai karaoke** → pilih tagihannya → **Mulai karaoke**. Di bawah minimum order hanya Owner/yang diberi wewenang yang bisa memulai, dengan alasan.
3. Timer berjalan (gratis 60 menit). 10 menit sebelum habis muncul peringatan; lewat waktu, timer tetap berjalan dan berwarna merah (karaoke **tidak** diputus otomatis).
4. Pelanggan ingin tambah waktu → **Catat ekstensi** (30/60/120 menit atau lainnya) **sebelum** waktu tambahan dimulai. Biaya langsung masuk tagihan (tanpa pajak dan diskon). Salah catat → batalkan dengan alasan sebelum ekstensi mulai (setelah itu hanya Owner).
5. Selesai → **Akhiri karaoke**.

**Aset & kerusakan:**

- Speaker/mikrofon dibawa ke meja/lantai lain → **Pakai**; dikembalikan → **Kembalikan**. Satu aset hanya bisa dipakai di satu tempat dalam satu waktu.
- Ada yang rusak → **Lapor rusak** + foto (semua akun bisa).
- **Owner**: buka laporan → catat tindakan, suku cadang, biaya, dan status (**Tidak bisa dipakai** / **Sedang diperbaiki** / **Selesai diperbaiki** / **Tidak perlu tindakan**). Aset yang ditandai tidak bisa dipakai tidak bisa dipinjam.

**Owner (harian):** buka **Perlu tindakan**:

- **DP menunggu verifikasi** → cek mutasi → Verifikasi.
- **Sisa DP perlu diputuskan** (tagihan lunas dengan sisa DP, booking dibatalkan, atau slot dilepas) → **Putuskan sisa DP**: dikembalikan (tunai dari laci / transfer) atau hangus. Belum ada aturan otomatis (TBD 4).
- **Kompensasi menunggu persetujuan** → setujui dengan catatan. Bila kompensasinya potongan harga, kasir memberi diskon di tagihan seperti biasa.
- Hanya Owner yang bisa membatalkan booking yang sudah ada DP-nya.

**Yang perlu diketahui:**

- Booking, DP, karaoke, aset, dan laporan kerusakan **tidak bisa dihapus**. Semua perubahan ada di riwayat booking dan di Catatan Aktivitas.
- DP adalah **uang muka pelanggan**, bukan penjualan. Penjualan baru diakui saat tagihan lunas. DP hangus masuk "Pendapatan pembatalan booking"; biaya ekstensi masuk "Pendapatan karaoke".
- Tablet POS yang sedang **offline** belum bisa memakai DP dan tidak memblokir meja yang dipesan. Saat internet mati, cek jadwal di halaman Booking dari HP yang masih online.

---

### 6.9 Karyawan, absensi & gaji (Fase 6): pemakaian harian

Menu: **Absensi & Jadwal** (tab **Absensi**, **Jadwal kerja**) dan **Gaji & Kasbon** (tab **Slip gaji**, **Lembur & bonus**, **Kasbon**). Karyawan memakai **Akun Saya**.

**Sekali saja (Owner), sebelum dipakai:**

1. **Pengaturan → Karyawan & gaji**:
   - Berdiri di dalam cafe, tekan **Pakai lokasi saya sekarang** (izinkan lokasi di browser), lalu simpan. Tanpa titik ini karyawan tidak bisa absen dari HP.
   - Cek radius (usulan 100 m) dan batas akurasi GPS (usulan 100 m). Bila sinyal GPS di dalam cafe lemah, absen lewat tablet cafe.
   - Isi **rentang telat → potongan**, **potongan per hari tidak hadir**, **tarif lembur per jam**, dan **tanggal gajian**. Semua boleh dikosongkan; bila kosong, Owner mengetik nominalnya di slip setiap bulan.
2. **Karyawan → (nama) → Gaji pokok → Isi gaji pokok**: nominal per bulan dan berlaku mulai. Perubahan berikutnya lewat **Ubah gaji** (riwayat tetap tersimpan).
3. **Absensi & Jadwal → Jadwal kerja**: tekan nama karyawan → centang **Kerja** dan isi jam masuk/pulang per hari (hari tanpa centang = libur) → **Simpan jadwal**. Jadwal berlaku mulai hari ini. Satu hari berbeda (tukar shift, libur khusus) → tekan kotak hari itu.
4. **Hak Akses**: bila Supervisor perlu mengatur jadwal, centang "Kelola jadwal kerja" untuk role-nya. Wewenang mengisi jam pulang yang terlupa, mencatat izin/sakit, atau melihat gaji orang lain diberikan per orang. Bawaan: Owner saja.

**Setiap hari (karyawan):**

1. Buka **Akun Saya** dari HP pribadi (di dalam cafe) atau dari tablet cafe → **Absen masuk**. Telat tercatat otomatis dari jadwal.
2. Pulang → **Absen pulang**. Batasnya 4 jam setelah jadwal pulang; lewat dari itu minta Owner/penanggung jawab mengisi.
3. Karyawan bisa melihat jadwal 7 hari, rekap absensi bulan ini, slip gaji, dan sisa kasbon miliknya sendiri. Di tablet bersama, gaji dan kasbon **tidak** ditampilkan.

**Setiap hari (Owner/penanggung jawab), Absensi & Jadwal → Absensi:**

- **Belum absen pulang** → **Isi jam pulang** + alasan.
- **Hari kerja tanpa keterangan** (terjadwal kerja tapi tidak absen) → **Catat keterangan** (izin/sakit/cuti/alpa) dan pilih **Tetap dibayar** atau **Dipotong**. Izin/cuti yang sudah diketahui sebelumnya bisa dicatat lebih dulu lewat **Catat izin/sakit/cuti**. Tidak ada alpa otomatis; hari tanpa keterangan menahan persetujuan slip.
- Lupa absen masuk tetapi benar bekerja → **Catat absensi manual** + alasan.
- Telat dengan alasan yang diterima → **Keterangan telat** + alasan (hari itu tidak dipotong).
- Tidak ada yang bisa membereskan absensinya **sendiri** (kecuali Owner).

**Kapan saja (Owner), Gaji & Kasbon:**

- **Lembur & bonus**: **Catat lembur** (tanggal, durasi, nominal; bila tarif diisi, ada tombol **Pakai saran**) dan **Catat bonus** (bulan, nominal, alasan). Salah catat → **Batalkan** + alasan.
- **Kasbon**: **Beri kasbon** → karyawan, nominal, dari **transfer** (disarankan) atau kas laci. Aplikasi memberi peringatan bila kasbon lama belum lunas atau total kasbon ≥ gaji pokok, tetapi tidak melarang. Salah catat bisa dibatalkan selama belum dipotong di slip (kasbon tunai: sebelum closing kas laci).

**Akhir bulan (Owner), Gaji & Kasbon → Slip gaji:**

1. Sebaiknya setelah tanggal terakhir bulan: bereskan dulu "Belum absen pulang" dan "Hari kerja tanpa keterangan".
2. **Buat payroll (bulan)** (bulan lain: isi **Bulan lain** → **Buka / buat**) → slip Draft untuk setiap karyawan aktif.
3. Buka setiap slip yang bertanda **N hal perlu diisi** (di slip tampil kotak merah "Belum bisa disetujui"): isi yang diminta (gaji pokok bila belum ada, potongan telat/tidak hadir bila aturannya kosong, **potongan kasbon** bila masih ada kasbon — boleh 0). Tambahan/potongan lain bisa ditambah dengan keterangan. **Simpan perubahan**.
4. **Setujui slip** (satu per satu) atau **Setujui N slip yang siap**. Setelah disetujui angkanya **terkunci**, kasbon berkurang, dan karyawan bisa melihat & mengunduh slip PDF. Ada yang salah? Koreksi lewat tambahan/potongan di slip bulan berikutnya.
5. Pada hari gajian → buka slip → **Bayar gaji**: kas laci atau transfer, tanggal, foto bukti (opsional). Selalu **penuh**, tidak bisa sebagian. Beranda mengingatkan beberapa hari sebelum tanggal gajian dan menghitung slip yang belum dibayar.

**Yang perlu diketahui:**

- Absensi, gaji, kasbon, dan slip **tidak bisa dihapus**. Salah catat dibatalkan dengan alasan dan tetap ada di Catatan Aktivitas.
- Gaji/kasbon yang dibayar **tunai** ikut mengurangi uang seharusnya di laci dan nominalnya terlihat oleh yang berizin melihat kas (tanpa nama karyawan). Agar lebih privat, bayar lewat **transfer**.
- Bila ada yang tidak berwenang melihat jurnal, baris gaji & kasbon di jurnal digabung per hari tanpa rincian.

### 6.10 Cek Data, Cek Tablet & Panduan (Fase 7): sebelum dan sesudah go-live

Checklist lengkap hari H dan rencana kembali ke versi lama: [go-live.md](go-live.md).

**Cek Data (Owner).** Menu **Cek Data** mencocokkan ulang seluruh catatan: total tagihan dengan item & pembayaran, stok dengan riwayatnya, uang laci & persediaan di jurnal dengan sumbernya, DP, gaji & kasbon, dan antrean tablet. Tidak ada data yang diubah.

- **Cocok**: tidak perlu apa-apa.
- **Perlu dicek**: bukan kesalahan data, tetapi ada yang tertinggal (misalnya tagihan terbuka lebih dari 24 jam, QRIS menunggu lebih dari 2 jam, tablet belum mengirim lebih dari 1 jam). Selesaikan dari menu yang disebut di rinciannya.
- **Tidak cocok**: ada data yang tidak sesuai riwayatnya. Jangan diperbaiki sendiri di database; catat rinciannya dan hubungi tim teknis.
- Dari server (misalnya untuk dijadwalkan): `docker compose exec app node dist/check-data.js` (kode keluar 0 = cocok, 1 = ada yang tidak cocok).

**Cek Tablet (Owner & Tablet POS).** Buka menu **Cek Tablet** di setiap tablet sebelum dipakai pertama kali, setelah tablet direset/diperbarui, dan setiap kali tablet terasa lambat. Semua harus **Siap**. Yang **Perlu dicek** atau **Belum siap** menampilkan langkah perbaikannya, misalnya:

- *Data offline tidak dihapus otomatis* → pasang aplikasi ke layar utama (Chrome ⋮ → **Instal aplikasi**), lalu selalu buka dari ikon itu.
- *Jam tablet* → nyalakan **Tanggal & waktu otomatis** di pengaturan Android.
- *Terdaftar sebagai Tablet POS* → daftarkan di menu **Tablet POS** (bagian 6.2).
- *Kecepatan tablet* → tutup aplikasi lain; bila tetap lambat, pakai tablet yang lebih baru untuk kasir.

**Panduan (semua akun).** Menu **Panduan** berisi langkah singkat bergambar per tugas (Semua karyawan, Kasir, Dapur & bar, Stok & gudang, Supervisor, Owner). Setiap orang hanya melihat bagian sesuai tugasnya; Owner melihat semuanya. Gambar memakai data contoh. Panduan perlu internet (gambarnya tidak disimpan di tablet agar tablet tetap ringan). Versi untuk dicetak: [docs/panduan/Panduan-The-Five.md](panduan/Panduan-The-Five.md).

## 7. Backup harian

Yang terjadi otomatis setiap hari pukul `BACKUP_TIME` (bawaan 03:00, zona waktu `TZ`):

1. Database disalin (`pg_dump`).
2. Salinan dienkripsi dengan `RESTIC_PASSWORD` dan dikirim ke penyimpanan di luar VPS.
3. Backup lama dirapikan: disimpan **14 harian, 8 mingguan, 12 bulanan** (keputusan Owner).
4. Setiap **tanggal 1**, backup terbaru otomatis diuji dengan cara dipulihkan ke database sementara (lihat bagian 8).

Melihat hasil backup terakhir:

```bash
docker compose logs backup --tail 30
```

Daftar semua backup yang tersimpan:

```bash
docker compose run --rm backup restic snapshots
```

Membuat backup saat ini juga (misalnya sebelum mengubah sesuatu yang besar):

```bash
docker compose run --rm backup backup.sh manual
```

Kehilangan data maksimal dengan backup harian adalah **24 jam** (keputusan Owner). Karena itu, backup juga otomatis dibuat **sebelum setiap update** (bagian 10).

### 7.1 Memilih tempat penyimpanan backup

Backup **harus** disimpan di luar VPS: jika VPS rusak atau hilang, backup di dalam VPS ikut hilang. Isi backup selalu **dienkripsi** dengan `RESTIC_PASSWORD` sebelum dikirim, jadi penyedia penyimpanan tidak bisa membaca data cafe.

| Pilihan | Biaya | Cocok untuk |
|---|---|---|
| **Google Drive** (akun Google cafe) | Gratis sampai 15 GB (kuota dibagi dengan Gmail dan Google Photos akun itu). **Tidak perlu** langganan Google Cloud. | Paling mudah dimulai bila cafe sudah punya akun Google. Sebaiknya akun Google khusus cafe, bukan akun pribadi. |
| **Object storage S3-compatible** (mis. Cloudflare R2, Backblaze B2, Wasabi, atau layanan sejenis dari penyedia VPS) | Ada paket gratis/murah; cek syarat dan harga terbaru saat mendaftar. | Lebih tahan untuk jangka panjang dan data besar. |

**Kenapa tidak GitHub?** GitHub dibuat untuk menyimpan kode, bukan backup database: batas ukuran file 100 MB, ukuran repositori dianjurkan kecil, dan backup lama tidak bisa benar-benar dihapus dari riwayatnya. Alat backup yang dipakai (restic) juga tidak mendukung GitHub.

#### Pilihan A: Google Drive

Dikerjakan sekali di VPS. Siapkan juga komputer/laptop yang punya browser (untuk login Google).

1. Di laptop, unduh **rclone** dari situs resminya (rclone.org → Downloads), lalu ekstrak.
2. Di VPS, jalankan:

   ```bash
   docker compose run --rm backup rclone config
   ```

3. Jawab pertanyaannya:
   - `n` (New remote), nama: **`gdrive`**
   - Storage: pilih **Google Drive** (`drive`)
   - `client_id` dan `client_secret`: kosongkan (tekan Enter)
   - Scope: pilih **`drive.file`** (rclone hanya bisa melihat file yang ia buat sendiri, bukan seluruh isi Drive)
   - `service_account_file`: kosongkan; *Edit advanced config*: `n`
   - *Use web browser to automatically authenticate?*: **`n`** (VPS tidak punya browser)
   - Layar menampilkan perintah `rclone authorize "drive" "…"`. Jalankan perintah itu **di laptop** (dari folder rclone tadi), login dengan akun Google cafe, izinkan, lalu salin token yang muncul dan tempel ke VPS.
   - *Configure this as a Shared Drive?*: `n`, lalu `y` untuk menyimpan, `q` untuk keluar.
4. Di file `.env`, isi:

   ```
   RESTIC_REPOSITORY=rclone:gdrive:backup-pos-cafe
   ```

   Kosongkan `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION`.
5. Jalankan ulang layanan backup dan buat backup pertama:

   ```bash
   docker compose up -d backup
   ```

   ```bash
   docker compose run --rm backup backup.sh manual
   ```

6. Cek: di Google Drive muncul folder **backup-pos-cafe** (isinya file acak terenkripsi, itu normal). Lalu jalankan uji restore (bagian 8).

Izin akses Google Drive tersimpan di volume Docker `backup-rclone`, bukan di repositori kode. Jika VPS hilang, cukup ulangi langkah 2–3 di VPS baru; yang **wajib** tetap sama hanyalah `RESTIC_PASSWORD`. Jika kuota 15 GB hampir penuh, Google akan mengirim email peringatan: kosongkan ruang atau pindah ke pilihan B.

#### Pilihan B: Object storage S3-compatible

1. Daftar di penyedia, buat **bucket** baru (private), lalu buat **access key** khusus untuk bucket itu.
2. Di file `.env`, isi `RESTIC_REPOSITORY=s3:https://ALAMAT-ENDPOINT/NAMA-BUCKET/pos-cafe`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, dan `AWS_DEFAULT_REGION` (jika penyedia memintanya).
3. Lanjutkan seperti langkah 5–6 pilihan A.

---

## 8. Uji restore (aman, tidak menyentuh data asli)

Backup baru bisa dipercaya kalau terbukti bisa dipulihkan. Uji ini memulihkan backup ke database **sementara**, membandingkan jumlah datanya, lalu menghapus database sementara itu. Data asli tidak tersentuh.

```bash
docker compose run --rm backup restore-check.sh
```

Hasil yang benar diakhiri dengan `UJI RESTORE BERHASIL`. Pengujian ini berjalan otomatis setiap tanggal 1; jalankan juga secara manual minimal sebulan sekali dan catat hasilnya.

**Uji pemulihan lengkap (bulanan, dan wajib sebelum go-live):**

```bash
sh infra/scripts/restore-test.sh
```

Skrip ini memulihkan backup terakhir ke database sementara, membandingkan **semua tabel** dan pengaman database, menjalankan **Cek Data** atas hasil pemulihan, lalu menghapus database sementara. Hasil yang benar diakhiri dengan `UJI PEMULIHAN LENGKAP BERHASIL`. Untuk menguji backup tertentu: `sh infra/scripts/restore-test.sh ID_BACKUP`.

Setelah memulihkan, `restore.sh` dan `restore-check.sh` memperbarui statistik database (`ANALYZE`) supaya layar dan laporan tidak lambat setelah pemulihan.

**Hasil uji di lingkungan pengembangan (13 Des 2026):** sistem dihapus total (termasuk database), dipasang ulang dari nol, lalu dipulihkan dari backup. Data pengguna, karyawan, pengaturan, dan catatan aktivitas **sama persis** dengan sebelum dihapus (dibandingkan dengan sidik data/md5). Login Owner berhasil, dan catatan aktivitas tetap tidak bisa diubah.

**Hasil uji Fase 7 (14 Des 2026):** dengan data uji semua fase (penjualan, stok, kas, booking, gaji), 81 tabel hasil pulih **identik** dengan database asal dan Cek Data **Cocok**. Simulasi VPS hilang: pemulihan penuh 26 detik. Latihan backup → pulih → login juga berjalan otomatis di CI setiap ada perubahan kode (`infra/scripts/ci-backup-drill.sh`).

---

## 9. Pemulihan penuh saat darurat

Gunakan **hanya** jika database rusak atau VPS hilang. Pemulihan mengganti **seluruh** isi database dengan isi backup; data setelah waktu backup itu akan hilang.

### 9.1 VPS masih ada, database rusak

1. Hentikan aplikasi (agar tidak ada yang menulis data):

   ```bash
   docker compose stop app
   ```

2. Pilih backup. Untuk memakai yang terbaru, lewati langkah ini. Untuk memilih yang lain, catat kolom `ID`:

   ```bash
   docker compose run --rm backup restic snapshots
   ```

3. Pulihkan. Ganti `latest` dengan ID backup jika memilih backup tertentu:

   ```bash
   docker compose run --rm -e CONFIRM_RESTORE=PULIHKAN backup restore.sh latest
   ```

4. Nyalakan kembali aplikasi:

   ```bash
   docker compose start app
   ```

5. Buka aplikasi, login, dan periksa data terakhir.

### 9.2 VPS hilang/rusak total

1. Siapkan VPS baru: ikuti bagian **3.1 sampai 3.4**.
2. Pulihkan file `.env` dari password manager Owner (`RESTIC_PASSWORD` dan data penyimpanan backup harus sama persis).
   Jika backup disimpan di Google Drive, sebelum langkah 3 jalankan dulu langkah 2–3 bagian **7.1 pilihan A** (login ulang ke akun Google cafe).
3. Nyalakan database dan layanan backup saja:

   ```bash
   docker compose up -d db backup
   ```

4. Pulihkan:

   ```bash
   docker compose run --rm -e CONFIRM_RESTORE=PULIHKAN backup restore.sh latest
   ```

5. Nyalakan semua:

   ```bash
   sh infra/scripts/deploy.sh
   ```

6. Jika IP VPS berubah, perbarui DNS record (bagian 4).

---

## 10. Memperbarui aplikasi

Update hanya dipasang setelah **diuji di staging** (bagian 12) dan disetujui Owner.

```bash
cd ~/pos-cafe && sh infra/scripts/deploy.sh
```

Yang dilakukan skrip ini:

1. Mengambil kode terbaru.
2. **Membuat backup "sebelum-update"** sebelum database diubah.
3. Membangun versi baru.
4. Menjalankan versi baru. Perubahan struktur database (migrasi) berjalan otomatis dan berversi; data lama tidak ditimpa.
5. Menghapus versi yang lebih lama dari versi sebelumnya (versi sekarang dan sebelumnya tetap ada untuk rollback) dan cache build berumur lebih dari 7 hari, lalu menampilkan sisa disk.

**Catatan update ke Fase 5 (migrasi `0011_booking` + `0012_booking_guards`):** migrasi ini memakai extension PostgreSQL `btree_gist` untuk mencegah booking bentrok. Dengan `compose.yaml` bawaan (image `postgres:16-alpine`, akun `pos`), extension dibuat otomatis. Bila memakai database lain dan migrasi gagal dengan pesan `permission denied to create extension "btree_gist"`, minta admin database menjalankan sekali `CREATE EXTENSION IF NOT EXISTS btree_gist;` di database `pos`, lalu jalankan ulang deploy. Backup "sebelum-update" sudah dibuat, jadi data aman.

**Catatan update pemeriksaan keamanan (14 Des 2026):** tidak ada migrasi database. `compose.yaml` berubah (pengaman container dan batas log), jadi `docker compose up -d` di langkah 4 menyalakan ulang semua layanan sekali (± 10–20 detik). Pasang saat tutup. Setelah itu, lanjutkan pengamanan SSH di bagian 3.2 bila VPS dipasang sebelum tanggal ini.

**Catatan update ke Fase 7:** tidak ada migrasi database. Yang baru: menu Cek Data, Cek Tablet, dan Panduan (bagian 6.10); item tagihan lunas yang tidak dicentang keluar dari antrean dapur/bar setelah 12 jam; aplikasi dimuat per halaman (lebih ringan di tablet). Setelah update, buka **Cek Tablet** di setiap tablet.

**Catatan update ke Fase 6 (migrasi `0013_hr` + `0014_hr_guards`):** menambah tabel karyawan, absensi, kasbon, dan payroll serta pengaman database. Data lama tidak diubah; migrasi berjalan otomatis saat deploy (backup "sebelum-update" dibuat lebih dulu). Setelah update, Owner mengisi **Pengaturan → Karyawan & gaji**, gaji pokok, dan jadwal (bagian 6.9) sebelum karyawan mulai absen.

Pilih waktu sepi (misalnya setelah tutup). Pastikan juga Tablet POS offline sudah tersinkron sebelum update: di menu **Tablet POS** tidak ada "aksi belum terkirim" dan di **Sinkron Tablet** tidak ada yang perlu dicek.

---

## 11. Membatalkan update (rollback)

Jika versi baru bermasalah:

1. Hentikan aplikasi:

   ```bash
   docker compose stop app
   ```

2. Cari backup **sebelum-update** yang terakhir dan catat `ID`-nya:

   ```bash
   docker compose run --rm backup restic snapshots --tag sebelum-update
   ```

3. Pulihkan database ke kondisi sebelum update (ganti `ID_BACKUP`):

   ```bash
   docker compose run --rm -e CONFIRM_RESTORE=PULIHKAN backup restore.sh ID_BACKUP
   ```

4. Kembalikan versi aplikasi sebelumnya. Lihat nilai `PREVIOUS_APP_VERSION` di `.env`, lalu jalankan (ganti `VERSI_SEBELUMNYA`):

   ```bash
   APP_VERSION=VERSI_SEBELUMNYA docker compose up -d app
   ```

5. Ubah juga baris `APP_VERSION=` di `.env` menjadi versi sebelumnya agar tetap dipakai setelah server restart.

Catatan: data yang dimasukkan **setelah** update dan sebelum rollback akan hilang. Karena itu rollback diputuskan Owner, dan update dipasang di waktu sepi.

**Diuji 14 Des 2026:** versi lama (Fase 0) → backup sebelum-update → update ke versi sekarang (6 detik) → langkah 1–5 di atas **8 detik** → login & health OK → update lagi berhasil dan Cek Data **Cocok**.

---

## 12. Server staging (uji coba sebelum produksi)

**Staging** adalah salinan sistem untuk mencoba update sebelum dipasang di produksi, sesuai aturan blueprint "staging terpisah dari production".

Cara yang disarankan **(PROPOSED)**: VPS kecil terpisah dengan subdomain sendiri, misalnya `staging-pos.namacafe.com`.

- Pasang dengan langkah yang sama (bagian 3–5), tetapi dengan `.env` **berbeda**: password database, kode setup, dan password backup sendiri.
- Staging **tidak boleh** memakai repositori backup produksi. Isi `RESTIC_REPOSITORY` dengan lokasi lain (atau bucket lain).
- Jangan isi staging dengan data pribadi karyawan sungguhan. Pakai data contoh.
- VPS staging boleh dimatikan saat tidak dipakai untuk menghemat biaya, jika penyedia VPS menghitung biaya per jam.

---

## 13. Pemulihan akun Owner (lupa password)

Tidak ada tombol "lupa password" di aplikasi dan tidak ada akun rahasia. Ini disengaja demi keamanan.

- **Masih ada Owner lain yang bisa login:** Owner tersebut membuka **Hak Akses → Akun Owner → Reset password**.
- **Tidak ada Owner yang bisa login:** pemulihan hanya bisa dilakukan oleh orang yang punya akses SSH ke VPS:

  ```bash
  docker compose exec app node dist/reset-owner.js USERNAME_OWNER
  ```

  Perintah ini menampilkan **password sementara**, mencabut semua sesi login lama akun tersebut, dan mewajibkan ganti password saat login. Tindakan ini tercatat di Catatan Aktivitas sebagai "Pemulihan akun Owner (dari server)".

Karyawan yang lupa password cukup meminta Owner menekan **Reset password** di halaman karyawan.

---

## 14. Pemeriksaan rutin

| Kapan | Apa | Perintah / tempat |
|---|---|---|
| Harian | Aplikasi bisa dibuka | `https://pos.namacafe.com/api/health` menampilkan `"ok":true` |
| Mingguan | Backup terakhir berhasil | `docker compose logs backup --tail 30` |
| Mingguan | Siapa saja yang login | Aplikasi → **Sesi Login**; cabut perangkat yang tidak dikenal |
| Harian | Sinkron tablet | Beranda Owner tanpa peringatan "aksi tablet perlu dicek"; menu **Tablet POS**: sinkron terakhir baru dan antrean 0 |
| Harian (setelah closing) | Cek Data | Menu **Cek Data**: 0 tidak cocok; selesaikan yang "perlu dicek" (bagian 6.10). Setelah minggu pertama boleh mingguan |
| Saat tablet baru/direset/lambat | Cek Tablet | Menu **Cek Tablet** di tablet itu: semua **Siap** |
| Bulanan | Uji pemulihan lengkap | `sh infra/scripts/restore-test.sh` (bagian 8); catat tanggal & hasilnya |
| Bulanan | Ruang disk VPS | `df -h /` (sisakan minimal 20% kosong). Angka yang sama tampil di akhir setiap `deploy.sh`. Perkiraan pemakaian: [kebutuhan-server](kebutuhan-server.md) §5 |
| Mingguan | Login gagal & perubahan tak dikenal | Aplikasi → **Catatan Aktivitas**; lihat juga [keamanan](keamanan.md) §4 |
| Bulanan | Ukuran database (foto nota ikut di dalamnya) | `docker compose exec db psql -U pos -d pos -c "select pg_size_pretty(pg_database_size(current_database()))"`; bandingkan dengan bulan lalu |
| Harian | Kas | Closing sudah dilakukan; **Beranda** Owner: selisih closing & penggantian uang sudah diputuskan; tidak ada uang belanja yang lama belum diselesaikan |
| Bulanan | Laporan keuangan | **Kas & Keuangan → Laporan keuangan** tanpa peringatan merah; unduh jurnal (CSV) bulan lalu dan simpan/kirim ke akuntan |
| Mingguan | Stok | **Beranda**: tidak ada nota yang lama belum diisi nominalnya; waste & pengajuan sudah diputuskan. Stock opname sesuai jadwal cafe |
| Harian | Absensi | **Absensi & Jadwal → Absensi**: tidak ada "Belum absen pulang" atau "Hari kerja tanpa keterangan" yang lama |
| Bulanan | Gaji | **Gaji & Kasbon → Slip gaji**: semua slip bulan lalu disetujui dan dibayar; tidak ada slip "Disetujui, belum dibayar" yang terlewat |
| Bulanan | Update keamanan server | Otomatis (bagian 3.1); restart VPS di waktu sepi jika diminta: `sudo reboot` |

Melihat log aplikasi jika ada keluhan:

```bash
docker compose logs app --tail 100
```

Log hanya berisi perubahan data, permintaan yang ditolak/gagal, dan yang lambat (P97). Pembaruan layar tiap 5 detik tidak dicatat. Setiap layanan menyimpan log paling banyak 50 MB; yang lama terhapus sendiri.

---

## 15. Larangan penting

- ❌ **Jangan** menjalankan `docker compose down -v`. Opsi `-v` **menghapus database**.
- ❌ **Jangan** membuka port database (5432) ke internet, dan jangan menambah `ports:` untuk `db` atau `app` di `compose.yaml` (Docker melewati firewall ufw).
- ❌ **Jangan** menyalakan lagi login SSH dengan password, dan jangan membagikan kunci SSH. Setiap teknisi memakai kuncinya sendiri; hapus kuncinya dari `~/.ssh/authorized_keys` saat tidak bekerja lagi.
- ❌ **Jangan** mengirim isi `.env`, password, atau password sementara lewat grup chat atau email.
- ❌ **Jangan** mengubah data langsung di database. Semua perubahan lewat aplikasi agar tercatat di Catatan Aktivitas.
- ❌ **Jangan** memasang update langsung di produksi tanpa mencobanya di staging.
- ❌ **Jangan** menghapus data browser di tablet kasir, terutama Tablet POS offline yang masih punya antrean.
- ✅ **Simpan** salinan `.env` (terutama `RESTIC_PASSWORD`) di password manager Owner.
