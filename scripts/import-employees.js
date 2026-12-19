'use strict';
// นำเข้ารายชื่อพนักงานจาก CSV (UTF-8): node scripts/import-employees.js employees.csv [--deactivate-missing]
// คอลัมน์: employee_code,display_name,department  (แถวแรกเป็นหัวตาราง)
// รหัสที่มีอยู่แล้วจะถูกอัปเดตชื่อ/แผนก แต่จะไม่แก้ role ของ admin
const fs = require('node:fs');
const { db } = require('@ar-raid/shared');

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('ระบุไฟล์ CSV: node scripts/import-employees.js employees.csv');
  const rows = parseCsv(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const [header, ...data] = rows;
  const idx = (n) => header.findIndex((h) => h.trim().toLowerCase() === n);
  const [ci, ni, di] = [idx('employee_code'), idx('display_name'), idx('department')];
  if (ci < 0 || ni < 0) throw new Error('ต้องมีคอลัมน์ employee_code และ display_name');

  const seen = new Set();
  const list = [];
  for (const [n, r] of data.entries()) {
    const code = (r[ci] || '').trim().toUpperCase();
    const name = (r[ni] || '').trim();
    if (!/^[A-Z0-9_-]{1,32}$/.test(code) || !name) { console.warn(`ข้ามแถว ${n + 2}: ข้อมูลไม่ถูกต้อง`); continue; }
    if (seen.has(code)) { console.warn(`ข้ามแถว ${n + 2}: รหัสซ้ำ ${code}`); continue; }
    seen.add(code);
    list.push([code, name.slice(0, 100), di >= 0 ? (r[di] || '').trim().slice(0, 100) || null : null]);
  }

  const { rowCount } = await db.query(
    `INSERT INTO employees (employee_code, display_name, department, is_active)
     SELECT * , true FROM unnest($1::varchar[], $2::varchar[], $3::varchar[])
     ON CONFLICT (employee_code) DO UPDATE SET display_name = EXCLUDED.display_name, department = EXCLUDED.department, is_active = true`,
    [list.map((x) => x[0]), list.map((x) => x[1]), list.map((x) => x[2])],
  );
  console.log(`✓ นำเข้า/อัปเดต ${rowCount} คน`);

  if (process.argv.includes('--deactivate-missing')) {
    const r = await db.query(
      `UPDATE employees SET is_active = false WHERE role = 'player' AND is_active AND NOT (employee_code = ANY($1::varchar[]))`,
      [list.map((x) => x[0])],
    );
    console.log(`✓ ปิดใช้งานรหัสที่ไม่อยู่ในไฟล์ ${r.rowCount} คน`);
  }
  await db.closeDb();
}

main().catch(async (err) => { console.error('นำเข้าไม่สำเร็จ:', err.message); await db.closeDb(); process.exit(1); });
