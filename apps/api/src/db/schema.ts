/**
 * Skema database.
 * - Fase 0 (inti: outlet, akun, akses, sesi, perangkat, audit, pengaturan): docs/analisis/04-erd-database.md §1.
 * - Fase 1 (POS: meja, menu, tagihan, pesanan, pembayaran, Quick Switch PIN): §2 di dokumen yang sama.
 * - Fase 2 (Tablet POS offline: kunci perangkat, event sinkron): §3 di dokumen yang sama.
 * - Fase 3 (inventaris, resep, waste, belanja, opname, foto): §5 di dokumen yang sama.
 * - Fase 4 (kas laci, kas kecil, closing, reimbursement, jurnal otomatis): §6 di dokumen yang sama.
 * - Fase 5 (booking, DP, karaoke, aset, kerusakan): §4 di dokumen yang sama.
 * - Fase 6 (gaji pokok, jadwal, absensi, izin, lembur, bonus, kasbon, payroll): §7 di dokumen yang sama.
 *
 * Aturan:
 * - ID = UUIDv7 dibuat di aplikasi.
 * - Waktu = timestamptz (UTC).
 * - audit_logs hanya boleh INSERT (dijaga trigger di migrasi 0001).
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const outlets = pgTable('outlets', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  timezone: text('timezone').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

/** Satu baris saja (id = 1). Keberadaan baris = setup Owner pertama sudah terkunci. */
export const systemSetup = pgTable(
  'system_setup',
  {
    id: integer('id').primaryKey(),
    ownerUserId: uuid('owner_user_id'),
    outletId: uuid('outlet_id').references(() => outlets.id),
    completedAt: ts('completed_at'),
  },
  (t) => [check('system_setup_single_row', sql`${t.id} = 1`)],
);

export const employees = pgTable(
  'employees',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    fullName: text('full_name').notNull(),
    position: text('position'),
    phone: text('phone'),
    startDate: date('start_date', { mode: 'string' }),
    status: text('status', { enum: ['ACTIVE', 'INACTIVE'] }).notNull().default('ACTIVE'),
    createdAt: ts('created_at').notNull().defaultNow(),
    createdBy: uuid('created_by'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [check('employees_status_check', sql`${t.status} in ('ACTIVE','INACTIVE')`)],
);

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    username: text('username').notNull(),
    displayName: text('display_name').notNull(),
    passwordHash: text('password_hash').notNull(),
    isOwner: boolean('is_owner').notNull().default(false),
    employeeId: uuid('employee_id').references(() => employees.id),
    status: text('status', { enum: ['ACTIVE', 'DISABLED'] }).notNull().default('ACTIVE'),
    mustChangeCredential: boolean('must_change_credential').notNull().default(true),
    credentialChangedAt: ts('credential_changed_at'),
    lastLoginAt: ts('last_login_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    createdBy: uuid('created_by'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('users_username_uq').on(t.username),
    uniqueIndex('users_employee_uq').on(t.employeeId),
    check('users_status_check', sql`${t.status} in ('ACTIVE','DISABLED')`),
    check('users_username_lower', sql`${t.username} = lower(${t.username})`),
  ],
);

export const roles = pgTable('roles', {
  id: uuid('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description'),
  isSystem: boolean('is_system').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const permissions = pgTable('permissions', {
  code: text('code').primaryKey(),
  module: text('module').notNull(),
  label: text('label').notNull(),
  phase: integer('phase').notNull(),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid('role_id').notNull().references(() => roles.id, { onDelete: 'cascade' }),
    permissionCode: text('permission_code').notNull().references(() => permissions.code, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionCode] })],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id').notNull().references(() => roles.id, { onDelete: 'cascade' }),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] })],
);

export const approvalGrants = pgTable(
  'approval_grants',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id),
    scope: text('scope').notNull(),
    note: text('note'),
    grantedBy: uuid('granted_by').notNull().references(() => users.id),
    grantedAt: ts('granted_at').notNull().defaultNow(),
    revokedAt: ts('revoked_at'),
    revokedBy: uuid('revoked_by').references(() => users.id),
  },
  (t) => [uniqueIndex('approval_grants_active_uq').on(t.userId, t.scope).where(sql`${t.revokedAt} is null`)],
);

/** Perangkat terdaftar (Tablet POS bersama). Satu per outlet boleh menjadi Tablet POS offline (Fase 2). */
export const devices = pgTable(
  'devices',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    name: text('name').notNull(),
    isOfflinePos: boolean('is_offline_pos').notNull().default(false),
    deviceTokenHash: text('device_token_hash'),
    registeredBy: uuid('registered_by').references(() => users.id),
    /** Huruf nomor tagihan dari tablet ini (261213-A007). Tidak pernah dipakai ulang. */
    billPrefix: text('bill_prefix').notNull(),
    lastSyncAt: ts('last_sync_at'),
    /** Nomor urut event tertinggi dari tablet ini yang sudah disimpan server. */
    lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
    /** Laporan tablet saat sinkron terakhir: jumlah event yang belum terkirim. */
    pendingCount: integer('pending_count'),
    appVersion: text('app_version'),
    lastSyncError: text('last_sync_error'),
    createdAt: ts('created_at').notNull().defaultNow(),
    revokedAt: ts('revoked_at'),
  },
  (t) => [
    uniqueIndex('devices_one_offline_pos_uq')
      .on(t.outletId)
      .where(sql`${t.isOfflinePos} and ${t.revokedAt} is null`),
    uniqueIndex('devices_token_uq').on(t.deviceTokenHash),
    uniqueIndex('devices_bill_prefix_uq').on(t.outletId, t.billPrefix),
  ],
);

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id),
    deviceId: uuid('device_id').references(() => devices.id),
    tokenHash: text('token_hash').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    revokedBy: uuid('revoked_by').references(() => users.id),
    revokeReason: text('revoke_reason'),
  },
  (t) => [uniqueIndex('auth_sessions_token_uq').on(t.tokenHash), index('auth_sessions_user_idx').on(t.userId)],
);

export const loginAttempts = pgTable(
  'login_attempts',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    username: text('username').notNull(),
    ip: text('ip'),
    success: boolean('success').notNull(),
    at: ts('at').notNull().defaultNow(),
  },
  (t) => [index('login_attempts_username_at_idx').on(t.username, t.at), index('login_attempts_ip_at_idx').on(t.ip, t.at)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id'),
    actorUserId: uuid('actor_user_id'),
    employeeId: uuid('employee_id'),
    action: text('action').notNull(),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    beforeData: jsonb('before_data'),
    afterData: jsonb('after_data'),
    reason: text('reason'),
    serverTime: ts('server_time').notNull().defaultNow(),
    deviceTime: ts('device_time'),
    deviceId: uuid('device_id'),
    sessionId: uuid('session_id'),
    ip: text('ip'),
    source: text('source').notNull().default('ONLINE'),
    syncStatus: text('sync_status'),
    eventId: uuid('event_id'),
  },
  (t) => [
    index('audit_logs_time_idx').on(t.serverTime),
    index('audit_logs_entity_idx').on(t.entityType, t.entityId),
    index('audit_logs_actor_idx').on(t.actorUserId),
  ],
);

/** Pengaturan bertipe. Riwayat perubahan tercatat di audit_logs. */
export const appSettings = pgTable(
  'app_settings',
  {
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    updatedBy: uuid('updated_by'),
  },
  (t) => [primaryKey({ columns: [t.outletId, t.key] })],
);

// ===================================================================================
// Fase 1 — POS online
// Uang = bigint rupiah (mode number: aman sampai 9 kuadriliun). Persen = basis poin.
// Data transaksi tidak pernah dihapus; trigger di migrasi 0003 menolak DELETE dan
// perubahan pada transaksi yang sudah ditutup (Blueprint §1.4, keputusan Owner G11).
// ===================================================================================

const money = (name: string) => bigint(name, { mode: 'number' });

export const floors = pgTable(
  'floors',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: ts('created_at').notNull().defaultNow(),
    createdBy: uuid('created_by'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('floors_name_uq').on(t.outletId, sql`lower(${t.name})`)],
);

/** Meja. Status "terisi" dihitung dari sesi terbuka; "dipesan" dari booking (Fase 5). */
export const diningTables = pgTable(
  'dining_tables',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    floorId: uuid('floor_id').notNull().references(() => floors.id),
    code: text('code').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    /** Ditandai manual oleh staf (Blueprint §4.1: status cleaning tidak wajib otomatis). */
    needsCleaning: boolean('needs_cleaning').notNull().default(false),
    createdAt: ts('created_at').notNull().defaultNow(),
    createdBy: uuid('created_by'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('dining_tables_code_uq').on(t.outletId, sql`lower(${t.code})`), index('dining_tables_floor_idx').on(t.floorId)],
);

export const menuCategories = pgTable(
  'menu_categories',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    name: text('name').notNull(),
    station: text('station', { enum: ['FOOD', 'DRINK'] }).notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: ts('created_at').notNull().defaultNow(),
    createdBy: uuid('created_by'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('menu_categories_name_uq').on(t.outletId, sql`lower(${t.name})`),
    check('menu_categories_station_check', sql`${t.station} in ('FOOD','DRINK')`),
  ],
);

export const menuItems = pgTable(
  'menu_items',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    categoryId: uuid('category_id').notNull().references(() => menuCategories.id),
    name: text('name').notNull(),
    station: text('station', { enum: ['FOOD', 'DRINK'] }).notNull(),
    /** Harga jual saat ini, belum termasuk pajak (G3). Riwayat di menu_price_history. */
    price: money('price').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: ts('created_at').notNull().defaultNow(),
    createdBy: uuid('created_by'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('menu_items_name_uq').on(t.outletId, sql`lower(${t.name})`),
    index('menu_items_category_idx').on(t.categoryId),
    check('menu_items_station_check', sql`${t.station} in ('FOOD','DRINK')`),
    check('menu_items_price_check', sql`${t.price} >= 0`),
  ],
);

export const menuPriceHistory = pgTable(
  'menu_price_history',
  {
    id: uuid('id').primaryKey(),
    menuItemId: uuid('menu_item_id').notNull().references(() => menuItems.id),
    price: money('price').notNull(),
    effectiveFrom: ts('effective_from').notNull().defaultNow(),
    changedBy: uuid('changed_by'),
  },
  (t) => [index('menu_price_history_item_idx').on(t.menuItemId, t.effectiveFrom)],
);

/** Nomor tagihan harian per outlet (mis. 261213-001). */
export const billCounters = pgTable(
  'bill_counters',
  {
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    day: date('day', { mode: 'string' }).notNull(),
    lastNo: integer('last_no').notNull(),
  },
  (t) => [primaryKey({ columns: [t.outletId, t.day] })],
);

/** Satu sesi = satu tagihan berjalan (meja atau takeaway). Blueprint §4.1, keputusan G9. */
export const tableSessions = pgTable(
  'table_sessions',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    billNo: text('bill_no').notNull(),
    kind: text('kind', { enum: ['DINE_IN', 'TAKEAWAY'] }).notNull(),
    tableId: uuid('table_id').references(() => diningTables.id),
    customerName: text('customer_name'),
    guestCount: integer('guest_count'),
    status: text('status', { enum: ['OPEN', 'PAID', 'CANCELLED'] }).notNull().default('OPEN'),
    openedBy: uuid('opened_by').references(() => users.id),
    openedAt: ts('opened_at').notNull().defaultNow(),
    closedBy: uuid('closed_by').references(() => users.id),
    closedAt: ts('closed_at'),
    cancelReason: text('cancel_reason'),
    /** Salinan pengaturan pajak saat sesi dibuka, supaya perubahan pengaturan tidak mengubah tagihan berjalan. */
    taxEnabled: boolean('tax_enabled').notNull(),
    taxName: text('tax_name').notNull(),
    taxBasisPoints: integer('tax_basis_points').notNull(),
    taxBase: text('tax_base', { enum: ['AFTER_DISCOUNT', 'BEFORE_DISCOUNT'] }).notNull(),
    /** Ringkasan yang selalu dihitung ulang server setiap ada perubahan (bukan dari tablet). */
    subtotal: money('subtotal').notNull().default(0),
    discountTotal: money('discount_total').notNull().default(0),
    taxAmount: money('tax_amount').notNull().default(0),
    /** Biaya tambahan (ekstensi karaoke, Fase 5). Termasuk di total. */
    chargeTotal: money('charge_total').notNull().default(0),
    total: money('total').notNull().default(0),
    deviceId: uuid('device_id').references(() => devices.id),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('table_sessions_bill_no_uq').on(t.outletId, t.billNo),
    uniqueIndex('table_sessions_one_open_per_table_uq').on(t.tableId).where(sql`${t.status} = 'OPEN'`),
    index('table_sessions_status_idx').on(t.outletId, t.status),
    index('table_sessions_closed_idx').on(t.outletId, t.closedAt),
    check('table_sessions_kind_check', sql`${t.kind} in ('DINE_IN','TAKEAWAY')`),
    check('table_sessions_status_check', sql`${t.status} in ('OPEN','PAID','CANCELLED')`),
    check('table_sessions_table_check', sql`(${t.kind} = 'DINE_IN') = (${t.tableId} is not null)`),
    check('table_sessions_tax_base_check', sql`${t.taxBase} in ('AFTER_DISCOUNT','BEFORE_DISCOUNT')`),
    check('table_sessions_money_check', sql`${t.subtotal} >= 0 and ${t.discountTotal} >= 0 and ${t.taxAmount} >= 0 and ${t.total} >= 0`),
    check('table_sessions_charge_check', sql`${t.chargeTotal} >= 0`),
  ],
);

export const tableSessionMoves = pgTable(
  'table_session_moves',
  {
    id: uuid('id').primaryKey(),
    sessionId: uuid('session_id').notNull().references(() => tableSessions.id),
    fromTableId: uuid('from_table_id').references(() => diningTables.id),
    toTableId: uuid('to_table_id').references(() => diningTables.id),
    movedBy: uuid('moved_by').references(() => users.id),
    movedAt: ts('moved_at').notNull().defaultNow(),
  },
  (t) => [index('table_session_moves_session_idx').on(t.sessionId)],
);

/** "Pesanan 1", "Pesanan 2 (tambahan)", ... — masing-masing punya waktu sendiri. */
export const orderBatches = pgTable(
  'order_batches',
  {
    id: uuid('id').primaryKey(),
    sessionId: uuid('session_id').notNull().references(() => tableSessions.id),
    batchNo: integer('batch_no').notNull(),
    sentBy: uuid('sent_by').references(() => users.id),
    sentAt: ts('sent_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('order_batches_no_uq').on(t.sessionId, t.batchNo)],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    sessionId: uuid('session_id').notNull().references(() => tableSessions.id),
    batchId: uuid('batch_id').notNull().references(() => orderBatches.id),
    lineNo: integer('line_no').notNull(),
    menuItemId: uuid('menu_item_id').notNull().references(() => menuItems.id),
    /** Salinan nama & harga saat dipesan; perubahan menu tidak mengubah transaksi lama. */
    nameSnapshot: text('name_snapshot').notNull(),
    unitPriceSnapshot: money('unit_price_snapshot').notNull(),
    qty: integer('qty').notNull(),
    cancelledQty: integer('cancelled_qty').notNull().default(0),
    station: text('station', { enum: ['FOOD', 'DRINK'] }).notNull(),
    note: text('note'),
    /** Nilai terakhir checklist antrean; riwayat lengkap di order_item_checks. */
    isDone: boolean('is_done').notNull().default(false),
    doneAt: ts('done_at'),
    doneBy: uuid('done_by').references(() => users.id),
    /** Resep (BOM) yang dipakai memotong stok saat dikirim; null = menu tanpa resep disetujui (Fase 3). */
    recipeVersionId: uuid('recipe_version_id').references((): AnyPgColumn => recipeVersions.id),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('order_items_session_idx').on(t.sessionId),
    index('order_items_batch_idx').on(t.batchId, t.lineNo),
    check('order_items_qty_check', sql`${t.qty} > 0 and ${t.cancelledQty} >= 0 and ${t.cancelledQty} <= ${t.qty}`),
    check('order_items_price_check', sql`${t.unitPriceSnapshot} >= 0`),
    check('order_items_station_check', sql`${t.station} in ('FOOD','DRINK')`),
  ],
);

export const orderItemChecks = pgTable(
  'order_item_checks',
  {
    id: uuid('id').primaryKey(),
    orderItemId: uuid('order_item_id').notNull().references(() => orderItems.id),
    checked: boolean('checked').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    at: ts('at').notNull().defaultNow(),
  },
  (t) => [index('order_item_checks_item_idx').on(t.orderItemId)],
);

export const itemCancellations = pgTable(
  'item_cancellations',
  {
    id: uuid('id').primaryKey(),
    orderItemId: uuid('order_item_id').notNull().references(() => orderItems.id),
    sessionId: uuid('session_id').notNull().references(() => tableSessions.id),
    qty: integer('qty').notNull(),
    reasonCode: text('reason_code').notNull(),
    note: text('note'),
    /** Item sudah dicentang selesai saat dibatalkan → masuk laporan pengecualian Owner. */
    wasDone: boolean('was_done').notNull(),
    valueSnapshot: money('value_snapshot').notNull(),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    at: ts('at').notNull().defaultNow(),
  },
  (t) => [
    index('item_cancellations_session_idx').on(t.sessionId),
    index('item_cancellations_at_idx').on(t.at),
    check('item_cancellations_qty_check', sql`${t.qty} > 0`),
    check(
      'item_cancellations_reason_check',
      sql`${t.reasonCode} in ('SALAH_INPUT','BERUBAH_PIKIRAN','STOK_HABIS','TERLALU_LAMA','KESALAHAN_OPERASIONAL','LAINNYA')`,
    ),
    check('item_cancellations_note_check', sql`${t.reasonCode} <> 'LAINNYA' or coalesce(length(trim(${t.note})), 0) > 0`),
  ],
);

/** Diskon/promo (G8: kasir boleh; bentuk K9 belum final → persen & nominal, per item & per tagihan). */
export const billDiscounts = pgTable(
  'bill_discounts',
  {
    id: uuid('id').primaryKey(),
    sessionId: uuid('session_id').notNull().references(() => tableSessions.id),
    orderItemId: uuid('order_item_id').references(() => orderItems.id),
    kind: text('kind', { enum: ['PERCENT', 'AMOUNT'] }).notNull(),
    /** PERCENT: basis poin (1% = 100). AMOUNT: rupiah. */
    value: money('value').notNull(),
    reason: text('reason').notNull(),
    status: text('status', { enum: ['ACTIVE', 'REMOVED'] }).notNull().default('ACTIVE'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: ts('created_at').notNull().defaultNow(),
    removedBy: uuid('removed_by').references(() => users.id),
    removedAt: ts('removed_at'),
    removeReason: text('remove_reason'),
  },
  (t) => [
    index('bill_discounts_session_idx').on(t.sessionId),
    uniqueIndex('bill_discounts_one_bill_uq').on(t.sessionId).where(sql`${t.orderItemId} is null and ${t.status} = 'ACTIVE'`),
    uniqueIndex('bill_discounts_one_item_uq').on(t.orderItemId).where(sql`${t.orderItemId} is not null and ${t.status} = 'ACTIVE'`),
    check('bill_discounts_kind_check', sql`${t.kind} in ('PERCENT','AMOUNT')`),
    check('bill_discounts_value_check', sql`${t.value} > 0 and (${t.kind} <> 'PERCENT' or ${t.value} <= 10000)`),
    check('bill_discounts_status_check', sql`${t.status} in ('ACTIVE','REMOVED')`),
  ],
);

/** Pembayaran. Lunas hanya jika yang TERVERIFIKASI = total (Blueprint §4.4, C5). */
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    sessionId: uuid('session_id').notNull().references(() => tableSessions.id),
    /** DEPOSIT = DP booking dipakai sebagai pembayaran terdahulu (Fase 5). */
    method: text('method', { enum: ['CASH', 'QRIS', 'DEPOSIT'] }).notNull(),
    amount: money('amount').notNull(),
    bookingId: uuid('booking_id').references((): AnyPgColumn => bookings.id),
    cashReceived: money('cash_received'),
    changeGiven: money('change_given'),
    status: text('status', { enum: ['PENDING_VERIFICATION', 'VERIFIED', 'CANCELLED'] }).notNull(),
    reference: text('reference'),
    recordedBy: uuid('recorded_by').references(() => users.id),
    createdAt: ts('created_at').notNull().defaultNow(),
    verifiedBy: uuid('verified_by').references(() => users.id),
    verifiedAt: ts('verified_at'),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelledAt: ts('cancelled_at'),
    cancelReason: text('cancel_reason'),
  },
  (t) => [
    index('payments_session_idx').on(t.sessionId),
    index('payments_created_idx').on(t.outletId, t.createdAt),
    index('payments_booking_idx').on(t.bookingId).where(sql`${t.bookingId} is not null`),
    check('payments_method_check', sql`${t.method} in ('CASH','QRIS','DEPOSIT')`),
    check('payments_booking_check', sql`(${t.method} = 'DEPOSIT') = (${t.bookingId} is not null)`),
    check('payments_status_check', sql`${t.status} in ('PENDING_VERIFICATION','VERIFIED','CANCELLED')`),
    check('payments_amount_check', sql`${t.amount} > 0`),
    check(
      'payments_cash_check',
      sql`(${t.method} = 'CASH' and ${t.cashReceived} >= ${t.amount} and ${t.changeGiven} = ${t.cashReceived} - ${t.amount}) or (${t.method} in ('QRIS','DEPOSIT') and ${t.cashReceived} is null and ${t.changeGiven} is null)`,
    ),
    check('payments_verified_check', sql`${t.status} <> 'VERIFIED' or ${t.verifiedAt} is not null`),
  ],
);

export const receiptPrints = pgTable(
  'receipt_prints',
  {
    id: uuid('id').primaryKey(),
    sessionId: uuid('session_id').notNull().references(() => tableSessions.id),
    /** BILL = tagihan sementara (belum lunas), RECEIPT = struk lunas. */
    kind: text('kind', { enum: ['BILL', 'RECEIPT'] }).notNull(),
    isReprint: boolean('is_reprint').notNull(),
    printedBy: uuid('printed_by').references(() => users.id),
    printedAt: ts('printed_at').notNull().defaultNow(),
  },
  (t) => [index('receipt_prints_session_idx').on(t.sessionId), check('receipt_prints_kind_check', sql`${t.kind} in ('BILL','RECEIPT')`)],
);

/** PIN Quick Switch per orang per Tablet POS bersama (§2.3, doc 05). Disimpan sebagai hash Argon2id. */
export const deviceUserPins = pgTable(
  'device_user_pins',
  {
    deviceId: uuid('device_id').notNull().references(() => devices.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    pinHash: text('pin_hash').notNull(),
    failedAttempts: integer('failed_attempts').notNull().default(0),
    lockLevel: integer('lock_level').notNull().default(0),
    lockedUntil: ts('locked_until'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    lastUsedAt: ts('last_used_at'),
  },
  (t) => [primaryKey({ columns: [t.deviceId, t.userId] })],
);

// ---------------- Fase 2: Tablet POS offline & sinkronisasi ----------------

/**
 * Kunci rahasia per pengguna per Tablet POS. Tablet menyimpannya terkunci dengan PIN pengguna,
 * lalu menandatangani setiap event offline. Server memeriksa tanda tangan itu.
 */
export const deviceUserKeys = pgTable(
  'device_user_keys',
  {
    deviceId: uuid('device_id').notNull().references(() => devices.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    secret: text('secret').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastUsedAt: ts('last_used_at'),
  },
  (t) => [primaryKey({ columns: [t.deviceId, t.userId] })],
);

/**
 * Semua event dari Tablet POS yang pernah diterima server (doc 03 §4).
 * id = kunci idempoten. Tidak boleh dihapus; isi event tidak boleh diubah (trigger migrasi 0005).
 */
export const posSyncEvents = pgTable(
  'pos_sync_events',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    deviceId: uuid('device_id').notNull().references(() => devices.id),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    type: text('type').notNull(),
    streamKey: text('stream_key').notNull(),
    actorUserId: uuid('actor_user_id'),
    deviceTime: ts('device_time'),
    clockOffsetMs: bigint('clock_offset_ms', { mode: 'number' }),
    /** Waktu aksi yang dipakai di data transaksi: jam tablet + koreksi selisih jam server. */
    effectiveAt: ts('effective_at'),
    offline: boolean('offline').notNull().default(false),
    payload: jsonb('payload').notNull(),
    status: text('status', { enum: ['APPLIED', 'CONFLICT', 'HELD', 'REJECTED', 'DISCARDED'] }).notNull(),
    code: text('code'),
    message: text('message'),
    warnings: jsonb('warnings').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    attempts: integer('attempts').notNull().default(1),
    receivedAt: ts('received_at').notNull().defaultNow(),
    processedAt: ts('processed_at').notNull().defaultNow(),
    appliedAt: ts('applied_at'),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    resolvedAt: ts('resolved_at'),
    resolution: text('resolution', { enum: ['RETRIED', 'FORCED', 'DISCARDED'] }),
    resolutionNote: text('resolution_note'),
  },
  (t) => [
    index('pos_sync_events_device_seq_idx').on(t.deviceId, t.seq),
    index('pos_sync_events_stream_idx').on(t.deviceId, t.streamKey, t.seq),
    index('pos_sync_events_open_idx').on(t.outletId, t.status).where(sql`${t.status} in ('CONFLICT','HELD','REJECTED')`),
    check('pos_sync_events_status_check', sql`${t.status} in ('APPLIED','CONFLICT','HELD','REJECTED','DISCARDED')`),
    check('pos_sync_events_resolution_check', sql`${t.resolution} is null or ${t.resolution} in ('RETRIED','FORCED','DISCARDED')`),
  ],
);

// =============================================================================================
// Fase 3 — Inventaris & pembelian (Blueprint §7, §8; keputusan Owner G13–G16)
// Jumlah = numeric(14,3) satuan dasar; nilai persediaan = numeric(18,2); modal rata-rata = numeric(18,6).
// Kolom biaya tidak pernah dikirim ke pengguna tanpa izin `inventory.cost.view`.
// =============================================================================================

const qty = (name: string) => numeric(name, { precision: 14, scale: 3 });
const stockValue = (name: string) => numeric(name, { precision: 18, scale: 2 });
const unitCost = (name: string) => numeric(name, { precision: 18, scale: 6 });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** Foto nota & foto waste. Disimpan di database agar ikut backup harian (pg_dump). */
export const files = pgTable(
  'files',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    purpose: text('purpose', { enum: ['RECEIPT_PHOTO', 'WASTE_PHOTO', 'FINANCE_PROOF', 'BOOKING_PROOF', 'DAMAGE_PHOTO', 'PAYROLL_PROOF'] }).notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    data: bytea('data').notNull(),
    uploadedBy: uuid('uploaded_by').notNull().references(() => users.id),
    uploadedAt: ts('uploaded_at').notNull().defaultNow(),
  },
  (t) => [
    index('files_uploader_idx').on(t.uploadedBy, t.uploadedAt),
    check('files_purpose_check', sql`${t.purpose} in ('RECEIPT_PHOTO','WASTE_PHOTO','FINANCE_PROOF','BOOKING_PROOF','DAMAGE_PHOTO','PAYROLL_PROOF')`),
    check('files_size_check', sql`${t.size} > 0 and ${t.size} <= 2097152`),
  ],
);

export const stockItems = pgTable(
  'stock_items',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    name: text('name').notNull(),
    category: text('category').notNull(),
    baseUnit: text('base_unit').notNull(),
    status: text('status', { enum: ['NEEDS_OWNER_SETUP', 'ACTIVE', 'INACTIVE'] }).notNull().default('NEEDS_OWNER_SETUP'),
    minStock: qty('min_stock'),
    qtyOnHand: qty('qty_on_hand').notNull().default('0'),
    stockValue: stockValue('stock_value').notNull().default('0'),
    avgCost: unitCost('avg_cost').notNull().default('0'),
    temporarilyUnavailable: boolean('temporarily_unavailable').notNull().default(false),
    unavailableNote: text('unavailable_note'),
    unavailableBy: uuid('unavailable_by').references(() => users.id),
    unavailableAt: ts('unavailable_at'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: ts('created_at').notNull().defaultNow(),
    setupBy: uuid('setup_by').references(() => users.id),
    setupAt: ts('setup_at'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_items_name_uq').on(t.outletId, sql`lower(${t.name})`),
    index('stock_items_status_idx').on(t.outletId, t.status),
    check('stock_items_status_check', sql`${t.status} in ('NEEDS_OWNER_SETUP','ACTIVE','INACTIVE')`),
    check('stock_items_min_check', sql`${t.minStock} is null or ${t.minStock} >= 0`),
    check('stock_items_avg_check', sql`${t.avgCost} >= 0`),
  ],
);

/** Satuan tambahan per item (kg, pack 20 × 200 g, botol 1 L, …). Tidak dihapus; dinonaktifkan. */
export const stockItemUnits = pgTable(
  'stock_item_units',
  {
    id: uuid('id').primaryKey(),
    stockItemId: uuid('stock_item_id').notNull().references(() => stockItems.id),
    name: text('name').notNull(),
    factorToBase: qty('factor_to_base').notNull(),
    variableWeight: boolean('variable_weight').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_item_units_name_uq').on(t.stockItemId, sql`lower(${t.name})`).where(sql`${t.isActive}`),
    check('stock_item_units_factor_check', sql`${t.factorToBase} > 0`),
  ],
);

/**
 * Buku stok: satu baris per perubahan. Hanya boleh ditambah (dijaga trigger migrasi 0008).
 * UNIQUE (ref_type, ref_id, stock_item_id, kind) → aksi yang diulang tidak membuat mutasi ganda.
 */
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    stockItemId: uuid('stock_item_id').notNull().references(() => stockItems.id),
    kind: text('kind', { enum: ['RECEIPT', 'SALE', 'WASTE', 'INTERNAL_USE', 'ADJUSTMENT', 'OPNAME', 'COST_ADJUSTMENT'] }).notNull(),
    qtyDelta: qty('qty_delta').notNull(),
    qtyAfter: qty('qty_after').notNull(),
    valueDelta: stockValue('value_delta').notNull(),
    valueAfter: stockValue('value_after').notNull(),
    /** Koreksi HPP langsung (porsi nominal nota untuk barang yang sudah terpakai). */
    variance: stockValue('variance').notNull().default('0'),
    unitCost: unitCost('unit_cost').notNull(),
    avgAfter: unitCost('avg_after').notNull(),
    refType: text('ref_type').notNull(),
    refId: uuid('ref_id').notNull(),
    reason: text('reason'),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    at: ts('at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_movements_ref_uq').on(t.refType, t.refId, t.stockItemId, t.kind),
    index('stock_movements_item_idx').on(t.stockItemId, t.at),
    index('stock_movements_outlet_kind_idx').on(t.outletId, t.kind, t.at),
    check(
      'stock_movements_kind_check',
      sql`${t.kind} in ('RECEIPT','SALE','WASTE','INTERNAL_USE','ADJUSTMENT','OPNAME','COST_ADJUSTMENT')`,
    ),
  ],
);

/** Versi resep (BOM) per menu. Hanya satu DISETUJUI dan satu DRAFT per menu. */
export const recipeVersions = pgTable(
  'recipe_versions',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    menuItemId: uuid('menu_item_id').notNull().references(() => menuItems.id),
    versionNo: integer('version_no').notNull(),
    status: text('status', { enum: ['DRAFT', 'APPROVED', 'RETIRED'] }).notNull().default('DRAFT'),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: ts('created_at').notNull().defaultNow(),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: ts('approved_at'),
    /** HPP resep saat disetujui (snapshot). */
    costAtApproval: stockValue('cost_at_approval'),
    retiredAt: ts('retired_at'),
  },
  (t) => [
    uniqueIndex('recipe_versions_no_uq').on(t.menuItemId, t.versionNo),
    uniqueIndex('recipe_versions_approved_uq').on(t.menuItemId).where(sql`${t.status} = 'APPROVED'`),
    uniqueIndex('recipe_versions_draft_uq').on(t.menuItemId).where(sql`${t.status} = 'DRAFT'`),
    check('recipe_versions_status_check', sql`${t.status} in ('DRAFT','APPROVED','RETIRED')`),
  ],
);

export const recipeLines = pgTable(
  'recipe_lines',
  {
    id: uuid('id').primaryKey(),
    recipeVersionId: uuid('recipe_version_id').notNull().references(() => recipeVersions.id),
    lineNo: integer('line_no').notNull(),
    stockItemId: uuid('stock_item_id').notNull().references(() => stockItems.id),
    unitId: uuid('unit_id').references(() => stockItemUnits.id),
    unitName: text('unit_name').notNull(),
    qty: qty('qty').notNull(),
    qtyBase: qty('qty_base').notNull(),
  },
  (t) => [
    uniqueIndex('recipe_lines_item_uq').on(t.recipeVersionId, t.stockItemId),
    index('recipe_lines_stock_idx').on(t.stockItemId),
    check('recipe_lines_qty_check', sql`${t.qty} > 0 and ${t.qtyBase} > 0`),
  ],
);

export const wasteReports = pgTable(
  'waste_reports',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    /** Kunci anti-dobel dari perangkat. */
    clientId: uuid('client_id').notNull(),
    stockItemId: uuid('stock_item_id').notNull().references(() => stockItems.id),
    unitId: uuid('unit_id').references(() => stockItemUnits.id),
    unitName: text('unit_name').notNull(),
    qty: qty('qty').notNull(),
    qtyBase: qty('qty_base').notNull(),
    category: text('category').notNull(),
    classification: text('classification', { enum: ['LOSS', 'INTERNAL_USE'] }).notNull(),
    note: text('note'),
    photoFileId: uuid('photo_file_id').references(() => files.id),
    markUnavailable: boolean('mark_unavailable').notNull().default(false),
    status: text('status', { enum: ['PENDING_APPROVAL', 'APPROVED', 'REJECTED'] }).notNull().default('PENDING_APPROVAL'),
    reportedBy: uuid('reported_by').notNull().references(() => users.id),
    reportedAt: ts('reported_at').notNull().defaultNow(),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
  },
  (t) => [
    uniqueIndex('waste_reports_client_uq').on(t.outletId, t.clientId),
    index('waste_reports_status_idx').on(t.outletId, t.status, t.reportedAt),
    check(
      'waste_reports_category_check',
      sql`${t.category} in ('KEDALUWARSA','RUSAK','TUMPAH','GAGAL_PRODUKSI','MAKAN_KARYAWAN','SAMPEL_PROMO','PEMAKAIAN_INTERNAL','LAINNYA')`,
    ),
    check('waste_reports_class_check', sql`${t.classification} in ('LOSS','INTERNAL_USE')`),
    check('waste_reports_status_check', sql`${t.status} in ('PENDING_APPROVAL','APPROVED','REJECTED')`),
    check('waste_reports_qty_check', sql`${t.qty} > 0 and ${t.qtyBase} > 0`),
  ],
);

/** Nomor dokumen harian (mis. PB-261213-01 untuk pengajuan pembelian). */
export const docCounters = pgTable(
  'doc_counters',
  {
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    kind: text('kind').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    lastNo: integer('last_no').notNull(),
  },
  (t) => [primaryKey({ columns: [t.outletId, t.kind, t.day] })],
);

export const purchaseRequests = pgTable(
  'purchase_requests',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    requestNo: text('request_no').notNull(),
    status: text('status', { enum: ['PENDING', 'APPROVED', 'REJECTED', 'RECEIVED', 'CANCELLED'] }).notNull().default('PENDING'),
    note: text('note'),
    requestedBy: uuid('requested_by').notNull().references(() => users.id),
    requestedAt: ts('requested_at').notNull().defaultNow(),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    closedBy: uuid('closed_by').references(() => users.id),
    closedAt: ts('closed_at'),
  },
  (t) => [
    uniqueIndex('purchase_requests_no_uq').on(t.outletId, t.requestNo),
    index('purchase_requests_status_idx').on(t.outletId, t.status, t.requestedAt),
    check('purchase_requests_status_check', sql`${t.status} in ('PENDING','APPROVED','REJECTED','RECEIVED','CANCELLED')`),
  ],
);

export const shoppingListItems = pgTable(
  'shopping_list_items',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    stockItemId: uuid('stock_item_id').references(() => stockItems.id),
    name: text('name').notNull(),
    qty: qty('qty'),
    unit: text('unit'),
    note: text('note'),
    source: text('source', { enum: ['AUTO_MIN_STOCK', 'MANUAL'] }).notNull(),
    status: text('status', { enum: ['OPEN', 'REQUESTED', 'DONE', 'CANCELLED'] }).notNull().default('OPEN'),
    /** null = ditambahkan otomatis oleh sistem (stok di bawah minimum). */
    addedBy: uuid('added_by').references(() => users.id),
    addedAt: ts('added_at').notNull().defaultNow(),
    purchaseRequestId: uuid('purchase_request_id').references(() => purchaseRequests.id),
    closedBy: uuid('closed_by').references(() => users.id),
    closedAt: ts('closed_at'),
  },
  (t) => [
    uniqueIndex('shopping_list_items_open_uq')
      .on(t.stockItemId)
      .where(sql`${t.stockItemId} is not null and ${t.status} in ('OPEN','REQUESTED')`),
    index('shopping_list_items_status_idx').on(t.outletId, t.status),
    check('shopping_list_items_source_check', sql`${t.source} in ('AUTO_MIN_STOCK','MANUAL')`),
    check('shopping_list_items_status_check', sql`${t.status} in ('OPEN','REQUESTED','DONE','CANCELLED')`),
    check('shopping_list_items_qty_check', sql`${t.qty} is null or ${t.qty} > 0`),
  ],
);

export const purchaseRequestLines = pgTable(
  'purchase_request_lines',
  {
    id: uuid('id').primaryKey(),
    purchaseRequestId: uuid('purchase_request_id').notNull().references(() => purchaseRequests.id),
    lineNo: integer('line_no').notNull(),
    shoppingItemId: uuid('shopping_item_id').references(() => shoppingListItems.id),
    stockItemId: uuid('stock_item_id').references(() => stockItems.id),
    name: text('name').notNull(),
    qty: qty('qty'),
    unit: text('unit'),
  },
  (t) => [index('purchase_request_lines_req_idx').on(t.purchaseRequestId, t.lineNo)],
);

export const goodsReceipts = pgTable(
  'goods_receipts',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    clientId: uuid('client_id').notNull(),
    purchaseRequestId: uuid('purchase_request_id').references(() => purchaseRequests.id),
    supplierName: text('supplier_name'),
    note: text('note'),
    photoFileId: uuid('photo_file_id').references(() => files.id),
    receivedBy: uuid('received_by').notNull().references(() => users.id),
    receivedAt: ts('received_at').notNull().defaultNow(),
    /** Opsi B (G14): PENDING sampai Owner/akun berizin mengisi nominal final. */
    amountStatus: text('amount_status', { enum: ['PENDING', 'FINAL'] }).notNull().default('PENDING'),
    paidFrom: text('paid_from'),
    amountEnteredBy: uuid('amount_entered_by').references(() => users.id),
    amountEnteredAt: ts('amount_entered_at'),
  },
  (t) => [
    uniqueIndex('goods_receipts_client_uq').on(t.outletId, t.clientId),
    index('goods_receipts_received_idx').on(t.outletId, t.receivedAt),
    index('goods_receipts_pending_idx').on(t.outletId).where(sql`${t.amountStatus} = 'PENDING'`),
    check('goods_receipts_amount_status_check', sql`${t.amountStatus} in ('PENDING','FINAL')`),
  ],
);

export const goodsReceiptLines = pgTable(
  'goods_receipt_lines',
  {
    id: uuid('id').primaryKey(),
    goodsReceiptId: uuid('goods_receipt_id').notNull().references(() => goodsReceipts.id),
    lineNo: integer('line_no').notNull(),
    stockItemId: uuid('stock_item_id').notNull().references(() => stockItems.id),
    unitId: uuid('unit_id').references(() => stockItemUnits.id),
    unitName: text('unit_name').notNull(),
    factorToBase: qty('factor_to_base').notNull(),
    qty: qty('qty').notNull(),
    qtyBase: qty('qty_base').notNull(),
    /** Nominal final rupiah (Opsi B). null = belum diisi. */
    amountFinal: money('amount_final'),
    /** Nilai yang sudah dibukukan ke persediaan + koreksi HPP untuk baris ini (sementara lalu final). */
    bookedValue: stockValue('booked_value').notNull(),
  },
  (t) => [
    index('goods_receipt_lines_receipt_idx').on(t.goodsReceiptId, t.lineNo),
    index('goods_receipt_lines_stock_idx').on(t.stockItemId),
    check('goods_receipt_lines_qty_check', sql`${t.qty} > 0 and ${t.qtyBase} > 0`),
    check('goods_receipt_lines_amount_check', sql`${t.amountFinal} is null or ${t.amountFinal} >= 0`),
  ],
);

/** Riwayat pengisian/koreksi nominal nota (siapa, kapan, dari berapa ke berapa, alasan). */
export const goodsReceiptAmountLog = pgTable(
  'goods_receipt_amount_log',
  {
    id: uuid('id').primaryKey(),
    goodsReceiptId: uuid('goods_receipt_id').notNull().references(() => goodsReceipts.id),
    lineId: uuid('line_id').notNull().references(() => goodsReceiptLines.id),
    previousAmount: money('previous_amount'),
    amount: money('amount').notNull(),
    paidFrom: text('paid_from').notNull(),
    reason: text('reason'),
    enteredBy: uuid('entered_by').notNull().references(() => users.id),
    enteredAt: ts('entered_at').notNull().defaultNow(),
  },
  (t) => [index('goods_receipt_amount_log_receipt_idx').on(t.goodsReceiptId, t.enteredAt)],
);

export const stockOpnames = pgTable(
  'stock_opnames',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    status: text('status', { enum: ['COUNTING', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED'] }).notNull().default('COUNTING'),
    note: text('note'),
    startedBy: uuid('started_by').notNull().references(() => users.id),
    startedAt: ts('started_at').notNull().defaultNow(),
    submittedBy: uuid('submitted_by').references(() => users.id),
    submittedAt: ts('submitted_at'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
  },
  (t) => [
    uniqueIndex('stock_opnames_active_uq').on(t.outletId).where(sql`${t.status} in ('COUNTING','SUBMITTED')`),
    index('stock_opnames_started_idx').on(t.outletId, t.startedAt),
    check('stock_opnames_status_check', sql`${t.status} in ('COUNTING','SUBMITTED','APPROVED','REJECTED','CANCELLED')`),
  ],
);

export const stockOpnameLines = pgTable(
  'stock_opname_lines',
  {
    id: uuid('id').primaryKey(),
    opnameId: uuid('opname_id').notNull().references(() => stockOpnames.id),
    stockItemId: uuid('stock_item_id').notNull().references(() => stockItems.id),
    /** Jumlah di sistem saat item ini dihitung (selisih = hitung − ini). */
    systemQty: qty('system_qty'),
    countedQty: qty('counted_qty'),
    reason: text('reason'),
    countedBy: uuid('counted_by').references(() => users.id),
    countedAt: ts('counted_at'),
  },
  (t) => [
    uniqueIndex('stock_opname_lines_item_uq').on(t.opnameId, t.stockItemId),
    check('stock_opname_lines_counted_check', sql`${t.countedQty} is null or ${t.countedQty} >= 0`),
  ],
);

// =============================================================================================
// Fase 4 — Kas & keuangan (Blueprint §9). Semua nominal kas = rupiah bulat; jurnal = 2 desimal
// (karena nilai persediaan/HPP bisa berdesimal).
// =============================================================================================

/**
 * Periode kas laci: dari closing sebelumnya sampai closing berikutnya (closing hanya akhir hari, §9.1).
 * Saldo awal periode = hitungan fisik closing sebelumnya; periode pertama diisi Owner saat memulai buku kas.
 */
export const cashPeriods = pgTable(
  'cash_periods',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    seq: integer('seq').notNull(),
    openedAt: ts('opened_at').notNull(),
    openedBy: uuid('opened_by').references(() => users.id),
    openingBalance: money('opening_balance').notNull(),
    /** Hanya periode pertama: penyesuaian Kas laci di jurnal agar sama dengan hitungan fisik (lawan: modal Owner). */
    openingAdjustment: money('opening_adjustment'),
    openingNote: text('opening_note'),
    status: text('status', { enum: ['OPEN', 'CLOSED'] }).notNull().default('OPEN'),
    closedAt: ts('closed_at'),
    closedBy: uuid('closed_by').references(() => users.id),
    /** Salinan saat closing (angka yang dilihat kasir). */
    expectedAmount: money('expected_amount'),
    cashSalesSnapshot: money('cash_sales_snapshot'),
    countedAmount: money('counted_amount'),
    difference: money('difference'),
    differenceReason: text('difference_reason'),
  },
  (t) => [
    uniqueIndex('cash_periods_seq_uq').on(t.outletId, t.seq),
    uniqueIndex('cash_periods_one_open_uq').on(t.outletId).where(sql`${t.status} = 'OPEN'`),
    check('cash_periods_status_check', sql`${t.status} in ('OPEN','CLOSED')`),
    check('cash_periods_opening_check', sql`${t.openingBalance} >= 0`),
    check(
      'cash_periods_closed_check',
      sql`${t.status} = 'OPEN' or (${t.closedAt} is not null and ${t.expectedAmount} is not null and ${t.cashSalesSnapshot} is not null and ${t.countedAmount} >= 0 and ${t.difference} = ${t.countedAmount} - ${t.expectedAmount})`,
    ),
    check('cash_periods_reason_check', sql`coalesce(${t.difference}, 0) = 0 or length(trim(coalesce(${t.differenceReason}, ''))) >= 3`),
  ],
);

/** Buku kas laci selain penjualan tunai (penjualan tunai dibaca langsung dari tabel payments). Hanya bertambah. */
export const cashMovements = pgTable(
  'cash_movements',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    periodId: uuid('period_id').notNull().references(() => cashPeriods.id),
    kind: text('kind', {
      enum: [
        'PETTY_OUT',
        'PETTY_RETURN',
        'REIMBURSEMENT_PAY',
        'OWNER_WITHDRAWAL',
        'CASH_ADD',
        'CASH_OUT',
        'BOOKING_DP',
        'BOOKING_DP_VOID',
        'BOOKING_REFUND',
        'CASH_ADVANCE',
        'CASH_ADVANCE_VOID',
        'PAYROLL_PAY',
      ],
    }).notNull(),
    /** + masuk laci, − keluar laci. */
    amount: money('amount').notNull(),
    counterpart: text('counterpart'),
    refType: text('ref_type'),
    refId: uuid('ref_id'),
    clientId: uuid('client_id'),
    note: text('note'),
    recordedBy: uuid('recorded_by').notNull().references(() => users.id),
    at: ts('at').notNull().defaultNow(),
  },
  (t) => [
    index('cash_movements_period_idx').on(t.periodId, t.at),
    uniqueIndex('cash_movements_ref_uq').on(t.refType, t.refId, t.kind).where(sql`${t.refId} is not null`),
    uniqueIndex('cash_movements_client_uq').on(t.outletId, t.clientId).where(sql`${t.clientId} is not null`),
    check(
      'cash_movements_kind_check',
      sql`${t.kind} in ('PETTY_OUT','PETTY_RETURN','REIMBURSEMENT_PAY','OWNER_WITHDRAWAL','CASH_ADD','CASH_OUT','BOOKING_DP','BOOKING_DP_VOID','BOOKING_REFUND','CASH_ADVANCE','CASH_ADVANCE_VOID','PAYROLL_PAY')`,
    ),
    check(
      'cash_movements_sign_check',
      sql`(${t.kind} in ('PETTY_OUT','REIMBURSEMENT_PAY','OWNER_WITHDRAWAL','CASH_OUT','BOOKING_DP_VOID','BOOKING_REFUND','CASH_ADVANCE','PAYROLL_PAY') and ${t.amount} < 0) or (${t.kind} in ('CASH_ADD','BOOKING_DP','CASH_ADVANCE_VOID') and ${t.amount} > 0) or (${t.kind} = 'PETTY_RETURN' and ${t.amount} <> 0)`,
    ),
    check('cash_movements_counterpart_check', sql`${t.kind} not in ('CASH_ADD','CASH_OUT') or ${t.counterpart} in ('SAFE','BANK','OWNER')`),
  ],
);

/** Kas kecil / uang belanja (§9.2): siapa mengambil, berapa, untuk apa, berapa dibelanjakan dan kembali. */
export const pettyCash = pgTable(
  'petty_cash',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    clientId: uuid('client_id').notNull(),
    takenBy: uuid('taken_by').notNull().references(() => users.id),
    recordedBy: uuid('recorded_by').notNull().references(() => users.id),
    takenAt: ts('taken_at').notNull().defaultNow(),
    amountTaken: money('amount_taken').notNull(),
    purpose: text('purpose', { enum: ['OPERASIONAL', 'INVENTARIS'] }).notNull(),
    category: text('category'),
    reason: text('reason').notNull(),
    receiptFileId: uuid('receipt_file_id').references(() => files.id),
    status: text('status', { enum: ['OPEN', 'SETTLED'] }).notNull().default('OPEN'),
    amountSpent: money('amount_spent'),
    amountReturned: money('amount_returned'),
    settledBy: uuid('settled_by').references(() => users.id),
    settledAt: ts('settled_at'),
    settleNote: text('settle_note'),
  },
  (t) => [
    uniqueIndex('petty_cash_client_uq').on(t.outletId, t.clientId),
    index('petty_cash_status_idx').on(t.outletId, t.status, t.takenAt),
    check('petty_cash_purpose_check', sql`${t.purpose} in ('OPERASIONAL','INVENTARIS')`),
    check('petty_cash_status_check', sql`${t.status} in ('OPEN','SETTLED')`),
    check('petty_cash_taken_check', sql`${t.amountTaken} > 0`),
    check('petty_cash_category_check', sql`${t.purpose} <> 'OPERASIONAL' or ${t.category} is not null`),
    check(
      'petty_cash_settled_check',
      sql`${t.status} = 'OPEN' or (${t.amountSpent} >= 0 and ${t.amountReturned} = ${t.amountTaken} - ${t.amountSpent} and ${t.settledAt} is not null)`,
    ),
  ],
);

/** Review Owner atas selisih closing (§9.1). Bisa lebih dari satu bila ada transaksi masuk setelah review. */
export const cashClosingReviews = pgTable(
  'cash_closing_reviews',
  {
    id: uuid('id').primaryKey(),
    periodId: uuid('period_id').notNull().references(() => cashPeriods.id),
    /** Selisih yang diakui (hitungan fisik − kas ekspektasi terkini, dikurangi review sebelumnya). */
    amount: money('amount').notNull(),
    note: text('note').notNull(),
    reviewedBy: uuid('reviewed_by').notNull().references(() => users.id),
    reviewedAt: ts('reviewed_at').notNull().defaultNow(),
  },
  (t) => [index('cash_closing_reviews_period_idx').on(t.periodId)],
);

/** Reimbursement (§9.3). */
export const reimbursements = pgTable(
  'reimbursements',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    clientId: uuid('client_id').notNull(),
    requestedBy: uuid('requested_by').notNull().references(() => users.id),
    requestedAt: ts('requested_at').notNull().defaultNow(),
    purpose: text('purpose').notNull(),
    category: text('category'),
    /** Nominal awal pengajuan; tidak pernah berubah. */
    amountRequested: money('amount_requested').notNull(),
    amountApproved: money('amount_approved'),
    proofFileId: uuid('proof_file_id').references(() => files.id),
    /** Bila untuk nota barang datang: nilainya sudah masuk persediaan, jadi tidak dibebankan lagi. */
    goodsReceiptId: uuid('goods_receipt_id').references(() => goodsReceipts.id),
    status: text('status', { enum: ['PENDING', 'APPROVED_UNPAID', 'PAID', 'REJECTED', 'CANCELLED'] }).notNull().default('PENDING'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    paidMethod: text('paid_method'),
    paidOn: date('paid_on'),
    paidBy: uuid('paid_by').references(() => users.id),
    paidAt: ts('paid_at'),
    paidProofFileId: uuid('paid_proof_file_id').references(() => files.id),
    payNote: text('pay_note'),
  },
  (t) => [
    uniqueIndex('reimbursements_client_uq').on(t.outletId, t.clientId),
    index('reimbursements_status_idx').on(t.outletId, t.status, t.requestedAt),
    index('reimbursements_requester_idx').on(t.requestedBy, t.requestedAt),
    check('reimbursements_status_check', sql`${t.status} in ('PENDING','APPROVED_UNPAID','PAID','REJECTED','CANCELLED')`),
    check('reimbursements_amount_check', sql`${t.amountRequested} > 0 and coalesce(${t.amountApproved}, 1) > 0`),
    check('reimbursements_approved_check', sql`${t.status} not in ('APPROVED_UNPAID','PAID') or (${t.amountApproved} is not null and ${t.decidedAt} is not null)`),
    check('reimbursements_paid_check', sql`${t.status} <> 'PAID' or (${t.paidMethod} in ('CASH_DRAWER','BANK','OWNER') and ${t.paidOn} is not null and ${t.paidAt} is not null)`),
  ],
);

/** Perubahan nominal reimbursement oleh penyetuju: nominal awal tetap tersimpan, alasan wajib (§9.3). */
export const reimbursementChanges = pgTable(
  'reimbursement_changes',
  {
    id: uuid('id').primaryKey(),
    reimbursementId: uuid('reimbursement_id').notNull().references(() => reimbursements.id),
    fromAmount: money('from_amount').notNull(),
    toAmount: money('to_amount').notNull(),
    reason: text('reason').notNull(),
    changedBy: uuid('changed_by').notNull().references(() => users.id),
    changedAt: ts('changed_at').notNull().defaultNow(),
  },
  (t) => [index('reimbursement_changes_idx').on(t.reimbursementId)],
);

/** Daftar akun (diisi migrasi dari ACCOUNTS di paket shared). */
export const accounts = pgTable(
  'accounts',
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
    type: text('type', { enum: ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'] }).notNull(),
  },
  (t) => [check('accounts_type_check', sql`${t.type} in ('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE')`)],
);

/** Jurnal otomatis: satu kejadian bisnis = satu jurnal seimbang. Hanya bertambah; kunci unik mencegah dobel. */
export const journalEntries = pgTable(
  'journal_entries',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    /** Tanggal lokal cafe dari waktu kejadian. */
    entryDate: date('entry_date').notNull(),
    occurredAt: ts('occurred_at').notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: uuid('source_id').notNull(),
    kind: text('kind').notNull(),
    memo: text('memo').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('journal_entries_source_uq').on(t.sourceType, t.sourceId, t.kind),
    index('journal_entries_date_idx').on(t.outletId, t.entryDate),
  ],
);

export const journalLines = pgTable(
  'journal_lines',
  {
    id: uuid('id').primaryKey(),
    entryId: uuid('entry_id').notNull().references(() => journalEntries.id),
    lineNo: integer('line_no').notNull(),
    accountCode: text('account_code').notNull().references(() => accounts.code),
    debit: stockValue('debit').notNull(),
    credit: stockValue('credit').notNull(),
    category: text('category'),
  },
  (t) => [
    uniqueIndex('journal_lines_no_uq').on(t.entryId, t.lineNo),
    index('journal_lines_account_idx').on(t.accountCode),
    check('journal_lines_side_check', sql`${t.debit} >= 0 and ${t.credit} >= 0 and (${t.debit} = 0) <> (${t.credit} = 0)`),
  ],
);

// ===================================================================================
// Fase 5 — Booking, DP, karaoke, aset (Blueprint §5, §6)
// Slot dikunci di booking_locks (hanya saat Confirmed). Bentrok ditolak oleh PostgreSQL
// lewat constraint EXCLUDE (btree_gist) di migrasi 0012, bukan hanya oleh aplikasi.
// ===================================================================================

const tstzrange = customType<{ data: string; driverData: string }>({ dataType: () => 'tstzrange' });

export const bookings = pgTable(
  'bookings',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    /** Nomor booking, mis. BK-261214-01. */
    code: text('code').notNull(),
    clientId: uuid('client_id').notNull(),
    /** TABLE = satu meja; FULL_FLOOR = seluruh meja satu lantai (acara/karaoke). */
    kind: text('kind', { enum: ['TABLE', 'FULL_FLOOR'] }).notNull(),
    karaoke: boolean('karaoke').notNull().default(false),
    status: text('status', { enum: ['DRAFT', 'CONFIRMED', 'COMPLETED', 'CANCELLED'] }).notNull().default('DRAFT'),
    prepStatus: text('prep_status', { enum: ['BELUM', 'SEDANG', 'SIAP'] }).notNull().default('BELUM'),
    floorId: uuid('floor_id').notNull().references(() => floors.id),
    tableId: uuid('table_id').references(() => diningTables.id),
    startAt: ts('start_at').notNull(),
    endAt: ts('end_at').notNull(),
    /** Buffer persiapan saat booking dibuat/dipindah (CONFIRMED 30 menit). */
    prepBufferMinutes: integer('prep_buffer_minutes').notNull(),
    customerName: text('customer_name').notNull(),
    customerPhone: text('customer_phone'),
    channel: text('channel').notNull(),
    guestEstimate: integer('guest_estimate'),
    estimatedBill: money('estimated_bill'),
    /** Persen DP standar saat booking dibuat (CONFIRMED 50%). */
    depositPercent: integer('deposit_percent').notNull(),
    note: text('note'),
    /** Tagihan POS yang ditautkan saat pelanggan datang. */
    sessionId: uuid('session_id').references(() => tableSessions.id),
    arrivedAt: ts('arrived_at'),
    releasedAt: ts('released_at'),
    releaseReason: text('release_reason'),
    completedAt: ts('completed_at'),
    cancelledAt: ts('cancelled_at'),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('bookings_code_uq').on(t.outletId, t.code),
    uniqueIndex('bookings_client_uq').on(t.outletId, t.clientId),
    uniqueIndex('bookings_session_uq').on(t.sessionId).where(sql`${t.sessionId} is not null`),
    index('bookings_start_idx').on(t.outletId, t.startAt),
    index('bookings_status_idx').on(t.outletId, t.status),
    check('bookings_kind_check', sql`${t.kind} in ('TABLE','FULL_FLOOR')`),
    check('bookings_status_check', sql`${t.status} in ('DRAFT','CONFIRMED','COMPLETED','CANCELLED')`),
    check('bookings_prep_check', sql`${t.prepStatus} in ('BELUM','SEDANG','SIAP')`),
    check('bookings_channel_check', sql`${t.channel} in ('WA_OWNER','INSTAGRAM','WALK_IN','TELEPON','LAINNYA')`),
    check('bookings_table_check', sql`(${t.kind} = 'TABLE') = (${t.tableId} is not null)`),
    check('bookings_karaoke_check', sql`not ${t.karaoke} or ${t.kind} = 'FULL_FLOOR'`),
    check('bookings_time_check', sql`${t.endAt} > ${t.startAt}`),
    check('bookings_numbers_check', sql`${t.prepBufferMinutes} >= 0 and ${t.depositPercent} between 0 and 100 and coalesce(${t.estimatedBill}, 0) >= 0 and coalesce(${t.guestEstimate}, 1) > 0`),
    check('bookings_cancel_check', sql`${t.status} <> 'CANCELLED' or (${t.cancelledAt} is not null and length(trim(coalesce(${t.cancelReason}, ''))) > 0)`),
  ],
);

/** Aset portable yang ikut dipesan (speaker JBL, mikrofon). Dikunci bersama slot saat Confirmed. */
export const bookingAssets = pgTable(
  'booking_assets',
  {
    bookingId: uuid('booking_id').notNull().references(() => bookings.id),
    assetId: uuid('asset_id').notNull().references((): AnyPgColumn => assets.id),
  },
  (t) => [primaryKey({ columns: [t.bookingId, t.assetId] })],
);

/** Kunci slot: satu baris per meja (dan per lantai/aset). Tidak dihapus; dilepas dengan active = false. */
export const bookingLocks = pgTable(
  'booking_locks',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    bookingId: uuid('booking_id').notNull().references(() => bookings.id),
    /** table:<id>, floor:<id>, atau asset:<id>. */
    resourceKey: text('resource_key').notNull(),
    /** (jam mulai − buffer persiapan) s.d. jam selesai. */
    during: tstzrange('during').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: ts('created_at').notNull().defaultNow(),
    releasedAt: ts('released_at'),
  },
  (t) => [index('booking_locks_booking_idx').on(t.bookingId), check('booking_locks_release_check', sql`${t.active} or ${t.releasedAt} is not null`)],
);

export const bookingDeposits = pgTable(
  'booking_deposits',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    bookingId: uuid('booking_id').notNull().references(() => bookings.id),
    /** Nomor transaksi DP dari aplikasi, mis. DP-261214-01. */
    no: text('no').notNull(),
    clientId: uuid('client_id').notNull(),
    method: text('method', { enum: ['TRANSFER_OWNER', 'QRIS', 'CASH'] }).notNull(),
    amount: money('amount').notNull(),
    status: text('status', { enum: ['UNVERIFIED', 'VERIFIED', 'VOID'] }).notNull().default('UNVERIFIED'),
    /** Nomor referensi bank/QRIS (opsional). */
    reference: text('reference'),
    proofFileId: uuid('proof_file_id').references(() => files.id),
    note: text('note'),
    recordedBy: uuid('recorded_by').notNull().references(() => users.id),
    recordedAt: ts('recorded_at').notNull().defaultNow(),
    verifiedBy: uuid('verified_by').references(() => users.id),
    verifiedAt: ts('verified_at'),
    verifyNote: text('verify_note'),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidedAt: ts('voided_at'),
    voidReason: text('void_reason'),
  },
  (t) => [
    uniqueIndex('booking_deposits_no_uq').on(t.outletId, t.no),
    uniqueIndex('booking_deposits_client_uq').on(t.outletId, t.clientId),
    index('booking_deposits_booking_idx').on(t.bookingId),
    check('booking_deposits_method_check', sql`${t.method} in ('TRANSFER_OWNER','QRIS','CASH')`),
    check('booking_deposits_status_check', sql`${t.status} in ('UNVERIFIED','VERIFIED','VOID')`),
    check('booking_deposits_amount_check', sql`${t.amount} > 0`),
    check('booking_deposits_verified_check', sql`${t.status} <> 'VERIFIED' or (${t.verifiedAt} is not null and ${t.verifiedBy} is not null)`),
    check('booking_deposits_void_check', sql`${t.status} <> 'VOID' or (${t.voidedAt} is not null and length(trim(coalesce(${t.voidReason}, ''))) > 0)`),
  ],
);

/** Keputusan Owner atas DP: dikembalikan (refund) atau hangus (pendapatan pembatalan booking). Hanya bertambah. */
export const bookingDepositSettlements = pgTable(
  'booking_deposit_settlements',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    bookingId: uuid('booking_id').notNull().references(() => bookings.id),
    kind: text('kind', { enum: ['REFUND', 'FORFEIT'] }).notNull(),
    amount: money('amount').notNull(),
    method: text('method', { enum: ['CASH_DRAWER', 'TRANSFER'] }),
    reason: text('reason').notNull(),
    decidedBy: uuid('decided_by').notNull().references(() => users.id),
    decidedAt: ts('decided_at').notNull().defaultNow(),
  },
  (t) => [
    index('booking_settlements_booking_idx').on(t.bookingId),
    check('booking_settlements_kind_check', sql`${t.kind} in ('REFUND','FORFEIT')`),
    check('booking_settlements_amount_check', sql`${t.amount} > 0`),
    check('booking_settlements_method_check', sql`(${t.kind} = 'REFUND' and ${t.method} in ('CASH_DRAWER','TRANSFER')) or (${t.kind} = 'FORFEIT' and ${t.method} is null)`),
  ],
);

/** Riwayat booking (dibuat, DP, Confirmed, pindah tanggal, persiapan, datang, selesai, batal). Hanya bertambah. */
export const bookingEvents = pgTable(
  'booking_events',
  {
    id: uuid('id').primaryKey(),
    bookingId: uuid('booking_id').notNull().references(() => bookings.id),
    kind: text('kind').notNull(),
    note: text('note'),
    data: jsonb('data'),
    by: uuid('by').references(() => users.id),
    at: ts('at').notNull().defaultNow(),
  },
  (t) => [index('booking_events_booking_idx').on(t.bookingId, t.at)],
);

/** Alat rusak saat booking: masalah, solusi, kompensasi, persetujuan Owner bila perlu. Tidak ada yang otomatis (§6). */
export const bookingIncidents = pgTable(
  'booking_incidents',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    clientId: uuid('client_id').notNull(),
    bookingId: uuid('booking_id').notNull().references(() => bookings.id),
    assetId: uuid('asset_id').references((): AnyPgColumn => assets.id),
    problem: text('problem').notNull(),
    solution: text('solution').notNull(),
    compensation: text('compensation'),
    needsOwnerApproval: boolean('needs_owner_approval').notNull().default(false),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: ts('approved_at'),
    approvalNote: text('approval_note'),
    recordedBy: uuid('recorded_by').notNull().references(() => users.id),
    recordedAt: ts('recorded_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('booking_incidents_client_uq').on(t.outletId, t.clientId), index('booking_incidents_booking_idx').on(t.bookingId)],
);

export const karaokeSessions = pgTable(
  'karaoke_sessions',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    tableSessionId: uuid('table_session_id').notNull().references(() => tableSessions.id),
    bookingId: uuid('booking_id').references(() => bookings.id),
    status: text('status', { enum: ['RUNNING', 'ENDED'] }).notNull().default('RUNNING'),
    startedAt: ts('started_at').notNull(),
    startedBy: uuid('started_by').notNull().references(() => users.id),
    /** Salinan aturan saat aktivasi (CONFIRMED: gratis 60 menit, minimum Rp200.000). */
    freeMinutes: integer('free_minutes').notNull(),
    minOrder: money('min_order').notNull(),
    orderValueAtStart: money('order_value_at_start').notNull(),
    minOrderMet: boolean('min_order_met').notNull(),
    overrideBy: uuid('override_by').references(() => users.id),
    overrideNote: text('override_note'),
    endedAt: ts('ended_at'),
    endedBy: uuid('ended_by').references(() => users.id),
  },
  (t) => [
    uniqueIndex('karaoke_one_running_uq').on(t.outletId).where(sql`${t.status} = 'RUNNING'`),
    index('karaoke_sessions_table_session_idx').on(t.tableSessionId),
    check('karaoke_status_check', sql`${t.status} in ('RUNNING','ENDED')`),
    check('karaoke_override_check', sql`${t.minOrderMet} or (${t.overrideBy} is not null and length(trim(coalesce(${t.overrideNote}, ''))) > 0)`),
    check('karaoke_ended_check', sql`${t.status} <> 'ENDED' or ${t.endedAt} is not null`),
    check('karaoke_numbers_check', sql`${t.freeMinutes} >= 0 and ${t.minOrder} >= 0 and ${t.orderValueAtStart} >= 0`),
  ],
);

/** Ekstensi karaoke: durasi + tarif dicatat SEBELUM dimulai; biayanya masuk tagihan POS sebagai biaya tambahan. */
export const karaokeExtensions = pgTable(
  'karaoke_extensions',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    karaokeSessionId: uuid('karaoke_session_id').notNull().references(() => karaokeSessions.id),
    tableSessionId: uuid('table_session_id').notNull().references(() => tableSessions.id),
    clientId: uuid('client_id').notNull(),
    seq: integer('seq').notNull(),
    minutes: integer('minutes').notNull(),
    ratePerHour: money('rate_per_hour').notNull(),
    amount: money('amount').notNull(),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    status: text('status', { enum: ['ACTIVE', 'VOID'] }).notNull().default('ACTIVE'),
    recordedBy: uuid('recorded_by').notNull().references(() => users.id),
    recordedAt: ts('recorded_at').notNull().defaultNow(),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidedAt: ts('voided_at'),
    voidReason: text('void_reason'),
  },
  (t) => [
    uniqueIndex('karaoke_extensions_client_uq').on(t.outletId, t.clientId),
    uniqueIndex('karaoke_extensions_seq_uq').on(t.karaokeSessionId, t.seq),
    index('karaoke_extensions_table_session_idx').on(t.tableSessionId),
    check('karaoke_extensions_status_check', sql`${t.status} in ('ACTIVE','VOID')`),
    check('karaoke_extensions_numbers_check', sql`${t.minutes} > 0 and ${t.ratePerHour} > 0 and ${t.amount} > 0 and ${t.endsAt} > ${t.startsAt}`),
    check('karaoke_extensions_void_check', sql`${t.status} <> 'VOID' or (${t.voidedAt} is not null and length(trim(coalesce(${t.voidReason}, ''))) > 0)`),
  ],
);

export const assets = pgTable(
  'assets',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    name: text('name').notNull(),
    category: text('category', { enum: ['TV', 'SPEAKER', 'MIC', 'LAINNYA'] }).notNull(),
    kind: text('kind', { enum: ['FIXED', 'PORTABLE'] }).notNull(),
    normalLocation: text('normal_location').notNull(),
    note: text('note'),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('assets_name_uq').on(t.outletId, sql`lower(${t.name})`),
    check('assets_category_check', sql`${t.category} in ('TV','SPEAKER','MIC','LAINNYA')`),
    check('assets_kind_check', sql`${t.kind} in ('FIXED','PORTABLE')`),
  ],
);

/** Pemakaian aset (dipakai → dikembalikan). Satu aset hanya bisa dipakai di satu tempat pada satu waktu. */
export const assetUsages = pgTable(
  'asset_usages',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    assetId: uuid('asset_id').notNull().references(() => assets.id),
    bookingId: uuid('booking_id').references(() => bookings.id),
    note: text('note'),
    startedBy: uuid('started_by').notNull().references(() => users.id),
    startedAt: ts('started_at').notNull().defaultNow(),
    endedBy: uuid('ended_by').references(() => users.id),
    endedAt: ts('ended_at'),
  },
  (t) => [
    uniqueIndex('asset_usages_one_open_uq').on(t.assetId).where(sql`${t.endedAt} is null`),
    index('asset_usages_asset_idx').on(t.assetId, t.startedAt),
  ],
);

export const damageReports = pgTable(
  'damage_reports',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    clientId: uuid('client_id').notNull(),
    assetId: uuid('asset_id').notNull().references(() => assets.id),
    bookingId: uuid('booking_id').references(() => bookings.id),
    description: text('description').notNull(),
    photoFileId: uuid('photo_file_id').references(() => files.id),
    status: text('status', { enum: ['REPORTED', 'OUT_OF_SERVICE', 'IN_REPAIR', 'DONE', 'NO_ACTION'] }).notNull().default('REPORTED'),
    reportedBy: uuid('reported_by').notNull().references(() => users.id),
    reportedAt: ts('reported_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('damage_reports_client_uq').on(t.outletId, t.clientId),
    index('damage_reports_asset_idx').on(t.assetId, t.reportedAt),
    check('damage_reports_status_check', sql`${t.status} in ('REPORTED','OUT_OF_SERVICE','IN_REPAIR','DONE','NO_ACTION')`),
  ],
);

/** Catatan perbaikan oleh Owner: tindakan, spare part, biaya, status. Hanya bertambah (riwayat). */
export const assetRepairs = pgTable(
  'asset_repairs',
  {
    id: uuid('id').primaryKey(),
    damageReportId: uuid('damage_report_id').notNull().references(() => damageReports.id),
    status: text('status', { enum: ['OUT_OF_SERVICE', 'IN_REPAIR', 'DONE', 'NO_ACTION'] }).notNull(),
    action: text('action').notNull(),
    spareParts: text('spare_parts'),
    cost: money('cost'),
    recordedBy: uuid('recorded_by').notNull().references(() => users.id),
    recordedAt: ts('recorded_at').notNull().defaultNow(),
  },
  (t) => [
    index('asset_repairs_report_idx').on(t.damageReportId, t.recordedAt),
    check('asset_repairs_status_check', sql`${t.status} in ('OUT_OF_SERVICE','IN_REPAIR','DONE','NO_ACTION')`),
    check('asset_repairs_cost_check', sql`coalesce(${t.cost}, 0) >= 0`),
  ],
);

// =============================================================================================
// Fase 6: karyawan, absensi, payroll, kasbon (Blueprint §10). Data gaji privat (§2.5).
// =============================================================================================

/** Riwayat gaji pokok per karyawan (§10.1). Hanya bertambah; gaji untuk satu bulan = yang berlaku di akhir bulan. */
export const employeeSalaries = pgTable(
  'employee_salaries',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    amount: money('amount').notNull(),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
    note: text('note'),
    setBy: uuid('set_by').notNull().references(() => users.id),
    setAt: ts('set_at').notNull().defaultNow(),
  },
  (t) => [index('employee_salaries_emp_idx').on(t.employeeId, t.effectiveFrom), check('employee_salaries_amount_check', sql`${t.amount} >= 0`)],
);

/** Jadwal mingguan yang berlaku mulai tanggal tertentu (§10.1, G24). days = 7 hari, Senin dulu. */
export const scheduleVersions = pgTable(
  'schedule_versions',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
    days: jsonb('days').notNull(),
    updatedBy: uuid('updated_by').notNull().references(() => users.id),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('schedule_versions_emp_from_uq').on(t.employeeId, t.effectiveFrom)],
);

/** Jadwal khusus satu tanggal (libur, tukar shift, jam berbeda). Menang atas jadwal mingguan. */
export const scheduleOverrides = pgTable(
  'schedule_overrides',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    date: date('date', { mode: 'string' }).notNull(),
    work: boolean('work').notNull(),
    startTime: text('start_time'),
    endTime: text('end_time'),
    note: text('note'),
    updatedBy: uuid('updated_by').notNull().references(() => users.id),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('schedule_overrides_emp_date_uq').on(t.employeeId, t.date),
    check('schedule_overrides_time_check', sql`not ${t.work} or (${t.startTime} is not null and ${t.endTime} is not null)`),
  ],
);

/** Absensi: satu baris per karyawan per tanggal kerja (§10.2). */
export const attendances = pgTable(
  'attendances',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    workDate: date('work_date', { mode: 'string' }).notNull(),
    /** Jadwal saat absen masuk (salinan, supaya perubahan jadwal kemudian tidak mengubah telat). */
    plannedStart: text('planned_start'),
    plannedEnd: text('planned_end'),
    plannedStartAt: ts('planned_start_at'),
    plannedEndAt: ts('planned_end_at'),
    checkInAt: ts('check_in_at').notNull(),
    checkInMethod: text('check_in_method', { enum: ['TABLET', 'GPS', 'OWNER'] }).notNull(),
    checkInLat: doublePrecision('check_in_lat'),
    checkInLng: doublePrecision('check_in_lng'),
    checkInAccuracy: doublePrecision('check_in_accuracy'),
    checkInDistance: integer('check_in_distance'),
    checkInDeviceId: uuid('check_in_device_id').references(() => devices.id),
    checkInBy: uuid('check_in_by').notNull().references(() => users.id),
    checkOutAt: ts('check_out_at'),
    checkOutMethod: text('check_out_method', { enum: ['TABLET', 'GPS', 'OWNER'] }),
    checkOutLat: doublePrecision('check_out_lat'),
    checkOutLng: doublePrecision('check_out_lng'),
    checkOutAccuracy: doublePrecision('check_out_accuracy'),
    checkOutDistance: integer('check_out_distance'),
    checkOutDeviceId: uuid('check_out_device_id').references(() => devices.id),
    checkOutBy: uuid('check_out_by').references(() => users.id),
    /** Catatan saat diisi Owner/penanggung jawab (absen manual, jam pulang terlupa). */
    note: text('note'),
    checkOutNote: text('check_out_note'),
    lateMinutes: integer('late_minutes').notNull().default(0),
    lateExcusedBy: uuid('late_excused_by').references(() => users.id),
    lateExcusedAt: ts('late_excused_at'),
    lateExcuseNote: text('late_excuse_note'),
    clientId: uuid('client_id'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('attendances_emp_date_uq').on(t.employeeId, t.workDate),
    uniqueIndex('attendances_client_uq').on(t.outletId, t.clientId).where(sql`${t.clientId} is not null`),
    index('attendances_date_idx').on(t.outletId, t.workDate),
    check('attendances_method_check', sql`${t.checkInMethod} in ('TABLET','GPS','OWNER') and (${t.checkOutMethod} is null or ${t.checkOutMethod} in ('TABLET','GPS','OWNER'))`),
    check('attendances_out_check', sql`${t.checkOutAt} is null or (${t.checkOutAt} >= ${t.checkInAt} and ${t.checkOutMethod} is not null and ${t.checkOutBy} is not null)`),
    check('attendances_late_check', sql`${t.lateMinutes} >= 0`),
    check('attendances_owner_note_check', sql`${t.checkInMethod} <> 'OWNER' or length(trim(coalesce(${t.note}, ''))) > 0`),
  ],
);

/** Izin / sakit / cuti / alpa, dibayar atau dipotong (§10.2). Salah catat → dibatalkan dengan alasan. */
export const absences = pgTable(
  'absences',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    clientId: uuid('client_id').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    kind: text('kind', { enum: ['IZIN', 'SAKIT', 'CUTI', 'ALPA'] }).notNull(),
    paid: boolean('paid').notNull(),
    note: text('note'),
    recordedBy: uuid('recorded_by').notNull().references(() => users.id),
    recordedAt: ts('recorded_at').notNull().defaultNow(),
    status: text('status', { enum: ['ACTIVE', 'VOID'] }).notNull().default('ACTIVE'),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidedAt: ts('voided_at'),
    voidReason: text('void_reason'),
  },
  (t) => [
    uniqueIndex('absences_active_uq').on(t.employeeId, t.date).where(sql`${t.status} = 'ACTIVE'`),
    uniqueIndex('absences_client_uq').on(t.outletId, t.clientId),
    index('absences_date_idx').on(t.outletId, t.date),
    check('absences_kind_check', sql`${t.kind} in ('IZIN','SAKIT','CUTI','ALPA')`),
    check('absences_status_check', sql`${t.status} in ('ACTIVE','VOID')`),
    check('absences_void_check', sql`${t.status} <> 'VOID' or (${t.voidedAt} is not null and length(trim(coalesce(${t.voidReason}, ''))) > 0)`),
  ],
);

/** Lembur, dicatat Owner (§10.3, G23: nominal diisi manual). */
export const overtimeEntries = pgTable(
  'overtime_entries',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    clientId: uuid('client_id').notNull(),
    workDate: date('work_date', { mode: 'string' }).notNull(),
    minutes: integer('minutes').notNull(),
    amount: money('amount').notNull(),
    note: text('note'),
    recordedBy: uuid('recorded_by').notNull().references(() => users.id),
    recordedAt: ts('recorded_at').notNull().defaultNow(),
    status: text('status', { enum: ['ACTIVE', 'VOID'] }).notNull().default('ACTIVE'),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidedAt: ts('voided_at'),
    voidReason: text('void_reason'),
  },
  (t) => [
    uniqueIndex('overtime_client_uq').on(t.outletId, t.clientId),
    index('overtime_emp_idx').on(t.employeeId, t.workDate),
    check('overtime_numbers_check', sql`${t.minutes} > 0 and ${t.amount} > 0`),
    check('overtime_status_check', sql`${t.status} in ('ACTIVE','VOID')`),
    check('overtime_void_check', sql`${t.status} <> 'VOID' or (${t.voidedAt} is not null and length(trim(coalesce(${t.voidReason}, ''))) > 0)`),
  ],
);

/** Bonus / insentif per bulan dengan alasan bebas (§10.3). */
export const bonuses = pgTable(
  'bonuses',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    clientId: uuid('client_id').notNull(),
    period: text('period').notNull(),
    amount: money('amount').notNull(),
    reason: text('reason').notNull(),
    recordedBy: uuid('recorded_by').notNull().references(() => users.id),
    recordedAt: ts('recorded_at').notNull().defaultNow(),
    status: text('status', { enum: ['ACTIVE', 'VOID'] }).notNull().default('ACTIVE'),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidedAt: ts('voided_at'),
    voidReason: text('void_reason'),
  },
  (t) => [
    uniqueIndex('bonuses_client_uq').on(t.outletId, t.clientId),
    index('bonuses_emp_idx').on(t.employeeId, t.period),
    check('bonuses_period_check', sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check('bonuses_amount_check', sql`${t.amount} > 0`),
    check('bonuses_status_check', sql`${t.status} in ('ACTIVE','VOID')`),
    check('bonuses_void_check', sql`${t.status} <> 'VOID' or (${t.voidedAt} is not null and length(trim(coalesce(${t.voidReason}, ''))) > 0)`),
  ],
);

/** Kasbon = piutang karyawan (§10.5). Hanya berkurang lewat potongan slip gaji yang disetujui. */
export const cashAdvances = pgTable(
  'cash_advances',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    /** Nomor kasbon, mis. KB-261214-01. */
    no: text('no').notNull(),
    clientId: uuid('client_id').notNull(),
    amount: money('amount').notNull(),
    method: text('method', { enum: ['CASH_DRAWER', 'TRANSFER'] }).notNull(),
    note: text('note'),
    givenBy: uuid('given_by').notNull().references(() => users.id),
    givenAt: ts('given_at').notNull().defaultNow(),
    status: text('status', { enum: ['ACTIVE', 'VOID'] }).notNull().default('ACTIVE'),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidedAt: ts('voided_at'),
    voidReason: text('void_reason'),
  },
  (t) => [
    uniqueIndex('cash_advances_no_uq').on(t.outletId, t.no),
    uniqueIndex('cash_advances_client_uq').on(t.outletId, t.clientId),
    index('cash_advances_emp_idx').on(t.employeeId, t.givenAt),
    check('cash_advances_amount_check', sql`${t.amount} > 0`),
    check('cash_advances_method_check', sql`${t.method} in ('CASH_DRAWER','TRANSFER')`),
    check('cash_advances_status_check', sql`${t.status} in ('ACTIVE','VOID')`),
    check('cash_advances_void_check', sql`${t.status} <> 'VOID' or (${t.voidedAt} is not null and length(trim(coalesce(${t.voidReason}, ''))) > 0)`),
  ],
);

/** Payroll satu bulan (periode = YYYY-MM). */
export const payrollRuns = pgTable(
  'payroll_runs',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    period: text('period').notNull(),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('payroll_runs_period_uq').on(t.outletId, t.period), check('payroll_runs_period_check', sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`)],
);

/**
 * Slip gaji: Draft → Approved → Paid (§10.4). Selama Draft angka dihitung langsung dari absensi, lembur, bonus,
 * kasbon; isian Owner disimpan di kolom *_override / adjustments. Saat disetujui angka dibekukan (payslip_lines).
 * Dibayar penuh sekaligus: paid_amount = net_pay (dicek database).
 */
export const payslips = pgTable(
  'payslips',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    runId: uuid('run_id').notNull().references(() => payrollRuns.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    period: text('period').notNull(),
    status: text('status', { enum: ['DRAFT', 'APPROVED', 'PAID'] }).notNull().default('DRAFT'),
    excluded: boolean('excluded').notNull().default(false),
    baseOverride: money('base_override'),
    lateOverride: money('late_override'),
    absenceOverride: money('absence_override'),
    kasbonDeduction: money('kasbon_deduction'),
    adjustments: jsonb('adjustments').notNull().default(sql`'[]'::jsonb`),
    overrideNote: text('override_note'),
    /** Ringkasan absensi saat disetujui (hari hadir, telat, tidak hadir, lembur) untuk slip. */
    summary: jsonb('summary'),
    earnings: money('earnings'),
    salaryDeductions: money('salary_deductions'),
    kasbonAmount: money('kasbon_amount'),
    netPay: money('net_pay'),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: ts('approved_at'),
    paidAmount: money('paid_amount'),
    paidMethod: text('paid_method', { enum: ['CASH_DRAWER', 'TRANSFER'] }),
    paidOn: date('paid_on', { mode: 'string' }),
    paidBy: uuid('paid_by').references(() => users.id),
    paidAt: ts('paid_at'),
    paidProofFileId: uuid('paid_proof_file_id').references(() => files.id),
    payNote: text('pay_note'),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payslips_run_emp_uq').on(t.runId, t.employeeId),
    index('payslips_emp_idx').on(t.employeeId, t.period),
    check('payslips_status_check', sql`${t.status} in ('DRAFT','APPROVED','PAID')`),
    check('payslips_excluded_check', sql`not ${t.excluded} or ${t.status} = 'DRAFT'`),
    check(
      'payslips_frozen_check',
      sql`${t.status} = 'DRAFT' or (${t.earnings} is not null and ${t.salaryDeductions} is not null and ${t.kasbonAmount} is not null and ${t.netPay} is not null and ${t.netPay} >= 0 and ${t.kasbonAmount} >= 0 and ${t.netPay} = ${t.earnings} - ${t.salaryDeductions} - ${t.kasbonAmount} and ${t.approvedAt} is not null and ${t.approvedBy} is not null)`,
    ),
    // Gaji dibayar penuh, tidak parsial (§10.4, §16).
    check(
      'payslips_paid_full_check',
      sql`${t.status} <> 'PAID' or (${t.paidAmount} = ${t.netPay} and ${t.paidMethod} in ('CASH_DRAWER','TRANSFER') and ${t.paidOn} is not null and ${t.paidAt} is not null and ${t.paidBy} is not null)`,
    ),
    check('payslips_paid_only_when_paid', sql`${t.status} = 'PAID' or ${t.paidAmount} is null`),
  ],
);

/** Rincian slip yang dibekukan saat disetujui. Hanya bertambah. */
export const payslipLines = pgTable(
  'payslip_lines',
  {
    id: uuid('id').primaryKey(),
    payslipId: uuid('payslip_id').notNull().references(() => payslips.id),
    lineNo: integer('line_no').notNull(),
    kind: text('kind', { enum: ['BASE', 'OVERTIME', 'BONUS', 'ADDITION', 'LATE_DEDUCTION', 'ABSENCE_DEDUCTION', 'OTHER_DEDUCTION', 'KASBON_DEDUCTION'] }).notNull(),
    label: text('label').notNull(),
    amount: money('amount').notNull(),
  },
  (t) => [
    uniqueIndex('payslip_lines_no_uq').on(t.payslipId, t.lineNo),
    check('payslip_lines_amount_check', sql`${t.amount} >= 0`),
    check('payslip_lines_kind_check', sql`${t.kind} in ('BASE','OVERTIME','BONUS','ADDITION','LATE_DEDUCTION','ABSENCE_DEDUCTION','OTHER_DEDUCTION','KASBON_DEDUCTION')`),
  ],
);
