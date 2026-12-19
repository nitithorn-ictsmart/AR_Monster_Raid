-- AR Monster Raid schema (PostgreSQL 16+). รันซ้ำได้ (idempotent)
-- PostgreSQL เก็บข้อมูลหลัก + log ส่วน HP/อันดับแบบเรียลไทม์อยู่ใน Redis

CREATE TABLE IF NOT EXISTS employees (
  id             SERIAL PRIMARY KEY,
  employee_code  VARCHAR(32)  NOT NULL UNIQUE,
  display_name   VARCHAR(100) NOT NULL,
  department     VARCHAR(100),
  role           VARCHAR(16)  NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'admin')),
  password_hash  TEXT,                       -- บังคับเฉพาะ admin (scrypt)
  is_active      BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bosses (
  id              SERIAL PRIMARY KEY,
  name            VARCHAR(100) NOT NULL,
  description     TEXT,
  max_hp          BIGINT       NOT NULL CHECK (max_hp > 0),
  time_limit_sec  INTEGER      NOT NULL DEFAULT 600 CHECK (time_limit_sec > 0),
  model_url       TEXT         NOT NULL,     -- .glb
  mind_url        TEXT         NOT NULL,     -- MindAR target .mind
  reward_text     TEXT,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS quizzes (
  id            SERIAL PRIMARY KEY,
  question      TEXT        NOT NULL,
  choices       JSONB       NOT NULL CHECK (jsonb_typeof(choices) = 'array' AND jsonb_array_length(choices) BETWEEN 2 AND 6),
  answer_index  SMALLINT    NOT NULL CHECK (answer_index >= 0),
  skill         VARCHAR(16) NOT NULL DEFAULT 'critical' CHECK (skill IN ('critical', 'ultimate', 'overdrive', 'rally')),
  is_active     BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS raids (
  id          SERIAL PRIMARY KEY,
  boss_id     INTEGER     NOT NULL REFERENCES bosses(id),
  status      VARCHAR(16) NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'victory', 'failed', 'stopped')),
  max_hp      BIGINT      NOT NULL,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at     TIMESTAMPTZ NOT NULL,
  ended_at    TIMESTAMPTZ,
  final_hp    BIGINT
);
-- มี raid ที่ running ได้ครั้งละ 1 รอบเท่านั้น
CREATE UNIQUE INDEX IF NOT EXISTS raids_one_running ON raids ((status)) WHERE status = 'running';

CREATE TABLE IF NOT EXISTS damage_logs (
  id           BIGSERIAL PRIMARY KEY,
  raid_id      INTEGER     NOT NULL REFERENCES raids(id),
  employee_id  INTEGER     NOT NULL REFERENCES employees(id),
  kind         VARCHAR(16) NOT NULL CHECK (kind IN ('tap', 'critical', 'ultimate', 'overdrive', 'rally')),
  hits         INTEGER     NOT NULL DEFAULT 1 CHECK (hits > 0),
  damage       INTEGER     NOT NULL CHECK (damage >= 0),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS damage_logs_raid_emp ON damage_logs (raid_id, employee_id);

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id           BIGSERIAL PRIMARY KEY,
  raid_id      INTEGER     NOT NULL REFERENCES raids(id),
  employee_id  INTEGER     NOT NULL REFERENCES employees(id),
  quiz_id      INTEGER     NOT NULL REFERENCES quizzes(id),
  is_correct   BOOLEAN     NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quiz_attempts_raid_emp ON quiz_attempts (raid_id, employee_id);

CREATE TABLE IF NOT EXISTS cheat_flags (
  id           BIGSERIAL PRIMARY KEY,
  raid_id      INTEGER     REFERENCES raids(id),
  employee_id  INTEGER     REFERENCES employees(id),
  reason       VARCHAR(64) NOT NULL,
  meta         JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cheat_flags_raid ON cheat_flags (raid_id);

-- v1.1: สกิลใหม่ overdrive / rally (DB ที่สร้างไว้แล้วต้องขยาย CHECK) รันซ้ำได้ ไม่กระทบข้อมูลเดิม
ALTER TABLE quizzes DROP CONSTRAINT IF EXISTS quizzes_skill_check;
ALTER TABLE quizzes ADD CONSTRAINT quizzes_skill_check CHECK (skill IN ('critical', 'ultimate', 'overdrive', 'rally'));
ALTER TABLE damage_logs DROP CONSTRAINT IF EXISTS damage_logs_kind_check;
ALTER TABLE damage_logs ADD CONSTRAINT damage_logs_kind_check CHECK (kind IN ('tap', 'critical', 'ultimate', 'overdrive', 'rally'));

-- v1.2 ผู้เล่นเข้าเล่นด้วยการพิมพ์ชื่อ (ไม่ต้องมีรายชื่อพนักงานล่วงหน้า)
-- name_key = ชื่อแบบตัวพิมพ์เล็ก/ช่องว่างเดียว ใช้หาคนเดิมเมื่อกลับเข้ามาใหม่ (ชื่อซ้ำ = คนเดียวกัน)
-- admin และพนักงานที่ import จาก CSV มี name_key เป็น NULL (ไม่ชนกัน)
ALTER TABLE employees ADD COLUMN IF NOT EXISTS name_key VARCHAR(100);
CREATE UNIQUE INDEX IF NOT EXISTS employees_name_key_uq ON employees (name_key);
