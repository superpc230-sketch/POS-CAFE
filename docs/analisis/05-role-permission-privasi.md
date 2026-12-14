# 05 — Matriks Role, Approval, dan Privasi (PROPOSED)

## Cara membaca

| Simbol | Arti |
|---|---|
| ✅ | Boleh |
| 🔑 | Boleh **hanya jika** Owner memberi wewenang approval khusus (APPROVAL_GRANTS) |
| 👤 | Hanya data miliknya sendiri |
| ⚙️ | Boleh jika Owner mencentang izin ini untuk role tersebut (dapat diatur) |
| — | Tidak boleh |

Role awal sesuai blueprint §2.4. Role menentukan **pekerjaan sehari-hari**; wewenang approval diberikan **per orang** dan bisa dicabut kapan saja (B4). Satu orang bisa punya lebih dari satu role (mis. Kasir + Stok).

Semua pemeriksaan dilakukan di server. Menyembunyikan tombol di layar hanyalah kenyamanan, bukan keamanan.

## Matriks

### Akun dan sistem
| Aksi | Owner | Supervisor | Kasir/Ops | Stok/Gudang | Karyawan |
|---|---|---|---|---|---|
| Initial Owner Setup | sekali saja, sebelum ada akun | — | — | — | — |
| Buat Owner tambahan | ✅ | — | — | — | — |
| Buat/nonaktifkan akun karyawan, reset credential | ✅ | — | — | — | — |
| Atur role dan izin | ✅ | — | — | — | — |
| Beri/cabut wewenang approval | ✅ | — | — | — | — |
| Lihat & cabut sesi login semua akun | ✅ | — | — | — | — |
| Daftarkan/cabut Tablet POS | ✅ | — | — | — | — |
| Lihat audit log | ✅ | ⚙️ (tanpa data privat) | — | — | — |
| Pengaturan (pajak, tarif, buffer, dll.) | ✅ | — | — | — | — |
| Ganti password/PIN sendiri | ✅ | ✅ | ✅ | ✅ | ✅ |

### POS
| Aksi | Owner | Supervisor | Kasir/Ops | Stok/Gudang | Karyawan |
|---|---|---|---|---|---|
| Buka sesi, tambah pesanan, pindah meja | ✅ | ✅ | ✅ | — | — |
| Centang/uncheck antrean dapur/bar | ✅ | ✅ | ✅ | — | ⚙️ (staf dapur/bar) |
| Batalkan item + alasan (C4, tanpa approval) | ✅ | ✅ | ✅ | — | — |
| Terima pembayaran tunai/split | ✅ | ✅ | ✅ | — | — |
| Tandai QRIS terverifikasi (jika verifikasi manual) | ✅ | ✅ | ⚙️ | — | — |
| Beri diskon/promo (TBD T2) | ✅ | 🔑 | ⚙️ | — | — |
| Lihat riwayat transaksi & cetak ulang | ✅ | ✅ | ✅ | — | — |
| Reopen/void transaksi lunas (TBD 15) | ✅ | 🔑 | — | — | — |
| Ubah menu & harga | ✅ | — | — | — | — |
| Selesaikan konflik sinkron | ✅ | 🔑 | — | — | — |

### Booking, karaoke, aset
Bawaan yang **dibangun di Fase 5** (usulan P70). Semua bisa diubah Owner di menu **Hak Akses**.

| Aksi | Owner | Supervisor | Kasir/Ops | Stok/Gudang | Karyawan |
|---|---|---|---|---|---|
| Lihat jadwal booking; buat/ubah/pindah booking; catat DP; status persiapan; pelanggan datang/terlambat | ✅ | ✅ | ✅ | ⚙️ | ⚙️ |
| Batalkan DP yang salah dicatat (DP catatan sendiri) | ✅ | ✅ | ✅ | ⚙️ | ⚙️ |
| Batalkan booking **Draft tanpa DP** | ✅ | ✅ | ✅ | ⚙️ | ⚙️ |
| Verifikasi DP transfer/QRIS/tunai → Confirmed | ✅ | 🔑 | 🔑 | 🔑 | 🔑 |
| Verifikasi DP **tunai yang diterima sendiri** | ✅ | ⚙️ | ⚙️ | ⚙️ | ⚙️ |
| Pakai DP booking di tagihan | ✅ | ✅ | ✅ | — | — |
| Batalkan booking yang sudah ada DP; putuskan sisa DP (kembalikan / hangus) | ✅ | — | — | — | — |
| Izinkan booking acara/karaoke kurang dari H-1 | ✅ | — | — | — | — |
| Mulai karaoke, catat ekstensi (tarif dari Pengaturan), selesai | ✅ | ✅ | ✅ | ⚙️ | ⚙️ |
| Mulai karaoke di bawah minimum order (alasan wajib) | ✅ | 🔑 | 🔑 | 🔑 | 🔑 |
| Pakai tarif ekstensi selain tarif Pengaturan; batalkan ekstensi yang sudah berjalan/dicatat orang lain | ✅ | — | — | — | — |
| Catat kejadian/kompensasi booking | ✅ | ✅ | ✅ | ⚙️ | ⚙️ |
| Setujui kompensasi | ✅ | — | — | — | — |
| Pakai/kembalikan aset portable | ✅ | ✅ | ✅ | ⚙️ | ⚙️ |
| Laporkan kerusakan aset + foto | ✅ | ✅ | ✅ | ✅ | ✅ |
| Tambah/ubah/nonaktifkan aset; catat perbaikan & biaya | ✅ | — | — | — | — |
| Ubah aturan booking & karaoke (buffer, H-n, DP %, minimum order, gratis, peringatan, tarif ekstensi) | ✅ | — | — | — | — |

Nama izin: `booking.manage` (booking harian), `booking.deposit.verify_own_cash` (bawaan tidak diberikan ke siapa pun), `karaoke.operate`, `asset.damage.report`. Wewenang approval (🔑, per orang): `booking.deposit.verify` dan `karaoke.min_order_override`; bawaan **hanya Owner** sampai Owner memberikannya. "Pakai DP booking" memakai izin terima pembayaran POS. Akun yang hanya punya izin lapor kerusakan melihat menu "Lapor kerusakan aset" saja. Biaya perbaikan hanya terlihat oleh Owner.

### Inventaris dan pembelian
Bawaan yang **dibangun di Fase 3** (keputusan Owner G14 & G16). Semua bisa diubah Owner di menu **Hak Akses**.

| Aksi | Owner | Supervisor | Kasir/Ops | Stok/Gudang | Karyawan |
|---|---|---|---|---|---|
| Buat item stok baru (menunggu setup Owner) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Lengkapi & aktifkan item, satuan/konversi, batas minimum, resep | ✅ | — | — | — | — |
| Catat barang datang (barang + jumlah + foto nota, tanpa nominal) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Lihat harga beli, modal rata-rata, nilai stok, HPP | ✅ | ⚙️ | ⚙️ | ⚙️ | ⚙️ |
| Isi & validasi nominal nota (G14 Opsi B; tanpa melihat modal/HPP) | ✅ | ⚙️ | ⚙️ | ⚙️ | ⚙️ |
| Laporkan waste / pemakaian internal | ✅ | ✅ | ✅ | ✅ | ✅ |
| Setujui/tolak waste | ✅ | 🔑 | 🔑 | 🔑 | 🔑 |
| Tambah daftar belanja manual, ajukan pembelian | ✅ | ✅ | ✅ | ✅ | ✅ |
| Setujui/tolak pembelian | ✅ | 🔑 | 🔑 | 🔑 | 🔑 |
| Penyesuaian stok (kembalikan bahan layak, dll.) | ✅ | 🔑 | 🔑 | 🔑 | 🔑 |
| Cabut tanda "tidak tersedia" (PROPOSED: pemegang wewenang waste atau penyesuaian) | ✅ | 🔑 | 🔑 | 🔑 | 🔑 |
| Stock opname: hitung fisik (jumlah sistem terlihat, G15) | ✅ | ✅ | — | ✅ | — |
| Stock opname: setujui/tolak selisih | ✅ | 🔑 | 🔑 | 🔑 | 🔑 |

G16: saat ini **semua persetujuan hanya Owner**. Owner bisa memberi wewenang (🔑) ke orang tertentu kapan saja, tanpa batas nominal. Izin isi nominal nota awalnya tidak diberikan ke siapa pun selain Owner (migrasi `0008` mencabut bawaan Supervisor dari rancangan awal).

### Kas dan keuangan
Bawaan yang **dibangun di Fase 4** (usulan P50). Semua bisa diubah Owner di menu **Hak Akses**.

| Aksi | Owner | Supervisor | Kasir/Ops | Stok/Gudang | Karyawan |
|---|---|---|---|---|---|
| Mulai buku kas (saldo awal, sekali) | ✅ | — | — | — | — |
| Lihat uang seharusnya di laci & catatan laci | ✅ | ✅ | ✅ | ⚙️ | ⚙️ |
| Ambil & selesaikan uang belanja (kas kecil, siapa yang mengambil dicatat) | ✅ | ✅ | ✅ | ✅ | ⚙️ |
| Closing kas | ✅ | ✅ | ✅ | ⚙️ | ⚙️ |
| Tambah / pindah uang laci (brankas, bank, modal Owner) | ✅ | ✅ | ✅ | ⚙️ | ⚙️ |
| Penarikan Owner | ✅ | — | — | — | — |
| Review selisih closing (bukan closing sendiri) | ✅ | 🔑 | 🔑 | 🔑 | 🔑 |
| Ajukan penggantian uang (reimbursement) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Setujui / ubah nominal / tolak / bayar penggantian (bukan milik sendiri) | ✅ | 🔑 | 🔑 | 🔑 | 🔑 |
| Laporan keuangan, laba rugi, jurnal, CSV | ✅ | ⚙️ | ⚙️ | ⚙️ | ⚙️ |

Tambah/pindah uang memakai izin yang sama dengan closing ("Closing kas akhir hari"). Akun tanpa izin "Lihat estimasi kas laci" tetap bisa mencatat uang belanja, tetapi server tidak mengirim nominal kas laci kepadanya. Karyawan hanya melihat pengajuan penggantiannya sendiri; foto bukti hanya untuk pengunggah, pengaju, Owner, dan pemegang wewenang/izin terkait.

### Karyawan dan payroll

> Status: **dibangun di Fase 6** (PROPOSED P86 di [08](08-keputusan-yang-dibutuhkan.md)). Izin "Kelola jadwal kerja" tersedia untuk semua role tetapi **bawaan tidak dicentang** untuk siapa pun; wewenang 🔑 bawaan hanya Owner.

| Aksi | Owner | Supervisor | Kasir/Ops | Stok/Gudang | Karyawan |
|---|---|---|---|---|---|
| Kelola profil karyawan, gaji pokok | ✅ | — | — | — | — |
| Kelola jadwal kerja (`schedule.manage`) | ✅ | ⚙️ | ⚙️ | ⚙️ | ⚙️ |
| Absen masuk/pulang (`attendance.self`) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Isi jam pulang yang terlupa, absensi manual, keterangan telat (`attendance.verify`) — bukan untuk diri sendiri | ✅ | 🔑 | 🔑 | 🔑 | 🔑 |
| Catat izin/sakit/cuti/alpa (`absence.record`) — bukan untuk diri sendiri | ✅ | 🔑 | 🔑 | 🔑 | 🔑 |
| Catat lembur (F2: hanya Owner) | ✅ | — | — | — | — |
| Beri bonus, kasbon | ✅ | — | — | — | — |
| Susun, setujui, bayar payroll; pengaturan karyawan & gaji | ✅ | — | — | — | — |
| Lihat gaji/slip/kasbon karyawan lain (`payroll.view_all`, dicatat di audit log) | ✅ | 🔑 | 🔑 | 🔑 | 🔑 |
| **Akun Saya**: jadwal, absensi, gaji, slip (setelah disetujui), kasbon | 👤 | 👤 | 👤 | 👤 | 👤 |

## Aturan privasi (B5, §2.5)

1. **Nominal gaji, slip, lembur, bonus, potongan, dan kasbon** hanya untuk: pemilik data (Akun Saya), Owner, dan akun yang diberi wewenang `payroll.view_all` oleh Owner.
2. **Layar bersama** (Tablet POS, tablet absen, dashboard operasional) tidak pernah menampilkan data di atas, walaupun yang login Owner: server menolak permintaannya dari perangkat terdaftar. Akun Saya di tablet bersama hanya menampilkan absensi dan jadwal; **gaji & kasbon disembunyikan** dan dibuka dari HP/laptop pribadi (dibangun di Fase 6, P84; lebih ketat dari usulan awal "PIN ulang + 60 detik").
3. **Harga beli, modal rata-rata, nilai stok, dan HPP** tidak dikirim server ke karyawan tanpa izin `inventory.cost.view` (bukan sekadar disembunyikan di layar). Pemegang izin isi nominal nota (G14 Opsi B) melihat nominal nota tetapi tidak melihat modal rata-rata/HPP. Foto nota hanya terbuka untuk pengunggah, Owner, dan yang berizin melihat nominal; foto waste untuk pelapor, Owner, dan pemegang wewenang waste.
4. **Profit** hanya untuk Owner dan akun yang diberi izin (§11).
5. **Password tidak pernah dapat dilihat.** Owner hanya bisa me-reset.
6. Setiap kali data privat orang lain dibuka, aksi itu dicatat di audit log (siapa membuka data siapa). Catatan buku kas laci untuk kasbon/gaji tunai tidak menyebut nama karyawan; di jurnal, baris gaji & kasbon digabung per hari bagi yang tidak berwenang payroll.

## Quick Switch dan tablet bersama (§2.3)

- Tablet POS sudah terautentikasi sebagai perangkat (token perangkat).
- Pengguna berganti dengan menekan nama + PIN pribadi (6 digit, PROPOSED). Batas 5 kali salah, lalu dikunci 5 menit; kunci bertingkat jika berulang (angka PROPOSED).
- Pengguna hanya bisa Quick Switch di tablet setelah pernah login penuh (password) di tablet itu saat online.
- Offline: hanya pengguna yang sudah tercatat di tablet; tidak ada pembuatan akun, reset password, atau perubahan izin.
- Akun yang dinonaktifkan Owner saat tablet offline: event dari akun itu yang dibuat setelah penonaktifan **tetap disimpan** (uang dan pesanan sudah terjadi) tetapi ditandai `CONFLICT` dan masuk daftar periksa Owner. Akun itu langsung keluar dari tablet begitu tablet online lagi.
