import type { ZodType } from 'zod';
import { badRequest } from './errors';

/** Validasi input dengan Zod; kesalahan dikembalikan per kolom dalam bahasa Indonesia. */
export function parse<T>(schema: ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input ?? {});
  if (r.success) return r.data;
  const fields: Record<string, string> = {};
  for (const issue of r.error.issues) {
    const key = issue.path.join('.') || '_';
    fields[key] ??= issue.message;
  }
  throw badRequest('VALIDATION_ERROR', 'Periksa kembali isian Anda.', fields);
}
