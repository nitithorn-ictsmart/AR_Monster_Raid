#!/usr/bin/env bash
# /usr/local/bin/backup-ar-raid.sh (Blueprint ข้อ 8)
# อ่านค่า DB จาก /opt/ar-raid/.env จึงใช้ได้ทั้งตอน DB อยู่เครื่องเดียวกันและอยู่อีกเครื่อง
# หมายเหตุ: pg_dump ต้องเป็นเวอร์ชันเดียวกับ server หรือใหม่กว่า (server PG 17 → ติดตั้ง postgresql-client-17)
# cron: 0 2 * * * /usr/local/bin/backup-ar-raid.sh >> /var/log/ar-raid-backup.log 2>&1
set -euo pipefail

ENV_FILE="${ENV_FILE:-/opt/ar-raid/.env}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/ar-raid}"
KEEP_DAYS="${KEEP_DAYS:-14}"
RCLONE_REMOTE="${RCLONE_REMOTE:-}"   # เช่น nas:ar-raid-backups (ว่าง = ไม่ส่ง off-site)

get_env() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2-; }
: "${ENV_FILE:?}"; [[ -r "$ENV_FILE" ]] || { echo "อ่าน $ENV_FILE ไม่ได้"; exit 1; }
DB_HOST=$(get_env DB_HOST); DB_PORT=$(get_env DB_PORT); DB_USER=$(get_env DB_USER); DB_NAME=$(get_env DB_NAME)
export PGPASSWORD="$(get_env DB_PASSWORD)"

DATE=$(date +"%Y%m%d_%H%M")
FILE="$BACKUP_DIR/raid_${DATE}.backup"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

echo "[$(date -Is)] backup $DB_NAME@$DB_HOST:$DB_PORT → $FILE"
# 1. สำรองข้อมูล PostgreSQL (custom format ใช้ pg_restore ได้)
pg_dump -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -F c -f "$FILE" "$DB_NAME"
chmod 600 "$FILE"
# ตรวจว่าไฟล์อ่านได้จริง
pg_restore --list "$FILE" > /dev/null

# 2. ลบไฟล์เก่าที่เกิน KEEP_DAYS วัน
find "$BACKUP_DIR" -name "*.backup" -type f -mtime +"$KEEP_DAYS" -delete

# 3. ส่งต่อ Off-site Storage (NAS / S3 / Google Drive)
if [[ -n "$RCLONE_REMOTE" ]]; then
  rclone copy "$FILE" "$RCLONE_REMOTE/"
  echo "[$(date -Is)] off-site copy → $RCLONE_REMOTE"
fi
echo "[$(date -Is)] done ($(du -h "$FILE" | cut -f1))"

# กู้คืน: pg_restore -h HOST -p PORT -U USER -d raid_db --clean --if-exists /var/backups/ar-raid/raid_YYYYMMDD_HHMM.backup
