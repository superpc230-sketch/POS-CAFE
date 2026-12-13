import type { FastifyPluginAsync } from 'fastify';
import { isNotNull, sql } from 'drizzle-orm';
import { setupOwnerSchema, type SetupStatusResponse } from '@pos/shared';
import type { Deps } from '../app';
import { outlets, systemSetup, users } from '../db/schema';
import type { DbOrTx } from '../db/client';
import { conflict, forbidden } from '../lib/errors';
import { parse } from '../lib/validate';
import { newId } from '../lib/ids';
import { hashPassword } from '../lib/passwords';
import { safeEqual } from '../lib/tokens';
import { writeAudit } from '../lib/audit';
import { createSession } from '../auth/sessions';
import { DEFAULT_PRINTER, DEFAULT_TAX, writeSetting } from '../lib/settings';

export async function isSetupRequired(db: DbOrTx): Promise<boolean> {
  const rows = await db.select({ id: systemSetup.id }).from(systemSetup).where(isNotNull(systemSetup.completedAt)).limit(1);
  return rows.length === 0;
}

export const setupRoutes: FastifyPluginAsync<Deps> = async (app, { db, config, setupToken }) => {
  app.get('/setup/status', { config: { access: 'public' } }, async (): Promise<SetupStatusResponse> => {
    return { setupRequired: await isSetupRequired(db) };
  });

  /**
   * Initial Owner Setup (Blueprint §2.1). Hanya berhasil sekali per database:
   * baris system_setup (id = 1) dibuat di awal transaksi. Permintaan kedua,
   * termasuk yang datang bersamaan, tertahan oleh kunci unik lalu ditolak.
   */
  app.post('/setup/owner', { config: { access: 'public' } }, async (req, reply) => {
    const input = parse(setupOwnerSchema, req.body);
    if (!safeEqual(input.setupToken.trim(), setupToken)) {
      throw forbidden('Kode setup salah. Kode ini ada di konfigurasi server (SETUP_TOKEN) atau di log saat server dinyalakan.');
    }
    const passwordHash = await hashPassword(input.password);

    const result = await db.transaction(async (tx) => {
      const locked = await tx
        .insert(systemSetup)
        .values({ id: 1 })
        .onConflictDoNothing()
        .returning({ id: systemSetup.id });
      if (locked.length === 0) throw conflict('SETUP_ALREADY_COMPLETED', 'Setup awal sudah pernah dilakukan. Owner baru hanya bisa dibuat oleh Owner yang sudah login.');
      const existingOwner = await tx.select({ id: users.id }).from(users).where(sql`${users.isOwner}`).limit(1);
      if (existingOwner.length > 0) throw conflict('SETUP_ALREADY_COMPLETED', 'Owner sudah ada.');

      const outletId = newId();
      const userId = newId();
      await tx.insert(outlets).values({ id: outletId, name: input.cafeName, timezone: input.timezone });
      await tx.insert(users).values({
        id: userId,
        outletId,
        username: input.username,
        displayName: input.displayName,
        passwordHash,
        isOwner: true,
        mustChangeCredential: false,
        credentialChangedAt: new Date(),
      });
      await tx
        .update(systemSetup)
        .set({ ownerUserId: userId, outletId, completedAt: new Date() })
        .where(sql`${systemSetup.id} = 1`);
      await writeSetting(tx, outletId, 'tax', DEFAULT_TAX, userId);
      await writeSetting(tx, outletId, 'printer', DEFAULT_PRINTER, userId);
      await writeAudit(tx, req, {
        action: 'system.setup.completed',
        entityType: 'user',
        entityId: userId,
        actorUserId: userId,
        outletId,
        after: { username: input.username, displayName: input.displayName, cafeName: input.cafeName, timezone: input.timezone },
      });
      await createSession(tx, req, reply, userId, config.sessionTtlDays, config.cookieSecure);
      return { userId };
    });

    req.log.info({ userId: result.userId }, 'setup Owner pertama selesai');
    return reply.status(201).send({ ok: true });
  });
};
