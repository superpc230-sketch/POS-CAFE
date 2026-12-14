# Keamanan The Five — hasil pemeriksaan dan yang perlu dijaga

> Diperiksa 14 Des 2026 atas permintaan Owner: "cek apakah ada celah keamanan agar tidak dibobol".
> Pemeriksaan memakai tes otomatis (230 tes API, berjalan di setiap perubahan kode) dan percobaan menyerang sistem lengkap dari luar, seperti di VPS (HTTPS, Caddy, database, backup).

## 1. Ringkasan untuk Owner

- **Ditemukan 1 celah penting dan sudah ditutup:** batas "5 kali salah password / PIN" bisa diakali dengan mengirim puluhan tebakan **bersamaan**. Dalam uji, 30 tebakan serentak semuanya diperiksa. Sekarang paling banyak 5 yang diperiksa; sisanya ditolak.
- Beberapa pengaman tambahan dipasang di server (rincian §3).
- Tidak ditemukan cara masuk tanpa password, membuka data orang lain tanpa izin, mengunduh file rahasia, atau mengakali HTTPS.
- **Sisa risiko terbesar ada di luar aplikasi**: password akun email/VPS/domain yang bocor, HP Owner yang hilang, dan VPS yang tidak dirawat. Yang perlu dilakukan Owner ada di §4.

## 2. Yang diperiksa dan hasilnya

### Aplikasi

| Hal | Hasil |
|---|---|
| Semua alamat API wajib login | Lulus. Daftar alamat diambil otomatis dari server, jadi alamat baru yang lupa diberi pengaman langsung ketahuan. Hanya 9 alamat yang memang publik (login, setup awal, PIN di tablet terdaftar, sinkron tablet bertanda tangan) |
| Hak akses per peran | Lulus. Akun tanpa izin ditolak di semua fitur; data gaji hanya pemilik data, Owner, dan yang diberi izin; data gaji tidak dibuka di tablet bersama, juga untuk Owner |
| Password & PIN | Disimpan sebagai hash **Argon2id** (tidak bisa dibaca balik). Pesan salah login sama untuk username yang ada dan tidak ada |
| Batas salah password | 5 kali per akun atau 20 kali per alamat internet dalam 15 menit. **Diperbaiki:** sekarang juga berlaku untuk tebakan serentak, ganti password, dan konfirmasi password saat membuat PIN |
| Batas salah PIN | 5 kali → PIN dikunci 5 menit, makin lama bila berulang. **Diperbaiki:** tebakan serentak |
| Sesi login | Cookie HttpOnly, Secure, SameSite=Strict; bisa dicabut Owner; ganti password mencabut sesi lain |
| Serangan dari situs lain (CSRF) | Ditolak (403) |
| Suntikan perintah database (SQL injection) | Semua query memakai parameter. Satu-satunya SQL mentah berisi nama kolom tetap di kode, bukan isian pengguna |
| Suntikan skrip (XSS) | Tidak ada HTML mentah dari pengguna; Content-Security-Policy ketat (hanya skrip dari server sendiri) |
| Upload foto | Isi file dicek (benar-benar gambar), maksimal 2 MB, hanya bisa dibuka yang berhak |
| Kiriman data sangat besar | Ditolak (batas 1 MB) |
| Pustaka pihak ketiga | `npm audit` untuk program yang dipasang di server: **0 celah**. 8 temuan "moderate" hanya di alat pengembang yang tidak ikut ke server. Diperiksa otomatis di setiap perubahan (CI) |
| Rahasia (password, kunci) di kode | Tidak ada. Diperiksa otomatis di setiap perubahan (gitleaks). Rahasia hanya di file `.env` di VPS |

### Server (diserang dari luar seperti penyerang di internet)

| Percobaan | Hasil |
|---|---|
| Port yang terbuka | Hanya 80 dan 443 (web). Database dan aplikasi tidak bisa dihubungi langsung dari internet |
| HTTP biasa | Dialihkan ke HTTPS |
| TLS 1.0 / 1.1 (versi lama yang lemah) | Ditolak; hanya TLS 1.2 dan 1.3 |
| Header keamanan (HSTS, CSP, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy) | Ada di semua jawaban, termasuk saat error |
| Memalsukan alamat internet (X-Forwarded-For) untuk lolos batas login | Gagal: setelah 20 kali salah tetap ditolak |
| Membuka data tanpa login (karyawan, gaji, laporan keuangan, Cek Data, jejak audit, perangkat) | Semua ditolak (401) |
| Mengunduh `/.env`, `/.git/config`, `/package.json`, kode server | Tidak ada; dijawab 404 |
| 30 tebakan password serentak | Paling banyak 5 diperiksa (setelah perbaikan) |

## 3. Yang diperbaiki sekarang

| No | Temuan | Tingkat | Perbaikan |
|---|---|---|---|
| S1 | Batas salah password/PIN bisa dilewati dengan tebakan serentak (30 dari 30 lolos) | **Tinggi** | Percobaan dicatat dulu baru dihitung; PIN memakai nomor urut percobaan dari database. Diuji otomatis (password, PIN, dan lewat HTTPS di sistem lengkap) |
| S2 | Ganti password dan konfirmasi password saat membuat PIN tidak dibatasi; orang yang menemukan HP/tablet yang masih login bisa menebak password | Sedang | Ikut batas 5 kali per 15 menit. Diuji otomatis |
| S3 | Login SSH ke VPS memakai password (bisa ditebak dari internet) | **Tinggi** bila dibiarkan | [Runbook](runbook.md) §3.2: login dengan SSH key, password & root dimatikan, fail2ban. Langkah dicoba di Ubuntu 24.04 |
| S4 | Container berjalan dengan hak bawaan | Rendah | Aplikasi berjalan sebagai pengguna biasa, file sistem hanya-baca, semua hak khusus Linux dicabut, tidak bisa menaikkan hak (`compose.yaml`) |
| S5 | Log tumbuh tanpa batas (± 12–20 MB/jam saat ramai) sampai disk penuh dan server berhenti | Sedang | Log dibatasi 50 MB per layanan; aplikasi hanya mencatat yang penting (lihat P97 di bawah) |
| S6 | Disk penuh oleh versi lama setelah banyak update | Sedang | `deploy.sh` menghapus versi lama otomatis (versi sekarang dan sebelumnya tetap disimpan untuk rollback) |
| S7 | Alamat seperti `/.env` dijawab halaman aplikasi (bukan bocor, tetapi membingungkan pemindai keamanan) | Info | Dijawab 404 |
| S8 | Skrip update/uji pemulihan bisa menyalakan ulang database saat jam buka bila `compose.yaml` baru berubah | Sedang (keandalan) | `--no-deps` di `deploy.sh` dan `restore-test.sh` |

**P97 (PROPOSED) — aturan log server:** yang dicatat hanya perubahan data, permintaan yang ditolak/gagal, dan permintaan lambat (> 1 detik), beserta waktu, alamat internet, alamat halaman, dan kode hasil. Isi password, cookie, dan data tagihan **tidak** dicatat. Pembaruan layar tiap 5 detik yang berhasil tidak dicatat. Log disimpan paling banyak 50 MB per layanan (± beberapa minggu), lalu yang lama terhapus sendiri. Jejak audit di aplikasi (menu **Catatan Aktivitas**) tetap lengkap dan tidak terpengaruh.

## 4. Yang perlu dilakukan Owner

Aplikasi sekuat akun-akun di sekitarnya. Yang paling sering dibobol justru email dan panel penyedia.

**Sebelum go-live**

- [ ] Aktifkan **verifikasi 2 langkah (2FA)** di: email Google cafe (juga dipakai untuk backup Google Drive), akun penyedia VPS, akun domain, dan GitHub.
- [ ] Simpan semua password di **password manager**; satu password berbeda untuk setiap akun. Password Owner aplikasi: kalimat panjang yang mudah diingat (mis. 4–5 kata acak), bukan nama cafe atau tanggal lahir.
- [ ] Simpan `RESTIC_PASSWORD` (kunci backup) di password manager **dan** salinan kertas di tempat aman. Tanpa itu backup tidak bisa dibuka siapa pun.
- [ ] VPS dipasang dengan langkah [runbook](runbook.md) §3.2 (SSH key, password SSH mati, firewall, fail2ban).
- [ ] Setiap karyawan punya akun sendiri. **Jangan berbagi akun Owner.**
- [ ] Tablet dan HP yang dipakai untuk aplikasi memakai kunci layar.

**Kebiasaan sehari-hari**

- Karyawan berhenti → nonaktifkan akunnya **hari itu juga** (menu **Karyawan & Akun**). Semua sesinya langsung keluar.
- Tablet/HP hilang → menu **Tablet POS → Cabut** untuk tablet, dan **Sesi Login** untuk mencabut sesi HP.
- Jangan pernah mengirim isi `.env`, password, atau kode setup lewat WhatsApp/email.
- Masuk aplikasi hanya dari alamat domain cafe yang benar (ada gembok di browser). Abaikan pesan yang meminta login lewat tautan lain.
- Seminggu sekali buka **Catatan Aktivitas** (jejak audit): lihat login gagal dan perubahan yang tidak dikenal.
- Pasang update aplikasi ([runbook](runbook.md) §10) minimal sebulan sekali; update ini juga mengambil perbaikan keamanan terbaru untuk sistem dasar. Ubuntu memasang update keamanan otomatis (§3.1).

## 5. Sisa risiko yang perlu diketahui

| Risiko | Penjelasan | Yang mengurangi |
|---|---|---|
| Akun Owner aplikasi belum punya 2FA | Bila password Owner bocor, orang lain bisa masuk sebagai Owner | Password panjang + batas salah login + jejak audit. **P96 (PROPOSED, belum dibangun):** 2FA dengan aplikasi authenticator untuk akun Owner. Perlu persetujuan Owner karena fitur baru |
| VPS dibobol sampai tingkat admin (root) | Penyerang bisa membaca semua data dan kunci backup, lalu menghapus backup | SSH key + update otomatis + port tertutup. Simpan backup di tempat yang punya **riwayat/tempat sampah**: Google Drive menyimpan file terhapus di Sampah ± 30 hari (kecuali Sampah ikut dikosongkan); untuk S3 aktifkan *versioning* atau *object lock* bila tersedia. |
| Serangan banjir (DDoS) | Server bisa tidak terjangkau sementara | Tablet POS offline tetap bisa jualan; nota darurat (P94) |
| Orang iseng mengunci login Owner | 5 kali salah password untuk username `owner` mengunci login akun itu 15 menit | Sesi yang sudah login tetap jalan. Ini harga dari batas tebakan password. Kejadiannya terlihat di Catatan Aktivitas |
| Tablet dicuri | Data offline di tablet terkunci PIN (terkunci 5 menit setelah 5 kali salah) dan hanya berisi data kasir terbatas | Cabut tablet di menu Tablet POS segera |
| Orang dalam yang punya izin | Karyawan berwenang bisa menyalahgunakan fiturnya | Persetujuan bertingkat, jejak audit, Cek Data harian |

## 6. Cara memeriksa ulang

- Tes otomatis keamanan berjalan di setiap perubahan kode (CI): `apps/api/test/security.test.ts`, `auth.test.ts`, `quick-switch.test.ts`, `rbac.test.ts`.
- Pemeriksaan dari luar setelah VPS jalan (dari komputer mana saja):
  - `https://<domain>/.env` → harus "tidak ditemukan".
  - `http://<domain>` → harus pindah ke `https://`.
  - Situs pemeriksa HTTPS publik (mis. SSL Labs) untuk domain cafe → target nilai A.
