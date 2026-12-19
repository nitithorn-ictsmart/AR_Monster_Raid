'use strict';
// Auth Service :3001: ล็อกอินด้วยรหัสพนักงาน (admin ต้องใส่รหัสผ่าน) แล้วออก JWT
const {
  createApp, finalize, listen, db, getStore, keys: K, signToken, requireAuth,
  verifyPassword, strField, HttpError, log,
} = require('@ar-raid/shared');

const MAX_FAILS = 10;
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

  app.get('/api/auth/me', requireAuth(), (req, res) => res.json({ user: req.user }));

  return finalize(app);
}

function start(port) {
  const server = listen(buildApp(), port, 'auth-service');
  return { server, close: () => new Promise((r) => server.close(r)) };
}

module.exports = { buildApp, start };
