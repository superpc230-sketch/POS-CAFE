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
    STAF["Perangkat staf<br/>(kebijakan TBD 13)"]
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

### 4a. Alur

```mermaid
sequenceDiagram
  actor K as Kasir
  participant UI as Layar POS
  participant IDB as IndexedDB (outbox)
  participant SW as Pengirim antrean
  participant S as Server

  Note over UI,S: Internet putus
  K->>UI: Buat pesanan, centang, batal, bayar tunai
  UI->>IDB: Simpan event (id unik, urutan per perangkat,<br/>waktu perangkat, pelaku, data snapshot)
  UI-->>K: Indikator "Offline · N menunggu"
  Note over UI,S: Internet pulih
  SW->>IDB: Ambil event tertua yang belum terkirim
  SW->>S: POST /sync/events (batch, idempotency key = event id)
  S->>S: Sudah pernah diproses? → kembalikan hasil lama
  S->>S: Validasi + simpan dalam transaksi per event
  S-->>SW: Hasil per event: SYNCED / CONFLICT / REJECTED / RETRY
  SW->>IDB: Tandai SYNCED (hapus dari outbox HANYA setelah ini)
  SW-->>UI: Perbarui hitungan & waktu sinkron terakhir
```

### 4b. Status satu event di outbox

```mermaid
stateDiagram-v2
  [*] --> PENDING: event dibuat di tablet
  PENDING --> SENDING: dikirim
  SENDING --> SYNCED: server menyimpan / sudah pernah disimpan
  SENDING --> PENDING: jaringan putus / server error sementara (coba lagi bertahap)
  SENDING --> CONFLICT: data bertabrakan, perlu diperiksa
  SENDING --> REJECTED: data rusak / format tidak valid
  CONFLICT --> RESOLVED: Owner/Supervisor memutuskan
  REJECTED --> RESOLVED: Owner/Supervisor memutuskan
  SYNCED --> [*]
  RESOLVED --> [*]
```

### 4c. Aturan sinkron (PROPOSED)

| Aturan | Tujuan |
|---|---|
| Setiap event punya `event_id` (UUIDv7) dan `device_seq` (nomor urut per tablet) | Server memproses sesuai urutan dan menolak duplikat. |
| Server menyimpan hasil setiap `event_id` | Retry mengembalikan hasil yang sama, tidak membuat transaksi ganda. |
| Jika event #5 gagal sementara, event #6 dst. untuk sesi yang sama **ditahan** | Pembayaran tidak tersimpan sebelum pesanannya. |
| Harga yang dipakai = **snapshot di tablet** saat order | Pelanggan membayar harga yang dilihat kasir. Jika harga server sudah berubah, transaksi tetap disimpan dan diberi tanda untuk dilihat Owner. |
| Contoh yang menjadi CONFLICT: sesi meja diubah dari perangkat lain selama tablet offline; meja dipakai padahal ada booking Confirmed; pembayaran melebihi sisa tagihan | Tidak ada overwrite diam-diam (§1.1). |
| Tablet hanya satu penulis: Web Locks API mencegah dua tab POS menulis bersamaan | Mencegah antrean ganda dari tab yang terbuka dua kali. |
| `navigator.storage.persist()` diminta saat tablet didaftarkan | Mengurangi risiko browser menghapus data offline. |
| Logout/ganti pengguna **tidak** menghapus outbox | Data milik tablet, bukan milik pengguna. |

### 4d. Pendaftaran Tablet POS (PROPOSED)

Owner menandai satu perangkat sebagai **Tablet POS** dari menu Pengaturan (saat online). Tablet menerima token perangkat yang bisa dicabut Owner. Hanya perangkat terdaftar yang:
- menyimpan cache menu/harga/meja untuk offline,
- menyimpan data Quick Switch (PIN) untuk pengguna yang sudah pernah login di tablet itu,
- boleh mengirim event offline ke server.

## 5. Booking dan karaoke

```mermaid
stateDiagram-v2
  [*] --> Draft: permintaan masuk (WA/IG/telepon/walk-in)
  Draft --> Draft: catat DP (status DP: belum diverifikasi)
  Draft --> Confirmed: DP terverifikasi + slot bebas → slot dikunci
  Draft --> Cancelled: tidak jadi
  Confirmed --> Confirmed: pindah tanggal (kasir, jika slot bebas; DP tetap)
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

## 6. Inventaris dan pembelian

```mermaid
flowchart TD
  subgraph ITEM["Item stok"]
    I1["Karyawan buat item<br/>nama, kategori, satuan"] --> I2["NEEDS_OWNER_SETUP<br/>belum bisa dipakai di BOM"]
    I2 --> I3["Owner lengkapi konversi, minimum,<br/>biaya → ACTIVE"]
  end
  subgraph JUAL["Penjualan"]
    S1["Order dikirim ke dapur/bar"] --> S2["Kurangi stok sesuai BOM versi aktif<br/>(stok kurang = peringatan saja)"]
    S3["Item dibatalkan"] --> S4["Stok TIDAK kembali otomatis<br/>→ adjustment terpisah jika bahan masih layak"]
  end
  subgraph WASTE["Waste & konsumsi internal"]
    W1["Karyawan lapor"] --> W2["PENDING_APPROVAL<br/>stok belum berkurang"]
    W2 --> W3{"Owner / akun terverifikasi"}
    W3 -- "Approve" --> W4["Tepat SATU mutasi stok<br/>+ klasifikasi loss / internal"]
    W3 -- "Reject" --> W5["Selesai tanpa mutasi"]
  end
  subgraph BELI["Pembelian"]
    P1["Stok di bawah minimum"] --> P3["Shopping List"]
    P2["Tambah manual"] --> P3
    P3 --> P4["Purchase request"] --> P5{"Owner"}
    P5 -- "Approve" --> P6["Belanja"] --> P7["Catat barang diterima<br/>+ foto nota + nominal (opsi A/B TBD)"]
    P7 --> P8["Stok bertambah<br/>+ persediaan di keuangan (bukan beban)"]
    P5 -- "Reject" --> P9["Selesai"]
  end
  I3 --> S2
```

## 7. Payroll

```mermaid
flowchart LR
  A["Absensi + jadwal"] --> E["Sistem susun payroll bulanan"]
  B["Lembur (dicatat Owner)"] --> E
  C["Bonus"] --> E
  D["Potongan telat/absen<br/>(aturan TBD 10)"] --> E
  K["Saldo kasbon"] --> E
  E --> F["DRAFT"] --> G{"Owner review"}
  G -- "Ubah" --> F
  G -- "Approve" --> H["APPROVED<br/>slip PDF tersedia untuk karyawan"]
  H --> I["Pengingat tanggal gajian"]
  I --> J["Bayar PENUH per karyawan<br/>tunai (kurangi kas laci) / transfer (kas bank)"]
  J --> L["PAID<br/>potongan kasbon tercatat → saldo kasbon berkurang"]
```
