/**
 * Pemulihan akun Owner (Blueprint §2.1 no. 7). Hanya bisa dijalankan oleh orang yang punya akses ke server.
 * Pakai: npm run owner:reset -- <username>
 * (di Docker: docker compose exec app node dist/reset-owner.js <username>)
 *
 * Membuat password sementara, mencabut semua sesi akun itu, mewajibkan ganti password, dan mencatat di audit log.
 */
import { and, eq } from 'drizzle-orm';
import { createDb } from '../db/client';
import { users } from '../db/schema';
import { generateTemporaryPassword, hashPassword } from '../lib/passwords';
import { revokeUserSessions } from '../auth/sessions';
import { writeAudit } from '../lib/audit';

const username = process.argv[2]?.trim().toLowerCase();
if (!username) {
  console.error('Pakai: reset-owner <username>');
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL wajib diisi.');
const { db, close } = createDb(url, { max: 1 });

const [owner] = await db.select().from(users).where(and(eq(users.username, username), eq(users.isOwner, true)));
if (!owner) {
  console.error(`Tidak ada akun Owner dengan username "${username}".`);
  await close();
  process.exit(1);
}
const temporaryPassword = generateTemporaryPassword();
const passwordHash = await hashPassword(temporaryPassword);
await db.transaction(async (tx) => {
  await tx.update(users).set({ passwordHash, mustChangeCredential: true, status: 'ACTIVE', updatedAt: new Date() }).where(eq(users.id, owner.id));
  const revoked = await revokeUserSessions(tx, owner.id, null, 'OWNER_RECOVERY_CLI');
  await writeAudit(tx, null, {
    action: 'user.owner_recovery',
    entityType: 'user',
    entityId: owner.id,
    actorUserId: null,
    outletId: owner.outletId,
    reason: 'Pemulihan akun Owner lewat perintah di server',
    after: { sessionsRevoked: revoked },
  });
});
await close();
console.log(`Password sementara untuk ${username}: ${temporaryPassword}`);
console.log('Login dengan password ini lalu segera ganti. Semua sesi lama akun ini sudah dicabut.');
