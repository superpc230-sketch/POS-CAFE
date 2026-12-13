/** Bentuk data yang dikirim API ke tampilan. Dipakai bersama oleh apps/api dan apps/web. */

export interface ApiErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}

export interface MeResponse {
  user: {
    id: string;
    username: string;
    displayName: string;
    isOwner: boolean;
    mustChangeCredential: boolean;
    employeeId: string | null;
  };
  permissions: string[];
  approvalScopes: string[];
  outlet: { id: string; name: string; timezone: string };
}

export interface SetupStatusResponse {
  setupRequired: boolean;
}

export interface SettingsResponse {
  cafeName: string;
  timezone: string;
  tax: { enabled: boolean; name: string; ratePercent: number; base: 'AFTER_DISCOUNT' | 'BEFORE_DISCOUNT' };
  printer: { paperWidthMm: 58 | 80; receiptFooter: string };
}

export interface RoleSummary {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissionCodes: string[];
  userCount: number;
}

export interface AccountSummary {
  id: string;
  username: string;
  displayName: string;
  isOwner: boolean;
  status: 'ACTIVE' | 'DISABLED';
  mustChangeCredential: boolean;
  lastLoginAt: string | null;
  roleIds: string[];
}

export interface EmployeeRow {
  id: string;
  fullName: string;
  position: string | null;
  phone: string | null;
  startDate: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
  account: AccountSummary | null;
}

export interface TemporaryCredentialResponse {
  user: AccountSummary;
  /** Ditampilkan SEKALI. Tidak tersimpan dalam bentuk asli di server. */
  temporaryPassword: string;
}

export interface SessionRow {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}

export interface ApprovalGrantRow {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  scope: string;
  note: string | null;
  grantedAt: string;
  grantedByName: string;
  revokedAt: string | null;
}

export interface AuditLogRow {
  id: string;
  serverTime: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  actorUserId: string | null;
  actorName: string | null;
  reason: string | null;
  before: unknown;
  after: unknown;
  source: string;
  ip: string | null;
}
