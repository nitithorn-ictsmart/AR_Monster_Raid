'use strict';
// ค่าทั้งหมดมาจาก .env เท่านั้น (ไม่มีรหัสผ่าน/host ฝังในโค้ด) ค่า default ในไฟล์นี้มีแค่ตัวเลขปรับสมดุลเกม
const path = require('node:path');
const fs = require('node:fs');
const dotenv = require('dotenv');

// โหลด .env ของ service ก่อน แล้วค่อยหาที่ root ของ repo/โปรเจกต์ (/opt/ar-raid/.env)
for (const p of [path.join(process.cwd(), '.env'), path.resolve(__dirname, '../../../.env')]) {
  if (fs.existsSync(p)) dotenv.config({ path: p, quiet: true });
}

const env = process.env;
const int = (v, d) => (v === undefined || v === '' ? d : Number.parseInt(v, 10));
const isProd = env.NODE_ENV === 'production';

const config = {
  isProd,
  db: {
    host: env.DB_HOST,
    port: int(env.DB_PORT),
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    max: int(env.DB_POOL_MAX, 10),
    // เปิดเมื่อ PostgreSQL ตั้ง SSL ไว้ (DB อยู่คนละเครื่อง ข้อมูลวิ่งผ่าน LAN)
    ssl: env.DB_SSL === 'true' ? { rejectUnauthorized: env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' } : undefined,
  },
  redisUrl: env.REDIS_URL || '',
  jwt: {
    secret: env.JWT_SECRET,
    expiresIn: env.JWT_EXPIRES_IN || '8h',
  },
  corsOrigins: (env.CORS_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean),
  tvDisplayKey: env.TV_DISPLAY_KEY || '',
  game: {
    tapDamage: int(env.TAP_DAMAGE, 10),
    maxTapsPerSec: int(env.MAX_TAPS_PER_SEC, 12),
    maxTapsPerRequest: int(env.MAX_TAPS_PER_REQUEST, 30),
    tapSendEveryMs: int(env.TAP_SEND_EVERY_MS, 1000),
    // สมดุล (19 ธ.ค. ยังไม่ได้ซ้อมจริง): คนแตะ ~5 ครั้ง/วิ x 10 = ~50 ดาเมจ/วิ/คน
    // Critical ≈ แตะ 20 วิ, Ultimate ≈ แตะ 100 วิ (ตอบควิซต้องคุ้มกว่าแตะเฉย ๆ ช่วงเดียวกัน)
    criticalDamage: int(env.CRITICAL_DAMAGE, 1000),
    ultimateDamage: int(env.ULTIMATE_DAMAGE, 5000),
    // บัฟ: ตัวคูณดาเมจแตะ (เช่น 3 = ดาเมจแตะ x3) บัฟหลายแบบ "บวกโบนัส" ไม่คูณกัน
    overdriveMult: int(env.OVERDRIVE_MULT, 3),
    overdriveSec: int(env.OVERDRIVE_SEC, 10), // ได้เพิ่ม ~1,000 ≈ Critical
    rallyMult: int(env.RALLY_MULT, 2),
    // Rally แรงตามจำนวนคน (150 คน x 50 x 8 วิ ≈ +60,000 ต่อครั้ง) จึงสั้นลงและ cooldown นานขึ้น
    rallySec: int(env.RALLY_SEC, 8),
    rallyCooldownSec: int(env.RALLY_COOLDOWN_SEC, 60),
    nonceTtlSec: int(env.NONCE_TTL_SEC, 120),
    quizCooldownSec: int(env.QUIZ_COOLDOWN_SEC, 15),
    chargeTtlSec: int(env.CHARGE_TTL_SEC, 120),
    playerNameTtlSec: int(env.PLAYER_NAME_TTL_HOURS, 24) * 3600, // จองชื่อผู้เล่นไว้นานเท่านี้หลังเข้าเล่นครั้งล่าสุด
    broadcastMs: int(env.BROADCAST_MS, 250),
  },
};

function assertConfig() {
  const required = ['DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME', 'JWT_SECRET'];
  if (isProd) required.push('REDIS_URL', 'CORS_ORIGIN', 'TV_DISPLAY_KEY');
  const missing = required.filter((k) => !env[k]);
  if (isProd && env.JWT_SECRET && env.JWT_SECRET.length < 32) missing.push('JWT_SECRET (ต้องยาว >= 32 ตัวอักษร)');
  if (isProd && env.TV_DISPLAY_KEY && env.TV_DISPLAY_KEY.length < 16) missing.push('TV_DISPLAY_KEY (ต้องยาว >= 16 ตัวอักษร)');
  if (missing.length) throw new Error('ตั้งค่าใน .env ไม่ครบ: ' + missing.join(', '));
}

module.exports = { config, assertConfig };
