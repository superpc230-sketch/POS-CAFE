// Membuat tokens.css dari tokens.json (satu sumber kebenaran).
// Jalankan: node design-system/build-css.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tokens = JSON.parse(readFileSync(join(here, 'tokens.json'), 'utf8'));

const vars = [];
const isToken = (node) => node && typeof node === 'object' && '$value' in node;
const cssName = (path) => '--' + path.filter((p) => p !== 'global' && p !== 'semantic' && p !== 'component').join('-');
const refToVar = (value) => value.replace(/\{([^}]+)\}/g, (_, ref) => `var(${cssName(ref.split('.'))})`);

function toCss(node, type) {
  const v = node.$value;
  if (typeof v === 'string') return refToVar(v);
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) {
    if (type === 'cubicBezier') return `cubic-bezier(${v.join(', ')})`;
    return v.map((f) => (/\s/.test(f) ? `"${f}"` : f)).join(', ');
  }
  if (type === 'shadow') return `${v.offsetX} ${v.offsetY} ${v.blur} ${v.spread} ${v.color}`;
  if (type === 'typography') return null; // dipecah di bawah
  return null;
}

function walk(node, path, inheritedType) {
  const type = node.$type ?? inheritedType;
  if (isToken(node)) {
    if (type === 'typography') {
      const t = node.$value;
      vars.push([cssName([...path, 'font-family']), refToVar(t.fontFamily)]);
      vars.push([cssName([...path, 'font-size']), refToVar(t.fontSize)]);
      vars.push([cssName([...path, 'font-weight']), refToVar(t.fontWeight)]);
      vars.push([cssName([...path, 'line-height']), refToVar(t.lineHeight)]);
      return;
    }
    const css = toCss(node, type);
    if (css !== null) vars.push([cssName(path), css]);
    return;
  }
  for (const [key, child] of Object.entries(node)) {
    if (key.startsWith('$')) continue;
    walk(child, [...path, key], type);
  }
}

walk(tokens, [], undefined);

const out = `/* FILE INI DIBUAT OTOMATIS dari tokens.json — jangan diedit manual.
   Jalankan: node design-system/build-css.mjs */
:root {
${vars.map(([k, v]) => `  ${k}: ${v};`).join('\n')}
}

@media (prefers-reduced-motion: reduce) {
  :root {
    --motion-duration-fast: 0ms;
    --motion-duration-base: 0ms;
    --motion-duration-slow: 0ms;
  }
}
`;
writeFileSync(join(here, 'tokens.css'), out);
console.log(`tokens.css: ${vars.length} variabel`);

// preview.html memuat salinan token di antara penanda, supaya file itu bisa dibuka sendirian.
const previewPath = join(here, 'preview.html');
const START = '/* TOKENS:START */';
const END = '/* TOKENS:END */';
try {
  const html = readFileSync(previewPath, 'utf8');
  const a = html.indexOf(START);
  const b = html.indexOf(END);
  if (a !== -1 && b > a) {
    writeFileSync(previewPath, html.slice(0, a + START.length) + '\n' + out + html.slice(b));
    console.log('preview.html: token diperbarui');
  }
} catch {
  // preview.html belum ada: lewati
}
