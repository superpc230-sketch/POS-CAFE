# 06 — Risiko Teknis dan Cara Mengatasinya

Skala: **Dampak** (Tinggi/Sedang/Rendah) × **Kemungkinan** (Tinggi/Sedang/Rendah).

## A. Offline dan sinkronisasi

| # | Risiko | Dampak | Kemungkinan | Penanganan |
|---|---|---|---|---|
| R1 | **Transaksi ganda** karena tablet mengirim ulang setelah koneksi putus di tengah upload | Tinggi | Tinggi | `event_id` sebagai idempotency key + `UNIQUE (device_id, device_seq)`. Server mengembalikan hasil lama untuk event yang sudah diproses. Diuji dengan Playwright: putus koneksi tepat setelah server menyimpan, sebelum tablet menerima jawaban. |
| R2 | **Data offline hilang** sebelum terkirim (tablet rusak/hilang, data browser dihapus, browser di-reinstall) | Tinggi | Sedang | Outbox tidak pernah dihapus sebelum `SYNCED`. `navigator.storage.persist()`. Banner peringatan "jangan hapus data browser". Pengiriman otomatis segera setelah online. Indikator jumlah pending selalu terlihat. **Risiko sisa:** jika tablet hilang saat offline, transaksi yang belum terkirim tidak bisa dipulihkan. Uang tunai di laci tetap ada, jadi rekonsiliasi closing akan menunjukkan selisih. |
| R3 | **iPad/Safari menghapus penyimpanan** situs yang tidak dibuka 7 hari, dan dukungan printer Bluetooth/USB di Safari terbatas | Tinggi | Sedang (jika iPad) | Rekomendasi: **tablet Android + Chrome** (dukungan PWA, penyimpanan persisten, Web Bluetooth/USB lebih baik). Jika memakai iPad: wajib dipasang ke Home Screen sebagai PWA dan diuji terpisah. Keputusan tablet = TBD T1. |
| R4 | **Jam tablet salah** sehingga urutan dan laporan kacau | Sedang | Sedang | Simpan `device_time` dan `server_time` terpisah (§1.3). Laporan memakai waktu server; urutan antrean memakai `device_seq`. Tablet menampilkan peringatan jika selisih jam > 2 menit dari server. |
| R5 | **Dua tab POS** di tablet yang sama menulis bersamaan | Sedang | Sedang | Web Locks API: hanya satu tab yang menjadi penulis; tab lain menampilkan "POS sudah terbuka di tab lain". |
| R6 | **Harga/menu berubah** di server saat tablet offline | Sedang | Rendah | Transaksi memakai snapshot harga di tablet (yang dilihat pelanggan). Server menerima dan memberi tanda `PRICE_CHANGED` untuk dilihat Owner. Perubahan menu/harga tidak bisa dilakukan offline (A6). |
| R7 | **Konflik meja/booking**: booking Confirmed dibuat online saat tablet offline memakai meja yang sama | Sedang | Rendah | Sesi tetap disimpan (pelanggan sudah duduk dan makan), ditandai CONFLICT `TABLE_RESERVED`, muncul di dashboard. Booking yang bentrok harus ditangani staf. |
| R8 | **Sinkron parsial**: sebagian event sukses, sebagian gagal | Sedang | Sedang | Event diproses satu per satu dengan transaksi database sendiri. Event berikutnya untuk sesi yang sama ditahan jika event sebelumnya belum sukses, supaya pembayaran tidak tersimpan sebelum pesanannya. |
| R9 | **Skema data berubah** (update aplikasi) saat masih ada event lama di outbox | Sedang | Sedang | Setiap event membawa `schema_version`. Server menerima versi lama selama masa transisi. Update aplikasi di tablet menunggu outbox kosong atau memigrasikan event lama. |
| R10 | **QRIS dianggap lunas padahal gagal** | Tinggi | Sedang | Pembayaran QRIS berstatus `PENDING_VERIFICATION` sampai diverifikasi (webhook penyedia atau verifikasi manual yang dicatat siapa dan nomor referensinya). Offline: tombol QRIS menampilkan peringatan dan tidak bisa menutup transaksi. |

## B. Keuangan dan integritas data

| # | Risiko | Dampak | Kemungkinan | Penanganan |
|---|---|---|---|---|
| R11 | **Salah hitung** karena pembulatan atau angka desimal | Tinggi | Sedang | Uang = bilangan bulat Rupiah. Satu fungsi hitung bersama (paket `shared`) dipakai tablet dan server, dengan tes unit untuk pajak, diskon, split, kembalian. Aturan pembulatan pajak menunggu TBD 5. |
| R12 | **Double count** pembelian (persediaan sekaligus beban) atau reimbursement pembelian stok | Tinggi | Sedang | Jurnal otomatis: pembelian stok → Persediaan, bukan beban; reimbursement yang terkait `goods_receipt` tidak membuat jurnal beban kedua. Acceptance test khusus. |
| R13 | **Perubahan data keuangan diam-diam** | Tinggi | Rendah | Tidak ada hapus/ubah langsung; koreksi lewat reversal beralasan. Audit log hanya bisa ditambah. Hak `UPDATE/DELETE` audit dicabut di database. |
| R14 | **Pembayaran ganda dari dua perangkat** (mis. Owner dari laptop dan kasir di tablet) | Sedang | Rendah | Kunci baris sesi + nomor versi; pembayaran kedua yang melebihi sisa tagihan menjadi CONFLICT `OVERPAYMENT`. |
| R15 | **Selisih kas** tidak terjelaskan | Sedang | Tinggi | Semua pergerakan kas laci masuk buku kas (ledger). Selisih closing wajib alasan dan masuk antrean review Owner (E6). |

## C. Keamanan dan privasi

| # | Risiko | Dampak | Kemungkinan | Penanganan |
|---|---|---|---|---|
| R16 | **Data gaji bocor** ke karyawan lain atau tampil di tablet bersama | Tinggi | Sedang | Izin dicek di server per endpoint; Akun Saya selalu memfilter pemilik sesi; layar bersama tidak menerima kolom privat. Tes otomatis: akun karyawan mencoba membuka slip orang lain → ditolak. |
| R17 | **Tablet dicuri**: PIN bisa ditebak secara offline | Sedang | Rendah | PIN hanya berlaku di tablet terdaftar; Owner mencabut token perangkat dari HP dan semua sinkron dari tablet itu ditolak. PIN 6 digit, hash lambat, kunci setelah beberapa kali salah. Data privat (gaji) **tidak pernah** disimpan di tablet. |
| R18 | **Pembobolan login** dari internet | Tinggi | Sedang | Rate limit login per IP dan per username, Argon2id, cookie HttpOnly/Secure/SameSite, HTTPS wajib, sesi bisa dicabut. Halaman setup tertutup permanen setelah Owner pertama. |
| R19 | **Secret bocor** lewat repository | Tinggi | Rendah | `.env` tidak pernah di-commit (`.gitignore`), contoh konfigurasi tanpa nilai asli, pemindai secret di CI. |

## D. Operasional dan infrastruktur

| # | Risiko | Dampak | Kemungkinan | Penanganan |
|---|---|---|---|---|
| R20 | **VPS rusak/terhapus** | Tinggi | Rendah | Backup harian terenkripsi ke luar VPS + uji restore terjadwal (bulanan) yang terdokumentasi. Target pemulihan menunggu TBD 18. |
| R21 | **Update merusak production** | Tinggi | Sedang | Staging terpisah; migrasi berversi; backup otomatis sebelum migrasi; rencana rollback per rilis. |
| R22 | **Internet cafe sering putus**, sehingga Owner tidak melihat data terbaru dari luar | Rendah | Tinggi | Sesuai keputusan A3/§1.2: dashboard menampilkan "data terakhir dari tablet: HH:MM" agar Owner tahu datanya tertinggal. |
| R23 | **Ketergantungan pada satu pengembang** | Sedang | Sedang | Stack umum (TypeScript/React/PostgreSQL), dokumentasi dan runbook berbahasa Indonesia, tes otomatis sebagai jaring pengaman. |
| R24 | **Ruang lingkup terlalu besar** sehingga tidak pernah selesai | Tinggi | Tinggi | Bertahap sesuai §15; setiap fase dipakai dulu di cafe sebelum fase berikutnya dimulai. |
| R25 | **Printer struk tidak cocok** dengan browser | Sedang | Sedang | Tunggu TBD 16. Jalur aman awal: dialog cetak browser ke printer yang dikenali sistem; ESC/POS langsung lewat Web Bluetooth/USB hanya di Chrome Android/desktop. |

## Risiko teratas yang paling perlu diperhatikan Owner

1. **R2/R3**: pilih tablet Android dan jangan pernah menghapus data browser di tablet POS.
2. **R10**: tentukan cara verifikasi QRIS sebelum Fase 1 selesai.
3. **R20**: tentukan lokasi backup di luar VPS di Fase 0.
4. **R24**: setujui fase demi fase, jangan semua sekaligus.
