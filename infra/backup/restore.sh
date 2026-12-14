#!/bin/sh
# PEMULIHAN PENUH: mengganti database produksi dengan isi backup.
# Hanya dipakai saat darurat, mengikuti docs/runbook.md. Aplikasi (layanan app) HARUS dihentikan dulu.
# Pemakaian: restore.sh [snapshot]   (bawaan: latest)
. /usr/local/bin/common.sh
SNAP="${1:-latest}"
TMP=/tmp/restore.dump

if [ "${CONFIRM_RESTORE:-}" != "PULIHKAN" ]; then
  echo "Perintah ini MENGGANTI seluruh isi database '$PGDATABASE' dengan backup $SNAP."
  echo "Jalankan ulang dengan: -e CONFIRM_RESTORE=PULIHKAN  (lihat docs/runbook.md)"
  exit 2
fi

ACTIVE=$(psql -d postgres -tAc "select count(*) from pg_stat_activity where datname = '$PGDATABASE' and pid <> pg_backend_pid()")
if [ "$ACTIVE" != "0" ]; then
  log "Masih ada $ACTIVE koneksi ke database. Hentikan aplikasi dulu: docker compose stop app"
  exit 1
fi

START=$(date +%s)
log "Mengambil backup $SNAP…"
restic dump --host pos --tag db "$SNAP" pos.dump > "$TMP"
log "Mengganti database $PGDATABASE…"
dropdb --maintenance-db=postgres "$PGDATABASE"
createdb --maintenance-db=postgres "$PGDATABASE"
pg_restore --no-owner --no-privileges --exit-on-error -d "$PGDATABASE" "$TMP"
rm -f "$TMP"
# Hasil pemulihan belum punya statistik tabel; tanpa ini laporan pertama bisa sangat lambat (uji Fase 7).
log "Memperbarui statistik database…"
psql -q -d "$PGDATABASE" -c "ANALYZE"
log "PEMULIHAN SELESAI dalam $(( $(date +%s) - START )) detik. Nyalakan aplikasi: docker compose start app"
