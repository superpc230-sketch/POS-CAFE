# 04 — ERD dan Rancangan Database (PROPOSED)

Database: PostgreSQL 16. ERD dibagi per modul supaya mudah dibaca. Kolom yang ditampilkan adalah kolom kunci; kolom standar berikut ada di hampir semua tabel dan tidak diulang:

| Kolom standar | Isi |
|---|---|
| `id uuid` | UUIDv7. Untuk data POS dibuat di tablet. |
| `outlet_id uuid` | Cabang. Saat ini hanya satu outlet. |
| `created_at`, `created_by` | Waktu server (UTC) dan pembuat. |
| `updated_at`, `version int` | Versi baris untuk mendeteksi perubahan bersamaan. |

Aturan umum:
- Uang = `bigint` Rupiah. Jumlah stok = `numeric(14,3)` dalam **satuan dasar** item.
- Data keuangan dan stok memakai **buku besar (ledger)**: baris baru untuk setiap perubahan, saldo = jumlah baris. Tidak ada `UPDATE saldo = ...`.
- Status memakai enum teks dengan `CHECK` constraint.

## 1. Inti: outlet, akun, akses, perangkat, audit

```mermaid
erDiagram
  OUTLETS ||--o{ USERS : "punya"
  OUTLETS ||--o{ DEVICES : "punya"
  EMPLOYEES |o--o| USERS : "akun terkait"
  USERS ||--o{ USER_ROLES : ""
  ROLES ||--o{ USER_ROLES : ""
  ROLES ||--o{ ROLE_PERMISSIONS : ""
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : ""
  USERS ||--o{ APPROVAL_GRANTS : "diberi wewenang"
  USERS ||--o{ AUTH_SESSIONS : "login"
  DEVICES ||--o{ AUTH_SESSIONS : "dari perangkat"
  USERS ||--o{ DEVICE_USER_PINS : "Quick Switch"
  DEVICES ||--o{ DEVICE_USER_PINS : ""
  USERS ||--o{ AUDIT_LOGS : "pelaku"

  OUTLETS {
    uuid id PK
    text name
    text timezone "TBD T4, mis. Asia/Jakarta"
  }
  SYSTEM_SETUP {
    int id PK "selalu 1 (CHECK id = 1)"
    uuid owner_user_id FK
    timestamptz completed_at "terisi = setup terkunci"
  }
  USERS {
    uuid id PK
    text username UK
    text display_name
    text password_hash "Argon2id"
    bool is_owner
    uuid employee_id FK "nullable, unik"
    text status "ACTIVE | DISABLED"
    bool must_change_credential
    timestamptz last_login_at
  }
  ROLES {
    uuid id PK
    text code UK "OWNER, SUPERVISOR, KASIR, STOK, KARYAWAN"
    text name
  }
  PERMISSIONS {
    text code PK "mis. pos.order.cancel"
    text description
  }
  ROLE_PERMISSIONS {
    uuid role_id FK
    text permission_code FK
  }
  USER_ROLES {
    uuid user_id FK
    uuid role_id FK
    uuid outlet_id FK
  }
  APPROVAL_GRANTS {
    uuid id PK
    uuid user_id FK
    text scope "waste.approve, purchase.approve, karaoke.min_order_override, ..."
    uuid granted_by FK
    timestamptz granted_at
    timestamptz revoked_at
    uuid revoked_by FK
  }
  AUTH_SESSIONS {
    uuid id PK
    uuid user_id FK
    uuid device_id FK
    text token_hash
    inet ip
    text user_agent
    timestamptz last_seen_at
    timestamptz expires_at
    timestamptz revoked_at
    uuid revoked_by FK
  }
  DEVICES {
    uuid id PK
    text name "mis. Tablet POS Kasir"
    bool is_offline_pos "hanya satu yang aktif"
    text device_token_hash
    timestamptz last_sync_at
    timestamptz revoked_at
  }
  DEVICE_USER_PINS {
    uuid device_id FK
    uuid user_id FK
    text pin_verifier "hash PIN, untuk login offline"
    int failed_attempts
    timestamptz locked_until
  }
  LOGIN_ATTEMPTS {
    uuid id PK
    text username
    inet ip
    bool success
    timestamptz at
  }
  AUDIT_LOGS {
    uuid id PK
    uuid actor_user_id FK
    uuid employee_id FK
    text action "mis. order.item.cancel"
    text entity_type
    uuid entity_id
    jsonb before_data
    jsonb after_data
    text reason
    timestamptz server_time
    timestamptz device_time "jika offline"
    uuid device_id FK
    uuid session_id FK
    text source "ONLINE | OFFLINE"
    uuid event_id "tautan ke sync_events"
  }
```

Catatan:
- `AUDIT_LOGS` hanya boleh `INSERT` (hak `UPDATE`/`DELETE` dicabut dari user database aplikasi).
- `APPROVAL_GRANTS` terpisah dari role (B4): Owner bisa memberi/mencabut wewenang approve per jenis tanpa mengubah role.
- Indeks unik parsial: hanya satu `DEVICES` dengan `is_offline_pos = true AND revoked_at IS NULL` per outlet.

## 2. POS: meja, menu, sesi, item, pembayaran

```mermaid
erDiagram
  FLOORS ||--o{ TABLES : ""
  MENU_CATEGORIES ||--o{ MENU_ITEMS : ""
  MENU_ITEMS ||--o{ MENU_PRICE_HISTORY : ""
  TABLES ||--o{ TABLE_SESSIONS : "dipakai"
  TABLE_SESSIONS ||--o{ TABLE_SESSION_MOVES : "pindah meja"
  TABLE_SESSIONS ||--o{ ORDER_BATCHES : "kirim pesanan"
  ORDER_BATCHES ||--o{ ORDER_ITEMS : ""
  MENU_ITEMS ||--o{ ORDER_ITEMS : "snapshot"
  ORDER_ITEMS ||--o{ ORDER_ITEM_CHECKS : "centang/uncheck"
  ORDER_ITEMS ||--o| ITEM_CANCELLATIONS : ""
  TABLE_SESSIONS ||--o{ PAYMENTS : ""
  TABLE_SESSIONS ||--o{ BILL_ADJUSTMENTS : "diskon (TBD T2)"
  TABLE_SESSIONS ||--o{ RECEIPT_PRINTS : ""
  TAX_RULES ||--o{ TABLE_SESSIONS : "snapshot pajak"

  FLOORS {
    uuid id PK
    text name "Lantai 1, Lantai 2"
    int sort_order
  }
  TABLES {
    uuid id PK
    uuid floor_id FK
    text code "05"
    text status "AVAILABLE | OCCUPIED | RESERVED | NEEDS_CLEANING"
    bool is_active
  }
  MENU_CATEGORIES {
    uuid id PK
    text name
    text station "FOOD | DRINK"
  }
  MENU_ITEMS {
    uuid id PK
    uuid category_id FK
    text name
    text station "FOOD | DRINK"
    bigint price "TBD 6"
    bool is_active
  }
  MENU_PRICE_HISTORY {
    uuid id PK
    uuid menu_item_id FK
    bigint price
    timestamptz effective_from
    uuid changed_by FK
  }
  TAX_RULES {
    uuid id PK
    text name "PBJT/PB1 (TBD 5)"
    int rate_basis_points
    bool price_includes_tax
    text rounding_mode
    timestamptz active_from
  }
  TABLE_SESSIONS {
    uuid id PK "dibuat di tablet"
    uuid table_id FK "nullable jika takeaway (TBD 20)"
    uuid booking_id FK "nullable"
    text status "OPEN | PAID | VOID"
    int guest_count
    uuid opened_by FK
    timestamptz opened_at
    timestamptz closed_at
    uuid tax_rule_id FK
    jsonb tax_snapshot
    bigint subtotal "dihitung ulang server"
    bigint tax_amount
    bigint total
    uuid device_id FK
  }
  TABLE_SESSION_MOVES {
    uuid id PK
    uuid session_id FK
    uuid from_table_id FK
    uuid to_table_id FK
    uuid moved_by FK
    timestamptz moved_at
  }
  ORDER_BATCHES {
    uuid id PK
    uuid session_id FK
    int batch_no "Pesanan 1, 2, ..."
    uuid sent_by FK
    timestamptz sent_at_device
    timestamptz sent_at_server
  }
  ORDER_ITEMS {
    uuid id PK
    uuid batch_id FK
    uuid session_id FK
    uuid menu_item_id FK
    text name_snapshot
    bigint unit_price_snapshot
    int qty
    text station "FOOD | DRINK"
    text note
    uuid recipe_version_id FK "snapshot BOM"
    text status "ACTIVE | CANCELLED"
    bool is_done "nilai terakhir checklist"
  }
  ORDER_ITEM_CHECKS {
    uuid id PK
    uuid order_item_id FK
    bool checked "true = centang, false = uncheck"
    uuid actor_user_id FK
    timestamptz device_time
  }
  ITEM_CANCELLATIONS {
    uuid id PK
    uuid order_item_id FK "unik"
    text reason_code "SALAH_INPUT | BERUBAH_PIKIRAN | STOK_HABIS | TERLALU_LAMA | KESALAHAN_OPERASIONAL | LAINNYA"
    text note "wajib jika LAINNYA"
    bool was_done "untuk laporan pengecualian"
    bigint value_snapshot
    uuid cancelled_by FK
    timestamptz device_time
  }
  PAYMENTS {
    uuid id PK "dibuat di tablet"
    uuid session_id FK
    text method "CASH | QRIS | DEPOSIT_APPLIED"
    bigint amount "porsi untuk tagihan"
    bigint cash_received "tunai saja"
    bigint change_given "tunai saja"
    text status "PENDING_VERIFICATION | VERIFIED | FAILED | VOIDED"
    text qris_reference
    uuid verified_by FK
    timestamptz verified_at
    uuid recorded_by FK
  }
  BILL_ADJUSTMENTS {
    uuid id PK
    uuid session_id FK
    text kind "DISCOUNT | PROMO | KARAOKE_EXTENSION"
    bigint amount
    text reason
    uuid approved_by FK
  }
  RECEIPT_PRINTS {
    uuid id PK
    uuid session_id FK
    bool is_reprint
    uuid printed_by FK
  }
```

Constraint penting:
- Sesi baru bisa `PAID` hanya jika `SUM(payments.amount WHERE status = VERIFIED) = total`. Pembayaran QRIS `PENDING_VERIFICATION` tidak dihitung (C5).
- Satu meja hanya boleh punya satu sesi `OPEN` (indeks unik parsial `table_id WHERE status = 'OPEN'`).
- Total sesi selalu **dihitung ulang di server** dari item aktif + pajak; nilai dari tablet hanya dibandingkan (jika berbeda → CONFLICT).

### Yang benar-benar dibuat di Fase 1 (migrasi `0002_pos.sql` + `0003_pos_guards.sql`)

Rancangan di atas diwujudkan dengan beberapa penyesuaian nama dan tambahan:

| Tabel | Isi | Catatan |
|---|---|---|
| `floors`, `dining_tables` | Lantai/area dan meja | `dining_tables` (bukan `tables`, kata khusus SQL). Status "perlu dibersihkan" disimpan di meja; status terisi dihitung dari sesi terbuka |
| `menu_categories`, `menu_items`, `menu_price_history` | Menu, stasiun (dapur/bar), riwayat harga | Riwayat harga append-only |
| `bill_counters` | Nomor tagihan harian `YYMMDD-NNN` | Per outlet per tanggal lokal. Tablet POS offline memakai `YYMMDD-<huruf tablet><NNN>` (Fase 2) |
| `table_sessions` | Tagihan (dine-in/takeaway) | Satu tagihan terbuka per meja (indeks unik parsial). Pajak disalin saat tagihan dibuka |
| `table_session_moves` | Riwayat pindah meja | |
| `order_batches`, `order_items` | Pesanan per kirim, item dengan salinan nama/harga/stasiun | `cancelled_qty` hanya bisa bertambah; status selesai (`is_done`) tetap bisa dicentang setelah lunas |
| `order_item_checks` | Riwayat centang/uncheck antrean | Siapa dan kapan |
| `item_cancellations` | Pembatalan item + alasan | Catatan wajib untuk "Lainnya"; `was_done` menandai batal setelah selesai dibuat |
| `bill_discounts` | Diskon tagihan/item + alasan | Satu diskon aktif per tagihan dan per item; dihapus = status REMOVED, bukan dihapus |
| `payments` | Tunai/QRIS | Tunai: kembalian = diterima − nominal (dicek database). QRIS mulai "menunggu dicek" |
| `receipt_prints` | Catatan cetak tagihan/struk | Cetak ulang ditandai |
| `devices`, `device_user_pins` | Tablet POS bersama dan PIN per pengguna per tablet | PIN disimpan sebagai hash Argon2id. Fase 2: `device_user_keys`, `pos_sync_events` (lihat §3) |

Pengaman di database (trigger): tabel transaksi POS **tidak bisa DELETE/TRUNCATE**; tagihan yang sudah **lunas/dibatalkan tidak bisa di-UPDATE**; item, diskon, pembayaran, dan pindah meja hanya bisa ditambah selama tagihan masih terbuka.

## 3. Sinkronisasi

> Status: **dibangun di Fase 2** — migrasi `0004_sync.sql`, `0005_sync_guards.sql`, `0006_bill_prefix_required.sql`.

```mermaid
erDiagram
  DEVICES ||--o{ POS_SYNC_EVENTS : "mengirim"
  DEVICES ||--o{ DEVICE_USER_KEYS : "kunci per pengguna"
  USERS ||--o{ DEVICE_USER_KEYS : ""

  DEVICES {
    uuid id PK
    text bill_prefix "A, B, … (nomor tagihan tablet)"
    bool is_offline_pos "satu per outlet"
    bigint last_seq "nomor urut tertinggi yang diterima"
    timestamptz last_sync_at
    int pending_count "laporan tablet"
    text app_version
    text last_sync_error
  }
  DEVICE_USER_KEYS {
    uuid device_id PK
    uuid user_id PK
    text secret "kunci HMAC; tidak pernah masuk audit"
    timestamptz last_used_at
  }
  POS_SYNC_EVENTS {
    uuid id PK "kunci idempoten"
    uuid device_id FK
    bigint seq "urutan per tablet"
    text type "session.open, order.send, item.check, payment.add, …"
    text stream_key "session:<id> / table:<id> (urutan & penahanan)"
    uuid actor_user_id FK
    timestamptz device_time
    bigint clock_offset_ms
    timestamptz effective_at "waktu yang dipakai di transaksi"
    bool offline
    jsonb payload
    text status "APPLIED | CONFLICT | HELD | REJECTED | DISCARDED"
    text code "mis. TOTAL_CHANGED, TABLE_OCCUPIED"
    jsonb warnings "catatan walau diterapkan"
    uuid resolved_by FK
    timestamptz resolved_at
    text resolution "RETRIED | FORCED | DISCARDED"
    text resolution_note "alasan Owner"
  }
```

- `PRIMARY KEY (id)` menjamin event yang sama tidak pernah diproses dua kali; kiriman ulang mengembalikan hasil yang tersimpan. Di dalam event, id tagihan/pesanan/pembayaran juga unik, jadi aksi yang sama tidak bisa tercatat dua kali walau dikirim ulang dengan cara lain.
- Trigger: event sinkron **tidak bisa dihapus**, isinya (payload, pelaku, waktu, urutan) **tidak bisa diubah**, dan event yang sudah APPLIED/DISCARDED final. Yang boleh berubah hanya status penyelesaian oleh Owner.
- Audit transaksi dari tablet mencatat `source` (OFFLINE / SYNCED), `device_time`, `device_id`, dan `event_id`.

## 4. Booking, karaoke, aset

```mermaid
erDiagram
  BOOKINGS ||--o{ BOOKING_LOCKS : "mengunci slot"
  BOOKINGS ||--o{ BOOKING_DEPOSITS : "DP"
  BOOKINGS ||--o{ BOOKING_RESCHEDULES : ""
  BOOKINGS |o--o| TABLE_SESSIONS : "ditautkan saat datang"
  BOOKING_DEPOSITS ||--o{ DEPOSIT_APPLICATIONS : "diterapkan ke tagihan"
  BOOKING_DEPOSITS ||--o| DEPOSIT_FORFEITURES : "hangus"
  TABLE_SESSIONS ||--o{ KARAOKE_SESSIONS : ""
  KARAOKE_SESSIONS ||--o{ KARAOKE_EXTENSIONS : ""
  ASSETS ||--o{ ASSET_ASSIGNMENTS : ""
  BOOKINGS ||--o{ ASSET_ASSIGNMENTS : ""
  ASSETS ||--o{ DAMAGE_REPORTS : ""
  DAMAGE_REPORTS ||--o{ REPAIRS : ""
  BOOKINGS ||--o{ BOOKING_INCIDENTS : ""

  BOOKINGS {
    uuid id PK
    text kind "TABLE | FULL_FLOOR_EVENT"
    uuid table_id FK "jika TABLE"
    uuid floor_id FK
    text customer_name
    text customer_phone
    text channel "WA_OWNER | INSTAGRAM | WALK_IN | TELEPON | LAINNYA"
    timestamptz start_at
    timestamptz end_at
    int prep_buffer_minutes "30 (CONFIRMED)"
    int guest_estimate "opsional"
    bigint estimated_bill
    text status "DRAFT | CONFIRMED | COMPLETED | CANCELLED"
    text prep_status "BELUM | SEDANG | SIAP | TERLAMBAT"
  }
  BOOKING_LOCKS {
    uuid id PK
    uuid booking_id FK
    text resource_key "table:<id>"
    tstzrange during "start - buffer s.d. end"
  }
  BOOKING_DEPOSITS {
    uuid id PK
    uuid booking_id FK
    text txn_no
    bigint amount
    text method "TRANSFER_OWNER | QRIS | CASH"
    text status "UNVERIFIED | VERIFIED"
    uuid proof_file_id FK
    uuid verified_by FK
    uuid recorded_by FK
  }
  DEPOSIT_APPLICATIONS {
    uuid id PK
    uuid deposit_id FK
    uuid payment_id FK "PAYMENTS method DEPOSIT_APPLIED"
    bigint amount
  }
  DEPOSIT_FORFEITURES {
    uuid id PK
    uuid deposit_id FK
    bigint amount "jadi Pendapatan Pembatalan Booking"
    text reason
    uuid decided_by FK "Owner"
  }
  BOOKING_RESCHEDULES {
    uuid id PK
    uuid booking_id FK
    timestamptz from_start
    timestamptz to_start
    text reason
    uuid changed_by FK
  }
  KARAOKE_SESSIONS {
    uuid id PK
    uuid session_id FK
    uuid booking_id FK
    timestamptz started_at
    int free_minutes "60 (CONFIRMED)"
    bigint min_order_snapshot "200000 (CONFIRMED)"
    bool min_order_met
    uuid override_approved_by FK
    text status "RUNNING | ENDED"
  }
  KARAOKE_EXTENSIONS {
    uuid id PK
    uuid karaoke_session_id FK
    int minutes
    bigint rate_per_hour_snapshot "TBD 3"
    bigint amount
    uuid recorded_by FK
  }
  ASSETS {
    uuid id PK
    text name "TV Lt2, Speaker JBL, Mic 1..4"
    text kind "FIXED | PORTABLE"
    text normal_location
    text status "AVAILABLE | IN_USE | DAMAGED | OUT_OF_SERVICE"
  }
  ASSET_ASSIGNMENTS {
    uuid id PK
    uuid asset_id FK
    uuid booking_id FK
    tstzrange during
  }
  DAMAGE_REPORTS {
    uuid id PK
    uuid asset_id FK
    uuid booking_id FK
    text description
    uuid media_file_id FK
    uuid reported_by FK
  }
  REPAIRS {
    uuid id PK
    uuid damage_report_id FK
    text action
    text spare_parts
    bigint cost
    text status "OUT_OF_SERVICE | IN_REPAIR | DONE"
  }
  BOOKING_INCIDENTS {
    uuid id PK
    uuid booking_id FK
    uuid asset_id FK
    text problem
    text solution
    text compensation
    uuid owner_approval_by FK
  }
```

**Pencegah bentrok di database** (dicek oleh PostgreSQL, bukan hanya oleh aplikasi):
```sql
-- butuh extension btree_gist
ALTER TABLE booking_locks ADD CONSTRAINT no_overlap
  EXCLUDE USING gist (resource_key WITH =, during WITH &&);
```
- Booking meja → satu baris `table:<id>`.
- `FULL_FLOOR_EVENT` → satu baris per meja di lantai 2. Booking meja lantai 2 yang bentrok otomatis ditolak (acceptance test §16).
- Baris lock hanya dibuat saat status menjadi **Confirmed** (D5: slot tidak dikunci sebelum Confirmed).
- Speaker portable memakai constraint yang sama di `ASSET_ASSIGNMENTS`.

### Yang benar-benar dibuat di Fase 5 (migrasi `0011_booking.sql` + `0012_booking_guards.sql`)

Rancangan di atas diwujudkan dengan penyesuaian berikut (usulan P51–P70 di [08](08-keputusan-yang-dibutuhkan.md)):

| Tabel | Isi | Catatan |
|---|---|---|
| `bookings` | Nomor `BK-YYMMDD-NN`, jenis `TABLE` / `FULL_FLOOR` (+ tanda karaoke), meja atau lantai, pemesan, kanal, jam mulai/selesai, buffer persiapan, estimasi tagihan, % DP, status, status persiapan, tagihan POS yang ditautkan, slot dilepas (terlambat), pembatalan | Status hanya DRAFT → CONFIRMED → COMPLETED, atau → CANCELLED (alasan wajib). Confirmed hanya bila ada DP terverifikasi (trigger). Satu tagihan POS hanya untuk satu booking. "Terlambat" tidak disimpan; dihitung saat ditampilkan |
| `booking_locks` | Kunci slot: `resource_key` (`table:<id>`, `floor:<id>`, `asset:<id>`) + rentang waktu `during` (jam mulai − buffer s.d. jam selesai) + aktif/dilepas | `EXCLUDE USING gist (resource_key WITH =, during WITH &&) WHERE (active)` → tumpang tindih ditolak PostgreSQL. Hanya dibuat untuk booking Confirmed; hanya bisa dilepas. Lantai penuh = kunci lantai + setiap meja aktifnya; booking meja juga dicek terhadap kunci lantainya |
| `booking_assets` | Aset portable yang ikut dipesan | Ikut dikunci sebagai `asset:<id>` |
| `booking_deposits` | DP: nomor `DP-YYMMDD-NN`, nominal, cara (TRANSFER_OWNER / QRIS / CASH), referensi, foto bukti, dicatat/diverifikasi/dibatalkan oleh siapa | Nominal & cara tidak bisa diubah; status hanya UNVERIFIED → VERIFIED / VOID (alasan wajib) |
| `booking_deposit_settlements` | Keputusan sisa DP oleh Owner: REFUND (tunai dari laci / transfer) atau FORFEIT, nominal, alasan | Append-only |
| `payments` (kolom baru `booking_id`) | Cara bayar baru `DEPOSIT` ("DP booking") yang menunjuk ke booking | `DEPOSIT` wajib punya `booking_id` dan langsung terverifikasi. Trigger: DP terpakai + dikembalikan + hangus ≤ DP terverifikasi |
| `booking_events` | Riwayat booking (dibuat, DP dicatat/diverifikasi, pindah jadwal, persiapan, datang, terlambat, dilepas, DP dipakai/dikembalikan, batal, dll.) | Append-only; menggantikan `BOOKING_RESCHEDULES` |
| `booking_incidents` | Kejadian: masalah, solusi, kompensasi, aset terkait, perlu persetujuan Owner, disetujui oleh | Isi tetap; hanya persetujuan yang ditambahkan |
| `karaoke_sessions` | Karaoke pada satu tagihan: mulai/selesai, gratis (menit), minimum order & nilai pesanan saat mulai, izin di bawah minimum + alasan | Satu karaoke RUNNING per outlet (indeks unik parsial). Aturan saat mulai tidak bisa diubah |
| `karaoke_extensions` | Ekstensi ke-n: menit, tarif per jam, nominal, mulai/selesai, dibatalkan (alasan) | Hanya ditambah/dibatalkan selama tagihan terbuka; isi tidak bisa diubah. Total ekstensi aktif disimpan di `table_sessions.charge_total` (kolom baru) dan masuk total tagihan **tanpa pajak dan diskon** |
| `assets` | Aset: nama, kategori (TV/Speaker/Mikrofon/Lainnya), FIXED/PORTABLE, lokasi normal, aktif | Status **tidak disimpan**; dihitung dari kerusakan terbuka + pemakaian berjalan |
| `asset_usages` | Pemakaian aset portable (mulai, selesai, siapa, booking) | Satu pemakaian terbuka per aset (indeks unik parsial); hanya bisa diakhiri sekali. Pengganti `ASSET_ASSIGNMENTS` untuk pemakaian langsung |
| `damage_reports` | Laporan kerusakan: aset, booking, cerita, foto, pelapor, status | Isi laporan tetap; status mengikuti catatan perbaikan |
| `asset_repairs` | Catatan tindak lanjut Owner: status (OUT_OF_SERVICE / IN_REPAIR / DONE / NO_ACTION), tindakan, suku cadang, biaya | Append-only. Biaya hanya dikirim ke Owner |
| `cash_movements` (jenis baru) | `BOOKING_DP` (+), `BOOKING_DP_VOID` (−), `BOOKING_REFUND` (−) | Ikut rumus kas laci §9.1 |
| `files.purpose` | Tambahan `BOOKING_PROOF` dan `DAMAGE_PHOTO` | — |
| `accounts` | Tambahan **4104 Pendapatan karaoke (ekstensi)** | DP memakai akun 2101 Uang muka pelanggan, DP hangus 4201 |

Pengaturan booking & karaoke disimpan di `app_settings` (kunci per outlet), bawaan dari `BOOKING_DEFAULTS` di `packages/shared/src/booking.ts`. Semua tabel booking, DP, karaoke, aset, dan kerusakan **tidak bisa DELETE/TRUNCATE**. Tagihan lunas → trigger menandai booking Selesai dan melepas kuncinya; tagihan dibatalkan → tautan booking dilepas.

Jurnal (dibukukan oleh `postJournals`): DP tunai saat dicatat, DP transfer/QRIS saat diverifikasi → Debit kas/bank/QRIS, Kredit 2101. DP dipakai → Debit 2101 (sebagai pembayaran). DP dikembalikan → Debit 2101, Kredit kas laci/bank. DP hangus → Debit 2101, Kredit 4201. Ekstensi karaoke diakui sebagai pendapatan 4104 saat tagihan lunas.

## 5. Inventaris dan pembelian

```mermaid
erDiagram
  STOCK_ITEMS ||--o{ STOCK_ITEM_UNITS : "konversi"
  STOCK_ITEMS ||--o{ STOCK_MOVEMENTS : "buku stok"
  MENU_ITEMS ||--o{ RECIPES : ""
  RECIPES ||--o{ RECIPE_VERSIONS : ""
  RECIPE_VERSIONS ||--o{ RECIPE_LINES : ""
  STOCK_ITEMS ||--o{ RECIPE_LINES : ""
  STOCK_ITEMS ||--o{ WASTE_REPORTS : ""
  STOCK_ITEMS ||--o{ SHOPPING_LIST_ITEMS : ""
  PURCHASE_REQUESTS ||--o{ PURCHASE_REQUEST_LINES : ""
  PURCHASE_REQUESTS ||--o{ GOODS_RECEIPTS : ""
  GOODS_RECEIPTS ||--o{ GOODS_RECEIPT_LINES : ""
  STOCK_OPNAMES ||--o{ STOCK_OPNAME_LINES : ""

  STOCK_ITEMS {
    uuid id PK
    text name
    text category
    text base_unit "g | ml | pcs | botol | ..."
    text status "NEEDS_OWNER_SETUP | ACTIVE | INACTIVE"
    numeric min_stock "satuan dasar"
    bool temporarily_unavailable
    bigint avg_unit_cost "privat; metode TBD 7"
    uuid approved_by FK
  }
  STOCK_ITEM_UNITS {
    uuid id PK
    uuid stock_item_id FK
    text unit_name "bungkus, kg, pack 20"
    numeric factor_to_base "1 bungkus = 200 g"
    bool variable_weight "berat aktual diisi saat terima"
  }
  STOCK_MOVEMENTS {
    uuid id PK
    uuid stock_item_id FK
    numeric qty_delta "+ masuk / - keluar, satuan dasar"
    text kind "RECEIPT | SALE | WASTE | INTERNAL_USE | ADJUSTMENT | OPNAME | REVERSAL"
    text ref_type
    uuid ref_id
    bigint unit_cost "privat"
    text reason
  }
  RECIPES {
    uuid id PK
    uuid menu_item_id FK
  }
  RECIPE_VERSIONS {
    uuid id PK
    uuid recipe_id FK
    int version_no
    text status "DRAFT | APPROVED | RETIRED"
    uuid approved_by FK "Owner"
  }
  RECIPE_LINES {
    uuid id PK
    uuid recipe_version_id FK
    uuid stock_item_id FK
    numeric qty_base
  }
  WASTE_REPORTS {
    uuid id PK
    uuid stock_item_id FK
    numeric qty_base
    text category "KEDALUWARSA | RUSAK | TUMPAH | GAGAL_PRODUKSI | MAKAN_KARYAWAN | SAMPEL_PROMO | PEMAKAIAN_INTERNAL | LAINNYA"
    text classification "LOSS | INTERNAL_USE"
    text note
    uuid photo_file_id FK
    text status "PENDING_APPROVAL | APPROVED | REJECTED"
    uuid decided_by FK
  }
  SHOPPING_LIST_ITEMS {
    uuid id PK
    uuid stock_item_id FK
    numeric qty_suggested
    text source "AUTO_MIN_STOCK | MANUAL"
    text status "OPEN | REQUESTED | DONE"
  }
  PURCHASE_REQUESTS {
    uuid id PK
    uuid requested_by FK
    text status "PENDING | APPROVED | REJECTED | PURCHASED | RECEIVED"
    uuid decided_by FK
  }
  PURCHASE_REQUEST_LINES {
    uuid id PK
    uuid purchase_request_id FK
    uuid stock_item_id FK
    numeric qty
    text unit_name
  }
  GOODS_RECEIPTS {
    uuid id PK
    uuid purchase_request_id FK "nullable"
    text supplier_name "opsional"
    uuid receipt_photo_file_id FK
    uuid received_by FK
    timestamptz received_at
    text paid_from "CASH_DRAWER | OWNER | BANK | REIMBURSEMENT"
  }
  GOODS_RECEIPT_LINES {
    uuid id PK
    uuid goods_receipt_id FK
    uuid stock_item_id FK
    numeric qty
    text unit_name
    numeric qty_base
    bigint amount_entered "Opsi A: diisi karyawan, write-only"
    bigint amount_final "Opsi B: diisi/divalidasi Owner"
    uuid amount_validated_by FK
  }
  STOCK_OPNAMES {
    uuid id PK
    text status "DRAFT | SUBMITTED | APPROVED"
    uuid approved_by FK "TBD 9"
  }
  STOCK_OPNAME_LINES {
    uuid id PK
    uuid stock_opname_id FK
    uuid stock_item_id FK
    numeric system_qty
    numeric counted_qty
    text reason
  }
```

Catatan:
- Mutasi stok idempoten: `UNIQUE (ref_type, ref_id, stock_item_id, kind)` → approve waste dua kali tetap menghasilkan **satu** mutasi (acceptance test §16).
- Pengurangan stok penjualan memakai `recipe_version_id` yang tersimpan di `ORDER_ITEMS`, bukan resep terbaru.
- Opsi A dan B pembelian (TBD 8) sama-sama didukung oleh `amount_entered` dan `amount_final`.
- Kolom biaya (`unit_cost`, `avg_unit_cost`, `amount_*`) tidak pernah dikirim ke pengguna tanpa izin `inventory.cost.view`.

### Yang benar-benar dibuat di Fase 3 (migrasi `0007_inventory.sql` + `0008_inventory_guards.sql`)

Rancangan di atas diwujudkan dengan penyesuaian berikut (keputusan Owner G13–G16):

| Tabel | Isi | Catatan |
|---|---|---|
| `stock_items` | Barang stok: nama, kategori, satuan dasar, batas minimum, status (`NEEDS_OWNER_SETUP` / `ACTIVE` / `INACTIVE`), tanda "tidak tersedia" | Menyimpan jumlah sekarang (`qty_on_hand`), nilai persediaan (`stock_value`), dan modal rata-rata (`avg_cost`) — selalu sama dengan jumlah semua mutasi |
| `stock_item_units` | Satuan beli/pakai + isi dalam satuan dasar; "berat tidak tetap" | Tidak pernah dihapus, hanya dinonaktifkan (riwayat lama tetap terbaca) |
| `stock_movements` | Buku stok: perubahan jumlah & nilai, jumlah/nilai sesudahnya, koreksi HPP (`variance`), modal per satuan, sumber (`ref_type`, `ref_id`), alasan, pelaku | `UNIQUE (ref_type, ref_id, stock_item_id, kind)` → tidak pernah dobel. Jenis: RECEIPT, SALE, WASTE, INTERNAL_USE, ADJUSTMENT, OPNAME, COST_ADJUSTMENT |
| `recipe_versions`, `recipe_lines` | Resep per menu berversi (DRAFT → APPROVED → RETIRED) | Satu APPROVED dan satu DRAFT per menu (indeks unik parsial). HPP saat disetujui disimpan (`cost_at_approval`). Tabel `RECIPES` terpisah tidak diperlukan |
| `order_items.recipe_version_id` | Versi resep yang dipakai saat pesanan dikirim | Tidak bisa diubah setelah terisi |
| `files` | Foto nota & foto waste (bytea di PostgreSQL) | Disimpan di database agar ikut backup harian; jenis berkas dicek dari isi (bukan nama), maks 2 MB, SHA-256 dicatat |
| `goods_receipts`, `goods_receipt_lines` | Barang datang: pemasok, foto, pengajuan terkait, status nominal (`PENDING` / `FINAL`), sumber uang | Opsi B: `amount_final` diisi Owner/izin; `booked_value` = nilai yang sudah dibukukan ke persediaan |
| `goods_receipt_amount_log` | Riwayat pengisian & koreksi nominal | Append-only; koreksi wajib alasan |
| `waste_reports` | Laporan waste/pemakaian internal + keputusan | Final setelah diputuskan |
| `shopping_list_items` | Daftar belanja (otomatis dari batas minimum / manual) | Satu entri terbuka per barang (indeks unik parsial) |
| `purchase_requests`, `purchase_request_lines` | Pengajuan pembelian `PB-YYMMDD-NN` | Status PENDING → APPROVED/REJECTED → RECEIVED/CANCELLED |
| `doc_counters` | Penomoran dokumen harian | |
| `stock_opnames`, `stock_opname_lines` | Stock opname + hitungan | Satu opname aktif per outlet; jumlah sistem disimpan saat barang dihitung |

Pengaman di database (trigger): semua tabel inventaris **tidak bisa DELETE/TRUNCATE**; buku stok tidak bisa di-UPDATE dan jumlah/nilai sesudahnya wajib sama dengan barang stoknya; resep yang disetujui hanya bisa berubah menjadi RETIRED (draf boleh dibuang); baris barang datang hanya kolom nominal yang boleh berubah; laporan waste, pengajuan, opname, dan daftar belanja yang sudah final tidak bisa diubah; foto tidak bisa diubah.

Rumus modal rata-rata (G13) ada di `packages/shared/src/inventory.ts` dan diuji di `packages/shared/test/inventory.test.ts`. Angka desimal dihitung tepat (jumlah 3 desimal, nilai 2 desimal, modal 6 desimal), tanpa galat pecahan.

## 6. Kas dan keuangan

```mermaid
erDiagram
  CASH_DAYS ||--o{ CASH_MOVEMENTS : "buku kas laci"
  CASH_DAYS ||--o| CASH_CLOSINGS : ""
  PETTY_CASH ||--o{ CASH_MOVEMENTS : ""
  REIMBURSEMENTS ||--o{ REIMBURSEMENT_CHANGES : "perubahan nominal"
  ACCOUNTS ||--o{ JOURNAL_LINES : ""
  JOURNAL_ENTRIES ||--o{ JOURNAL_LINES : ""

  CASH_DAYS {
    uuid id PK
    date business_date UK
    bigint opening_balance
    uuid opened_by FK
    text status "OPEN | CLOSED"
  }
  CASH_MOVEMENTS {
    uuid id PK
    uuid cash_day_id FK
    text kind "SALE_CASH | DP_CASH | PETTY_OUT | PETTY_RETURN | EXPENSE | PURCHASE | REFUND | OWNER_WITHDRAWAL | DEPOSIT | PAYROLL | REIMBURSEMENT | ADJUSTMENT"
    bigint amount "+ masuk / - keluar"
    text ref_type
    uuid ref_id
    uuid recorded_by FK
    uuid taken_by_employee_id FK
  }
  CASH_CLOSINGS {
    uuid id PK
    uuid cash_day_id FK
    bigint expected_amount
    bigint counted_amount
    bigint difference
    text difference_reason "wajib jika selisih"
    uuid closed_by FK
    uuid reviewed_by FK "Owner"
  }
  PETTY_CASH {
    uuid id PK
    uuid taken_by_employee_id FK
    uuid recorded_by FK
    bigint amount_taken
    bigint amount_spent
    bigint amount_returned
    text category
    text reason
    uuid receipt_file_id FK
    text status "OPEN | SETTLED"
  }
  REIMBURSEMENTS {
    uuid id PK
    uuid employee_id FK
    text purpose
    bigint amount_requested
    bigint amount_approved
    text status "PENDING | APPROVED_UNPAID | PAID | REJECTED"
    bigint amount_paid
    text paid_method
    date paid_at
    uuid goods_receipt_id FK "jika pembelian inventaris"
  }
  REIMBURSEMENT_CHANGES {
    uuid id PK
    uuid reimbursement_id FK
    bigint from_amount
    bigint to_amount
    text reason
    uuid changed_by FK
  }
  ACCOUNTS {
    text code PK
    text name
    text type "ASSET | LIABILITY | EQUITY | REVENUE | EXPENSE"
  }
  JOURNAL_ENTRIES {
    uuid id PK
    date entry_date
    text source_type "payment, deposit, goods_receipt, waste, payroll, ..."
    uuid source_id
    text memo
  }
  JOURNAL_LINES {
    uuid id PK
    uuid journal_entry_id FK
    text account_code FK
    bigint debit
    bigint credit
  }
```

**Jurnal otomatis di belakang layar (PROPOSED).** Owner tidak perlu mengerti debit/kredit. Setiap kejadian bisnis otomatis membuat satu jurnal seimbang, sehingga klasifikasi §9.4 bisa diuji dengan pasti:

| Kejadian | Debit | Kredit |
|---|---|---|
| Penjualan tunai | Kas Laci | Penjualan Makanan / Minuman, Utang PBJT (jika berlaku) |
| DP booking diterima tunai | Kas Laci | **Uang Muka Pelanggan (liabilitas)** |
| DP diterapkan ke tagihan | Uang Muka Pelanggan | Penjualan |
| DP hangus | Uang Muka Pelanggan | **Pendapatan Pembatalan Booking** |
| Barang inventaris diterima | **Persediaan** | Kas / Utang Owner / Utang Reimbursement |
| Stok terpakai penjualan | HPP | Persediaan |
| Waste disetujui | Beban Waste **atau** Konsumsi Internal | Persediaan |
| Kasbon dicairkan | **Piutang Karyawan** | Kas |
| Payroll dibayar | Beban Gaji | Kas/Bank, Piutang Karyawan (potongan kasbon) |
| Penarikan Owner | **Prive Owner (ekuitas)** | Kas Laci |
| Selisih kas closing | Selisih Kas (menunggu review Owner) | Kas Laci |

Daftar akun final dan metode HPP (TBD 7) diputuskan di Fase 4, sebaiknya bersama akuntan.

### Yang benar-benar dibuat di Fase 4 (migrasi `0009_finance.sql` + `0010_finance_guards.sql`)

Rancangan di atas diwujudkan dengan penyesuaian berikut (usulan P34–P50 di [08](08-keputusan-yang-dibutuhkan.md)):

| Tabel | Isi | Catatan |
|---|---|---|
| `cash_periods` | Periode kas laci dari closing ke closing (pengganti `CASH_DAYS` + `CASH_CLOSINGS`): saldo awal, penyesuaian saldo awal pertama, closing (uang seharusnya, hitungan, selisih, alasan), penjualan tunai saat closing (`cash_sales_snapshot`) | Satu periode OPEN per outlet (indeks unik parsial). Selisih ≠ 0 wajib alasan (check). Penjualan tunai **tidak** disalin ke tabel ini; dihitung langsung dari `payments` tunai yang terverifikasi di rentang waktu periode |
| `cash_movements` | Uang laci selain penjualan: PETTY_OUT, PETTY_RETURN, REIMBURSEMENT_PAY, OWNER_WITHDRAWAL, CASH_ADD, CASH_OUT (+ masuk / − keluar) | Tanda nominal dicek per jenis; asal/tujuan (`SAFE`, `BANK`, `OWNER`) wajib untuk tambah/pindah uang. `UNIQUE (ref_type, ref_id, kind)` dan `client_id` → kiriman ulang tidak dobel |
| `petty_cash` | Uang belanja: siapa mengambil, siapa mencatat, untuk apa (OPERASIONAL + kategori / INVENTARIS), diambil, terpakai, sisa, foto nota | OPEN → SETTLED sekali; isian pengambilan tidak bisa diubah |
| `cash_closing_reviews` | Review selisih closing: nominal yang diakui, catatan, siapa | Append-only; bisa lebih dari satu bila ada pembayaran yang masuk terlambat |
| `reimbursements` | Penggantian uang: pengaju, untuk apa, kategori atau `goods_receipt_id`, nominal diajukan/disetujui, keputusan, pembayaran (cara, tanggal, bukti) | PENDING → APPROVED_UNPAID / REJECTED / CANCELLED; APPROVED_UNPAID → PAID. Isian pengajuan tidak bisa diubah |
| `reimbursement_changes` | Perubahan nominal saat disetujui (dari, ke, alasan, siapa) | Append-only |
| `accounts` | Bagan akun (27 akun, diisi migrasi `0010`) | Daftar di `packages/shared/src/finance.ts` (`ACCOUNTS`) |
| `journal_entries`, `journal_lines` | Jurnal otomatis: tanggal (zona waktu outlet), waktu kejadian, sumber, jenis, keterangan; baris debit/kredit 2 desimal + kategori biaya | `UNIQUE (source_type, source_id, kind)` → dibukukan sekali saja. Entri tanpa baris boleh (penanda "sudah diproses, tanpa nilai") |
| `files.purpose` | Tambahan `FINANCE_PROOF` (foto nota kas kecil, bukti penggantian, bukti bayar) | Foto hanya untuk pengunggah, Owner, pemegang wewenang/izin terkait |

Pengaman di database (trigger): semua tabel kas, kas kecil, penggantian, dan jurnal **tidak bisa DELETE/TRUNCATE**; `cash_movements`, `cash_closing_reviews`, `reimbursement_changes`, `journal_entries`, `journal_lines` tidak bisa di-UPDATE; periode kas hanya bisa OPEN → CLOSED, saldo awal tidak bisa diubah, dan closing yang sudah tersimpan tidak bisa diubah; kas kecil dan penggantian hanya bisa pindah status yang sah; jurnal yang debit ≠ kredit (atau hanya satu baris) **ditolak saat transaksi disimpan** (constraint trigger yang ditunda ke akhir transaksi).

Aturan jurnal ada di `packages/shared/src/finance.ts` dan diuji di `packages/shared/test/finance.test.ts`. Pembukuan dijalankan oleh `postJournals` (`apps/api/src/lib/finance.ts`) di dalam satu transaksi dengan kunci per outlet. Urutannya: pembayaran → penjualan → mutasi stok → nominal nota → uang laci → kas kecil → penggantian → saldo awal/closing/pembayaran terlambat/review.

## 7. Karyawan, absensi, payroll, kasbon

```mermaid
erDiagram
  EMPLOYEES ||--o{ WORK_SCHEDULES : ""
  EMPLOYEES ||--o{ ATTENDANCES : ""
  EMPLOYEES ||--o{ ABSENCES : ""
  EMPLOYEES ||--o{ OVERTIME_ENTRIES : ""
  EMPLOYEES ||--o{ BONUSES : ""
  EMPLOYEES ||--o{ CASH_ADVANCES : "kasbon"
  PAYROLL_RUNS ||--o{ PAYSLIPS : ""
  EMPLOYEES ||--o{ PAYSLIPS : ""
  PAYSLIPS ||--o{ PAYSLIP_LINES : ""
  PAYSLIPS ||--o{ CASH_ADVANCE_REPAYMENTS : ""
  CASH_ADVANCES ||--o{ CASH_ADVANCE_REPAYMENTS : ""

  EMPLOYEES {
    uuid id PK
    text full_name
    text position
    text status "ACTIVE | INACTIVE"
    date start_date
    bigint base_salary "PRIVAT"
  }
  WORK_SCHEDULES {
    uuid id PK
    uuid employee_id FK
    date effective_from
    int weekday
    time shift_start
    time shift_end
    bool is_day_off
  }
  ATTENDANCES {
    uuid id PK
    uuid employee_id FK
    date work_date
    timestamptz check_in_at
    timestamptz check_out_at
    jsonb check_in_location "GPS (G26)"
    int late_minutes
    text status "HADIR | TERLAMBAT | BELUM_ABSEN_PULANG"
    uuid verified_by FK
  }
  ABSENCES {
    uuid id PK
    uuid employee_id FK
    date absence_date
    text kind "IZIN | SAKIT | CUTI | ALPA"
    bool is_paid
    text note
    uuid decided_by FK
  }
  LATE_PENALTY_RULES {
    uuid id PK
    int from_minutes "diisi Owner (G22)"
    int to_minutes
    bigint amount
    date effective_from
  }
  OVERTIME_ENTRIES {
    uuid id PK
    uuid employee_id FK
    date work_date
    int minutes
    jsonb rule_snapshot "diisi Owner (G23)"
    bigint amount
    uuid recorded_by FK "Owner"
  }
  BONUSES {
    uuid id PK
    uuid employee_id FK
    text period "2026-12"
    bigint amount
    text reason
  }
  CASH_ADVANCES {
    uuid id PK
    uuid employee_id FK
    bigint amount
    date disbursed_at
    text method
    uuid disbursed_by FK
  }
  CASH_ADVANCE_REPAYMENTS {
    uuid id PK
    uuid cash_advance_id FK
    uuid payslip_id FK
    bigint amount
  }
  PAYROLL_RUNS {
    uuid id PK
    text period UK
    text status "DRAFT | APPROVED"
    uuid approved_by FK
    date payday "diisi Owner (G24)"
  }
  PAYSLIPS {
    uuid id PK
    uuid payroll_run_id FK
    uuid employee_id FK
    bigint net_pay
    text status "DRAFT | APPROVED_UNPAID | PAID"
    bigint paid_amount "harus = net_pay (tanpa parsial)"
    text paid_method "CASH | TRANSFER"
    date paid_at
    uuid proof_file_id FK
  }
  PAYSLIP_LINES {
    uuid id PK
    uuid payslip_id FK
    text kind "BASE | OVERTIME | BONUS | LATE_DEDUCTION | ABSENCE_DEDUCTION | KASBON_DEDUCTION | OTHER_DEDUCTION"
    bigint amount
    text description
  }
```

Constraint: `CHECK (status <> 'PAID' OR paid_amount = net_pay)` menjamin gaji dibayar penuh (F3).

### Yang benar-benar dibuat di Fase 6 (migrasi `0013_hr.sql` + `0014_hr_guards.sql`)

Rancangan di atas diwujudkan dengan penyesuaian berikut (usulan P71–P87 di [08](08-keputusan-yang-dibutuhkan.md)). Gaji pokok **tidak** disimpan di `employees`, tetapi di tabel riwayat sendiri supaya tidak ikut terbaca oleh query karyawan biasa. Tidak ada tabel aturan telat terpisah: aturan Owner disimpan di `app_settings` (kunci `hr`) dan di-snapshot ke slip saat disetujui.

| Tabel | Isi | Catatan |
|---|---|---|
| `employee_salaries` | Gaji pokok per karyawan: nominal, berlaku mulai, catatan, siapa | Append-only (tidak bisa diubah/dihapus). Slip memakai versi yang berlaku di akhir bulan |
| `schedule_versions` | Jadwal mingguan: berlaku mulai + 7 hari (`days` jsonb: kerja/libur, jam masuk, jam pulang) | Satu versi per tanggal mulai. Versi baru hanya mulai hari ini atau nanti (dicek API); perubahan tercatat di audit log |
| `schedule_overrides` | Jadwal khusus satu tanggal: kerja (jam) atau libur, catatan | `UNIQUE (employee_id, date)`. Dihapus = kembali ke jadwal mingguan (tercatat di audit log). Tanggal yang slipnya sudah disetujui ditolak |
| `attendances` | Absensi harian: jadwal saat absen (snapshot jam & waktu), jam masuk/pulang, cara (TABLET / GPS / OWNER), lokasi + akurasi + jarak, perangkat, siapa; menit telat; keterangan telat | `UNIQUE (employee_id, work_date)`. Trigger: jam masuk tidak bisa diubah, jam pulang hanya diisi sekali, keterangan telat sekali. Absensi manual (OWNER) wajib catatan |
| `absences` | Izin / sakit / cuti / alpa per tanggal, dibayar atau dipotong, catatan, siapa | Satu yang aktif per karyawan per tanggal. Hanya bisa dibatalkan (alasan wajib) |
| `overtime_entries` | Lembur: tanggal, menit, nominal (saran dari tarif bila diisi, tetap diketik/dikonfirmasi Owner), catatan, dicatat Owner | Nominal > 0. Hanya bisa dibatalkan |
| `bonuses` | Bonus per bulan: nominal, alasan | Hanya bisa dibatalkan |
| `cash_advances` | Kasbon: nomor `KB-YYMMDD-NN`, nominal, dari kas laci / transfer, catatan, siapa | Hanya bisa dibatalkan. Kasbon dari laci juga tercatat di `cash_movements` (CASH_ADVANCE / CASH_ADVANCE_VOID) |
| `payroll_runs` | Payroll per bulan (`period` = `YYYY-MM`) | `UNIQUE (outlet_id, period)`. Append-only |
| `payslips` | Slip per karyawan: isian Owner (gaji pokok/telat/tidak hadir pengganti, potongan kasbon, tambahan/potongan lain, catatan, tidak dibayar bulan ini), angka beku saat disetujui (`summary`, pendapatan, potongan, kasbon, gaji bersih), pembayaran (cara, tanggal, bukti) | DRAFT → APPROVED → PAID, tidak bisa mundur. Angka beku tidak bisa diubah. `paid_amount = net_pay` (dibayar penuh). Sisa kasbon tidak boleh minus (trigger) |
| `payslip_lines` | Rincian slip: BASE, OVERTIME, BONUS, ADDITION, LATE_DEDUCTION, ABSENCE_DEDUCTION, OTHER_DEDUCTION, KASBON_DEDUCTION | Dibuat saat disetujui. Append-only |

Pengaman di database (trigger): semua tabel di atas kecuali jadwal **tidak bisa DELETE/TRUNCATE**; setelah slip seorang karyawan disetujui, izin, lembur, dan bonus bulan itu untuknya tidak bisa ditambah atau diubah (`hr_period_open_guard`). Sisa kasbon = kasbon aktif − potongan di slip yang disetujui/dibayar (tidak ada tabel cicilan terpisah).

## 8. Pendukung

| Tabel | Isi |
|---|---|
| `FILES` | Foto nota, bukti DP, foto kerusakan, slip PDF. Disimpan di disk VPS (ikut backup), diakses lewat URL bertanda tangan berumur pendek. |
| `APP_SETTINGS` | Pengaturan bertipe + riwayat perubahan: minimum order karaoke (200000), durasi gratis (60), buffer (30), DP (50%), tarif ekstensi (TBD), aturan PBJT (TBD), zona waktu (TBD). |

## 9. Privasi di tingkat data

- Kolom gaji, slip, kasbon, dan biaya stok hanya dibaca lewat query yang memeriksa izin di server.
- Endpoint Akun Saya selalu memfilter `employee_id = pengguna yang login`. Tidak ada parameter ID yang bisa diganti pengguna.
- Respons API untuk layar bersama (POS, dashboard staf) tidak pernah berisi kolom privat, walaupun disembunyikan di tampilan.
