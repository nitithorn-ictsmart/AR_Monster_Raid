#!/usr/bin/env bash
# Deploy จากเครื่อง dev (Git Bash / Linux) ขึ้น Ubuntu VM ผ่าน SSH
#   bash infra/deploy.sh <ssh-user>@<vm-host> [domain]
# ต้องมี: รัน infra/setup-ubuntu.sh บน VM ไว้แล้ว, /opt/ar-raid/.env อยู่บน VM แล้ว, ssh-user ใช้ sudo ได้
# ไม่ส่ง .env / node_modules ขึ้นไป (VM จะติดตั้ง dependency เอง)
set -euo pipefail

TARGET="${1:?ใช้: bash infra/deploy.sh user@host [domain]}"
DOMAIN="${2:-}"
APP_USER="${APP_USER:-arraid}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STAMP="$(date +%Y%m%d_%H%M%S)"
PKG="ar-raid-$STAMP.tgz"

echo "== 1. build frontend"
(cd "$ROOT/web" && npm run build)

echo "== 2. แพ็กไฟล์"
tar -czf "/tmp/$PKG" -C "$ROOT" \
  --exclude='node_modules' --exclude='.env' --exclude='*.log' \
  package.json package-lock.json services db scripts infra web/dist

echo "== 3. ส่งขึ้น $TARGET"
scp "/tmp/$PKG" "$TARGET:/tmp/$PKG"
rm -f "/tmp/$PKG"

echo "== 4. ติดตั้งบน VM"
ssh -t "$TARGET" "sudo APP_USER='$APP_USER' PKG='$PKG' DOMAIN='$DOMAIN' DB_INIT='${DB_INIT:-0}' bash -s" <<'REMOTE'
set -euo pipefail
REL=/tmp/ar-raid-release
rm -rf "$REL" && mkdir -p "$REL"
tar -xzf "/tmp/$PKG" -C "$REL"
rm -f "/tmp/$PKG"

[[ -f /opt/ar-raid/.env ]] || { echo "ไม่พบ /opt/ar-raid/.env — สร้างจาก .env.example ก่อน"; exit 1; }
chown "$APP_USER:$APP_USER" /opt/ar-raid/.env && chmod 600 /opt/ar-raid/.env

# โค้ด backend
for d in services db scripts; do rm -rf "/opt/ar-raid/$d"; cp -a "$REL/$d" /opt/ar-raid/; done
cp "$REL/package.json" "$REL/package-lock.json" "$REL/infra/ecosystem.config.cjs" /opt/ar-raid/
chown -R "$APP_USER:$APP_USER" /opt/ar-raid
sudo -u "$APP_USER" bash -c 'cd /opt/ar-raid && npm ci --omit=dev --no-audit --no-fund'

# frontend (สลับโฟลเดอร์ทีเดียว ลดช่วงที่ไฟล์ไม่ครบ)
rm -rf /var/www/ar-raid/dist.new && cp -a "$REL/web/dist" /var/www/ar-raid/dist.new
rm -rf /var/www/ar-raid/dist.old && { [[ -d /var/www/ar-raid/dist ]] && mv /var/www/ar-raid/dist /var/www/ar-raid/dist.old || true; }
mv /var/www/ar-raid/dist.new /var/www/ar-raid/dist
chown -R www-data:www-data /var/www/ar-raid/dist

# nginx
cp "$REL/infra/nginx/ar-raid" /etc/nginx/sites-available/ar-raid
[[ -n "$DOMAIN" ]] && sed -i "s/server_name .*/server_name $DOMAIN;/" /etc/nginx/sites-available/ar-raid
ln -sf /etc/nginx/sites-available/ar-raid /etc/nginx/sites-enabled/ar-raid
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

# backup script
install -m 755 "$REL/infra/backup-ar-raid.sh" /usr/local/bin/backup-ar-raid.sh

# DB migration: schema อยู่ใน DB แล้ว และ raid_app ไม่มีสิทธิ์สร้างตาราง จึงรันเฉพาะเมื่อสั่ง
# (DB_INIT=1 bash infra/deploy.sh ... โดย .env บน VM ต้องเป็น user postgres ชั่วคราว)
if [[ "${DB_INIT:-0}" == "1" ]]; then
  sudo -u "$APP_USER" bash -c 'cd /opt/ar-raid && NODE_ENV=production node scripts/db-init.js'
fi
# reload PM2 แบบไม่ดับ
sudo -u "$APP_USER" bash -c 'cd /opt/ar-raid && pm2 startOrReload ecosystem.config.cjs --update-env && pm2 save'

sleep 2
for p in 3001:auth 3002:boss 3003:attack 3004:raid-status 3005:admin; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${p%%:*}/api/${p##*:}/health" || true)
  echo "   ${p##*:}-service: $code"
done
code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/)
echo "   nginx /: $code"
rm -rf "$REL"
echo "deploy เสร็จ"
REMOTE
