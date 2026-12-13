#!/bin/sh
# Uji restore TANPA menyentuh database produksi:
# backup terbaru dipulihkan ke database sementara "pos_restore_check", lalu jumlah baris dibandingkan.
# Pemakaian: restore-check.sh [snapshot]   (bawaan: latest)
. /usr/local/bin/common.sh
SNAP="${1:-latest}"
CHECK_DB=pos_restore_check
TMP=/tmp/restore-check.dump

cleanup() { rm -f "$TMP"; dropdb --if-exists "$CHECK_DB" >/dev/null 2>&1 || true; }
trap cleanup EXIT

log "Mengambil backup $SNAP dari repositori…"
restic dump --host pos --tag db "$SNAP" pos.dump > "$TMP"
log "Memulihkan ke database sementara $CHECK_DB…"
dropdb --if-exists "$CHECK_DB"
createdb "$CHECK_DB"
pg_restore --no-owner --no-privileges --exit-on-error -d "$CHECK_DB" "$TMP"

TABLES="system_setup outlets users employees roles role_permissions user_roles approval_grants audit_logs app_settings"
log "Membandingkan jumlah baris (backup vs database berjalan saat ini):"
for t in $TABLES; do
  b=$(psql -d "$CHECK_DB" -tAc "select count(*) from $t")
  l=$(psql -tAc "select count(*) from $t")
  printf '  %-18s backup=%-6s sekarang=%s\n' "$t" "$b" "$l"
done
SETUP=$(psql -d "$CHECK_DB" -tAc "select count(*) from system_setup")
if [ "$SETUP" != "1" ]; then
  log "GAGAL: backup tidak berisi data setup."
  exit 1
fi
log "UJI RESTORE BERHASIL. (Selisih kecil wajar jika ada aktivitas setelah backup dibuat.)"
