# 06 — Risiko Teknis dan Cara Mengatasinya

Skala: **Dampak** (Tinggi/Sedang/Rendah) × **Kemungkinan** (Tinggi/Sedang/Rendah).

## A. Offline dan sinkronisasi

| # | Risiko | Dampak | Kemungkinan | Penanganan |
|---|---|---|---|---|
| R1 | **Transaksi ganda** karena tablet mengirim ulang setelah koneksi putus di tengah upload | Tinggi | Tinggi | **Dibangun (Fase 2):** id event = kunci idempoten (primary key `pos_sync_events`), dan id tagihan/pesanan/pembayaran di dalam event juga unik. Server mengembalikan hasil lama untuk event yang sudah diproses. Diuji: `fase2.spec.ts` memutus koneksi tepat setelah server menyimpan, sebelum tablet menerima jawaban → tagihan tetap sekali. |
| R2 | **Data offline hilang** sebelum terkirim (tablet rusak/hilang, data browser dihapus, browser di-reinstall) | Tinggi | Sedang | Outbox tidak pernah dihapus sebelum `SYNCED`. `navigator.storage.persist()`. Banner peringatan "jangan hapus data browser". Pengiriman otomatis segera setelah online. Indikator jumlah pending selalu terlihat. **Risiko sisa:** jika tablet hilang saat offline, transaksi yang belum terkirim tidak bisa dipulihkan. Uang tunai di laci tetap ada, jadi rekonsiliasi closing akan menunjukkan selisih. |
| R3 | **iPad/Safari menghapus penyimpanan** situs yang tidak dibuka 7 hari, dan dukungan printer Bluetooth/USB di Safari terbatas | Tinggi | Sedang (jika iPad) | Rekomendasi: **tablet Android + Chrome** (dukungan PWA, penyimpanan persisten, Web Bluetooth/USB lebih baik). Jika memakai iPad: wajib dipasang ke Home Screen sebagai PWA dan diuji terpisah. Keputusan tablet = TBD T1. |
| R4 | **Jam tablet salah** sehingga urutan dan laporan kacau | Sedang | Sedang | **Dibangun:** tablet menyimpan `device_time` dan selisih jam terhadap server; waktu transaksi = jam tablet + koreksi, dibatasi tidak di masa depan dan tidak lebih dari 7 hari lalu. Selisih > 5 menit dicatat sebagai catatan untuk Owner (Sinkron Tablet → Diterima dengan catatan). Urutan memakai nomor urut tablet, bukan jam. |
| R5 | **Dua tab POS** di tablet yang sama menulis bersamaan | Sedang | Sedang | **Dibangun:** Web Locks membuat penulisan antrean dan pengiriman berjalan bergantian (satu per satu), jadi nomor urut tidak ganda; tab lain ikut diperbarui. |
| R6 | **Harga/menu berubah** di server saat tablet offline | Sedang | Rendah | **Dibangun:** transaksi memakai harga yang dilihat kasir di tablet. Harga yang pernah berlaku diterima dengan catatan untuk Owner; harga yang tidak pernah ada → konflik `PRICE_INVALID` (Owner bisa terapkan paksa). Menu yang dinonaktifkan selama offline tetap diterima dengan catatan. Perubahan menu/harga tidak bisa dilakukan offline. |
| R7 | **Konflik meja/booking**: meja dipakai dari perangkat lain (atau booking, Fase 5) saat tablet offline memakai meja yang sama | Sedang | Rendah | **Dibangun untuk meja:** buka meja dari tablet saat meja sudah dipakai tagihan lain → konflik `TABLE_OCCUPIED`, aksi berikutnya tertahan, tidak menimpa; Owner memutuskan di Sinkron Tablet. Bentrok dengan booking ditangani di Fase 5. |
| R8 | **Sinkron parsial**: sebagian event sukses, sebagian gagal | Sedang | Sedang | **Dibangun:** tiap event diterapkan dalam savepoint sendiri; event berikutnya di tagihan/meja yang sama ditahan (HELD) bila event sebelumnya bermasalah. Gangguan sementara (RETRY) menghentikan kiriman dan sisa antrean dikirim ulang. Antrean di tablet baru dibuang setelah server menyimpan dan foto data mencerminkannya. |
| R9 | **Skema data berubah** (update aplikasi) saat masih ada event lama di outbox | Sedang | Sedang | Setiap event membawa versi (`v`). Antrean di IndexedDB tetap ada setelah aplikasi diperbarui. Aturan untuk update berikutnya: server harus tetap menerima versi event lama selama masih ada tablet yang mungkin menyimpannya; cek dulu di menu Tablet POS bahwa antrean tablet kosong sebelum update besar. |
| R10 | **QRIS dianggap lunas padahal gagal** | Tinggi | Sedang | Pembayaran QRIS menunggu dicek manual (G5) sebelum tagihan lunas. **Dibangun (Fase 2):** saat internet mati, QRIS tidak bisa dipilih di tablet; bila tetap terkirim dari tablet offline, server menjadikannya konflik `QRIS_OFFLINE` (tidak pernah otomatis lunas). |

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
| R17 | **Tablet dicuri**: PIN bisa ditebak secara offline | Sedang | Rendah | PIN hanya berlaku di tablet terdaftar. Owner mencabut tablet dari menu Tablet POS → semua kiriman dari tablet itu ditolak dan kunci tanda tangannya dihapus di server. **Risiko sisa (Fase 2):** kunci untuk masuk offline disimpan di tablet terkunci PIN (PBKDF2 310.000 putaran + AES-GCM). Batas salah 5× hanya berlaku di aplikasi; orang yang menyalin isi penyimpanan tablet bisa mencoba semua kombinasi PIN di komputer lain. Yang didapat hanya kemampuan mengirim aksi kasir atas nama orang itu dari tablet tersebut, dan itu berhenti saat tablet dicabut. Saran: kunci layar Android + enkripsi perangkat aktif. Data privat (gaji) **tidak pernah** disimpan di tablet. |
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

## E. Stok dan pembelian (dibangun di Fase 3)

| # | Risiko | Dampak | Kemungkinan | Penanganan |
|---|---|---|---|---|
| R26 | **Stok di aplikasi berbeda dengan stok fisik** (resep tidak akurat, waste tidak dicatat, barang datang lupa dicatat) | Sedang | Tinggi | Setiap perubahan stok tercatat sebagai baris riwayat (tidak pernah ditimpa), lengkap dengan siapa dan kenapa. Stock opname mencatat selisihnya sebagai penyesuaian yang harus disetujui. Sesuai blueprint §7.3, pesanan tidak diblokir walau stok kurang, jadi stok bisa minus. Stok minus ditandai merah supaya cepat dicek. |
| R27 | **Stok berkurang dua kali** karena pesanan dikirim ulang dari tablet offline | Sedang | Rendah | Pemotongan stok memakai kunci unik per (dokumen, barang, jenis). Kiriman ulang tidak membuat baris kedua. Sudah diuji otomatis. |
| R28 | **Modal (HPP) berubah setelah nominal nota diisi belakangan** (Opsi B, G14) | Sedang | Tinggi | Saat barang datang tanpa nominal, nilainya sementara memakai modal rata-rata saat itu. Saat Owner mengisi nominal, selisihnya dibukukan sebagai "selisih nilai" pada riwayat, bukan diam-diam mengubah angka lama. Layar Beranda mengingatkan nota yang belum diisi nominalnya. |
| R29 | **Data modal/harga beli terlihat orang yang tidak berhak** | Sedang | Sedang | Server tidak mengirim kolom modal/nilai sama sekali kepada akun tanpa izin `inventory.cost.view`. Jadi kolom itu tidak sekadar disembunyikan di layar. Diuji otomatis untuk akun karyawan. |
| R30 | **Foto nota memperbesar database dan backup** | Rendah | Sedang | Foto dikecilkan di perangkat sebelum dikirim (sisi terpanjang ±1600 px, JPEG, maks 2 MB). Perkiraan ±200–400 KB per foto. Ukuran backup perlu dipantau tiap bulan (lihat runbook). Bila nanti terlalu besar, foto bisa dipindah ke penyimpanan file terpisah tanpa mengubah layar. |
| R31 | **Tablet offline tidak memberi peringatan stok menipis** | Rendah | Sedang | Peringatan stok dihitung di server. Saat tablet offline, pesanan tetap jalan, dan stok dipotong saat sinkron. Peringatan muncul di daftar Stok dan Beranda setelah sinkron. |

## F. Kas dan keuangan (dibangun di Fase 4)

| # | Risiko | Dampak | Kemungkinan | Penanganan |
|---|---|---|---|---|
| R32 | **Uang laci keluar tanpa dicatat** (mis. belanja langsung dari laci tanpa "Ambil uang belanja") | Sedang | Tinggi | Closing akan menunjukkan **kurang** dan wajib alasan. Nota barang datang "dibayar dari kas laci/kas kecil" tanpa catatan uang belanja memunculkan peringatan di Laporan keuangan. Aturan harian ada di runbook §6.7 |
| R33 | **Closing saat Tablet POS offline belum sinkron** | Sedang | Sedang | Layar Kas laci dan dialog closing memberi peringatan bila tablet masih punya antrean/masalah. Pembayaran tunai yang masuk setelah closing tidak mengubah closing, tetapi closing itu ditandai **perlu dicek lagi** dan selisih terkinianya ditampilkan |
| R34 | **Bagan akun atau klasifikasi jurnal kurang tepat** untuk kebutuhan pajak/akuntan | Sedang | Sedang | Laporan ini laporan manajemen, bukan laporan pajak. Aturan jurnal terkumpul di satu file yang diuji otomatis. Jurnal bisa diunduh CSV untuk akuntan. Jurnal yang sudah ada tidak diubah; bila aturan berubah, perubahan berlaku untuk kejadian baru dan koreksi lama dibuat sebagai jurnal penyesuaian (perlu fitur tambahan) |
| R35 | **Menyetujui pengajuan sendiri / me-review selisih closing sendiri** | Tinggi | Rendah | Ditolak server (kecuali Owner). Wewenang diberikan per orang dan bisa dicabut. Semua tindakan tercatat di Catatan Aktivitas |
| R36 | **Uang tercatat keluar dua kali** karena tombol ditekan ulang saat koneksi putus | Sedang | Sedang | Setiap catatan kas kecil, pindah uang, dan pengajuan membawa kunci unik dari perangkat; kiriman ulang mengembalikan catatan yang sama. Diuji otomatis |
| R37 | **Angka laporan bulan berjalan berubah** (nominal nota diisi belakangan, selisih di-review kemudian) | Rendah | Tinggi | Laporan menampilkan daftar hal yang belum selesai (nota tanpa nominal, uang belanja terbuka, selisih belum di-review, penggantian belum dibayar). Bila ada kejadian yang gagal dibukukan, laporan menampilkan peringatan merah |

## G. Booking, karaoke, aset (dibangun di Fase 5)

| # | Risiko | Dampak | Kemungkinan | Penanganan |
|---|---|---|---|---|
| R38 | **Booking ganda** (dua pelanggan di meja/lantai yang sama, termasuk waktu persiapan) | Tinggi | Sedang | Aplikasi mengecek bentrok dan menyebut booking yang bentrok. PostgreSQL tetap menolak kunci yang tumpang tindih (constraint `booking_locks_no_overlap`, butuh extension `btree_gist`), juga bila dua kasir menekan tombol bersamaan. Diuji otomatis termasuk INSERT langsung ke database |
| R39 | **DP dianggap masuk padahal uangnya tidak ada** (screenshot palsu, transfer belum masuk) | Tinggi | Sedang | Screenshot hanya pendukung. Booking baru Confirmed setelah Owner (atau yang diberi wewenang) memverifikasi dari mutasi rekening/aplikasi merchant. DP yang belum diverifikasi tidak bisa dipakai membayar dan tidak dihitung sebagai uang masuk (kecuali DP tunai yang memang sudah ada di laci) |
| R40 | **Tablet POS offline membuka meja yang sedang dipesan** | Sedang | Rendah | Tile meja menampilkan tanda booking dari data terakhir. Layar yang online menolak membuka meja yang dipesan. Pesanan dari tablet offline tetap diterima saat sinkron (supaya pesanan tamu tidak hilang); staf melihat jadwal di halaman Booking dan memindahkan tamu bila perlu |
| R41 | **DP dipakai, dikembalikan, atau dihanguskan melebihi yang diterima** | Tinggi | Rendah | Trigger database menolak bila DP terpakai + dikembalikan + hangus > DP terverifikasi. Pembayaran "DP booking" yang dibatalkan mengembalikan DP menjadi sisa yang bisa dipakai lagi |
| R42 | **Tarif ekstensi karaoke belum diisi** | Sedang | Tinggi | Selama kosong, staf **tidak bisa** mencatat ekstensi (aplikasi tidak menebak tarif). Owner perlu mengisi tarif di Pengaturan sebelum karaoke berbayar dipakai |
| R43 | **Karaoke lewat waktu tanpa dicatat** (tidak ada pemutusan otomatis, sesuai blueprint) | Sedang | Sedang | Timer besar di layar Karaoke dengan peringatan 10 menit sebelum habis dan tanda "lewat waktu" merah. Karaoke yang berjalan tampil di Beranda. Ekstensi dicatat sebelum dimulai |
| R44 | **Aset rusak tetap dipakai atau hilang tanpa jejak** | Rendah | Sedang | Semua akun bisa melapor dengan foto. Owner menandai "Tidak bisa dipakai" agar aset tidak bisa dipinjam. Pemakaian aset portable tercatat siapa dan kapan; satu aset hanya di satu tempat dalam satu waktu |
| R45 | **Migrasi 0012 gagal karena extension `btree_gist` tidak tersedia** | Sedang | Rendah | Image `postgres:16-alpine` di `compose.yaml` sudah membawa `btree_gist`, dan akun database bawaan (`pos`) berhak membuatnya, jadi migrasi membuatnya otomatis (`CREATE EXTENSION IF NOT EXISTS`). Bila memakai database lain dengan akun yang bukan superuser, extension dibuat sekali oleh admin database. Langkah di [runbook](../runbook.md) §10 |

## H. Karyawan, absensi, payroll (dibangun di Fase 6)

| # | Risiko | Dampak | Kemungkinan | Penanganan |
|---|---|---|---|---|
| R46 | **Gaji/kasbon tunai terlihat di buku kas laci** oleh pemegang izin lihat kas (Supervisor, Kasir/Ops) | Sedang | Sedang | Catatan buku kas tidak menyebut nama karyawan ("Gaji dibayar tunai", "Kasbon karyawan KB-…"), tetapi nominalnya tetap terlihat karena dibutuhkan untuk mencocokkan uang laci. Bila hanya satu orang dibayar hari itu, nominalnya bisa ditebak. **Saran:** bayar gaji dan kasbon lewat **transfer**; transfer tidak masuk buku kas laci |
| R47 | **Lokasi GPS dipalsukan** (aplikasi fake GPS) untuk absen dari rumah | Sedang | Rendah–Sedang | Absen dari HP hanya dalam radius titik cafe dengan akurasi GPS yang cukup; lokasi, akurasi, jarak, dan perangkat tersimpan di setiap absensi dan terlihat di papan absensi ("HP (GPS)" / "Tablet cafe"). Browser tidak bisa mendeteksi fake GPS secara pasti. Bila ada kecurigaan, Owner bisa mematikan absen dari HP di Pengaturan sehingga absen hanya di tablet cafe |
| R48 | **Slip disetujui sebelum bulan selesai** sehingga absensi sisa bulan tidak ikut terhitung | Sedang | Sedang | Slip Draft menampilkan peringatan "Bulan ini belum selesai…". Setelah disetujui bulan itu terkunci; telat/izin sesudahnya tidak bisa dicatat untuk bulan itu, jadi koreksi masuk slip bulan berikutnya sebagai tambahan/potongan. **Saran:** setujui setelah tanggal terakhir bulan, kecuali gajian memang sebelum akhir bulan |
| R49 | **Nominal potongan/lembur tidak konsisten antar bulan** karena aturan belum diisi dan diketik manual tiap slip | Sedang | Tinggi (sampai aturan diisi) | Sesuai jawaban Owner (G22–G24) aplikasi tidak memakai angka bawaan. Slip tidak bisa disetujui sebelum nominalnya diisi (boleh 0), dan isian pengganti tercatat di slip + jejak audit. Mengisi rentang telat, potongan tidak hadir, dan tarif lembur di Pengaturan membuat hitungan otomatis dan seragam |
| R50 | **Lupa absen pulang / hari kerja tanpa keterangan menumpuk** sebelum gajian | Rendah | Sedang | Tampil di Beranda dan papan absensi ("Belum absen pulang", "Hari kerja tanpa keterangan"). Hari tanpa keterangan **menahan persetujuan slip**, jadi tidak ada potongan alpa yang terjadi diam-diam |
| R51 | **Data gaji terbuka di tablet bersama** | Tinggi | Rendah | Server menolak semua permintaan data gaji/kasbon dari perangkat terdaftar, termasuk untuk Owner; menu Gaji & Kasbon dan bagian gaji di Akun Saya disembunyikan. Diuji otomatis (API dan browser) |

## I. Go-live dan pemakaian jangka panjang (ditemukan di Fase 7)

| # | Risiko | Dampak | Kemungkinan | Penanganan |
|---|---|---|---|---|
| R52 | **Antrean dapur/bar dan data tablet membesar terus** bila item tagihan lunas tidak pernah dicentang "Selesai" | Sedang | Tinggi | Ditemukan di uji data setahun: layar kasir sempat 5,8 MB dan foto data tablet 12 MB. Sekarang item dari tagihan lunas keluar dari antrean setelah 12 jam (P88); riwayat tagihan tidak berubah. Hasil: layar kasir 21 KB, foto data tablet 44 KB |
| R53 | **Layar & laporan mendadak lambat setelah pemulihan backup atau pembukuan besar** (statistik database usang) | Sedang | Sedang | `restore.sh` dan `restore-check.sh` memperbarui statistik (`ANALYZE`) setelah pulih; pembukuan jurnal ≥ 5.000 entri juga memperbaruinya. Uji: pembukuan yang tidak ada isinya turun dari 36 detik ke 0,15 detik |
| R54 | **Pembukuan jurnal lambat setelah server lama mati** (banyak transaksi menunggu dibukukan) | Rendah | Rendah | Jurnal dikirim per kelompok (500 baris), 12× lebih cepat: setahun transaksi ± 20 detik sekali jalan, lalu aman diulang |
| R55 | **Tablet tidak siap saat hari H** (data offline bisa dihapus browser, jam salah, belum terdaftar, terlalu lambat) | Tinggi | Sedang | Menu **Cek Tablet** di setiap tablet sebelum dipakai (go-live.md §1). Hal yang tidak bisa diperiksa dari sini (tablet asli, printer, VPS) tercatat di go-live.md §0 |
| R56 | **Server mati di jam ramai** | Tinggi | Rendah | Tablet POS tetap bisa jualan offline (Fase 2). Bila tablet juga bermasalah: nota darurat di kertas lalu dicatat ulang (P94). Target pulih: go-live.md §5 (P93) |

## J. Keamanan dan server (pemeriksaan 14 Des 2026)

Rincian di [keamanan](../keamanan.md) dan [kebutuhan-server](../kebutuhan-server.md).

| ID | Risiko | Dampak | Kemungkinan | Mitigasi |
|---|---|---|---|---|
| R57 | **Batas salah password/PIN diakali dengan tebakan serentak** (uji: 30 dari 30 tebakan diperiksa) | Tinggi | Sedang | **Ditutup:** percobaan dicatat dulu baru dihitung; PIN memakai nomor urut percobaan dari database. Berlaku juga untuk ganti password dan konfirmasi password saat membuat PIN. Diuji otomatis dan lewat HTTPS di sistem lengkap: paling banyak 5 diperiksa |
| R58 | **VPS dibobol lewat login SSH password** | Tinggi | Sedang (bila dibiarkan) | Runbook §3.2: SSH key saja, root & password mati, firewall, fail2ban. Container berjalan dengan hak minimal |
| R59 | **Akun di sekitar aplikasi dibobol** (email Google cafe, panel VPS, domain, GitHub) | Tinggi | Sedang | 2FA dan password manager (go-live §1). Akun Owner aplikasi belum punya 2FA: usulan **P96** |
| R60 | **Disk VPS penuh** (log, versi lama, foto) sehingga server berhenti | Tinggi | Sedang | Log dibatasi 50 MB per layanan; `deploy.sh` menghapus versi lama dan cache build; sisa disk tampil setiap update dan dicek bulanan. Perkiraan pemakaian ± 10–15 GB tahun pertama |
| R61 | **VPS terlalu kecil atau terlalu mahal** | Sedang | Sedang | Diukur dengan data setahun: 2 vCPU/2 GB nyaman, 1 vCPU/1 GB cukup untuk mulai (dengan swap). Pilih penyedia yang bisa naik spek tanpa pasang ulang |
| R62 | **Backup ikut dihapus bila VPS dibobol** (kunci backup ada di VPS) | Tinggi | Rendah | Tempat backup dengan riwayat/Sampah (Google Drive ± 30 hari; S3 versioning/object lock) dan uji pemulihan bulanan |
| R63 | **Angka ringkasan di layar salah diam-diam** (kueri ringkasan merujuk kolom yang salah, tes hanya memeriksa total) | Sedang | Rendah | **Ditutup** (pemeriksaan 15 Des 2026): jumlah item & tanda QRIS menunggu di papan kasir diperbaiki dan dikunci tes. Simulasi acak 160–300 tagihan (`simulation.test.ts`) mencocokkan setiap langkah, dashboard, kas, stok, dan laporan dengan model terpisah |
| R64 | **Teks tempelan dengan karakter tak terlihat (NUL)** membuat server error atau menyumbat antrean sinkron tablet | Sedang | Rendah | **Ditutup:** karakter NUL dibuang di tablet sebelum aksi ditandatangani dan di server sebelum divalidasi; kiriman lama yang masih membawanya ditolak jelas dan muncul di Sinkron Tablet (tidak macet) |

## Risiko teratas yang paling perlu diperhatikan Owner

1. **R2/R3**: pilih tablet Android dan jangan pernah menghapus data browser di tablet POS.
2. **R10**: tentukan cara verifikasi QRIS sebelum Fase 1 selesai.
3. **R20**: tentukan lokasi backup di luar VPS di Fase 0.
4. **R24**: setujui fase demi fase, jangan semua sekaligus.
5. **R32**: biasakan semua uang yang keluar dari laci dicatat di aplikasi pada saat itu juga.
6. **R39/R42**: DP baru dianggap masuk setelah dicek di mutasi rekening; isi tarif ekstensi karaoke sebelum karaoke berbayar dipakai.
7. **R46/R48/R49**: bayar gaji & kasbon lewat transfer; setujui slip setelah bulan selesai; isi aturan telat, potongan tidak hadir, dan tarif lembur supaya hitungan seragam.
8. **R55**: jalankan **Cek Tablet** di setiap tablet dan **Cek Data** setiap hari setelah closing pada minggu pertama.
9. **R58/R59**: aktifkan 2FA di email, panel VPS, domain, dan GitHub; pasang VPS dengan SSH key (runbook §3.2).
