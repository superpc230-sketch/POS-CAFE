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
| Aksi | Owner | Supervisor | Kasir/Ops | Stok/Gudang | Karyawan |
|---|---|---|---|---|---|
| Buat/ubah booking Draft, catat DP | ✅ | ✅ | ✅ | — | — |
| Verifikasi DP → Confirmed | ✅ | 🔑 | ⚙️ (tunai yang diterima sendiri) | — | — |
| Pindah tanggal booking (slot tersedia) | ✅ | ✅ | ✅ | — | — |
| Batalkan booking final / refund / DP hangus | ✅ | — | — | — | — |
| Aktivasi karaoke, catat ekstensi | ✅ | ✅ | ✅ | — | — |
| Aktivasi karaoke di bawah minimum order | ✅ | 🔑 | — | — | — |
| Laporkan kerusakan aset | ✅ | ✅ | ✅ | ✅ | ✅ |
| Catat perbaikan & biaya | ✅ | — | — | — | — |

### Inventaris dan pembelian
| Aksi | Owner | Supervisor | Kasir/Ops | Stok/Gudang | Karyawan |
|---|---|---|---|---|---|
| Buat item stok baru (NEEDS_OWNER_SETUP) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Lengkapi & aktifkan item, BOM, konversi | ✅ | — | — | — | — |
| Catat barang datang | ✅ | ✅ | ✅ | ✅ | ✅ |
| Lihat harga beli, master cost, HPP | ✅ | ⚙️ | — | ⚙️ | — |
| Isi nominal nota (Opsi A, write-only) | ✅ | ✅ | ⚙️ | ⚙️ | ⚙️ |
| Laporkan waste / konsumsi internal | ✅ | ✅ | ✅ | ✅ | ✅ |
| Approve/reject waste | ✅ | 🔑 | — | 🔑 | — |
| Tambah Shopping List manual, ajukan pembelian | ✅ | ✅ | ✅ | ✅ | ✅ |
| Approve/reject pembelian | ✅ | 🔑 | — | — | — |
| Adjustment stok (kembalikan bahan layak, dll.) | ✅ | 🔑 | — | 🔑 | — |
| Stock opname: hitung fisik | ✅ | ✅ | — | ✅ | — |
| Stock opname: setujui selisih (TBD 9) | ✅ | 🔑 | — | — | — |

### Kas dan keuangan
| Aksi | Owner | Supervisor | Kasir/Ops | Stok/Gudang | Karyawan |
|---|---|---|---|---|---|
| Lihat estimasi kas laci | ✅ | ✅ | ✅ | — | — |
| Catat kas kecil (taken_by) | ✅ | ✅ | ✅ | ✅ | — |
| Closing akhir hari | ✅ | ✅ | ✅ | — | — |
| Review selisih closing | ✅ | 🔑 | — | — | — |
| Penarikan Owner | ✅ | — | — | — | — |
| Ajukan reimbursement | ✅ | ✅ | ✅ | ✅ | ✅ |
| Approve/ubah nominal/bayar reimbursement | ✅ | 🔑 | — | — | — |
| Laporan keuangan, laba/profit | ✅ | ⚙️ | — | — | — |

### Karyawan dan payroll
| Aksi | Owner | Supervisor | Kasir/Ops | Stok/Gudang | Karyawan |
|---|---|---|---|---|---|
| Kelola profil & jadwal karyawan | ✅ | ⚙️ (jadwal saja) | — | — | — |
| Absen masuk/pulang | ✅ | ✅ | ✅ | ✅ | ✅ |
| Isi waktu pulang yang terlupa, verifikasi absensi | ✅ | 🔑 | — | — | — |
| Catat izin/sakit/cuti/alpa | ✅ | 🔑 | — | — | — |
| Catat lembur (F2: hanya Owner) | ✅ | — | — | — | — |
| Beri bonus, kasbon | ✅ | — | — | — | — |
| Susun, approve, bayar payroll | ✅ | — | — | — | — |
| Lihat gaji/slip/kasbon karyawan lain | ✅ | 🔑 | — | — | — |
| **Akun Saya**: profil, jadwal, absensi, gaji, slip, kasbon | 👤 | 👤 | 👤 | 👤 | 👤 |

## Aturan privasi (B5, §2.5)

1. **Nominal gaji, slip, lembur, bonus, potongan, dan kasbon** hanya untuk: pemilik data (Akun Saya), Owner, dan akun yang diberi wewenang `payroll.view_all` oleh Owner.
2. **Layar bersama** (Tablet POS, dashboard operasional) tidak pernah menampilkan data di atas, walaupun yang login Owner. Akun Saya di tablet bersama hanya terbuka setelah verifikasi ulang PIN, dan tertutup otomatis setelah 60 detik tanpa sentuhan (angka 60 detik PROPOSED).
3. **Harga beli dan HPP** tidak tampil untuk karyawan tanpa izin; Opsi A berarti karyawan bisa *mengisi* nominal nota tetapi tidak bisa *melihat* riwayat harga.
4. **Profit** hanya untuk Owner dan akun yang diberi izin (§11).
5. **Password tidak pernah dapat dilihat.** Owner hanya bisa me-reset.
6. Setiap kali data privat orang lain dibuka, aksi itu dicatat di audit log (siapa membuka data siapa).

## Quick Switch dan tablet bersama (§2.3)

- Tablet POS sudah terautentikasi sebagai perangkat (token perangkat).
- Pengguna berganti dengan menekan nama + PIN pribadi (6 digit, PROPOSED). Batas 5 kali salah, lalu dikunci 5 menit; kunci bertingkat jika berulang (angka PROPOSED).
- Pengguna hanya bisa Quick Switch di tablet setelah pernah login penuh (password) di tablet itu saat online.
- Offline: hanya pengguna yang sudah tercatat di tablet; tidak ada pembuatan akun, reset password, atau perubahan izin.
- Akun yang dinonaktifkan Owner saat tablet offline: event dari akun itu yang dibuat setelah penonaktifan **tetap disimpan** (uang dan pesanan sudah terjadi) tetapi ditandai `CONFLICT` dan masuk daftar periksa Owner. Akun itu langsung keluar dari tablet begitu tablet online lagi.
