import { useState } from 'react';
import type { z } from 'zod';
import { ApiError } from './api';

/**
 * Validasi di perangkat memakai skema yang sama dengan server (paket @pos/shared),
 * lalu kesalahan dari server dipetakan ke kolom yang sama.
 */
export function useFormErrors() {
  const [fields, setFields] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  function check<S extends z.ZodType>(schema: S, value: unknown): z.output<S> | null {
    const r = schema.safeParse(value);
    if (r.success) {
      setFields({});
      setFormError(null);
      return r.data;
    }
    const next: Record<string, string> = {};
    for (const issue of r.error.issues) next[issue.path.join('.') || '_'] ??= issue.message;
    setFields(next);
    setFormError(next._ ?? 'Periksa kembali isian yang ditandai merah.');
    return null;
  }

  function fromError(err: unknown) {
    if (err instanceof ApiError) {
      setFields(err.fields);
      setFormError(err.message);
    } else {
      setFormError('Terjadi kesalahan yang tidak terduga.');
    }
  }

  function reset() {
    setFields({});
    setFormError(null);
  }

  return { fields, formError, check, fromError, reset, setFormError };
}
