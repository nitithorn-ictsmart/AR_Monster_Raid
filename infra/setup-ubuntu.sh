#!/usr/bin/env bash
# ติดตั้ง VM ตาม Blueprint ข้อ 4 แบบอยู่ร่วมกับระบบอื่นบนเครื่องเดียวกันได้ (ไม่ทำ apt upgrade, ไม่แตะเว็บอื่น)
# คนรันต้องเป็นผู้ดูแล (ต้องใส่รหัส sudo เอง) รันซ้ำได้:
#   sudo UFW_ALLOW=22,80,8081 DOMAIN=raid.example.com bash setup-ubuntu.sh
# ต้องรันจากโฟลเดอร์ที่มี nginx/ar-raid และ backup-ar-raid.sh (deploy.sh --setup อัปโหลดไว้ให้)
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "ต้องรันด้วย sudo"; exit 1; }
cd "$(dirname "$0")"

APP_USER="${APP_USER:-arraid}"               # user ที่รันแอป (ไม่ใช่ root)
DEPLOY_USER="${DEPLOY_USER:-${SUDO_USER:-}}" # user ที่ใช้ deploy ผ่าน SSH (admin)
UFW_ALLOW="${UFW_ALLOW:-22}"                 # port ที่เปิดรับจากภายนอก คั่นด้วย , (ใส่ port ของระบบอื่นบนเครื่องด้วย)
DOMAIN="${DOMAIN:-}"

echo "== 1. แพ็กเกจ (ไม่ upgrade ทั้งเครื่อง เพื่อไม่กระทบระบบอื่น)"
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y nginx redis-server ufw curl ca-certificates rclone unattended-upgrades postgresql-client
# pg_dump ต้องเวอร์ชัน >= DB server (17)
pg_dump --version

echo "== 2. Node.js 22 + PM2"
node -v | grep -q '^v22' || { curl -fsSL https://deb.nodesource.com/setup_22.x | bash -; apt-get install -y nodejs; }
command -v pm2 >/dev/null || npm install -g pm2

echo "== 3. Redis: รับเฉพาะ localhost"
sed -i 's/^#\?\s*bind .*/bind 127.0.0.1 -::1/' /etc/redis/redis.conf
sed -i 's/^#\?\s*supervised .*/supervised systemd/' /etc/redis/redis.conf
systemctl enable redis-server
systemctl restart redis-server

echo "== 4. user $APP_USER + โฟลเดอร์"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --shell /bin/bash "$APP_USER"
install -d -o "$APP_USER" -g "$APP_USER" -m 750 /opt/ar-raid
install -d -o "$APP_USER" -g "$APP_USER" -m 755 /var/www/ar-raid
install -d -o "$APP_USER" -g "$APP_USER" -m 700 /var/backups/ar-raid
touch /var/log/ar-raid-backup.log && chown "$APP_USER" /var/log/ar-raid-backup.log

echo "== 5. สิทธิ์ deploy แบบจำกัด: $DEPLOY_USER สั่งงานในนาม $APP_USER ได้โดยไม่ต้องใส่รหัส (ไม่ได้สิทธิ์ root)"
if [[ -n "$DEPLOY_USER" && "$DEPLOY_USER" != root ]]; then
  echo "$DEPLOY_USER ALL=($APP_USER) NOPASSWD: ALL" > /etc/sudoers.d/ar-raid-deploy
  chmod 440 /etc/sudoers.d/ar-raid-deploy
  visudo -cf /etc/sudoers.d/ar-raid-deploy
fi

echo "== 6. Nginx site (127.0.0.1:8080 เข้าได้ผ่าน cloudflared เท่านั้น)"
SITE=/etc/nginx/sites-available/ar-raid
# เก็บค่าที่ allow-tunnel-host.sh เคยเพิ่มไว้ (LAN listen + set_real_ip_from) ก่อนเขียนทับ แล้วใส่กลับหลังติดตั้ง
KEEP_LISTEN=""; KEEP_REALIP=""
if [[ -f "$SITE" ]]; then
  KEEP_LISTEN=$(grep -oE 'listen [0-9.]+:8080;' "$SITE" | grep -v '127.0.0.1' | sort -u || true)
  KEEP_REALIP=$(grep -oE 'set_real_ip_from [0-9.]+;' "$SITE" | grep -v '127.0.0.1' | sort -u || true)
fi
install -m 644 nginx/ar-raid "$SITE"
while read -r l; do
  [[ -n "$l" ]] && sed -i "s/^\(\s*\)listen 127.0.0.1:8080;/&\n\1$l/" "$SITE"
done <<< "$KEEP_LISTEN" || true
while read -r l; do
  [[ -n "$l" ]] && sed -i "s/^\(\s*\)set_real_ip_from 127.0.0.1;/&\n\1$l/" "$SITE"
done <<< "$KEEP_REALIP" || true
[[ -n "$DOMAIN" ]] && sed -i "s/^\(\s*server_name\) .*/\1 $DOMAIN;/" /etc/nginx/sites-available/ar-raid
ln -sf /etc/nginx/sites-available/ar-raid /etc/nginx/sites-enabled/ar-raid
nginx -t
systemctl reload nginx

echo "== 7. Backup ทุกคืน 02:00"
install -m 755 backup-ar-raid.sh /usr/local/bin/backup-ar-raid.sh
echo "0 2 * * * $APP_USER /usr/local/bin/backup-ar-raid.sh >> /var/log/ar-raid-backup.log 2>&1" > /etc/cron.d/ar-raid-backup
chmod 644 /etc/cron.d/ar-raid-backup

echo "== 8. UFW: ปิด inbound ทุก port ยกเว้น: $UFW_ALLOW"
ufw default deny incoming
ufw default allow outgoing
for p in ${UFW_ALLOW//,/ }; do ufw allow "$p/tcp"; done
ufw --force enable
ufw status

echo "== 9. Security updates อัตโนมัติ"
dpkg-reconfigure -f noninteractive unattended-upgrades

echo "== 10. cloudflared"
if ! command -v cloudflared >/dev/null; then
  install -d -m 0755 /usr/share/keyrings
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
  echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" > /etc/apt/sources.list.d/cloudflared.list
  apt-get update && apt-get install -y cloudflared
fi

echo "== 11. PM2 ของ $APP_USER เปิดเองตอนบูต (แยกจาก PM2 ของ user อื่น)"
pm2 startup systemd -u "$APP_USER" --hp "/home/$APP_USER" >/dev/null
sudo -u "$APP_USER" -H pm2 install pm2-logrotate >/dev/null || true

echo
echo "ติดตั้งเสร็จ ขั้นต่อไป: สร้าง /opt/ar-raid/.env แล้ว deploy (bash infra/deploy.sh จากเครื่อง dev)"
echo "เมื่อได้ Cloudflare token: sudo cloudflared service install <TOKEN>"
