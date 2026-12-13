#!/bin/sh
# Backup database sekarang juga.
# Pemakaian: backup.sh [label]   label contoh: harian, sebelum-update, manual
. /usr/local/bin/common.sh
LABEL="${1:-manual}"

ensure_repo
log "Mulai backup ($LABEL)…"
# --stdin-from-command: restic menolak menyimpan snapshot bila pg_dump gagal.
restic backup --no-scan --host pos --tag db --tag "$LABEL" \
  --stdin-filename pos.dump --stdin-from-command -- \
  pg_dump --format=custom --no-owner --no-privileges
log "Backup selesai. Merapikan backup lama (simpan $KEEP_DAILY harian, $KEEP_WEEKLY mingguan, $KEEP_MONTHLY bulanan)…"
restic forget --host pos --tag db --group-by host,tags --keep-daily "$KEEP_DAILY" --keep-weekly "$KEEP_WEEKLY" --keep-monthly "$KEEP_MONTHLY" --prune >/dev/null
restic snapshots --host pos --latest 1 --compact
log "OK"
