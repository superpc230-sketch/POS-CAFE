#!/bin/sh
# Latihan backup & pemulihan di CI, memakai compose.yaml dan image yang sama dengan produksi
# (pos-cafe-app:ci dan pos-cafe-backup:ci harus sudah di-build). Repositori backup lokal sementara.
#   1) jalankan db + app + backup, daftarkan Owner lewat API, isi sedikit transaksi,
#   2) backup → uji pemulihan lengkap (infra/scripts/restore-test.sh: semua tabel + Cek Data),
#   3) "database rusak": hapus data → pemulihan penuh (restore.sh) → aplikasi sehat, login Owner berhasil, Cek Data cocok.
# Hanya untuk CI / laptop pengembang. JANGAN dijalankan di VPS produksi (menimpa .env dan menghapus volume).
set -eu
cd "$(dirname "$0")/../.."
if [ -f .env ] && grep -q '^DOMAIN=' .env && ! grep -q '^DOMAIN=ci.localhost$' .env && [ "${CI:-}" != "true" ]; then
  echo "Berhenti: file .env sudah ada dan bukan milik latihan CI. Skrip ini hanya untuk CI." >&2
  exit 2
fi
export COMPOSE_PROJECT_NAME=posci
finish() {
  code=$?
  if [ "$code" -ne 0 ]; then docker compose logs --tail 80 app backup || true; fi
  docker compose down -v >/dev/null 2>&1 || true
  rm -f .env
  exit "$code"
}
trap finish EXIT
OWNER_PW="Latihan-$(openssl rand -hex 8)"
SETUP=$(openssl rand -hex 16)
cat > .env <<EOF
DOMAIN=ci.localhost
TZ=Asia/Jakarta
POSTGRES_PASSWORD=$(openssl rand -hex 16)
SETUP_TOKEN=$SETUP
RESTIC_REPOSITORY=/backup-local/repo
RESTIC_PASSWORD=$(openssl rand -hex 16)
APP_VERSION=ci
COOKIE_SECURE=false
EOF

# Panggil API dari dalam container app (port tidak dibuka ke luar).
api() {
  docker compose exec -T app node --input-type=module -e '
    const [method, path, body, cookie] = process.argv.slice(1);
    const r = await fetch("http://127.0.0.1:3000" + path, { method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: body || undefined });
    const sid = (r.headers.get("set-cookie") || "").match(/pos_sid=[^;]+/);
    console.log(JSON.stringify({ status: r.status, cookie: sid ? sid[0] : null, body: await r.json().catch(() => null) }));
  ' "$@"
}
expect_status() { # expect_status <json> <status> <keterangan>
  s=$(echo "$1" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d).status))')
  if [ "$s" != "$2" ]; then echo "GAGAL: $3 (status $s): $1" >&2; exit 1; fi
}
field() { echo "$1" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{let v=JSON.parse(d);for(const k of process.argv[1].split("."))v=v?.[k];console.log(v??"")})' "$2"; }

echo "== Latihan A: jalankan sistem dan isi data contoh"
docker compose down -v >/dev/null 2>&1 || true # sisa latihan sebelumnya (volume lama = password lama)
docker compose up -d --wait db app backup
R=$(api POST /api/setup/owner "{\"setupToken\":\"$SETUP\",\"cafeName\":\"Cafe Latihan\",\"timezone\":\"Asia/Jakarta\",\"displayName\":\"Owner Latihan\",\"username\":\"owner\",\"password\":\"$OWNER_PW\",\"passwordConfirm\":\"$OWNER_PW\"}")
expect_status "$R" 201 "pendaftaran Owner"
CK=$(field "$R" cookie)
FLOOR=$(field "$(api POST /api/pos/floors '{"name":"Lantai 1"}' "$CK")" body.id)
CAT=$(field "$(api POST /api/pos/menu/categories '{"name":"Minuman","station":"DRINK"}' "$CK")" body.id)
ITEM=$(field "$(api POST /api/pos/menu/items "{\"categoryId\":\"$CAT\",\"name\":\"Es Teh\",\"price\":8000}" "$CK")" body.id)
expect_status "$(api POST /api/cash/start '{"openingBalance":100000}' "$CK")" 201 "mulai buku kas"
SID=$(docker compose exec -T app node -e 'console.log(crypto.randomUUID())')
expect_status "$(api POST /api/pos/sessions "{\"id\":\"$SID\",\"kind\":\"TAKEAWAY\"}" "$CK")" 201 "buka tagihan"
B=$(api POST "/api/pos/sessions/$SID/batches" "{\"id\":\"$(docker compose exec -T app node -e 'console.log(crypto.randomUUID())')\",\"items\":[{\"menuItemId\":\"$ITEM\",\"qty\":3}]}" "$CK")
expect_status "$B" 201 "kirim pesanan"
P=$(api POST "/api/pos/sessions/$SID/payments" "{\"id\":\"$(docker compose exec -T app node -e 'console.log(crypto.randomUUID())')\",\"method\":\"CASH\",\"amount\":24000,\"cashReceived\":50000,\"expectedTotal\":24000}" "$CK")
expect_status "$P" 201 "bayar tunai"
[ "$(field "$P" body.status)" = "PAID" ] || { echo "GAGAL: tagihan belum lunas: $P" >&2; exit 1; }
echo "Data contoh: lantai $FLOOR, 1 tagihan lunas Rp24.000, kas awal Rp100.000."

echo "== Latihan B: backup lalu uji pemulihan lengkap (data asli tidak disentuh)"
docker compose run --rm backup backup.sh latihan
sh infra/scripts/restore-test.sh

echo "== Latihan C: database rusak → pemulihan penuh dari backup"
docker compose stop app
docker compose exec -T db psql -U pos -d postgres -qc "drop database pos" -c "create database pos"
docker compose run --rm -e CONFIRM_RESTORE=PULIHKAN backup restore.sh latest
docker compose start app
docker compose up -d --wait app
R=$(api POST /api/auth/login "{\"username\":\"owner\",\"password\":\"$OWNER_PW\"}")
expect_status "$R" 200 "login Owner setelah pemulihan"
H=$(api GET /api/pos/history '' "$(field "$R" cookie)")
expect_status "$H" 200 "riwayat transaksi setelah pemulihan"
docker compose exec -T app node dist/check-data.js
echo "LATIHAN BACKUP & PEMULIHAN BERHASIL."
