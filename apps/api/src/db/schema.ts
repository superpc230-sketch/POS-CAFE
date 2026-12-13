/**
 * Skema database.
 * - Fase 0 (inti: outlet, akun, akses, sesi, perangkat, audit, pengaturan): docs/analisis/04-erd-database.md §1.
 * - Fase 1 (POS: meja, menu, tagihan, pesanan, pembayaran, Quick Switch PIN): §2 di dokumen yang sama.
 * - Fase 2 (Tablet POS offline: kunci perangkat, event sinkron): §3 di dokumen yang sama.
 *
 * Aturan:
 * - ID = UUIDv7 dibuat di aplikasi.
 * - Waktu = timestamptz (UTC).
 * - audit_logs hanya boleh INSERT (dijaga trigger di migrasi 0001).
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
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
    method: text('method', { enum: ['CASH', 'QRIS'] }).notNull(),
    amount: money('amount').notNull(),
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
    check('payments_method_check', sql`${t.method} in ('CASH','QRIS')`),
    check('payments_status_check', sql`${t.status} in ('PENDING_VERIFICATION','VERIFIED','CANCELLED')`),
    check('payments_amount_check', sql`${t.amount} > 0`),
    check(
      'payments_cash_check',
      sql`(${t.method} = 'CASH' and ${t.cashReceived} >= ${t.amount} and ${t.changeGiven} = ${t.cashReceived} - ${t.amount}) or (${t.method} = 'QRIS' and ${t.cashReceived} is null and ${t.changeGiven} is null)`,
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
