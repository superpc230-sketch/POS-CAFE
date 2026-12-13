import { and, eq } from 'drizzle-orm';
import type { SettingsResponse } from '@pos/shared';
import type { DbOrTx } from '../db/client';
import { appSettings, outlets } from '../db/schema';

export interface TaxSetting {
  enabled: boolean;
  name: string;
  /** 1% = 100 basis poin. Bilangan bulat, supaya tidak ada pembulatan desimal. */
  rateBasisPoints: number;
  /** Pajak dari harga setelah/sebelum diskon (TBD 5; bawaan PROPOSED: setelah diskon). */
  base?: 'AFTER_DISCOUNT' | 'BEFORE_DISCOUNT';
}
export interface PrinterSetting {
  paperWidthMm: 58 | 80;
  receiptFooter?: string;
}

/** Bawaan sesuai keputusan Owner G3 (pajak nonaktif) dan G5 (lebar kertas bisa diubah). */
export const DEFAULT_TAX: TaxSetting = { enabled: false, name: 'PBJT', rateBasisPoints: 0, base: 'AFTER_DISCOUNT' };
export const DEFAULT_PRINTER: PrinterSetting = { paperWidthMm: 58, receiptFooter: '' };

export async function readSettings(db: DbOrTx, outletId: string): Promise<SettingsResponse> {
  const [outlet] = await db.select().from(outlets).where(eq(outlets.id, outletId));
  const rows = await db.select().from(appSettings).where(eq(appSettings.outletId, outletId));
  const get = <T>(key: string, fallback: T): T => (rows.find((r) => r.key === key)?.value as T | undefined) ?? fallback;
  const tax = get<TaxSetting>('tax', DEFAULT_TAX);
  const printer = get<PrinterSetting>('printer', DEFAULT_PRINTER);
  return {
    cafeName: outlet?.name ?? '',
    timezone: outlet?.timezone ?? 'Asia/Jakarta',
    tax: { enabled: tax.enabled, name: tax.name, ratePercent: tax.rateBasisPoints / 100, base: tax.base ?? 'AFTER_DISCOUNT' },
    printer: { paperWidthMm: printer.paperWidthMm, receiptFooter: printer.receiptFooter ?? '' },
  };
}

export async function writeSetting(db: DbOrTx, outletId: string, key: string, value: unknown, userId: string | null): Promise<void> {
  await db
    .insert(appSettings)
    .values({ outletId, key, value, updatedBy: userId })
    .onConflictDoUpdate({ target: [appSettings.outletId, appSettings.key], set: { value, updatedBy: userId, updatedAt: new Date() } });
}

export async function deleteSetting(db: DbOrTx, outletId: string, key: string): Promise<void> {
  await db.delete(appSettings).where(and(eq(appSettings.outletId, outletId), eq(appSettings.key, key)));
}
