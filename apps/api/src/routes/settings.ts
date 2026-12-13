import type { FastifyPluginAsync } from 'fastify';
import { eq } from 'drizzle-orm';
import { settingsUpdateSchema, type SettingsResponse } from '@pos/shared';
import type { Deps } from '../app';
import { outlets } from '../db/schema';
import { parse } from '../lib/validate';
import { writeAudit } from '../lib/audit';
import { readSettings, writeSetting, type PrinterSetting, type TaxSetting } from '../lib/settings';

export const settingsRoutes: FastifyPluginAsync<Deps> = async (app, { db }) => {
  app.get('/settings', async (req): Promise<SettingsResponse> => readSettings(db, req.auth!.outletId));

  app.put('/settings', { config: { access: 'owner' } }, async (req): Promise<SettingsResponse> => {
    const input = parse(settingsUpdateSchema, req.body);
    const outletId = req.auth!.outletId;
    await db.transaction(async (tx) => {
      const before = await readSettings(tx, outletId);
      await tx.update(outlets).set({ name: input.cafeName, timezone: input.timezone, updatedAt: new Date() }).where(eq(outlets.id, outletId));
      const tax: TaxSetting = { enabled: input.tax.enabled, name: input.tax.name, rateBasisPoints: Math.round(input.tax.ratePercent * 100), base: input.tax.base };
      const printer: PrinterSetting = { paperWidthMm: input.printer.paperWidthMm, receiptFooter: input.printer.receiptFooter };
      await writeSetting(tx, outletId, 'tax', tax, req.auth!.userId);
      await writeSetting(tx, outletId, 'printer', printer, req.auth!.userId);
      await writeAudit(tx, req, { action: 'settings.updated', entityType: 'settings', entityId: outletId, before, after: input });
    });
    return readSettings(db, outletId);
  });
};
