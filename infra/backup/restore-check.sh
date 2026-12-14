#!/bin/sh
# Uji restore TANPA menyentuh database produksi:
# backup dipulihkan ke database sementara "pos_restore_check", lalu SEMUA tabel dibandingkan dengan database berjalan,
# catatan migrasi dan pengaman database (trigger) diperiksa, dan lama pemulihan dicatat.
# Pemakaian: restore-check.sh [--keep] [snapshot]   (bawaan: latest)
#   --keep  database sementara TIDAK dihapus (untuk Cek Data lewat infra/scripts/restore-test.sh, yang menghapusnya sesudahnya)
. /usr/local/bin/common.sh
KEEP=0
if [ "${1:-}" = "--keep" ]; then KEEP=1; shift; fi
SNAP="${1:-latest}"
CHECK_DB=pos_restore_check
TMP=/tmp/restore-check.dump
START=$(date +%s)

cleanup() {
  rm -f "$TMP"
  if [ "$KEEP" != 1 ]; then dropdb --if-exists "$CHECK_DB" >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

fail() { log "GAGAL: $*"; exit 1; }
# Hitung baris satu tabel di database tertentu (nama tabel diambil dari katalog database, bukan dari input).
rows() { psql -d "$1" -tAc "select count(*) from public.\"$2\""; }

log "Mengambil backup $SNAP dari repositori…"
restic dump --host pos --tag db "$SNAP" pos.dump > "$TMP"
SIZE=$(du -h "$TMP" | cut -f1)
log "Memulihkan ke database sementara $CHECK_DB (ukuran backup $SIZE)…"
PGOPTIONS='-c client_min_messages=warning' dropdb --if-exists "$CHECK_DB"
createdb "$CHECK_DB"
pg_restore --no-owner --no-privileges --exit-on-error -d "$CHECK_DB" "$TMP"
psql -q -d "$CHECK_DB" -c "ANALYZE"
RESTORED=$(date +%s)

# 1) Isi dasar: setup Owner dan catatan migrasi harus ada.
[ "$(rows "$CHECK_DB" system_setup)" = "1" ] || fail "backup tidak berisi data setup Owner."
MIG_B=$(psql -d "$CHECK_DB" -tAc "select count(*) from drizzle.__drizzle_migrations" 2>/dev/null) || fail "backup tidak berisi catatan migrasi database."
MIG_L=$(psql -tAc "select count(*) from drizzle.__drizzle_migrations")
log "Versi struktur database: backup=$MIG_B migrasi, sekarang=$MIG_L migrasi."

# 2) Semua tabel: ada di backup, dan jumlah barisnya dibandingkan.
TABLES_L=$(psql -tAc "select tablename from pg_tables where schemaname = 'public' order by tablename")
TABLES_B=$(psql -d "$CHECK_DB" -tAc "select tablename from pg_tables where schemaname = 'public' order by tablename")
N_TABLES=0
N_DIFF=0
MISSING=""
TOTAL_B=0
for t in $TABLES_L; do
  if ! echo "$TABLES_B" | grep -qx "$t"; then MISSING="$MISSING $t"; continue; fi
  N_TABLES=$((N_TABLES + 1))
  b=$(rows "$CHECK_DB" "$t")
  l=$(rows "${PGDATABASE:-pos}" "$t")
  TOTAL_B=$((TOTAL_B + b))
  if [ "$b" != "$l" ]; then
    N_DIFF=$((N_DIFF + 1))
    printf '  berbeda: %-32s backup=%-8s sekarang=%s\n' "$t" "$b" "$l"
  fi
done
if [ -n "$MISSING" ]; then
  if [ "$MIG_B" -lt "$MIG_L" ]; then
    log "Tabel yang belum ada di backup (backup dibuat sebelum update terakhir, wajar):$MISSING"
  else
    fail "tabel hilang dari backup:$MISSING"
  fi
fi
log "$N_TABLES tabel dipulihkan ($TOTAL_B baris). $N_DIFF tabel jumlah barisnya berbeda dengan sekarang (wajar bila ada transaksi setelah backup dibuat)."

# 3) Pengaman database (trigger anti-hapus/anti-ubah, jurnal seimbang, dll.) ikut terpulihkan.
TRIG_B=$(psql -d "$CHECK_DB" -tAc "select count(*) from pg_trigger where not tgisinternal")
TRIG_L=$(psql -tAc "select count(*) from pg_trigger where not tgisinternal")
if [ "$MIG_B" = "$MIG_L" ] && [ "$TRIG_B" != "$TRIG_L" ]; then
  fail "pengaman database tidak lengkap: backup=$TRIG_B trigger, sekarang=$TRIG_L trigger."
fi
log "Pengaman database: $TRIG_B trigger terpulihkan."

log "Lama pemulihan: $((RESTORED - START)) detik (ambil + pulihkan), total uji $(( $(date +%s) - START )) detik."
if [ "$KEEP" = 1 ]; then log "Database sementara $CHECK_DB DISIMPAN untuk Cek Data. Hapus sesudahnya: dropdb $CHECK_DB"; fi
log "UJI RESTORE BERHASIL."
