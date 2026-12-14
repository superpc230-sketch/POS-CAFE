#!/usr/bin/env python3
"""
Buat gambar Panduan (apps/web/public/panduan/*.webp) dari foto layar uji otomatis (Fase 7).

Pemakaian (dari folder apps/web, setelah e2e dijalankan dengan E2E_SCREENSHOTS=<folder>):
    python3 -I scripts/guide-images.py <folder-foto-layar>

Hanya gambar yang disebut di src/guide/content.ts (img: '...') yang dibuat. Gambar diperkecil
(lebar maks. 960 titik, tinggi maks. 1.800) dan disimpan sebagai WebP supaya ringan.
Butuh Python 3 dengan Pillow.
"""
import re
import sys
from pathlib import Path

from PIL import Image

MAX_W = 960
MAX_H = 1800

here = Path(__file__).resolve().parent.parent
content = (here / 'src' / 'guide' / 'content.ts').read_text(encoding='utf-8')
names = sorted(set(re.findall(r"img: '([^']+)'", content)))
if len(sys.argv) != 2:
    sys.exit('Pemakaian: python3 -I scripts/guide-images.py <folder-foto-layar>')
src = Path(sys.argv[1])
out = here / 'public' / 'panduan'
out.mkdir(parents=True, exist_ok=True)

missing = []
total = 0
for name in names:
    png = src / f'{name}.png'
    if not png.exists():
        missing.append(name)
        continue
    im = Image.open(png).convert('RGB')
    if im.width > MAX_W:
        im = im.resize((MAX_W, round(im.height * MAX_W / im.width)), Image.LANCZOS)
    if im.height > MAX_H:
        im = im.crop((0, 0, im.width, MAX_H))
    dest = out / f'{name}.webp'
    im.save(dest, 'WEBP', quality=72, method=6)
    total += dest.stat().st_size
    print(f'{name}.webp  {im.width}x{im.height}  {dest.stat().st_size // 1024} KB')

# Gambar lama yang tidak dipakai lagi dihapus.
for old in out.glob('*.webp'):
    if old.stem not in names:
        old.unlink()
        print(f'dihapus (tidak dipakai): {old.name}')

print(f'{len(names) - len(missing)} gambar, total {total // 1024} KB')
if missing:
    sys.exit('Foto layar tidak ditemukan: ' + ', '.join(missing))
