'use strict';
// Load test: จำลองพนักงาน N คนรุมตีบอสพร้อมกัน
//   node tests/load/raid-load.js [--players 300] [--seconds 60] [--base https://raid.x.com] [--bots 5]
// ไม่ใส่ --base = ยิงเข้า service ตรง ๆ (3011–3015)
// ตรวจ: latency, error, HP ไม่ติดลบ, ดาเมจรวม = HP ที่ลดลง = ยอดใน damage_logs, bot โดนจำกัด
require('@ar-raid/shared'); // โหลด .env (ADMIN_CODE / ADMIN_PASSWORD)
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1]]] : a), []));
const PLAYERS = Number(args.players || 300);
const SECONDS = Number(args.seconds || 60);
const BOTS = Number(args.bots || 5);
const BASE = args.base || '';
const PORT = { auth: 3011, boss: 3012, attack: 3013, 'raid-status': 3014, admin: 3015 }; // ตรงกับ infra/ecosystem.config.cjs
const url = (path) => {
  if (BASE) return BASE + path;
  const svc = path.split('?')[0].split('/')[2];
  return `http://127.0.0.1:${PORT[svc]}${path}`;
};

const lat = [];
const errors = {};
let requests = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, { token, body, method } = {}) {
  const t0 = performance.now();
  requests++;
  try {
    const res = await fetch(url(path), {
      method: method || (body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    lat.push(performance.now() - t0);
    let json = {};
    try { json = text ? JSON.parse(text) : {}; } catch { /* nginx html */ }
    if (!res.ok) errors[`${res.status} ${json.error || ''}`] = (errors[`${res.status} ${json.error || ''}`] || 0) + 1;
    return { status: res.status, body: json };
  } catch (err) {
    errors[`network ${err.cause?.code || err.message}`] = (errors[`network ${err.cause?.code || err.message}`] || 0) + 1;
    return { status: 0, body: {} };
  }
}

const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]?.toFixed(1); };

const RUN = Date.now().toString(36);

async function player(i, deadline, stats, isBot) {
  // ผู้เล่นเข้าด้วยชื่อ (ไม่ซ้ำกันทั้งในรอบและข้ามรอบ)
  const login = await call('/api/auth/join', { body: { name: `Load ${RUN} ${i + 1}`, deviceKey: `load-device-${RUN}-${i + 1}-xxxxxxxx` } });
  if (login.status !== 200) return;
  const token = login.body.token;
  let s = await call('/api/attack/session', { token, body: {} });
  let nonce = s.body.nonce;
  const every = s.body.tap?.sendEveryMs || 400; // รอบส่งที่ Server กำหนด
  await sleep(Math.random() * every);
  while (Date.now() < deadline && nonce) {
    // คนจริงแตะ 5–9 ครั้ง/วินาที ส่งทุกรอบที่ Server กำหนด / bot ส่ง 200 taps ทุก 100ms
    const taps = isBot ? 200 : Math.max(1, Math.round((every / 1000) * (5 + Math.random() * 4)));
    const r = await call('/api/attack/tap', { token, body: { nonce, taps } });
    if (r.status === 200) {
      stats.sent += taps; stats.accepted += r.body.accepted; stats.damage += r.body.damage;
      if (isBot) stats.botAccepted += r.body.accepted;
      nonce = r.body.nonce;
    } else if (r.status === 409 && r.body.error === 'raid_not_active') {
      break;
    } else {
      await sleep(500);
      s = await call('/api/attack/session', { token, body: {} });
      nonce = s.body.nonce;
    }
    await sleep(isBot ? 100 : every);
  }
}

async function main() {
  if (!process.env.ADMIN_CODE || !process.env.ADMIN_PASSWORD) throw new Error('ตั้ง ADMIN_CODE / ADMIN_PASSWORD ใน .env ก่อน');
  const admin = await call('/api/auth/login', { body: { employeeCode: process.env.ADMIN_CODE, password: process.env.ADMIN_PASSWORD } });
  const A = admin.body.token;
  await call('/api/admin/raid/stop', { token: A, body: {} });
  const boss = await call('/api/admin/bosses', {
    token: A,
    body: { name: `Load Test ${PLAYERS}p`, maxHp: 50_000_000, timeLimitSec: SECONDS + 60, modelUrl: '/assets/boss/boss.glb', mindUrl: '/assets/targets/boss.mind', rewardText: 'load test' },
  });
  const raid = await call('/api/admin/raid/start', { token: A, body: { bossId: boss.body.id } });
  console.log(`raid #${raid.body.raidId}: ${PLAYERS} ผู้เล่น (bot ${BOTS}) เป็นเวลา ${SECONDS}s → ${BASE || 'dev ports'}`);

  const stats = { sent: 0, accepted: 0, damage: 0, botAccepted: 0 };
  const deadline = Date.now() + SECONDS * 1000;
  const t0 = Date.now();
  const progress = setInterval(() => process.stdout.write(`\r  ${Math.round((Date.now() - t0) / 1000)}s  req=${requests}  p95=${pct(lat.slice(-2000), 95)}ms   `), 2000);
  await Promise.all(Array.from({ length: PLAYERS }, (_, i) => player(i, deadline, stats, i < BOTS)));
  clearInterval(progress);
  const elapsed = (Date.now() - t0) / 1000;

  await sleep(2500); // รอ attack-service flush damage_logs
  const status = await call('/api/raid-status', { token: A });
  await call('/api/admin/raid/stop', { token: A, body: {} });
  await sleep(500);
  const sum = await call(`/api/admin/raids/${raid.body.raidId}/summary`, { token: A });

  const hpDrop = 50_000_000 - status.body.hp;
  console.log('\n\n=== ผล');
  console.log(`requests ${requests} ใน ${elapsed.toFixed(0)}s = ${(requests / elapsed).toFixed(0)} req/s`);
  console.log(`latency ms  p50 ${pct(lat, 50)}  p95 ${pct(lat, 95)}  p99 ${pct(lat, 99)}  max ${Math.max(...lat).toFixed(0)}`);
  console.log(`errors`, Object.keys(errors).length ? errors : 'ไม่มี');
  console.log(`taps ส่ง ${stats.sent} รับ ${stats.accepted}  (bot ${BOTS} ตัวถูกรับไป ${stats.botAccepted} ≈ ${(stats.botAccepted / Math.max(1, BOTS) / elapsed).toFixed(1)} taps/s/ตัว)`);
  console.log(`ดาเมจ: client รวม ${stats.damage} | HP ลด ${hpDrop} | damage_logs ${sum.body.totals?.damage} | ผู้เล่น ${sum.body.totals?.players}`);
  const ok = stats.damage === hpDrop && hpDrop === sum.body.totals?.damage && status.body.hp >= 0;
  console.log(ok ? '✓ ดาเมจตรงกันทั้ง 3 แหล่ง' : '✗ ดาเมจไม่ตรงกัน');
  console.log(`cheat flags: ${sum.body.cheat?.flags} (${sum.body.cheat?.flagged_players} คน)`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
