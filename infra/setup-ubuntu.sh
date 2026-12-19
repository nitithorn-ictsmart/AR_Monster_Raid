#!/usr/bin/env bash
# ติดตั้ง Ubuntu 24.04 VM ตาม Blueprint ข้อ 4 (รันครั้งแรกครั้งเดียว ด้วย sudo): sudo bash infra/setup-ubuntu.sh
# รันซ้ำได้ ไม่ทำลายของเดิม
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "ต้องรันด้วย sudo"; exit 1; }

APP_USER="${APP_USER:-arraid}"
LOCAL_PG="${LOCAL_PG:-no}"      # ค่าเริ่มต้น no: ใช้ PostgreSQL ที่อยู่อีกเครื่อง (ติดตั้งแค่ client ไว้ใช้ pg_dump)
PG_CLIENT_VER="${PG_CLIENT_VER:-17}"

echo "== 1. อัปเดตระบบ + แพ็กเกจพื้นฐาน"
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get upgrade -y
DEBIAN_FRONTEND=noninteractive apt-get install -y git ufw htop curl unzip ca-certificates gnupg nginx redis-server unattended-upgrades rclone

echo "== 2. PostgreSQL"
install -d /usr/share/postgresql-common/pgdg
curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(. /etc/os-release; echo "$VERSION_CODENAME")-pgdg main" \
  > /etc/apt/sources.list.d/pgdg.list
apt-get update
if [[ "$LOCAL_PG" == "yes" ]]; then
  DEBIAN_FRONTEND=noninteractive apt-get install -y "postgresql-$PG_CLIENT_VER"
else
  DEBIAN_FRONTEND=noninteractive apt-get install -y "postgresql-client-$PG_CLIENT_VER"
fi

echo "== 3. Node.js 22 LTS + PM2"
if ! command -v node >/dev/null || [[ "$(node -v)" != v22* ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
npm install -g pm2

echo "== 4. Timezone + NTP"
timedatectl set-timezone Asia/Bangkok
timedatectl set-ntp true

echo "== 5. Redis: bind localhost เท่านั้น"
sed -i 's/^#\?\s*bind .*/bind 127.0.0.1 -::1/' /etc/redis/redis.conf
sed -i 's/^#\?\s*supervised .*/supervised systemd/' /etc/redis/redis.conf
systemctl enable --now redis-server
systemctl restart redis-server

echo "== 6. ผู้ใช้ระบบ + โฟลเดอร์"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --shell /bin/bash "$APP_USER"
install -d -o "$APP_USER" -g "$APP_USER" /opt/ar-raid /var/www/ar-raid
install -d -o "$APP_USER" -g "$APP_USER" -m 700 /var/backups/ar-raid
touch /var/log/ar-raid-backup.log && chown "$APP_USER" /var/log/ar-raid-backup.log

echo "== 7. UFW: ปิดทุก inbound ยกเว้น SSH (5432/6379/3001-3005/8080 ไม่เปิดออกนอก)"
ufw default deny incoming
ufw default allow outgoing
if [[ -n "${SSH_ALLOW_FROM:-}" ]]; then
  ufw allow from "$SSH_ALLOW_FROM" to any port 22 proto tcp   # เช่น SSH_ALLOW_FROM=10.8.0.0/24 (VPN)
else
  ufw allow 22/tcp
fi
ufw --force enable

echo "== 8. SSH hardening: ปิด root login และ password login (ต้องตั้ง SSH key ก่อน!)"
if [[ "${HARDEN_SSH:-no}" == "yes" ]]; then
  cat > /etc/ssh/sshd_config.d/90-ar-raid.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
EOF
  systemctl reload ssh
else
  echo "   ข้าม (ตั้ง SSH key ให้เรียบร้อยแล้วรันซ้ำด้วย HARDEN_SSH=yes)"
fi

echo "== 9. Security updates อัตโนมัติ"
dpkg-reconfigure -f noninteractive unattended-upgrades

echo "== 10. cloudflared"
if ! command -v cloudflared >/dev/null; then
  install -d -m 0755 /usr/share/keyrings
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
  echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" > /etc/apt/sources.list.d/cloudflared.list
  apt-get update && apt-get install -y cloudflared
fi

echo "== 11. PM2 เปิดเองตอนบูต"
env PATH="$PATH:/usr/bin" pm2 startup systemd -u "$APP_USER" --hp "/home/$APP_USER"
sudo -u "$APP_USER" pm2 install pm2-logrotate || true

cat <<EOF

ติดตั้งเสร็จ ขั้นตอนต่อไป:
  1) วาง /opt/ar-raid/.env (chmod 600, owner $APP_USER) ตาม .env.example
  2) จากเครื่อง dev: bash infra/deploy.sh <user>@<vm>
  3) sudo cloudflared service install <TOKEN>
  4) ตั้ง cron backup: sudo crontab -u $APP_USER -e  →  0 2 * * * /usr/local/bin/backup-ar-raid.sh >> /var/log/ar-raid-backup.log 2>&1
EOF
