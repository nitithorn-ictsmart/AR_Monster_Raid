#!/usr/bin/env bash
# ให้ cloudflared ที่รันบน "เครื่องอื่นใน LAN" เข้า Nginx ของ Raid (:8080) ได้ โดยรับเฉพาะ IP ของเครื่องนั้น
# ใช้: sudo bash allow-tunnel-host.sh <IP เครื่องที่รัน cloudflared>
# แล้วที่ Cloudflare ตั้ง route เป็น http://<IP ของ VM นี้>:8080
set -euo pipefail
HOST_IP="${1:?ใส่ IP เครื่องที่รัน cloudflared}"
[[ "$HOST_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "IP ไม่ถูกต้อง"; exit 1; }
SITE=/etc/nginx/sites-available/ar-raid
LAN_IP=$(ip -4 route get "$HOST_IP" | sed -n 's/.* src \([0-9.]*\).*/\1/p')
[[ -n "$LAN_IP" ]] || { echo "หา IP ของ VM ไม่เจอ"; exit 1; }

grep -q "listen $LAN_IP:8080;" "$SITE" || sed -i "s/^\(\s*\)listen 127.0.0.1:8080;/&\n\1listen $LAN_IP:8080;/" "$SITE"
grep -q "set_real_ip_from $HOST_IP;" "$SITE" || sed -i "s/^\(\s*\)set_real_ip_from 127.0.0.1;/&\n\1set_real_ip_from $HOST_IP;/" "$SITE"
nginx -t
systemctl reload nginx
ufw allow from "$HOST_IP" to any port 8080 proto tcp
echo "เสร็จ: Cloudflare route → http://$LAN_IP:8080 (รับเฉพาะจาก $HOST_IP)"
