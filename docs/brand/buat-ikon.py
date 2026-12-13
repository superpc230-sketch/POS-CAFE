"""Membuat ikon aplikasi dan gambar merek dari logo asli The Five.

Pakai: python3 docs/brand/buat-ikon.py
Masukan : docs/brand/the-five-logo-asli.jpg (logo dari Owner)
Keluaran: apps/web/public/icons/*.png dan apps/web/public/brand/*.png

Cara kerja: bagian emas logo dipisahkan dari latar cokelat (berdasarkan terang-gelap),
lalu ditempel ulang di atas cokelat polos agar ikon kecil tetap bersih (tanpa tekstur/bayangan).
Bila logo diganti, ganti file asli lalu jalankan skrip ini lagi.
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / 'docs/brand/the-five-logo-asli.jpg'
ICONS = ROOT / 'apps/web/public/icons'
BRAND = ROOT / 'apps/web/public/brand'

GOLD = (233, 207, 132)   # emas pada logo
BROWN = (43, 25, 15)     # cokelat latar logo

# Batas bagian logo (piksel pada file asli 1170x1116).
MONOGRAM = (200, 242, 970, 738)   # huruf TF + cangkir
FULL = (200, 242, 970, 932)       # TF + "THE FIVE" + "COFFEE & RESTO"


def alpha_of(img: Image.Image) -> Image.Image:
    lum = img.convert('L')
    lo, hi = 45, 190
    return lum.point(lambda v: 0 if v <= lo else 255 if v >= hi else round((v - lo) * 255 / (hi - lo)))


def gold_layer(box) -> Image.Image:
    part = Image.open(SRC).convert('RGB').crop(box)
    layer = Image.new('RGBA', part.size, GOLD + (0,))
    layer.putalpha(alpha_of(part))
    return layer


def compose(size: int, box, art_width: float, radius: float = 0.0, transparent_corners=False) -> Image.Image:
    """Logo emas di atas kotak cokelat. art_width = lebar gambar terhadap lebar kotak."""
    big = size * 4
    canvas = Image.new('RGBA', (big, big), BROWN + (255,))
    art = gold_layer(box)
    w = round(big * art_width)
    h = round(art.height * w / art.width)
    art = art.resize((w, h), Image.LANCZOS)
    canvas.alpha_composite(art, ((big - w) // 2, (big - h) // 2))
    if radius:
        mask = Image.new('L', (big, big), 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, big - 1, big - 1), radius=round(big * radius), fill=255)
        canvas.putalpha(mask)
    out = canvas.resize((size, size), Image.LANCZOS)
    if not transparent_corners:
        out = out.convert('RGB')
    return out


def main():
    ICONS.mkdir(parents=True, exist_ok=True)
    BRAND.mkdir(parents=True, exist_ok=True)
    # Ikon "any": kotak cokelat penuh, monogram besar.
    compose(512, MONOGRAM, 0.74).save(ICONS / 'icon-512.png', optimize=True)
    compose(192, MONOGRAM, 0.74).save(ICONS / 'icon-192.png', optimize=True)
    # Maskable: Android memotong jadi lingkaran/rounded; isi harus di zona aman (80% tengah).
    compose(512, MONOGRAM, 0.58).save(ICONS / 'maskable-512.png', optimize=True)
    # iPhone/iPad: tanpa transparan.
    compose(180, MONOGRAM, 0.74).save(ICONS / 'apple-touch-icon.png', optimize=True)
    # Favicon tab browser.
    compose(48, MONOGRAM, 0.84, radius=0.18, transparent_corners=True).save(ICONS / 'favicon-48.png', optimize=True)
    # Tanda merek kecil di bilah atas (tampil 38px; dibuat 2-3x untuk layar tajam).
    compose(120, MONOGRAM, 0.80, radius=0.2, transparent_corners=True).save(BRAND / 'mark.png', optimize=True)
    # Logo lengkap untuk halaman masuk.
    compose(480, FULL, 0.70, radius=0.08, transparent_corners=True).save(BRAND / 'logo.png', optimize=True)


if __name__ == '__main__':
    main()
