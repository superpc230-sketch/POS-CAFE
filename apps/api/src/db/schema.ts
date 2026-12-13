/**
 * Skema database Fase 0 (inti: outlet, akun, akses, sesi, perangkat, audit, pengaturan).
 * Rancangan lengkap: docs/analisis/04-erd-database.md §1.
 *
 * Aturan:
 * - ID = UUIDv7 dibuat di aplikasi.
 * - Waktu = timestamptz (UTC).
 * - audit_logs hanya boleh INSERT (dijaga trigger di migrasi 0001).
 */
import { sql } from 'drizzle-orm';
import {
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

/** Perangkat terdaftar (Tablet POS). Dipakai penuh mulai Fase 2. */
export const devices = pgTable(
  'devices',
  {
    id: uuid('id').primaryKey(),
    outletId: uuid('outlet_id').notNull().references(() => outlets.id),
    name: text('name').notNull(),
    isOfflinePos: boolean('is_offline_pos').notNull().default(false),
    deviceTokenHash: text('device_token_hash'),
    registeredBy: uuid('registered_by').references(() => users.id),
    lastSyncAt: ts('last_sync_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    revokedAt: ts('revoked_at'),
  },
  (t) => [
    uniqueIndex('devices_one_offline_pos_uq')
      .on(t.outletId)
      .where(sql`${t.isOfflinePos} and ${t.revokedAt} is null`),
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
