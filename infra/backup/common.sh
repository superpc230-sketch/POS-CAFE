#!/bin/sh
# Fungsi bersama skrip backup.
set -eu

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S %Z')] $*"; }

# Retensi (keputusan Owner G2): 14 harian, 8 mingguan, 12 bulanan.
KEEP_DAILY="${KEEP_DAILY:-14}"
KEEP_WEEKLY="${KEEP_WEEKLY:-8}"
KEEP_MONTHLY="${KEEP_MONTHLY:-12}"

ensure_repo() {
  if ! restic cat config >/dev/null 2>&1; then
    log "Repositori backup belum ada. Membuat repositori baru (terenkripsi dengan RESTIC_PASSWORD)…"
    restic init
  fi
}
