-- สร้าง user สิทธิ์จำกัดให้แอปใช้แทน postgres (รันครั้งเดียวด้วย superuser บน raid_db)
--   psql -h <DB_HOST> -p <DB_PORT> -U postgres -d raid_db -v app_pass="'รหัสผ่านใหม่'" -f db/create-app-user.sql
-- แล้วแก้ /opt/ar-raid/.env: DB_USER=raid_app, DB_PASSWORD=<รหัสผ่านใหม่>
-- หมายเหตุ: db-init (สร้าง/แก้ตาราง) ยังต้องรันด้วย postgres หรือ owner ของตาราง

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'raid_app') THEN
    CREATE ROLE raid_app LOGIN;
  END IF;
END $$;
ALTER ROLE raid_app WITH PASSWORD :app_pass;

REVOKE ALL ON DATABASE raid_db FROM PUBLIC;
GRANT CONNECT ON DATABASE raid_db TO raid_app;
GRANT USAGE ON SCHEMA public TO raid_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO raid_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO raid_app;
-- ตารางที่ต้องลบได้ (เฉพาะสคริปต์ล้างข้อมูล ซึ่งควรรันด้วย postgres) จึงไม่ให้สิทธิ์ DELETE/TRUNCATE
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE ON TABLES TO raid_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO raid_app;
