import { z } from 'zod';

// Pesan kesalahan bawaan dalam bahasa Indonesia; pesan khusus di bawah tetap diutamakan.
z.config({
  ...z.locales.id(),
  customError: (issue) => (issue.code === 'invalid_type' && issue.input === undefined ? 'Wajib diisi.' : undefined),
});
import { APPROVAL_SCOPE_CODES, PERMISSION_CODES } from './permissions';

/**
 * Buang karakter NUL (U+0000) dari semua teks di dalam data (termasuk nama kunci).
 * Karakter ini tidak terlihat, tidak pernah bermakna untuk cafe, dan tidak bisa disimpan PostgreSQL:
 * tanpa ini, teks tempelan yang membawanya membuat server error atau menyumbat antrean sinkron tablet.
 */
export function stripNul<T>(value: T, depth = 0): T {
  if (typeof value === 'string') return (value.includes('\u0000') ? value.replace(/\u0000/g, '') : value) as T;
  if (value === null || typeof value !== 'object' || depth > 64) return value;
  if (Array.isArray(value)) return value.map((v) => stripNul(v, depth + 1)) as T;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[stripNul(k)] = stripNul(v, depth + 1);
  return out as T;
}

/** Zona waktu yang bisa dipilih saat setup (keputusan Owner G10). */
export const TIMEZONES = [
  { value: 'Asia/Jakarta', label: 'WIB (Jakarta, Sumatra, Jawa, Kalimantan Barat & Tengah)' },
  { value: 'Asia/Makassar', label: 'WITA (Bali, NTB, NTT, Sulawesi, Kalimantan Selatan, Timur & Utara)' },
  { value: 'Asia/Jayapura', label: 'WIT (Maluku, Papua)' },
] as const;
export const TIMEZONE_VALUES = TIMEZONES.map((t) => t.value) as [string, ...string[]];

export const PAPER_WIDTHS = [58, 80] as const;

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

const COMMON_PASSWORDS = new Set([
  'password123', '1234567890', '12345678910', 'qwertyuiop', 'passwordku', 'kopikopikopi',
  'administrator', 'password1234', 'iloveyou123', '0987654321', 'asdfghjkl1', 'cafe123456',
]);

/**
 * Aturan password (PROPOSED): minimal 10 karakter, tidak memuat username,
 * tidak berupa satu karakter berulang, bukan password umum.
 * Mengembalikan pesan kesalahan dalam bahasa Indonesia, atau null jika aman.
 */
export function passwordProblem(password: string, username?: string): string | null {
  if (password.length < PASSWORD_MIN) return `Password minimal ${PASSWORD_MIN} karakter.`;
  if (password.length > PASSWORD_MAX) return `Password maksimal ${PASSWORD_MAX} karakter.`;
  if (/^(.)\1+$/.test(password)) return 'Password tidak boleh satu karakter yang diulang-ulang.';
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return 'Password ini terlalu umum. Pilih yang lain.';
  if (username && username.length >= 3 && password.toLowerCase().includes(username.toLowerCase())) {
    return 'Password tidak boleh memuat username.';
  }
  return null;
}

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Username minimal 3 karakter.')
  .max(32, 'Username maksimal 32 karakter.')
  .regex(/^[a-z0-9._-]+$/, 'Username hanya boleh huruf kecil, angka, titik, minus, dan garis bawah.');

const nameSchema = z.string().trim().min(1, 'Wajib diisi.').max(100, 'Maksimal 100 karakter.');

export const setupOwnerSchema = z
  .object({
    setupToken: z.string().min(1, 'Kode setup wajib diisi.').max(200),
    cafeName: nameSchema,
    timezone: z.enum(TIMEZONE_VALUES, { error: 'Pilih zona waktu.' }),
    displayName: nameSchema,
    username: usernameSchema,
    password: z.string(),
    passwordConfirm: z.string(),
  })
  .superRefine((v, ctx) => {
    const problem = passwordProblem(v.password, v.username);
    if (problem) ctx.addIssue({ code: 'custom', path: ['password'], message: problem });
    if (v.password !== v.passwordConfirm) ctx.addIssue({ code: 'custom', path: ['passwordConfirm'], message: 'Konfirmasi password tidak sama.' });
  });
export type SetupOwnerInput = z.input<typeof setupOwnerSchema>;

export const loginSchema = z.object({
  username: z.string().trim().toLowerCase().min(1, 'Username wajib diisi.').max(64),
  password: z.string().min(1, 'Password wajib diisi.').max(PASSWORD_MAX),
});
export type LoginInput = z.input<typeof loginSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Password lama wajib diisi.').max(PASSWORD_MAX),
    newPassword: z.string(),
    newPasswordConfirm: z.string(),
  })
  .superRefine((v, ctx) => {
    if (v.newPassword !== v.newPasswordConfirm) ctx.addIssue({ code: 'custom', path: ['newPasswordConfirm'], message: 'Konfirmasi password tidak sama.' });
    if (v.newPassword === v.currentPassword) ctx.addIssue({ code: 'custom', path: ['newPassword'], message: 'Password baru harus berbeda dari password lama.' });
  });
export type ChangePasswordInput = z.input<typeof changePasswordSchema>;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Maksimal ${max} karakter.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

const optionalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD.')
  .optional()
  .nullable()
  .or(z.literal(''))
  .transform((v) => (v ? v : null));

export const employeeCreateSchema = z.object({
  fullName: nameSchema,
  position: optionalText(60),
  phone: optionalText(30),
  startDate: optionalDate,
});
export type EmployeeCreateInput = z.input<typeof employeeCreateSchema>;

export const employeeUpdateSchema = z.object({
  fullName: nameSchema.optional(),
  position: optionalText(60),
  phone: optionalText(30),
  startDate: optionalDate,
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});
export type EmployeeUpdateInput = z.input<typeof employeeUpdateSchema>;

export const createAccountSchema = z.object({
  username: usernameSchema,
  roleIds: z.array(z.uuid()).max(10).default([]),
});
export type CreateAccountInput = z.input<typeof createAccountSchema>;

export const createOwnerSchema = z.object({
  displayName: nameSchema,
  username: usernameSchema,
});
export type CreateOwnerInput = z.input<typeof createOwnerSchema>;

export const setUserRolesSchema = z.object({
  roleIds: z.array(z.uuid()).max(10),
});

export const reasonSchema = z.object({
  reason: optionalText(300),
});

export const roleCreateSchema = z.object({
  name: nameSchema,
  description: optionalText(200),
});

export const rolePermissionsSchema = z.object({
  permissionCodes: z
    .array(z.string())
    .max(200)
    .refine((codes) => codes.every((c) => PERMISSION_CODES.includes(c)), 'Ada kode izin yang tidak dikenal.'),
});

export const approvalGrantSchema = z.object({
  userId: z.uuid(),
  scope: z.string().refine((s) => APPROVAL_SCOPE_CODES.includes(s), 'Wewenang tidak dikenal.'),
  note: optionalText(200),
});

/**
 * Pengaturan umum (keputusan Owner G3, G5, G10):
 * pajak opsional (bawaan nonaktif), persen bisa diubah termasuk 0;
 * lebar kertas printer 58/80 mm bisa diubah kapan saja.
 */
export const settingsUpdateSchema = z.object({
  cafeName: nameSchema,
  timezone: z.enum(TIMEZONE_VALUES),
  tax: z.object({
    enabled: z.boolean(),
    name: z.string().trim().min(1).max(40),
    /** Persen dengan maksimal 2 angka desimal, 0–100. Disimpan sebagai basis poin (1% = 100). */
    ratePercent: z
      .number()
      .min(0, 'Minimal 0%.')
      .max(100, 'Maksimal 100%.')
      .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-9, 'Maksimal 2 angka di belakang koma.'),
    /**
     * Pajak dihitung dari harga setelah atau sebelum diskon. Masih TBD 5 (diputuskan Owner saat pajak diaktifkan).
     * Bawaan "setelah diskon" hanya usulan (PROPOSED).
     */
    base: z.enum(['AFTER_DISCOUNT', 'BEFORE_DISCOUNT']).default('AFTER_DISCOUNT'),
  }),
  printer: z.object({
    paperWidthMm: z.union([z.literal(58), z.literal(80)]),
    /** Teks bebas di bawah struk (mis. alamat, Instagram). Opsional. */
    receiptFooter: z.string().trim().max(200, 'Maksimal 200 karakter.').default(''),
  }),
});
export type SettingsUpdateInput = z.input<typeof settingsUpdateSchema>;
