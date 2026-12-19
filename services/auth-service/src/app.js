'use strict';
// Auth Service :3011: ผู้เล่นเข้าด้วยชื่อ (/join) | admin ล็อกอินด้วยรหัส + รหัสผ่าน (/login) แล้วออก JWT
const crypto = require('node:crypto');
const {
  createApp, finalize, listen, db, getStore, keys: K, signToken, requireAuth,
  verifyPassword, strField, HttpError, log,
} = require('@ar-raid/shared');

const MAX_FAILS = 10;
const NAME_MAX = 30;
const NAME_RE = /^[\p{L}\p{M}\p{N} ._-]+$/u; // ไทย/อังกฤษ/ตัวเลข ไม่มีสัญลักษณ์แปลก ๆ หรืออีโมจิ
const FAIL_WINDOW_SEC = 300;

function buildApp() {
  const app = createApp('auth');

  app.post('/api/auth/login', async (req, res) => {
    const code = strField(req.body?.employeeCode, 'รหัสพนักงาน', { max: 32 }).toUpperCase();
    const store = getStore();
    const failKey = K.loginFail(code);
    if (Number(await store.get(failKey)) >= MAX_FAILS) {
      throw new HttpError(429, 'too_many_attempts', 'พยายามเข้าสู่ระบบบ่อยเกินไป กรุณารอ 5 นาที');
    }

    const { rows } = await db.query(
      `SELECT id, employee_code, display_name, department, role, password_hash
         FROM employees WHERE employee_code = $1 AND is_active`,
      [code],
    );
    const emp = rows[0];
    const ok = emp && (emp.role !== 'admin' || verifyPassword(req.body?.password, emp.password_hash));
    if (!ok) {
      if (emp?.role === 'admin' && !req.body?.password) {
        throw new HttpError(401, 'password_required', 'บัญชีผู้ดูแลต้องใส่รหัสผ่าน');
      }
      if ((await store.incr(failKey)) === 1) await store.expire(failKey, FAIL_WINDOW_SEC);
      log.warn('login failed', { code, ip: req.ip });
      throw new HttpError(401, 'invalid_login', 'รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง');
    }

    await store.del(failKey);
    res.json({
      token: signToken(emp),
      user: { id: emp.id, code: emp.employee_code, name: emp.display_name, department: emp.department, role: emp.role },
    });
  });

  // ผู้เล่น: พิมพ์ชื่อแล้วเข้าเล่นได้เลย ชื่อเดิม (ไม่สนตัวพิมพ์เล็ก/ใหญ่และช่องว่างซ้ำ) = คนเดิม ดาเมจสะสมต่อ
  app.post('/api/auth/join', async (req, res) => {
    const name = strField(req.body?.name, 'ชื่อ', { min: 2, max: 60 }).normalize('NFC').replace(/\s+/g, ' ');
    if (name.length > NAME_MAX || !NAME_RE.test(name)) {
      throw new HttpError(400, 'invalid_name', `ชื่อต้องยาว 2–${NAME_MAX} ตัว ใช้ได้เฉพาะตัวอักษร ตัวเลข ช่องว่าง และ . _ -`);
    }
    const key = name.toLowerCase();
    const code = 'P' + crypto.randomBytes(5).toString('hex').toUpperCase(); // ใช้เฉพาะตอนสร้างคนใหม่
    const { rows } = await db.query(
      `INSERT INTO employees (employee_code, display_name, role, name_key) VALUES ($1, $2, 'player', $3)
       ON CONFLICT (name_key) DO UPDATE SET name_key = EXCLUDED.name_key
       RETURNING id, employee_code, display_name, department, role, is_active`,
      [code, name, key],
    );
    const emp = rows[0];
    if (!emp.is_active) throw new HttpError(403, 'disabled', 'ชื่อนี้ถูกปิดการใช้งาน');
    res.json({
      token: signToken(emp),
      user: { id: emp.id, code: emp.employee_code, name: emp.display_name, department: emp.department, role: emp.role },
    });
  });

  app.get('/api/auth/me', requireAuth(), (req, res) => res.json({ user: req.user }));

  return finalize(app);
}

function start(port) {
  const server = listen(buildApp(), port, 'auth-service');
  return { server, close: () => new Promise((r) => server.close(r)) };
}

module.exports = { buildApp, start };
