'use strict';
// state ของ raid ปัจจุบัน ใช้ร่วมกันระหว่าง attack / raid-status / admin
const { getStore } = require('./store');
const K = require('./keys');
const db = require('./db');
const log = require('./logger');

async function getCurrentRaid() {
  const raw = await getStore().get(K.current);
  return raw ? JSON.parse(raw) : null;
}

function isActive(raid, now = Date.now()) {
  return !!raid && raid.status === 'running' && now < raid.endsAt;
}

// จบ raid ได้ครั้งเดียวต่อรอบ (lock ด้วย SET NX) status: victory | failed | stopped
async function endRaid(raidId, status) {
  const store = getStore();
  if (!(await store.set(K.ending(raidId), status, { nx: true, ex: 3600 }))) return false;

  const hpRaw = await store.get(K.hp(raidId));
  const finalHp = Math.max(0, Number(hpRaw) || 0);
  await db.query(
    `UPDATE raids SET status = $2, ended_at = now(), final_hp = $3 WHERE id = $1 AND status = 'running'`,
    [raidId, status, finalHp],
  );

  const raid = await getCurrentRaid();
  if (raid && raid.raidId === raidId) {
    raid.status = status;
    raid.endedAt = Date.now();
    await store.set(K.current, JSON.stringify(raid));
  }
  await store.publish(K.CHANNEL, { type: 'raid_end', raidId, status, hp: finalHp });
  log.info('raid ended', { raidId, status, finalHp });
  return true;
}

module.exports = { getCurrentRaid, isActive, endRaid };
