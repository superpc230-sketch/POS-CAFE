/**
 * Tulis ulang docs/panduan/Panduan-The-Five.md dari isi Panduan di aplikasi (src/guide/content.ts),
 * supaya versi cetak/dokumen selalu sama dengan yang tampil di aplikasi.
 * Pemakaian: cd apps/web && npx tsx scripts/export-guide.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GUIDE } from '../src/guide/content';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const outFile = resolve(root, 'docs/panduan/Panduan-The-Five.md');
const img = (name: string) => `../../apps/web/public/panduan/${name}.webp`;

const lines: string[] = [
  '# Panduan Singkat Bergambar — The Five',
  '',
  '> Dibuat otomatis dari halaman **Panduan** di aplikasi (`apps/web/src/guide/content.ts`). Jangan diubah langsung di sini:',
  '> ubah isinya di aplikasi lalu jalankan `cd apps/web && npx tsx scripts/export-guide.ts`.',
  '> Gambar diambil dari uji otomatis dengan data contoh (bukan data cafe sebenarnya).',
  '',
  '## Daftar isi',
  '',
  ...GUIDE.map((s) => `- [${s.title}](#${s.id}) — ${s.topics.map((t) => t.title).join(', ')}`),
  '',
];
for (const s of GUIDE) {
  lines.push(`<a id="${s.id}"></a>`, '', `## ${s.title}`, '', `_${s.who}_`, '');
  for (const t of s.topics) {
    lines.push(`### ${t.title}`, '');
    t.steps.forEach((step, i) => {
      lines.push(`${i + 1}. ${step.text}`);
      if (step.img) lines.push('', `   ![${step.caption ?? t.title}](${img(step.img)})`, '');
    });
    if (t.notes?.length) {
      lines.push('', '**Penting:**', '', ...t.notes.map((n) => `- ${n}`));
    }
    lines.push('');
  }
}
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, lines.join('\n').replace(/\n{3,}/g, '\n\n'), 'utf8');
console.log(`Ditulis: ${outFile}`);
