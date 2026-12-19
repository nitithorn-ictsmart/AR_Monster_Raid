'use strict';
// สร้างตาราง + บอส/ควิซเริ่มต้น + บัญชี admin (รันซ้ำได้)
//   node scripts/db-init.js          → production (ไม่มีพนักงานปลอม)
//   node scripts/db-init.js --dev    → + พนักงานปลอม E0001–E0300 (npm run db:init)
const fs = require('node:fs');
const path = require('node:path');
const { config, assertConfig, db, hashPassword } = require('@ar-raid/shared');

async function main() {
  assertConfig();
  const root = path.resolve(__dirname, '..');
  console.log(`เชื่อมต่อ ${config.db.host}:${config.db.port}/${config.db.database}`);
  await db.query(fs.readFileSync(path.join(root, 'db/schema.sql'), 'utf8'));
  console.log('✓ schema');
  if (!process.argv.includes('--no-seed')) {
    await db.query(fs.readFileSync(path.join(root, 'db/seed.sql'), 'utf8'));
    console.log('✓ seed (บอส + ควิซ)');
  }
  if (process.argv.includes('--dev')) {
    if (config.isProd) throw new Error('ห้ามใช้ --dev กับ NODE_ENV=production');
    await db.query(fs.readFileSync(path.join(root, 'db/seed-dev.sql'), 'utf8'));
    console.log('✓ seed-dev (พนักงานปลอม 300 คน)');
  }

  const code = process.env.ADMIN_CODE;
  const pass = process.env.ADMIN_PASSWORD;
  if (code && pass) {
    if (config.isProd && pass.length < 12) throw new Error('ADMIN_PASSWORD ต้องยาวอย่างน้อย 12 ตัวอักษรบน production');
    await db.query(
      `INSERT INTO employees (employee_code, display_name, department, role, password_hash)
       VALUES ($1, 'Admin', 'HR', 'admin', $2)
       ON CONFLICT (employee_code) DO UPDATE SET role = 'admin', password_hash = EXCLUDED.password_hash`,
      [code, hashPassword(pass)],
    );
    console.log(`✓ admin ${code}`);
  } else {
    console.log('! ข้ามการสร้าง admin (ไม่ได้ตั้ง ADMIN_CODE / ADMIN_PASSWORD)');
  }
  await db.closeDb();
}

main().catch(async (err) => {
  console.error('db-init ล้มเหลว:', err.message);
  await db.closeDb();
  process.exit(1);
});
