# 03 — Diagram Arsitektur dan Workflow

Diagram ditulis dalam Mermaid dan tampil otomatis sebagai gambar di GitHub.

## 1. Arsitektur sistem

```mermaid
flowchart LR
  subgraph CAFE["Cafe (tanpa server lokal)"]
    TAB["Tablet POS<br/>PWA + Service Worker<br/>IndexedDB: cache + outbox"]
  end
  subgraph LUAR["Perangkat lain (online saja)"]
    HP["HP / laptop Owner"]
    STAF["HP pribadi karyawan<br/>(Akun Saya, absen GPS — G25)"]
  end
  subgraph VPS["VPS"]
    CADDY["Caddy<br/>HTTPS otomatis"]
    API["API Fastify<br/>RBAC, validasi, audit,<br/>endpoint sinkron idempoten"]
    DB[("PostgreSQL<br/>sumber data utama")]
    FILES[("Penyimpanan file<br/>foto nota, slip PDF")]
    JOB["Tugas terjadwal<br/>backup, pengingat gajian"]
  end
  BACKUP[("Backup terenkripsi<br/>di luar VPS")]

  TAB -- "HTTPS" --> CADDY
  HP -- "HTTPS" --> CADDY
  STAF -- "HTTPS" --> CADDY
  CADDY --> API
  API --> DB
  API --> FILES
  JOB --> DB
  JOB -- "restic" --> BACKUP
```

Poin penting:
- Hanya tablet POS yang punya outbox offline. HP/laptop membaca data langsung dari server dan **tidak** diklaim bisa offline (§1.1).
- Tidak ada sinkronisasi antar-perangkat lewat Wi-Fi lokal; semuanya lewat VPS.

## 2. Initial Owner Setup dan pembuatan akun

```mermaid
flowchart TD
  A["Deploy ke VPS + jalankan migrasi"] --> B{"Sudah ada Owner?"}
  B -- "Belum" --> C["Halaman Initial Owner Setup<br/>nama, username, password kuat"]
  C --> D["Satu transaksi database:<br/>buat Owner (hash Argon2id)<br/>+ kunci setup permanen"]
  D --> E["Owner login"]
  B -- "Sudah" --> F["Halaman setup ditolak (404)<br/>tidak bisa membuat Owner lagi"]
  F --> E
  E --> G["Manajemen Karyawan:<br/>buat profil karyawan"]
  G --> H["Akun & Akses → Buat Akun<br/>username, role, status"]
  H --> I["Sistem membuat credential sementara<br/>(ditampilkan sekali)"]
  I --> J["Owner menyerahkan secara pribadi"]
  J --> K["Karyawan login pertama<br/>wajib ganti password + buat PIN"]
  K --> L["Akun aktif. Semua langkah di audit log"]
```

Penguncian setup memakai baris tunggal `system_setup` dengan constraint unik. Dua permintaan setup yang datang bersamaan tidak bisa membuat dua Owner.

Pemulihan akun Owner (blueprint §2.1 no. 7): lewat perintah di server (SSH ke VPS) yang membuat password sementara, mencabut semua sesi akun itu, mewajibkan ganti password saat login, dan mencatatnya di audit log. Tidak ada tombol "lupa password" yang bisa dipakai orang luar untuk akun Owner. Prosedurnya ada di [runbook](../runbook.md).

Halaman setup awal juga meminta **kode setup** (`SETUP_TOKEN`) yang hanya diketahui orang yang memasang server. Tanpa kode ini, orang lain yang kebetulan membuka alamat aplikasi sebelum Owner mendaftar tidak bisa mengambil alih akun Owner.

## 3. POS online

```mermaid
sequenceDiagram
  actor K as Kasir
  participant T as Tablet POS
  participant S as Server
  participant D as Database

  K->>T: Pilih lantai & meja
  T->>S: Buka sesi meja (id dibuat di tablet)
  S->>D: Simpan sesi, status meja = terisi
  K->>T: Tambah makanan/minuman → Kirim Pesanan
  T->>S: Event "items_sent" (snapshot nama, harga, versi resep)
  S->>D: Simpan item + kurangi stok sesuai BOM (satu transaksi)
  S-->>T: OK → item muncul di antrean (FIFO, belum dicentang)
  K->>T: Centang item selesai (bisa uncheck)
  T->>S: Event checklist (pelaku + waktu)
  K->>T: Bayar (tunai / QRIS / split)
  T->>S: Event pembayaran
  S->>D: Paid hanya jika total terpenuhi & QRIS terverifikasi
  S-->>T: Transaksi ditutup → masuk riwayat (read-only)
  K->>T: (opsional) Cetak struk
```

Saat online pun tablet **tetap memakai jalur outbox yang sama** (event ditulis ke IndexedDB dulu, lalu langsung dikirim). Dengan begitu hanya ada satu jalur kode untuk online dan offline, sehingga lebih sedikit tempat munculnya bug.

## 4. POS offline dan sinkronisasi

> Status: **dibangun di Fase 2** (kode: `apps/web/src/offline/`, `apps/api/src/lib/pos-sync.ts`). Aturan yang belum ditentukan blueprint ditandai PROPOSED di [08](08-keputusan-yang-dibutuhkan.md#keputusan-sementara-di-fase-2-proposed--mohon-dicek-owner).

### 4a. Alur

```mermaid
sequenceDiagram
  actor K as Kasir
  participant UI as Layar POS
  participant IDB as IndexedDB (foto data + antrean)
  participant Q as Pengirim antrean
  participant S as Server

  Note over UI,S: Online maupun offline, jalurnya sama
  K->>UI: Buat pesanan, centang, batal, bayar tunai
  UI->>UI: Periksa dengan aturan POS yang sama dengan server
  UI->>IDB: Simpan event bertanda tangan (id unik, nomor urut tablet,<br/>waktu tablet, pelaku, isi aksi) — satu transaksi IndexedDB
  UI-->>K: Langsung tampil; penanda "Offline · N antre"
  Note over UI,S: Internet pulih (atau langsung, bila online)
  Q->>IDB: Ambil event yang belum terjawab (urut)
  Q->>S: POST /api/pos/sync (≤ 50 event, kunci idempoten = id event)
  S->>S: Sudah pernah diproses? → kembalikan hasil lama
  S->>S: Cek tanda tangan → waktu → urutan → izin → terapkan (savepoint per event)
  S-->>Q: Hasil per event: APPLIED / CONFLICT / HELD / REJECTED
  Q->>IDB: Tandai terjawab (event baru dibuang setelah tercermin di foto data)
  Q-->>UI: Perbarui antrean, sinkron terakhir, jumlah masalah
  UI->>S: GET /api/pos/sync/snapshot (etag) → foto data terbaru
```

### 4b. Status satu event

```mermaid
stateDiagram-v2
  [*] --> PENDING: event dibuat di tablet
  PENDING --> PENDING: jaringan putus / server sibuk (RETRY, dikirim ulang otomatis)
  PENDING --> APPLIED: server menyimpan (atau sudah pernah menyimpan)
  PENDING --> CONFLICT: data bertabrakan, perlu diperiksa Owner
  PENDING --> HELD: event sebelumnya di tagihan/meja yang sama belum selesai
  PENDING --> REJECTED: tanda tangan salah / data rusak / pengguna tak dikenal
  HELD --> APPLIED: penghalang selesai → diproses ulang otomatis
  CONFLICT --> APPLIED: Owner "Kirim ulang" / "Terapkan paksa"
  CONFLICT --> DISCARDED: Owner "Buang" (alasan wajib)
  HELD --> DISCARDED: ikut dibuang bersama penghalangnya
  REJECTED --> DISCARDED: Owner "Buang"
  APPLIED --> [*]
  DISCARDED --> [*]
```

Event di server **tidak pernah dihapus**: yang dibuang tetap tersimpan dengan status DISCARDED, siapa yang memutuskan, kapan, dan alasannya (juga di Catatan Aktivitas).

### 4c. Aturan sinkron

| Aturan | Tujuan |
|---|---|
| Setiap event punya id unik dan nomor urut per tablet; ditandatangani kunci HMAC per (tablet, pengguna) | Server memproses sesuai urutan, menolak duplikat, dan tahu pasti siapa yang melakukan aksi. |
| Server menyimpan hasil setiap id event | Kiriman ulang (koneksi putus saat upload) mengembalikan hasil yang sama, tidak membuat transaksi ganda. |
| Event berikutnya di tagihan/meja yang sama **ditahan** (HELD) bila event sebelumnya bermasalah | Pembayaran tidak tersimpan sebelum pesanannya. |
| Harga = harga yang dilihat kasir di tablet. Harga yang pernah berlaku diterima dengan catatan; harga yang tidak pernah ada → konflik `PRICE_INVALID` | Pelanggan membayar harga yang dilihat kasir; salah ketik tidak lolos diam-diam. |
| Pembayaran membawa total yang dilihat kasir; berbeda dengan hitungan server → konflik `TOTAL_CHANGED` | Uang yang diterima selalu cocok dengan tagihan, atau diperiksa Owner. |
| Contoh konflik lain: meja sudah dipakai tagihan lain (`TABLE_OCCUPIED`), QRIS dicatat saat offline (`QRIS_OFFLINE`), akun nonaktif (`USER_NOT_ALLOWED`) | Tidak ada overwrite diam-diam (§1.1). |
| Waktu transaksi = jam tablet + koreksi selisih jam server; dibatasi 7 hari ke belakang dan tidak di masa depan, dengan catatan | Laporan harian tidak kacau karena jam tablet salah. |
| Hanya satu penulis: Web Locks mencegah dua tab menulis antrean bersamaan | Mencegah nomor urut ganda dari tab yang terbuka dua kali. |
| `navigator.storage.persist()` diminta saat tablet mulai dipakai | Mengurangi risiko browser menghapus data offline. |
| Logout/ganti pengguna **tidak** menghapus antrean | Data milik tablet, bukan milik pengguna. |

### 4d. Tablet POS offline

Owner mendaftarkan tablet di menu **Tablet POS** (saat online); tablet pertama otomatis menjadi **Tablet POS offline** dan Owner bisa memindahkan peran itu ke tablet lain. Hanya Tablet POS offline yang:
- menyimpan foto data menu/harga/meja/tagihan terbuka untuk offline,
- menerima kunci tanda tangan per pengguna (dikunci PIN di tablet) sehingga pengguna yang pernah masuk dengan PIN bisa masuk lagi tanpa internet,
- memakai nomor tagihan berhuruf tablet (mis. `261213-B004`) supaya tidak bentrok dengan nomor dari server.

Tablet yang perannya dipindah atau HP/laptop lain **tidak** bisa bekerja offline, tapi tetap boleh mengirim sisa antrean lama. Tablet yang dicabut Owner tidak bisa mengirim apa pun.

## 5. Booking dan karaoke

```mermaid
stateDiagram-v2
  [*] --> Draft: permintaan masuk (WA/IG/telepon/walk-in)
  Draft --> Draft: catat DP (status DP: belum diverifikasi)
  Draft --> Confirmed: DP terverifikasi + slot bebas → slot dikunci
  Draft --> Cancelled: tidak jadi (staf: hanya bila belum ada DP; ada DP → Owner)
  Confirmed --> Confirmed: pindah tanggal (kasir, jika slot bebas; DP tetap)
  Confirmed --> Confirmed: terlambat → tetap ditunggu / slot dilepas (DP menunggu Owner)
  Confirmed --> Completed: pelanggan datang → sesi POS ditautkan → DP diterapkan → lunas
  Confirmed --> Cancelled: hanya Owner (refund atau DP hangus → pendapatan pembatalan)
  Completed --> [*]
  Cancelled --> [*]
```

```mermaid
flowchart TD
  A["Booking Confirmed"] --> B{"Jenis?"}
  B -- "Meja" --> C["Kunci 1 meja<br/>(jam mulai − 30 mnt buffer s.d. selesai)"]
  B -- "Acara/karaoke" --> D["Kunci SEMUA meja lantai 2<br/>(FULL_FLOOR_EVENT)"]
  C --> E["Database menolak booking<br/>yang tumpang tindih"]
  D --> E
  E --> F["Status persiapan:<br/>belum → sedang → siap / terlambat"]
  F --> G["Pelanggan datang → buka sesi POS"]
  G --> H{"Karaoke?"}
  H -- "Ya" --> I{"Order ≥ Rp200.000<br/>(sebelum pajak)?"}
  I -- "Ya" --> J["Aktivasi manual, gratis 1 jam, timer"]
  I -- "Tidak" --> K["Perlu persetujuan Owner/Supervisor"]
  K --> J
  J --> L["Peringatan 10 menit sebelum habis"]
  L --> M{"Perpanjang?"}
  M -- "Ya (tidak bentrok booking berikutnya)" --> N["Catat durasi & tarif SEBELUM mulai<br/>→ biaya masuk tagihan POS"]
  N --> L
  M -- "Tidak" --> O["Selesai (tanpa pemutusan otomatis)"]
  H -- "Tidak" --> P["Order seperti biasa"]
  O --> Q["Bayar: DP sebagai pembayaran terdahulu"]
  P --> Q
```

### 5a. Alur uang DP (dibangun di Fase 5)

```mermaid
flowchart TD
  A["Catat DP<br/>(transfer ke Owner / QRIS / tunai)"] --> B{"Tunai?"}
  B -- "Ya" --> C["Masuk buku kas laci saat dicatat<br/>(uang sudah di laci)"]
  B -- "Tidak" --> D["Menunggu verifikasi<br/>(belum dihitung uang masuk)"]
  C --> E["Owner/wewenang memverifikasi"]
  D --> E
  E --> F["Uang muka pelanggan (liabilitas 2101)<br/>Booking Draft → Confirmed bila slot bebas"]
  F --> G["Hari H: 'Pakai DP booking'<br/>= cara bayar DP, bukan diskon"]
  G --> H{"Masih ada sisa DP<br/>(atau booking batal / slot dilepas)?"}
  H -- "Tidak" --> I["Selesai"]
  H -- "Ya" --> J{"Owner memutuskan"}
  J -- "Dikembalikan" --> K["Tunai dari laci (mengurangi uang seharusnya)<br/>atau transfer dari rekening cafe"]
  J -- "Hangus" --> L["Pendapatan pembatalan booking<br/>(terpisah dari penjualan)"]
```

Salah catat DP dibatalkan dengan alasan (tidak dihapus). Pembayaran "DP booking" yang dibatalkan mengembalikan DP menjadi sisa yang bisa dipakai lagi. Database menolak bila DP terpakai + dikembalikan + hangus melebihi DP terverifikasi.

## 6. Inventaris dan pembelian

> Status: **dibangun di Fase 3**. Keputusan Owner: G13 modal rata-rata, G14 Opsi B (nominal oleh Owner/yang diberi izin), G15 penghitung opname boleh melihat jumlah sistem, G16 penyetuju Owner saja dulu.

```mermaid
flowchart TD
  subgraph ITEM["Item stok"]
    I1["Karyawan buat item<br/>nama, kategori, satuan dasar"] --> I2["NEEDS_OWNER_SETUP<br/>bisa dicatat datang, belum bisa dipakai resep"]
    I2 --> I3["Owner lengkapi satuan beli & konversi,<br/>batas minimum → ACTIVE"]
  end
  subgraph JUAL["Penjualan"]
    S1["Pesanan dikirim ke dapur/bar<br/>(online atau sinkron dari Tablet POS offline)"] --> S2["Kurangi stok sesuai versi resep saat itu<br/>(stok kurang / tidak tersedia = peringatan ke kasir saja)"]
    S3["Item dibatalkan"] --> S4["Stok TIDAK kembali otomatis<br/>→ Penyesuaian stok + alasan bila bahan masih layak"]
  end
  subgraph WASTE["Waste & pemakaian internal"]
    W1["Karyawan lapor: barang, jumlah, kategori,<br/>catatan, foto (opsional), tandai tidak tersedia"] --> W2["Menunggu persetujuan<br/>stok belum berkurang"]
    W2 --> W3{"Owner / yang diberi wewenang"}
    W3 -- "Setujui" --> W4["Tepat SATU mutasi stok<br/>kerugian / pemakaian internal"]
    W3 -- "Tolak + alasan" --> W5["Selesai tanpa mutasi"]
  end
  subgraph BELI["Pembelian"]
    P1["Stok ≤ batas minimum"] --> P3["Daftar belanja"]
    P2["Tambah manual"] --> P3
    P3 --> P4["Pengajuan pembelian PB-…"] --> P5{"Owner / yang diberi wewenang"}
    P5 -- "Setujui" --> P6["Belanja"] --> P7["Karyawan catat barang datang<br/>barang + jumlah + foto nota (tanpa nominal)"]
    P7 --> P8["Stok bertambah, nilai sementara = jumlah × modal rata-rata"]
    P8 --> P10["Owner / izin isi nominal dari foto nota<br/>→ modal rata-rata dihitung ulang, selisih porsi terpakai = koreksi HPP"]
    P5 -- "Tolak + alasan" --> P9["Barang kembali ke daftar belanja"]
  end
  subgraph OPN["Stock opname"]
    O1["Mulai: semua barang / per kategori"] --> O2["Hitung fisik (jumlah sistem terlihat)<br/>jumlah sistem saat dihitung disimpan"]
    O2 --> O3["Kirim"] --> O4{"Owner / yang diberi wewenang"}
    O4 -- "Setujui" --> O5["Selisih jadi mutasi OPNAME"]
    O4 -- "Tolak + alasan" --> O6["Tidak ada perubahan; mulai opname baru"]
  end
  I3 --> S2
```

## 7. Absensi dan payroll

> Status: **dibangun di Fase 6**. Nominal telat, tidak hadir, lembur, dan tanggal gajian diisi Owner (G22–G24); detail lain memakai usulan aman (PROPOSED, daftar P71–P87 di [08](08-keputusan-yang-dibutuhkan.md)).

```mermaid
flowchart TD
  subgraph HARIAN["Setiap hari"]
    A1["Absen masuk di tablet cafe<br/>atau HP (GPS dalam radius)"] --> A2["Telat = jam masuk − jadwal<br/>(jadwal dicatat saat absen)"]
    A2 --> A3["Absen pulang<br/>(batas: jadwal pulang + 4 jam)"]
    A3 -. "lewat batas" .-> A4["Belum absen pulang →<br/>diisi Owner/penanggung jawab + alasan"]
    A5["Hari kerja tanpa absen"] --> A6["Bukan alpa otomatis:<br/>catat izin/sakit/cuti/alpa<br/>(dibayar atau dipotong)"]
  end
  subgraph BULANAN["Akhir bulan (periode = 1 bulan kalender)"]
    B1["Gaji pokok (berlaku akhir bulan)"] --> E["Buat payroll → slip DRAFT per karyawan"]
    B2["Lembur & bonus (dicatat Owner)"] --> E
    B3["Potongan telat / tidak hadir<br/>(aturan Owner; kosong = Owner mengisi)"] --> E
    B4["Sisa kasbon → potongan wajib diisi<br/>(boleh 0, ≤ sisa)"] --> E
    E --> G{"Semua lengkap?<br/>(tanpa hari tanpa keterangan,<br/>gaji bersih ≥ 0)"}
    G -- "Belum" --> E
    G -- "Setujui (Owner)" --> H["APPROVED: angka & bulan terkunci<br/>jurnal 5301 / 1301 / 2106<br/>slip & PDF terbuka untuk karyawan"]
    H --> I["Pengingat tanggal gajian di Beranda"]
    I --> J["Bayar PENUH per karyawan<br/>kas laci / transfer + bukti"]
    J --> L["PAID"]
  end
  A6 --> B3
  A2 --> B3
```

Koreksi setelah disetujui tidak membuka slip lagi: dicatat sebagai tambahan/potongan di slip bulan berikutnya.

## 8. Kas dan keuangan

> Status: **dibangun di Fase 4**. Detail yang belum ditentukan blueprint memakai usulan aman (PROPOSED, daftar P34–P50 di [08](08-keputusan-yang-dibutuhkan.md)).

```mermaid
flowchart TD
  subgraph MULAI["Sekali saja"]
    M1["Owner menghitung uang di laci<br/>→ Mulai buku kas (saldo awal)"]
  end
  subgraph LACI["Periode kas laci (dari closing ke closing)"]
    L1["Saldo awal = hitungan closing sebelumnya"] --> L2["+ Pembayaran tunai kasir (otomatis)<br/>QRIS tidak masuk laci"]
    L2 --> L3["− Uang belanja diambil (kas kecil)<br/>+ sisa uang belanja kembali"]
    L3 --> L4["− Bayar penggantian dari laci<br/>− Penarikan Owner (Owner saja)<br/>± Tambah / pindah uang (brankas, bank, modal Owner)"]
    L4 --> L5["Uang seharusnya di laci<br/>(rumus §9.1, dihitung ulang setiap saat)"]
  end
  subgraph CLOSE["Closing"]
    C1["Kasir/Ops menghitung uang fisik"] --> C2{"Sama dengan<br/>uang seharusnya?"}
    C2 -- "Cocok" --> C3["Closing tersimpan<br/>saldo awal berikutnya = hitungan"]
    C2 -- "Kurang / lebih" --> C4["Alasan wajib<br/>selisih ke akun penampung"]
    C4 --> C3
    C4 --> C5{"Owner / yang diberi wewenang<br/>(bukan yang closing)"}
    C5 -- "Review + catatan" --> C6["Selisih diakui:<br/>kurang = biaya, lebih = pendapatan"]
    C7["Pembayaran tunai dari tablet offline<br/>masuk setelah closing"] --> C8["Closing itu ditandai perlu dicek lagi"] --> C5
  end
  subgraph KECIL["Kas kecil (uang belanja)"]
    K1["Ambil uang dari laci<br/>siapa, berapa, untuk apa"] --> K2{"Untuk"}
    K2 -- "Belanja bahan" --> K3["Catat di Stok → Barang datang<br/>dibayar dari: Kas kecil<br/>(nilai masuk persediaan, bukan biaya)"]
    K2 -- "Operasional" --> K4["Selesaikan: jumlah terpakai + kategori<br/>(biaya operasional)"]
    K3 --> K5["Selesaikan: jumlah terpakai<br/>sisa kembali ke laci"]
  end
  subgraph REIMB["Penggantian uang karyawan"]
    R1["Karyawan mengajukan + foto<br/>(operasional + kategori, atau nota barang datang<br/>'dibayar dari: uang karyawan')"] --> R2{"Owner / yang diberi wewenang<br/>(bukan pengaju)"}
    R2 -- "Setujui (ubah nominal = alasan wajib)" --> R3["Disetujui, belum dibayar<br/>(utang ke karyawan)"]
    R2 -- "Tolak + alasan" --> R4["Selesai"]
    R3 --> R5["Bayar: kas laci / transfer cafe / uang Owner"]
  end
  M1 --> L1
  L5 --> C1
  C3 --> L1
  K1 --> L3
  R5 --> L4
```

**Jurnal otomatis.** Owner dan karyawan tidak mengisi debit/kredit. Setiap kejadian (pembayaran, penjualan, mutasi stok, nominal nota, kas kecil, penggantian, uang laci, closing, review) dibukukan otomatis menjadi satu jurnal seimbang, **sekali saja** (aman dijalankan ulang). Laporan keuangan membukukan kejadian yang belum terbukukan setiap kali dibuka.
