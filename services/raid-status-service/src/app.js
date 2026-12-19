'use strict';
// Realtime Boss Broadcast :3014: ส่ง HP, เวลา, Top Damage ไปจอทีวีและมือถือ
//   WS   /api/raid-status/ws?key=TV_DISPLAY_KEY | ?token=JWT   (เบราว์เซอร์ตั้ง header ให้ WebSocket ไม่ได้)
//   GET  /api/raid-status  + Authorization: Bearer JWT        (snapshot ครั้งเดียว)
// nginx ปิด access_log ของ path นี้ไว้ เพื่อไม่ให้ key/token ใน query ไปค้างอยู่ใน log
// อ่าน snapshot จาก Redis ทุก BROADCAST_MS และส่งเฉพาะเมื่อข้อมูลเปลี่ยน ส่วน event (skill/victory) ส่งทันที
// service นี้ (instance เดียว) ทำหน้าที่ตัดจบ raid เมื่อหมดเวลาด้วย
const crypto = require('node:crypto');
const { WebSocketServer } = require('ws');
const {
  createApp, finalize, listen, getStore, keys: K, raid: R, verifyToken, bearer, config, log, HttpError,
} = require('@ar-raid/shared');

const TOP_N = 10;
const sameSecret = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// dev ที่ไม่ได้ตั้ง TV_DISPLAY_KEY = เปิดดูได้ (production บังคับตั้งใน assertConfig)
function authorized(key, token) {
  if (!config.tvDisplayKey || (key && sameSecret(key, config.tvDisplayKey))) return true;
  if (!token) return false;
  try { verifyToken(token); return true; } catch { return false; }
}

// ค่าบัฟใน Redis คือ "โบนัส:หมดเวลา(ms)" (ดู attack-service)
const rallyUntil = (v) => {
  const until = Number(String(v || '').split(':')[1]) || 0;
  return until > Date.now() ? until : 0;
};

async function buildSnapshot() {
  const store = getStore();
  const raid = await R.getCurrentRaid();
  if (!raid) return { type: 'snapshot', status: 'idle', serverTime: Date.now() };
  const [hpRaw, rallyRaw, top, players] = await Promise.all([
    store.get(K.hp(raid.raidId)),
    store.get(K.buffTeam(raid.raidId)),
    store.zTop(K.top(raid.raidId), TOP_N),
    store.zCard(K.top(raid.raidId)),
  ]);
  const names = await store.hmGet(K.names(raid.raidId), top.map((t) => t.member));
  return {
    type: 'snapshot',
    raidId: raid.raidId,
    status: raid.status,
    bossName: raid.name,
    rewardText: raid.rewardText,
    maxHp: raid.maxHp,
    hp: Math.max(0, Number(hpRaw) || 0),
    startedAt: raid.startedAt,
    endsAt: raid.endsAt,
    remainingMs: raid.status === 'paused' ? raid.remainingMs : undefined, // ตอนหยุดชั่วคราว endsAt เก่าใช้ไม่ได้
    players,
    rallyUntil: rallyUntil(rallyRaw), // บัฟทีมที่กำลังทำงาน (ให้คนที่เข้าทีหลังเห็นด้วย)
    top: top.map((t, i) => ({ rank: i + 1, empId: Number(t.member), name: names[i] || `#${t.member}`, damage: t.score })),
    serverTime: Date.now(),
  };
}

function buildApp() {
  const app = createApp('raid-status');

  app.get('/api/raid-status', async (req, res) => {
    if (!authorized(null, bearer(req))) throw new HttpError(401, 'unauthorized', 'ไม่มีสิทธิ์ดูสถานะ');
    res.json(await buildSnapshot());
  });

  return finalize(app);
}

function start(port) {
  const server = listen(buildApp(), port, 'raid-status-service');
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/api/raid-status/ws' || !authorized(url.searchParams.get('key'), url.searchParams.get('token'))) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, async (ws) => {
      ws.isAlive = true;
      ws.on('pong', () => { ws.isAlive = true; });
      ws.on('message', () => {}); // ไม่รับคำสั่งจาก client
      ws.send(JSON.stringify(await buildSnapshot()));
    });
  });

  const broadcast = (obj) => {
    const msg = JSON.stringify(obj);
    for (const ws of wss.clients) if (ws.readyState === 1) ws.send(msg);
  };

  // event จาก attack/admin ส่งต่อทันที
  getStore().subscribe(K.CHANNEL, (evt) => broadcast(evt));

  // ticker: ส่ง snapshot เมื่อเปลี่ยน + ตัดจบ raid เมื่อหมดเวลา
  let lastSig = '';
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const raid = await R.getCurrentRaid();
      if (raid && raid.status === 'running' && Date.now() >= raid.endsAt) {
        await R.endRaid(raid.raidId, 'failed');
      }
      const snap = await buildSnapshot();
      const { serverTime, ...rest } = snap;
      const sig = JSON.stringify(rest);
      if (sig !== lastSig) { lastSig = sig; broadcast(snap); }
    } catch (err) {
      log.error('tick failed', { err: err.message });
    } finally {
      busy = false;
    }
  };
  const ticker = setInterval(tick, config.game.broadcastMs);
  // ส่งเวลาให้ client sync นาฬิกาทุก 5 วินาที แม้ข้อมูลจะไม่เปลี่ยน
  const clock = setInterval(() => broadcast({ type: 'clock', serverTime: Date.now() }), 5000);
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);

  return {
    server,
    close: async () => {
      clearInterval(ticker); clearInterval(clock); clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    },
  };
}

module.exports = { buildApp, start, buildSnapshot };
