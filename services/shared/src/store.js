'use strict';
// Store สำหรับ state เรียลไทม์: ใช้ Redis ใน production และ in-memory ตอน dev
// in-memory ใช้ได้เฉพาะตอนรันทุก service ใน process เดียว (npm run dev) ห้ามใช้กับ PM2 cluster
const { EventEmitter } = require('node:events');
const { config } = require('./config');
const log = require('./logger');

// หัก HP แบบ atomic: ไม่ให้ติดลบ และคืนดาเมจที่หักได้จริง
// คืนค่า {-1,0} = ไม่มี raid, {hp,0} = บอสตายไปแล้ว
const APPLY_DAMAGE_LUA = `
local hp = redis.call('GET', KEYS[1])
if not hp then return {-1, 0} end
hp = tonumber(hp)
if hp <= 0 then return {0, 0} end
local dmg = math.min(tonumber(ARGV[1]), hp)
local left = redis.call('DECRBY', KEYS[1], dmg)
redis.call('ZINCRBY', KEYS[2], dmg, ARGV[2])
return {left, dmg}
`;

function createRedisStore(url) {
  const Redis = require('ioredis');
  const client = new Redis(url, { maxRetriesPerRequest: 3 });
  let sub;
  const handlers = new Map();
  client.on('error', (err) => log.error('redis error', { err: err.message }));
  client.defineCommand('applyDamage', { numberOfKeys: 2, lua: APPLY_DAMAGE_LUA });

  return {
    kind: 'redis',
    get: (k) => client.get(k),
    async set(k, v, { ex, nx } = {}) {
      const args = [k, v];
      if (ex) args.push('EX', ex);
      if (nx) args.push('NX');
      return (await client.set(...args)) === 'OK';
    },
    mGet: (keys) => client.mget(...keys),
    getDel: (k) => client.getdel(k),
    async sAdd(k, m, ex) { await client.multi().sadd(k, String(m)).expire(k, ex).exec(); },
    sMembers: (k) => client.smembers(k),
    del: (...k) => client.del(...k),
    incr: (k) => client.incr(k),
    expire: (k, s) => client.expire(k, s),
    zIncrBy: (k, n, m) => client.zincrby(k, n, m),
    async zTop(k, n) {
      const r = await client.zrevrange(k, 0, n - 1, 'WITHSCORES');
      const out = [];
      for (let i = 0; i < r.length; i += 2) out.push({ member: r[i], score: Number(r[i + 1]) });
      return out;
    },
    zCard: (k) => client.zcard(k),
    hSet: (k, f, v) => client.hset(k, f, v),
    hmGet: (k, fields) => (fields.length ? client.hmget(k, ...fields) : []),
    async applyDamage(hpKey, topKey, dmg, member) {
      const [hp, applied] = await client.applyDamage(hpKey, topKey, dmg, member);
      return { hp: Number(hp), applied: Number(applied) };
    },
    publish: (ch, obj) => client.publish(ch, JSON.stringify(obj)),
    async subscribe(ch, fn) {
      if (!sub) {
        sub = client.duplicate();
        sub.on('message', (c, msg) => {
          for (const h of handlers.get(c) || []) {
            try { h(JSON.parse(msg)); } catch (err) { log.error('subscriber error', { err: err.message }); }
          }
        });
      }
      if (!handlers.has(ch)) { handlers.set(ch, []); await sub.subscribe(ch); }
      handlers.get(ch).push(fn);
    },
    async quit() { await client.quit(); if (sub) await sub.quit(); },
  };
}

function createMemoryStore() {
  const kv = new Map(); // key -> { v, exp }
  const zsets = new Map();
  const hashes = new Map();
  const sets = new Map();
  const bus = new EventEmitter();
  bus.setMaxListeners(100);

  const alive = (k) => {
    const e = kv.get(k);
    if (!e) return undefined;
    if (e.exp && e.exp <= Date.now()) { kv.delete(k); return undefined; }
    return e;
  };
  const getZ = (k) => { if (!zsets.has(k)) zsets.set(k, new Map()); return zsets.get(k); };

  return {
    kind: 'memory',
    async get(k) { return alive(k)?.v ?? null; },
    async set(k, v, { ex, nx } = {}) {
      if (nx && alive(k)) return false;
      kv.set(k, { v: String(v), exp: ex ? Date.now() + ex * 1000 : 0 });
      return true;
    },
    async mGet(keys) { return keys.map((k) => alive(k)?.v ?? null); },
    async sAdd(k, m) { if (!sets.has(k)) sets.set(k, new Set()); sets.get(k).add(String(m)); },
    async sMembers(k) { return [...(sets.get(k) || [])]; },
    async getDel(k) { const e = alive(k); kv.delete(k); return e?.v ?? null; },
    async del(...keys) { let n = 0; for (const k of keys) n += kv.delete(k) | zsets.delete(k) | hashes.delete(k) | sets.delete(k); return n; },
    async incr(k) {
      const e = alive(k);
      const v = (e ? Number(e.v) : 0) + 1;
      kv.set(k, { v: String(v), exp: e?.exp || 0 });
      return v;
    },
    async expire(k, s) { const e = alive(k); if (e) e.exp = Date.now() + s * 1000; return e ? 1 : 0; },
    async zIncrBy(k, n, m) { const z = getZ(k); const v = (z.get(String(m)) || 0) + Number(n); z.set(String(m), v); return v; },
    async zTop(k, n) {
      return [...(zsets.get(k) || new Map())].sort((a, b) => b[1] - a[1]).slice(0, n).map(([member, score]) => ({ member, score }));
    },
    async zCard(k) { return zsets.get(k)?.size || 0; },
    async hSet(k, f, v) { if (!hashes.has(k)) hashes.set(k, new Map()); hashes.get(k).set(String(f), String(v)); return 1; },
    async hmGet(k, fields) { const h = hashes.get(k); return fields.map((f) => h?.get(String(f)) ?? null); },
    async applyDamage(hpKey, topKey, dmg, member) {
      // JS รันทีละคำสั่งอยู่แล้ว ส่วนนี้ไม่มี await จึงเป็น atomic
      const e = alive(hpKey);
      if (!e) return { hp: -1, applied: 0 };
      const hp = Number(e.v);
      if (hp <= 0) return { hp: 0, applied: 0 };
      const applied = Math.min(Number(dmg), hp);
      e.v = String(hp - applied);
      const z = getZ(topKey);
      z.set(String(member), (z.get(String(member)) || 0) + applied);
      return { hp: hp - applied, applied };
    },
    async publish(ch, obj) { setImmediate(() => bus.emit(ch, JSON.parse(JSON.stringify(obj)))); return 1; },
    async subscribe(ch, fn) { bus.on(ch, fn); },
    async quit() {},
  };
}

let store;
function getStore() {
  if (!store) {
    store = config.redisUrl ? createRedisStore(config.redisUrl) : createMemoryStore();
    if (store.kind === 'memory') log.warn('ใช้ in-memory store (dev only) ต้องรันผ่าน npm run dev');
  }
  return store;
}

module.exports = { getStore, createMemoryStore, APPLY_DAMAGE_LUA };
