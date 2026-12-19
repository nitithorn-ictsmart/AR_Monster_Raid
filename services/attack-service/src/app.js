'use strict';
// Attack & Anti-Cheat Service :3003 (PM2 cluster 2x) ห้ามเก็บ state ใน process: ทุกอย่างอยู่ใน Redis
//
// โปรโตคอล:
//   POST /api/attack/session              → ได้ nonce แรก (ขอใหม่ = chain เก่าใช้ไม่ได้)
//   POST /api/attack/tap   {nonce, taps}  → client รวมการแตะไว้แล้วส่งทุก ~400ms
//   POST /api/attack/skill {nonce, skill} → ใช้ charge ที่ได้จากควิซ
// ทุกคำตอบมี nonce ถัดไปให้ ดาเมจคำนวณที่ Server เท่านั้น
const crypto = require('node:crypto');
const {
  createApp, finalize, listen, db, getStore, keys: K, raid: R, requireAuth,
  intField, HttpError, config, log,
} = require('@ar-raid/shared');

const G = config.game;
const SKILL_DAMAGE = { critical: G.criticalDamage, ultimate: G.ultimateDamage };

// ---------- Damage log: รวมแล้ว insert เป็นชุดทุก 1 วินาที เพื่อไม่ให้ PostgreSQL รับโหลดหนัก ----------
let buffer = [];
async function flushLogs() {
  if (!buffer.length) return;
  const rows = buffer;
  buffer = [];
  try {
    await db.query(
      `INSERT INTO damage_logs (raid_id, employee_id, kind, hits, damage, created_at)
       SELECT * FROM unnest($1::int[], $2::int[], $3::varchar[], $4::int[], $5::int[], $6::timestamptz[])`,
      [
        rows.map((r) => r.raidId), rows.map((r) => r.empId), rows.map((r) => r.kind),
        rows.map((r) => r.hits), rows.map((r) => r.damage), rows.map((r) => r.at),
      ],
    );
  } catch (err) {
    log.error('flush damage_logs failed', { err: err.message, count: rows.length });
    if (buffer.length < 50000) buffer = rows.concat(buffer); // ลองใหม่รอบหน้า
  }
}

async function flag(raidId, empId, reason, meta) {
  // บันทึกเหตุผลเดียวกันไม่เกิน 1 ครั้งต่อ 10 วินาทีต่อคน กัน log ท่วม
  if (!(await getStore().set(K.flagOnce(empId, reason), '1', { nx: true, ex: 10 }))) return;
  log.warn('cheat flag', { raidId, empId, reason, ...meta });
  await db.query(
    `INSERT INTO cheat_flags (raid_id, employee_id, reason, meta) VALUES ($1, $2, $3, $4)`,
    [raidId, empId, reason, meta ? JSON.stringify(meta) : null],
  ).catch((err) => log.error('insert cheat_flag failed', { err: err.message }));
}

// ---------- helpers ----------
async function activeRaidOrThrow() {
  const raid = await R.getCurrentRaid();
  if (!R.isActive(raid)) {
    throw new HttpError(409, 'raid_not_active', raid?.status === 'victory' ? 'บอสถูกปราบแล้ว!' : 'ยังไม่ได้อยู่ในช่วงต่อสู้', { status: raid?.status || 'idle' });
  }
  return raid;
}

async function issueNonce(raidId, empId) {
  const nonce = crypto.randomBytes(16).toString('base64url');
  await getStore().set(K.nonce(raidId, empId), nonce, { ex: G.nonceTtlSec });
  return nonce;
}

async function consumeNonce(raid, user, nonce) {
  if (typeof nonce !== 'string' || nonce.length > 64) throw new HttpError(400, 'invalid_input', 'nonce ไม่ถูกต้อง');
  const expected = await getStore().getDel(K.nonce(raid.raidId, user.id));
  if (!expected || expected !== nonce) {
    await flag(raid.raidId, user.id, 'bad_nonce', { hadNonce: !!expected });
    throw new HttpError(409, 'bad_nonce', 'เซสชันโจมตีไม่ถูกต้อง กรุณาเริ่มใหม่', { resync: true });
  }
}

async function hit(raid, user, kind, hits, damage) {
  const store = getStore();
  const { hp, applied } = await store.applyDamage(K.hp(raid.raidId), K.top(raid.raidId), damage, String(user.id));
  if (hp < 0) throw new HttpError(409, 'raid_not_active', 'ไม่พบการต่อสู้');
  if (applied > 0) buffer.push({ raidId: raid.raidId, empId: user.id, kind, hits, damage: applied, at: new Date() });
  if (hp === 0 && applied > 0) {
    // คำขอที่ทำให้ HP เหลือ 0 มีได้แค่คำขอเดียว (atomic) คนนั้นคือผู้ปิดเกม
    await store.publish(K.CHANNEL, { type: 'last_hit', raidId: raid.raidId, empId: user.id, name: user.name });
    await flushLogs();
    await R.endRaid(raid.raidId, 'victory');
  }
  return { hp, applied };
}

function buildApp() {
  const app = createApp('attack');

  app.post('/api/attack/session', requireAuth(), async (req, res) => {
    const raid = await activeRaidOrThrow();
    await getStore().hSet(K.names(raid.raidId), req.user.id, req.user.name);
    await getStore().del(K.lastTap(raid.raidId, req.user.id));
    res.json({
      nonce: await issueNonce(raid.raidId, req.user.id),
      raidId: raid.raidId,
      endsAt: raid.endsAt,
      tap: { damage: G.tapDamage, sendEveryMs: 400, maxTapsPerRequest: G.maxTapsPerRequest },
      skills: SKILL_DAMAGE,
    });
  });

  app.post('/api/attack/tap', requireAuth(), async (req, res) => {
    const raid = await activeRaidOrThrow();
    await consumeNonce(raid, req.user, req.body?.nonce);
    const taps = intField(req.body?.taps, 'taps', { min: 1, max: 1000 });
    const store = getStore();

    // จำกัดจำนวนแตะตามเวลาที่ผ่านไปจริง (คนแตะได้ไม่เกิน MAX_TAPS_PER_SEC)
    const now = Date.now();
    const lastKey = K.lastTap(raid.raidId, req.user.id);
    const last = Number(await store.get(lastKey)) || now - 1000;
    const elapsed = Math.min(Math.max(now - last, 0), 2000);
    const humanMax = Math.ceil((elapsed / 1000) * G.maxTapsPerSec);
    const accepted = Math.min(taps, humanMax, G.maxTapsPerRequest);
    await store.set(lastKey, String(now), { ex: 3600 });
    if (taps > humanMax + 3 || taps > G.maxTapsPerRequest) {
      await flag(raid.raidId, req.user.id, 'tap_rate_exceeded', { taps, humanMax, elapsed });
    }

    const result = accepted > 0
      ? await hit(raid, req.user, 'tap', accepted, accepted * G.tapDamage)
      : { hp: Number(await store.get(K.hp(raid.raidId))), applied: 0 };
    res.json({
      nonce: result.hp > 0 ? await issueNonce(raid.raidId, req.user.id) : null,
      accepted, damage: result.applied, hp: Math.max(0, result.hp),
    });
  });

  app.post('/api/attack/skill', requireAuth(), async (req, res) => {
    const raid = await activeRaidOrThrow();
    await consumeNonce(raid, req.user, req.body?.nonce);
    const skill = req.body?.skill;
    if (!Object.hasOwn(SKILL_DAMAGE, skill)) throw new HttpError(400, 'invalid_input', 'สกิลไม่ถูกต้อง');
    const store = getStore();

    const charged = await store.getDel(K.charge(raid.raidId, req.user.id, skill));
    if (!charged) {
      await flag(raid.raidId, req.user.id, 'skill_without_charge', { skill });
      throw new HttpError(403, 'no_charge', 'ยังไม่ได้ชาร์จสกิลนี้ ตอบควิซให้ถูกก่อน', {
        nonce: await issueNonce(raid.raidId, req.user.id),
      });
    }

    const result = await hit(raid, req.user, skill, 1, SKILL_DAMAGE[skill]);
    if (result.applied > 0) {
      await store.publish(K.CHANNEL, { type: 'skill', raidId: raid.raidId, empId: req.user.id, name: req.user.name, skill, damage: result.applied });
    }
    res.json({
      nonce: result.hp > 0 ? await issueNonce(raid.raidId, req.user.id) : null,
      skill, damage: result.applied, hp: Math.max(0, result.hp),
    });
  });

  return finalize(app);
}

function start(port) {
  const server = listen(buildApp(), port, 'attack-service');
  const timer = setInterval(flushLogs, 1000);
  return {
    server,
    close: async () => {
      clearInterval(timer);
      await new Promise((r) => server.close(r));
      await flushLogs();
    },
  };
}

module.exports = { buildApp, start, flushLogs };
