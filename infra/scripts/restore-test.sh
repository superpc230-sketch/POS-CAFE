#!/bin/sh
# Uji pemulihan LENGKAP di VPS (bulanan, dan wajib sebelum go-live). Data produksi tidak disentuh:
#   1) backup dipulihkan ke database sementara, semua tabel & pengaman database dibandingkan (restore-check.sh),
#   2) Cek Data (rekonsiliasi tagihan, stok, kas, DP, gaji) dijalankan atas hasil pemulihan,
#   3) database sementara dihapus.
# Pemakaian (dari folder aplikasi di VPS):  sh infra/scripts/restore-test.sh [ID_BACKUP]   (bawaan: latest)
set -eu
cd "$(dirname "$0")/../.."
SNAP="${1:-latest}"
CHECK_DB=pos_restore_check

echo "== 1/3 Pulihkan backup $SNAP ke database sementara dan bandingkan"
# --no-deps: database produksi tetap berjalan apa adanya (tidak dibuat ulang walau compose.yaml berubah).
docker compose run --rm --no-deps backup restore-check.sh --keep "$SNAP"

echo "== 2/3 Cek Data atas hasil pemulihan"
status=0
docker compose exec -T app node dist/check-data.js --db "$CHECK_DB" || status=$?

echo "== 3/3 Hapus database sementara"
docker compose run --rm --no-deps backup dropdb --if-exists "$CHECK_DB"

case "$status" in
  0) echo "UJI PEMULIHAN LENGKAP BERHASIL: backup bisa dipulihkan dan datanya konsisten. Catat tanggal & hasil ini di catatan rutin (runbook bagian 8)." ;;
  1) echo "PERHATIAN: backup bisa dipulihkan, tetapi Cek Data menemukan yang TIDAK COCOK (lihat rincian di atas). Bandingkan dengan halaman Cek Data di aplikasi: bila di sana juga tidak cocok, masalahnya di data, bukan di backup. Laporkan ke tim teknis." ;;
  *) echo "GAGAL menjalankan Cek Data (kode $status). Pastikan aplikasi berjalan: docker compose ps" ;;
esac
exit "$status"
