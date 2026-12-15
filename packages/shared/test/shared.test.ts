import { describe, expect, it } from 'vitest';
import { APPROVAL_SCOPES, PERMISSIONS, ROLE_CODES, defaultPermissionsFor, passwordProblem, settingsUpdateSchema, stripNul } from '../src';

describe('katalog izin', () => {
  it('kode izin dan wewenang unik serta tidak saling tumpang tindih', () => {
    const codes = PERMISSIONS.map((p) => p.code);
    const scopes = APPROVAL_SCOPES.map((s) => s.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(new Set(scopes).size).toBe(scopes.length);
    expect(codes.filter((c) => (scopes as string[]).includes(c))).toEqual([]);
  });

  it('kasir bisa memberi diskon dan memverifikasi QRIS manual (keputusan Owner G4, G8)', () => {
    expect(defaultPermissionsFor('KASIR')).toEqual(expect.arrayContaining(['pos.discount.give', 'pos.qris.verify']));
  });

  it('izin privat tidak diberikan bawaan ke role mana pun', () => {
    for (const role of ROLE_CODES) {
      expect(defaultPermissionsFor(role)).not.toContain('inventory.cost.view');
      expect(defaultPermissionsFor(role)).not.toContain('finance.reports.view');
    }
  });
});

describe('aturan password', () => {
  it.each([
    ['pendek', 'minimal'],
    ['aaaaaaaaaaaa', 'diulang'],
    ['password123', 'umum'],
    ['dewi-kopi-2026', 'username'],
  ])('menolak %s', (pw, kata) => {
    expect(passwordProblem(pw, 'dewi')).toContain(kata);
  });
  it('menerima password yang wajar', () => {
    expect(passwordProblem('KopiSusuGulaAren-2026', 'dewi')).toBeNull();
  });
});

describe('pengaturan pajak', () => {
  const base = { cafeName: 'Cafe', timezone: 'Asia/Jakarta', printer: { paperWidthMm: 58 } };
  it('menerima 0% dan dua desimal, menolak tiga desimal', () => {
    expect(settingsUpdateSchema.safeParse({ ...base, tax: { enabled: false, name: 'PBJT', ratePercent: 0 } }).success).toBe(true);
    expect(settingsUpdateSchema.safeParse({ ...base, tax: { enabled: true, name: 'PBJT', ratePercent: 11.25 } }).success).toBe(true);
    expect(settingsUpdateSchema.safeParse({ ...base, tax: { enabled: true, name: 'PBJT', ratePercent: 10.555 } }).success).toBe(false);
  });
});

describe('stripNul', () => {
  it('membuang karakter NUL dari semua teks bersarang, termasuk nama kunci; nilai lain tetap', () => {
    const input = { a: 'Bu\u0000di', ['k\u0000ey']: ['x\u0000', 5, null, true, { n: '\u0000\u0000' }], d: undefined, n: 12.5 };
    expect(stripNul(input)).toEqual({ a: 'Budi', key: ['x', 5, null, true, { n: '' }], d: undefined, n: 12.5 });
    expect(input.a).toBe('Bu\u0000di'); // data asli tidak diubah
    const plain = { a: 'aman' };
    expect(stripNul(plain)).toEqual(plain);
    expect(stripNul('tanpa nul')).toBe('tanpa nul');
  });
});
