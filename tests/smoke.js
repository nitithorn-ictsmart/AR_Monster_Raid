'use strict';
// Smoke test ครบ flow: node tests/smoke.js [baseUrl]
// baseUrl ว่าง = เรียกแต่ละ service ตรง port (dev), ใส่ https://raid.x.com = ผ่าน Nginx/Tunnel
const WebSocket = require('ws');
require('@ar-raid/shared'); // โหลด .env (ADMIN_CODE / ADMIN_PASSWORD)
const BASE = process.argv[2] || '';
const url = (svc, port, path) => (BASE ? BASE + path : `http://127.0.0.1:${port}${path}`);
const OFF = Number(process.env.DEV_PORT_OFFSET ?? 100); // ตรงกับ scripts/dev-all.js
const P = { auth: 3001 + OFF, boss: 3002 + OFF, attack: 3003 + OFF, status: 3004 + OFF, admin: 3005 + OFF };

let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? '✓' : '✗'} ${msg}`); if (!cond) fails++; };

async function call(svc, path, { method = 'GET', token, body } = {}) {
  const res = await fetch(url(svc, P[svc], path), {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function main() {
  const adminCode = process.env.ADMIN_CODE;
  const adminPass = process.env.ADMIN_PASSWORD;
  if (!adminCode || !adminPass) throw new Error('ตั้ง ADMIN_CODE / ADMIN_PASSWORD ใน .env ก่อน');
  // --- auth
  let r = await call('auth', '/api/auth/login', { method: 'POST', body: { employeeCode: adminCode } });
  ok(r.status === 401 && r.body.error === 'password_required', 'admin ต้องใส่รหัสผ่าน');
  r = await call('auth', '/api/auth/login', { method: 'POST', body: { employeeCode: adminCode, password: adminPass } });
  ok(r.status === 200, 'admin login');
  const admin = r.body.token;
  r = await call('auth', '/api/auth/login', { method: 'POST', body: { employeeCode: 'e0001' } });
  ok(r.status === 200 && r.body.user.code === 'E0001', 'player login (ไม่สนตัวพิมพ์เล็ก/ใหญ่)');
  const p1 = r.body.token;
  r = await call('auth', '/api/auth/login', { method: 'POST', body: { employeeCode: 'E0002' } });
  const p2 = r.body.token;
  r = await call('auth', '/api/auth/login', { method: 'POST', body: { employeeCode: 'NOPE999' } });
  ok(r.status === 401, 'รหัสพนักงานผิดเข้าไม่ได้');
  r = await call('admin', '/api/admin/bosses', { token: p1 });
  ok(r.status === 403, 'player เข้า admin ไม่ได้');

  // --- เคลียร์ raid เก่า แล้วสร้างบอส HP น้อยไว้ทดสอบ
  await call('admin', '/api/admin/raid/stop', { method: 'POST', token: admin });
  r = await call('admin', '/api/admin/bosses', {
    method: 'POST', token: admin,
    body: { name: 'Smoke Boss', maxHp: 3000, timeLimitSec: 120, modelUrl: '/assets/boss/boss.glb', mindUrl: '/assets/targets/boss.mind', rewardText: 'test' },
  });
  ok(r.status === 201, 'สร้างบอส');
  const bossId = r.body.id;
  r = await call('attack', '/api/attack/session', { method: 'POST', token: p1 });
  ok(r.status === 409 && r.body.error === 'raid_not_active', 'ตีไม่ได้ก่อนเริ่ม raid');

  // --- WS จอทีวี
  const events = [];
  const wsUrl = BASE ? BASE.replace(/^http/, 'ws') + '/api/raid-status/ws' : `ws://127.0.0.1:${P.status}/api/raid-status/ws`;
  const ws = new WebSocket(wsUrl);
  ws.on('message', (m) => events.push(JSON.parse(m)));
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });

  r = await call('admin', '/api/admin/raid/start', { method: 'POST', token: admin, body: { bossId } });
  ok(r.status === 201, 'เริ่ม raid');
  const raidId = r.body.raidId;
  r = await call('admin', '/api/admin/raid/start', { method: 'POST', token: admin, body: { bossId } });
  ok(r.status === 409, 'เริ่มซ้อนไม่ได้');

  // --- tap
  r = await call('attack', '/api/attack/session', { method: 'POST', token: p1 });
  ok(r.status === 200 && r.body.nonce, 'เปิด session โจมตี');
  let nonce = r.body.nonce;
  r = await call('attack', '/api/attack/tap', { method: 'POST', token: p1, body: { nonce, taps: 5 } });
  ok(r.status === 200 && r.body.damage === 50 && r.body.hp === 2950, `tap 5 ครั้ง = 50 ดาเมจ (hp ${r.body.hp})`);
  const used = nonce; nonce = r.body.nonce;
  r = await call('attack', '/api/attack/tap', { method: 'POST', token: p1, body: { nonce: used, taps: 5 } });
  ok(r.status === 409 && r.body.error === 'bad_nonce', 'nonce ใช้ซ้ำไม่ได้');
  r = await call('attack', '/api/attack/session', { method: 'POST', token: p1 });
  nonce = r.body.nonce;
  r = await call('attack', '/api/attack/tap', { method: 'POST', token: p1, body: { nonce, taps: 999 } });
  ok(r.status === 200 && r.body.accepted <= 12, `bot ส่ง 999 taps → รับแค่ ${r.body.accepted}`);
  nonce = r.body.nonce;

  // --- skill ต้องชาร์จก่อน
  r = await call('attack', '/api/attack/skill', { method: 'POST', token: p1, body: { nonce, skill: 'ultimate' } });
  ok(r.status === 403 && r.body.error === 'no_charge', 'ใช้สกิลโดยไม่ชาร์จไม่ได้');
  nonce = r.body.nonce;

  // --- quiz → charge → skill (ลองจนกว่าจะได้คำตอบถูก โดยอ่านเฉลยจาก admin API)
  const { body: quizzes } = await call('admin', '/api/admin/quizzes', { token: admin });
  r = await call('boss', '/api/boss/quiz', { token: p1 });
  ok(r.status === 200 && r.body.answerIndex === undefined && !('answer_index' in r.body), 'ได้ควิซ (ไม่มีเฉลยติดมา)');
  const q = r.body;
  r = await call('boss', '/api/boss/quiz', { token: p1 });
  ok(r.status === 429, 'ควิซติด cooldown');
  const ans = quizzes.find((x) => x.id === q.quizId).answerIndex;
  r = await call('boss', '/api/boss/quiz/answer', { method: 'POST', token: p1, body: { quizId: q.quizId, answerIndex: ans } });
  ok(r.status === 200 && r.body.correct && r.body.charged, `ตอบถูก → ชาร์จ ${r.body.skill}`);
  r = await call('attack', '/api/attack/skill', { method: 'POST', token: p1, body: { nonce, skill: q.skill } });
  const skillDmg = q.skill === 'ultimate' ? 2000 : 500;
  ok(r.status === 200 && r.body.damage === skillDmg, `ใช้สกิล ${q.skill} = ${r.body.damage}`);
  nonce = r.body.nonce;

  // --- 2 คนรุมตีพร้อมกันจนบอสตาย
  const s2 = await call('attack', '/api/attack/session', { method: 'POST', token: p2 });
  let n2 = s2.body.nonce;
  let hp = r.body.hp;
  for (let i = 0; i < 60 && hp > 0; i++) {
    await new Promise((res) => setTimeout(res, 120));
    const [a, b] = await Promise.all([
      nonce && call('attack', '/api/attack/tap', { method: 'POST', token: p1, body: { nonce, taps: 3 } }),
      n2 && call('attack', '/api/attack/tap', { method: 'POST', token: p2, body: { nonce: n2, taps: 3 } }),
    ]);
    nonce = a?.body?.nonce; n2 = b?.body?.nonce;
    hp = Math.min(a?.body?.hp ?? Infinity, b?.body?.hp ?? Infinity);
    if (a?.status === 409 || b?.status === 409) break;
  }
  ok(hp === 0, `บอสตาย (hp ${hp})`);
  r = await call('attack', '/api/attack/session', { method: 'POST', token: p1 });
  ok(r.status === 409, 'ตีต่อหลัง victory ไม่ได้');

  await new Promise((res) => setTimeout(res, 1500));
  ok(events.some((e) => e.type === 'raid_start'), 'TV ได้ event raid_start');
  ok(events.some((e) => e.type === 'skill'), 'TV ได้ event skill');
  ok(events.some((e) => e.type === 'raid_end' && e.status === 'victory'), 'TV ได้ event victory');
  const last = events.filter((e) => e.type === 'snapshot').at(-1);
  ok(last && last.hp === 0 && last.top.length === 2, `snapshot สุดท้าย hp=0, top ${last?.top.length} คน`);
  ws.close();

  r = await call('admin', `/api/admin/raids/${raidId}/summary`, { token: admin });
  ok(r.status === 200 && r.body.raid.status === 'victory' && r.body.totals.damage === 3000,
    `สรุปผล: ${r.body.raid?.status}, ดาเมจรวม ${r.body.totals?.damage}, ${r.body.totals?.players} คน, flags ${r.body.cheat?.flags}`);
  ok(r.body.cheat.flags >= 2, 'บันทึก cheat flag (bot + skill ไม่ชาร์จ + nonce ซ้ำ)');

  console.log(fails ? `\n${fails} รายการไม่ผ่าน` : '\nผ่านทั้งหมด');
  process.exit(fails ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
