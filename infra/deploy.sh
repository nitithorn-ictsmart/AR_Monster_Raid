#!/usr/bin/env bash
# Deploy จากเครื่อง dev (Git Bash / Linux) ขึ้น VM ผ่าน SSH (ไม่ต้องใช้รหัส sudo)
#   bash infra/deploy.sh <ssh-host>            → อัปโค้ด + reload PM2
#   bash infra/deploy.sh <ssh-host> --setup    → อัปโหลดไฟล์ setup ไว้ที่ ~/ar-raid-setup (แล้วผู้ดูแลรัน sudo เอง)
# ต้องรัน setup-ubuntu.sh บน VM และมี /opt/ar-raid/.env แล้ว ไม่ส่ง .env / node_modules ขึ้นไป
set -euo pipefail

TARGET="${1:?ใช้: bash infra/deploy.sh <ssh-host> [--setup]}"
APP_USER="${APP_USER:-arraid}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

if [[ "${2:-}" == "--setup" ]]; then
  ssh "$TARGET" 'rm -rf ~/ar-raid-setup && mkdir -p ~/ar-raid-setup/nginx'
  scp "$ROOT/infra/setup-ubuntu.sh" "$ROOT/infra/backup-ar-raid.sh" "$TARGET:ar-raid-setup/"
  scp "$ROOT/infra/nginx/ar-raid" "$TARGET:ar-raid-setup/nginx/"
  echo "อัปโหลดแล้ว ให้ผู้ดูแลรัน: ssh -t $TARGET sudo UFW_ALLOW=22,80,8081 bash ar-raid-setup/setup-ubuntu.sh"
  exit 0
fi

PKG="ar-raid-$(date +%Y%m%d_%H%M%S).tgz"
echo "== 1. build frontend"
(cd "$ROOT/web" && npm run build)

echo "== 2. แพ็กไฟล์"
tar -czf "/tmp/$PKG" -C "$ROOT" --exclude='node_modules' --exclude='.env' --exclude='*.log' \
  package.json package-lock.json services db scripts tests infra/ecosystem.config.cjs web/dist

echo "== 3. ส่งขึ้น $TARGET"
scp "/tmp/$PKG" "$TARGET:/tmp/$PKG"
rm -f "/tmp/$PKG"

echo "== 4. ติดตั้งบน VM (ในนาม $APP_USER)"
ssh "$TARGET" "chmod 644 /tmp/$PKG && sudo -n -u $APP_USER -H bash -s -- $PKG; rm -f /tmp/$PKG" <<'REMOTE'
set -euo pipefail
PKG="$1"
umask 022  # /opt/ar-raid เป็น 750 อยู่แล้ว ส่วน dist ต้องให้ nginx อ่านได้
[[ -f /opt/ar-raid/.env ]] || { echo "ไม่พบ /opt/ar-raid/.env — สร้างก่อน"; exit 1; }
chmod 600 /opt/ar-raid/.env
REL=$(mktemp -d)
tar -xzf "/tmp/$PKG" -C "$REL"

cd /opt/ar-raid
rm -rf services db scripts tests
cp -a "$REL/services" "$REL/db" "$REL/scripts" "$REL/tests" .
cp "$REL/package.json" "$REL/package-lock.json" "$REL/infra/ecosystem.config.cjs" .
npm ci --omit=dev --no-audit --no-fund --loglevel=error

# frontend: สลับโฟลเดอร์ทีเดียว
rm -rf /var/www/ar-raid/dist.new /var/www/ar-raid/dist.old
cp -a "$REL/web/dist" /var/www/ar-raid/dist.new
if [[ -d /var/www/ar-raid/dist ]]; then mv /var/www/ar-raid/dist /var/www/ar-raid/dist.old; fi
mv /var/www/ar-raid/dist.new /var/www/ar-raid/dist
rm -rf "$REL"

pm2 startOrReload ecosystem.config.cjs --update-env >/dev/null && pm2 save >/dev/null
sleep 3
pm2 ls
for p in 3011:auth 3012:boss 3013:attack 3014:raid-status 3015:admin; do
  echo "   ${p##*:}-service: $(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${p%%:*}/api/${p##*:}/health")"
done
echo "   nginx :8080 → $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/play)"
echo "deploy เสร็จ"
REMOTE
