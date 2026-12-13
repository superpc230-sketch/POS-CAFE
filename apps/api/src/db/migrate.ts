import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { eq, sql } from 'drizzle-orm';
import { DEFAULT_ROLES, PERMISSIONS, defaultPermissionsFor } from '@pos/shared';
import type { Db } from './client';
import { permissions, rolePermissions, roles } from './schema';
import { newId } from '../lib/ids';

/** Cari folder migrasi, baik saat dijalankan dari sumber (tsx) maupun dari hasil build (dist). */
export function migrationsFolder(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // dist/drizzle (bundel produksi/Docker), apps/api/drizzle (dev & tes), atau ./drizzle.
  const candidates = [resolve(here, 'drizzle'), resolve(here, '../../drizzle'), resolve(here, '../drizzle'), resolve(process.cwd(), 'drizzle')];
  const found = candidates.find((p) => existsSync(resolve(p, 'meta/_journal.json')));
  if (!found) throw new Error('Folder migrasi drizzle tidak ditemukan.');
  return found;
}

export async function runMigrations(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder: migrationsFolder() });
}

/**
 * Data sistem yang selalu harus ada: katalog izin dan role bawaan.
 * Aman dijalankan berulang. Izin bawaan hanya dipasang saat role pertama kali dibuat,
 * supaya perubahan izin oleh Owner tidak tertimpa.
 */
export async function ensureSystemData(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(424242)`);
    for (const p of PERMISSIONS) {
      await tx
        .insert(permissions)
        .values({ code: p.code, module: p.module, label: p.label, phase: p.phase })
        .onConflictDoUpdate({ target: permissions.code, set: { module: p.module, label: p.label, phase: p.phase } });
    }
    for (const r of DEFAULT_ROLES) {
      const existing = await tx.select({ id: roles.id }).from(roles).where(eq(roles.code, r.code));
      if (existing.length > 0) continue;
      const id = newId();
      await tx.insert(roles).values({ id, code: r.code, name: r.name, description: r.description, isSystem: true });
      const codes = defaultPermissionsFor(r.code);
      if (codes.length > 0) await tx.insert(rolePermissions).values(codes.map((permissionCode) => ({ roleId: id, permissionCode })));
    }
  });
}
