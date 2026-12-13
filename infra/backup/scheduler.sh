#!/bin/sh
# Penjadwal backup harian pada jam BACKUP_TIME (zona waktu TZ).
# Uji restore otomatis setiap tanggal 1 setelah backup.
. /usr/local/bin/common.sh
BACKUP_TIME="${BACKUP_TIME:-03:00}"

log "Penjadwal backup aktif. Backup harian pukul $BACKUP_TIME ($TZ)."
while true; do
  now=$(date +%s)
  target=$(date -d "$(date +%Y-%m-%d) $BACKUP_TIME" +%s)
  [ "$target" -le "$now" ] && target=$((target + 86400))
  sleep $((target - now))
  if backup.sh harian; then
    if [ "$(date +%d)" = "01" ]; then restore-check.sh || log "PERINGATAN: uji restore bulanan GAGAL. Periksa segera."; fi
  else
    log "PERINGATAN: backup harian GAGAL. Akan dicoba lagi besok; periksa log ini."
  fi
done
