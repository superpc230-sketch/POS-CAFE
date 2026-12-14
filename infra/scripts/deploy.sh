#!/bin/sh
# Memasang versi terbaru di VPS dengan aman:
# 1) ambil kode terbaru, 2) BACKUP dulu (sebelum migrasi database), 3) build, 4) jalankan.
# Pemakaian (dari folder aplikasi di VPS):  sh infra/scripts/deploy.sh
set -eu
cd "$(dirname "$0")/../.."

echo "== 1/4 Ambil kode terbaru"
git pull --ff-only
VERSION=$(git rev-parse --short HEAD)

echo "== 2/4 Backup sebelum update (aturan: backup sebelum perubahan berisiko)"
if docker compose ps --status running --services 2>/dev/null | grep -qx db; then
  # --no-deps: jangan menyalakan ulang database yang sedang berjalan (compose.yaml mungkin baru berubah karena git pull).
  docker compose run --rm --no-deps backup backup.sh sebelum-update
else
  echo "Database belum berjalan (pemasangan pertama): backup dilewati."
fi

echo "== 3/4 Build versi $VERSION (sekaligus mengambil perbaikan keamanan terbaru untuk image dasar)"
APP_VERSION=$VERSION docker compose build --pull app backup
docker compose pull db caddy

# Catat versi di .env agar perintah docker compose berikutnya memakai versi yang sama,
# dan simpan versi sebelumnya untuk keperluan pembatalan (rollback).
PREV=$(grep '^APP_VERSION=' .env | cut -d= -f2 || true)
set_env() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi; }
if [ "${PREV:-}" != "$VERSION" ]; then set_env PREVIOUS_APP_VERSION "${PREV:-}"; fi
set_env APP_VERSION "$VERSION"

echo "== 4/4 Jalankan (migrasi database berjalan otomatis saat aplikasi start)"
docker compose up -d
sleep 5
docker compose ps

echo "== Bersihkan versi lama agar disk VPS tidak penuh (versi sekarang dan sebelumnya disimpan untuk rollback)"
KEEP_PREV=$(grep '^PREVIOUS_APP_VERSION=' .env | cut -d= -f2 || true)
for repo in pos-cafe-app pos-cafe-backup; do
  docker images "$repo" --format '{{.Tag}}' | while read -r tag; do
    if [ "$tag" != "$VERSION" ] && [ "$tag" != "${KEEP_PREV:-}" ]; then docker rmi "$repo:$tag" >/dev/null 2>&1 || true; fi
  done
done
docker image prune -f >/dev/null 2>&1 || true
docker builder prune -f --filter until=168h >/dev/null 2>&1 || true
df -h / | tail -1 | awk '{print "Disk terpakai: " $5 " (sisa " $4 ")"}'

echo "Selesai. Cek: https://$(grep '^DOMAIN=' .env | cut -d= -f2)/api/health"
echo "Jika ada masalah setelah update, ikuti bagian 'Membatalkan update' di docs/runbook.md."
