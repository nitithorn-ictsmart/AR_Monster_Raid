'use strict';
// Smoke test ครบ flow: node tests/smoke.js [baseUrl]
// baseUrl ว่าง = เรียกแต่ละ service ตรง port (dev), ใส่ https://raid.x.com = ผ่าน Nginx/Tunnel
const WebSocket = require('ws');
const { config } = require('@ar-raid/shared'); // โหลด .env (ADMIN_CODE / ADMIN_PASSWORD)
const G = config.game; // ตัวเลขสกิลต้องตรงกับ Server (ทดสอบผ่านโดเมนจริงต้องใช้ค่าเดียวกับบน VM)
const BOSS_HP = G.ultimateDamage + 1000; // พอให้ ultimate ไม่ฆ่าบอสก่อนทดสอบบัฟ
const BASE = process.argv[2] || '';
const url = (svc, port, path) => (BASE ? BASE + path : `http://127.0.0.1:${port}${path}`);
const P = { auth: 3011, boss: 3012, attack: 3013, status: 3014, admin: 3015 }; // ตรงกับ infra/ecosystem.config.cjs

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
  // ผู้เล่นเข้าด้วยชื่อ (ไม่อยู่ใน DB) ชื่อของรอบทดสอบนี้ไม่ซ้ำกับรอบก่อน
  const run = Date.now().toString(36);
  const dev = (n) => `smoke-device-${run}-${n}`.padEnd(20, 'x');
  const join = async (name, device) => (await call('auth', '/api/auth/join', { method: 'POST', body: { name, deviceKey: device } }));
  r = await join(`Smoke P1 ${run}`, dev(1));
  ok(r.status === 200 && r.body.user.role === 'player' && r.body.user.id >= 1000000, 'ผู้เล่นเข้าด้วยชื่อ');
  const p1 = r.body.token;
  const p1Id = r.body.user.id;
  r = await join(`Smoke P2 ${run}`, dev(2));
  const p2 = r.body.token;
  r = await call('auth', '/api/auth/login', { method: 'POST', body: { employeeCode: 'E0001' } });
  ok(r.status === 401, 'ผู้เล่นล็อกอินด้วยรหัสพนักงานไม่ได้แล้ว (เฉพาะ admin)');
  r = await call('admin', '/api/admin/bosses', { token: p1 });
  ok(r.status === 403, 'player เข้า admin ไม่ได้');

  // --- เคลียร์ raid เก่า แล้วสร้างบอส HP น้อยไว้ทดสอบ
  await call('admin', '/api/admin/raid/stop', { method: 'POST', token: admin });
  r = await call('admin', '/api/admin/bosses', {
    method: 'POST', token: admin,
    body: { name: 'Smoke Boss', maxHp: BOSS_HP, timeLimitSec: 120, modelUrl: '/assets/boss/boss.glb', mindUrl: '/assets/targets/boss.mind', rewardText: 'test' },
  });
  ok(r.status === 201, 'สร้างบอส');
  const bossId = r.body.id;
  r = await call('attack', '/api/attack/session', { method: 'POST', token: p1 });
  ok(r.status === 409 && r.body.error === 'raid_not_active', 'ตีไม่ได้ก่อนเริ่ม raid');

  // --- WS จอทีวี
  const events = [];
  const wsBase = BASE ? BASE.replace(/^http/, 'ws') : `ws://127.0.0.1:${P.status}`;
  const wsUrl = `${wsBase}/api/raid-status/ws?key=${encodeURIComponent(process.env.TV_DISPLAY_KEY || '')}`;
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
  ok(r.status === 200 && r.body.damage === 50 && r.body.hp === BOSS_HP - 50, `tap 5 ครั้ง = 50 ดาเมจ (hp ${r.body.hp})`);
  const used = nonce; nonce = r.body.nonce;
  r = await call('attack', '/api/attack/tap', { method: 'POST', token: p1, body: { nonce: used, taps: 5 } });
  ok(r.status === 409 && r.body.error === 'bad_nonce', 'nonce ใช้ซ้ำไม่ได้');
  r = await call('attack', '/api/attack/session', { method: 'POST', token: p1 });
  nonce = r.body.nonce;
  r = await call('attack', '/api/attack/tap', { method: 'POST', token: p1, body: { nonce, taps: 999 } });
  ok(r.status === 200 && r.body.accepted <= 12, `bot ส่ง 999 taps → รับแค่ ${r.body.accepted}`);
  nonce = r.body.nonce;

  // --- ชื่อผู้เล่นห้ามซ้ำ (เครื่องเดิมกลับมาใช้ชื่อเดิมได้)
  r = await join(`  smoke p1 ${run.toUpperCase()}  `, dev(9));
  ok(r.status === 409 && r.body.error === 'name_taken', 'ชื่อซ้ำกับคนอื่น (ไม่สนตัวพิมพ์/ช่องว่าง) เข้าไม่ได้');
  r = await join(`Smoke P1 ${run}`, dev(1));
  ok(r.status === 200 && r.body.user.id === p1Id, 'เครื่องเดิมกลับมาใช้ชื่อเดิมได้ (id เดิม)');
  r = await join('a', dev(3));
  ok(r.status === 400, 'ชื่อสั้นเกินไปไม่ได้');
  r = await join('<script>', dev(3));
  ok(r.status === 400, 'ชื่อมีสัญลักษณ์แปลกไม่ได้');
  r = await join(`ต้น ฝ่ายขาย ${run}`, dev(3));
  ok(r.status === 200, 'ชื่อภาษาไทยได้');
  r = await call('auth', '/api/auth/join', { method: 'POST', body: { name: `NoDevice ${run}` } });
  ok(r.status === 400, 'ต้องมี deviceKey');

  // --- หยุดชั่วคราว / ดำเนินการต่อ (HP และเวลาที่เหลือต้องไม่เปลี่ยนระหว่างหยุด)
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  const lastSnap = () => events.filter((e) => e.type === 'snapshot').at(-1);
  r = await call('admin', '/api/admin/raid/resume', { method: 'POST', token: admin });
  ok(r.status === 409, 'ดำเนินการต่อไม่ได้ถ้ายังไม่ได้หยุด');
  r = await call('admin', '/api/admin/raid/pause', { method: 'POST', token: admin });
  ok(r.status === 200, 'หยุดชั่วคราว');
  await sleep(900);
  const pausedSnap = lastSnap();
  ok(pausedSnap?.status === 'paused' && pausedSnap.remainingMs > 0, `snapshot status=paused, เหลือ ${pausedSnap?.remainingMs} ms`);
  r = await call('attack', '/api/attack/tap', { method: 'POST', token: p1, body: { nonce, taps: 3 } });
  ok(r.status === 409 && r.body.error === 'raid_not_active' && r.body.status === 'paused', 'ตีไม่ได้ระหว่างหยุดชั่วคราว');
  r = await call('admin', '/api/admin/raid/start', { method: 'POST', token: admin, body: { bossId } });
  ok(r.status === 409 && r.body.error === 'raid_paused', 'เริ่มรอบใหม่ไม่ได้ระหว่างหยุดชั่วคราว');
  await sleep(1200);
  ok(lastSnap()?.remainingMs === pausedSnap.remainingMs && lastSnap()?.hp === pausedSnap.hp, 'ระหว่างหยุด เวลาที่เหลือและ HP ไม่เปลี่ยน');
  r = await call('admin', '/api/admin/raid/resume', { method: 'POST', token: admin });
  ok(r.status === 200, 'ดำเนินการต่อ');
  await sleep(700);
  const resumed = lastSnap();
  ok(resumed?.status === 'running' && Math.abs((resumed.endsAt - Date.now()) - pausedSnap.remainingMs) < 3000, 'หลังดำเนินการต่อ เวลานับต่อจากที่เหลือ');
  ok(events.some((e) => e.type === 'raid_pause') && events.some((e) => e.type === 'raid_resume'), 'TV ได้ event pause/resume');
  r = await call('attack', '/api/attack/session', { method: 'POST', token: p1 });
  ok(r.status === 200, 'หลังดำเนินการต่อ เปิด session ใหม่ได้');
  nonce = r.body.nonce;

  // --- skill ต้องชาร์จก่อน
  r = await call('attack', '/api/attack/skill', { method: 'POST', token: p1, body: { nonce, skill: 'ultimate' } });
  ok(r.status === 403 && r.body.error === 'no_charge', 'ใช้สกิลโดยไม่ชาร์จไม่ได้');
  nonce = r.body.nonce;

  // --- quiz → charge → skill (อ่านเฉลยจาก admin API) ควิซมี cooldown ต่อคน จึงใช้พนักงานคนละคนต่อสกิล
  const { body: quizzes } = await call('admin', '/api/admin/quizzes', { token: admin });
  ok(quizzes.filter((x) => x.isActive).length >= 30, `มีควิซอย่างน้อย 30 ข้อ (${quizzes.length})`);
  for (const sk of ['critical', 'ultimate', 'overdrive', 'rally']) {
    ok(quizzes.filter((x) => x.skill === sk && x.isActive).length >= 6, `ควิซสกิล ${sk} มีอย่างน้อย 6 ข้อ`);
  }
  const login = async (n) => (await join(`Smoke P${n} ${run}`, dev(n))).body.token;
  const charge = async (token, skill) => {
    const q = await call('boss', `/api/boss/quiz?skill=${skill}`, { token });
    if (q.status !== 200 || q.body.skill !== skill) return { q };
    const ans = quizzes.find((x) => x.id === q.body.quizId).answerIndex;
    const a = await call('boss', '/api/boss/quiz/answer', { method: 'POST', token, body: { quizId: q.body.quizId, answerIndex: ans } });
    return { q, a };
  };

  r = await call('boss', '/api/boss/quiz?skill=nope', { token: p1 });
  ok(r.status === 400, 'ขอควิซของสกิลที่ไม่มีไม่ได้');
  let c = await charge(p1, 'ultimate');
  ok(c.q.status === 200 && c.q.body.answerIndex === undefined && !('answer_index' in c.q.body), 'ได้ควิซของสกิลที่เลือก (ไม่มีเฉลยติดมา)');
  r = await call('boss', '/api/boss/quiz?skill=ultimate', { token: p1 });
  ok(r.status === 429, 'ควิซติด cooldown');
  ok(c.a.status === 200 && c.a.body.correct && c.a.body.charged, `ตอบถูก → ชาร์จ ${c.a.body.skill}`);
  r = await call('attack', '/api/attack/skill', { method: 'POST', token: p1, body: { nonce, skill: 'ultimate' } });
  ok(r.status === 200 && r.body.damage === G.ultimateDamage, `ใช้สกิล ultimate = ${r.body.damage}`);
  nonce = r.body.nonce;

  // --- สกิลบัฟ: Overdrive (ส่วนตัว x3) → Rally (ทีม x2) ซ้อนกันแบบบวกโบนัส = x4
  const [p3, p4, p5] = [await login(3), await login(4), await login(5)];
  const [s3, s4, s5] = await Promise.all([p3, p4, p5].map((t) => call('attack', '/api/attack/session', { method: 'POST', token: t })));
  let n3 = s3.body.nonce; let n4 = s4.body.nonce; let n5 = s5.body.nonce;
  c = await charge(p3, 'overdrive');
  ok(c.a?.body.charged && c.a.body.skill === 'overdrive', 'ตอบควิซถูก → ชาร์จ overdrive');
  r = await call('attack', '/api/attack/skill', { method: 'POST', token: p3, body: { nonce: n3, skill: 'overdrive' } });
  ok(r.status === 200 && r.body.damage === 0 && r.body.mult === 3 && r.body.until > Date.now(), `ใช้ overdrive → ดาเมจแตะ x${r.body.mult}`);
  n3 = r.body.nonce;
  r = await call('attack', '/api/attack/tap', { method: 'POST', token: p3, body: { nonce: n3, taps: 5 } });
  ok(r.status === 200 && r.body.mult === 3 && r.body.damage === 150, `แตะ 5 ครั้งตอน overdrive = ${r.body.damage} (คาดไว้ 150)`);
  n3 = r.body.nonce;
  r = await call('attack', '/api/attack/tap', { method: 'POST', token: p4, body: { nonce: n4, taps: 5 } });
  ok(r.status === 200 && r.body.mult === 1 && r.body.damage === 50, 'overdrive ไม่ส่งผลกับคนอื่น');
  n4 = r.body.nonce;

  c = await charge(p4, 'rally');
  ok(c.a?.body.charged && c.a.body.skill === 'rally', 'ตอบควิซถูก → ชาร์จ rally');
  r = await call('attack', '/api/attack/skill', { method: 'POST', token: p4, body: { nonce: n4, skill: 'rally' } });
  ok(r.status === 200 && r.body.mult === 2 && r.body.until > Date.now() && r.body.cooldownUntil > r.body.until, 'ใช้ rally → ทีมแตะ x2 และมี cooldown');
  n4 = r.body.nonce;
  await new Promise((res) => setTimeout(res, 500)); // ให้พ้นช่วงจำกัดอัตราแตะ ไม่งั้นรับไม่ครบ 5 ครั้ง
  r = await call('attack', '/api/attack/tap', { method: 'POST', token: p3, body: { nonce: n3, taps: 5 } });
  ok(r.status === 200 && r.body.mult === 4 && r.body.damage === 200, `overdrive + rally = x${r.body.mult} (แตะ 5 ครั้ง = ${r.body.damage})`);
  n3 = r.body.nonce;

  c = await charge(p5, 'rally');
  ok(c.a?.body.charged, 'คนที่ 3 ชาร์จ rally');
  r = await call('attack', '/api/attack/skill', { method: 'POST', token: p5, body: { nonce: n5, skill: 'rally' } });
  ok(r.status === 409 && r.body.error === 'rally_cooldown' && typeof r.body.nonce === 'string', 'rally ซ้ำช่วง cooldown ไม่ได้ (ได้ nonce ใหม่กลับมา)');
  n5 = r.body.nonce;
  await new Promise((res) => setTimeout(res, 600));
  const snapNow = events.filter((e) => e.type === 'snapshot').at(-1);
  ok(snapNow?.rallyUntil > Date.now(), 'snapshot จอทีวีมี rallyUntil ระหว่างที่ rally ทำงาน');

  // --- 2 คนรุมตีพร้อมกันจนบอสตาย
  const s2 = await call('attack', '/api/attack/session', { method: 'POST', token: p2 });
  let n2 = s2.body.nonce;
  let hp = 1;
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
  ok(events.some((e) => e.type === 'skill' && e.skill === 'ultimate'), 'TV ได้ event skill');
  ok(events.some((e) => e.type === 'skill' && e.skill === 'rally' && e.until && e.mult === 2), 'TV ได้ event rally');
  ok(events.some((e) => e.type === 'raid_end' && e.status === 'victory'), 'TV ได้ event victory');
  const last = events.filter((e) => e.type === 'snapshot').at(-1);
  ok(last && last.hp === 0 && last.top.length === 4, `snapshot สุดท้าย hp=0, top ${last?.top.length} คน`);
  ws.close();

  r = await call('admin', `/api/admin/raids/${raidId}/summary`, { token: admin });
  ok(r.status === 200 && r.body.raid.status === 'victory' && r.body.totals.damage === BOSS_HP,
    `สรุปผล: ${r.body.raid?.status}, ดาเมจรวม ${r.body.totals?.damage}, ${r.body.totals?.players} คน, flags ${r.body.cheat?.flags}`);
  ok(r.body.cheat.flags >= 2, 'บันทึก cheat flag (bot + skill ไม่ชาร์จ + nonce ซ้ำ)');

  // --- สิ้นสุดขณะหยุดชั่วคราว แล้วเริ่มรอบใหม่ได้ (HP รีเซ็ต)
  r = await call('admin', '/api/admin/raid/start', { method: 'POST', token: admin, body: { bossId } });
  ok(r.status === 201, 'เริ่มรอบใหม่หลังจบ');
  const raid2 = r.body.raidId;
  await call('admin', '/api/admin/raid/pause', { method: 'POST', token: admin });
  r = await call('admin', '/api/admin/raid/stop', { method: 'POST', token: admin });
  ok(r.status === 200, 'สิ้นสุดได้ขณะหยุดชั่วคราว');
  r = await call('admin', `/api/admin/raids/${raid2}/summary`, { token: admin });
  ok(r.body.raid?.status === 'stopped', `รอบที่สิ้นสุดบันทึกเป็น stopped (${r.body.raid?.status})`);
  r = await call('admin', '/api/admin/raid/resume', { method: 'POST', token: admin });
  ok(r.status === 409, 'ดำเนินการต่อรอบที่สิ้นสุดแล้วไม่ได้');
  r = await call('admin', '/api/admin/raid/start', { method: 'POST', token: admin, body: { bossId } });
  ok(r.status === 201 && r.body.raidId !== raid2, 'เริ่มรอบใหม่ได้ HP เต็มอีกครั้ง');
  await call('admin', '/api/admin/raid/stop', { method: 'POST', token: admin });

  console.log(fails ? `\n${fails} รายการไม่ผ่าน` : '\nผ่านทั้งหมด');
  process.exit(fails ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
