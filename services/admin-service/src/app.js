'use strict';
// Backoffice Service :3015 (admin เท่านั้น): ตั้งค่าบอส, ควิซ, เริ่ม/หยุด Raid, สรุปผล
const {
  createApp, finalize, listen, db, getStore, keys: K, raid: R, requireAuth,
  intField, strField, HttpError, log, SKILLS,
} = require('@ar-raid/shared');

const URL_RE = /^(\/[\w\-./]+|https:\/\/[\w\-.:/%?=&]+)$/;

function bossInput(b = {}) {
  const url = (v, name) => {
    const s = strField(v, name, { max: 500 });
    if (!URL_RE.test(s)) throw new HttpError(400, 'invalid_input', `${name} ต้องเป็น path (/assets/...) หรือ https://`);
    return s;
  };
  return {
    name: strField(b.name, 'ชื่อบอส', { max: 100 }),
    description: b.description ? strField(b.description, 'คำอธิบาย', { max: 1000 }) : null,
    maxHp: intField(b.maxHp, 'HP สูงสุด', { min: 1, max: 2_000_000_000 }),
    timeLimitSec: intField(b.timeLimitSec, 'เวลา (วินาที)', { min: 30, max: 86400 }),
    modelUrl: url(b.modelUrl, 'ไฟล์โมเดล (.glb)'),
    mindUrl: url(b.mindUrl, 'ไฟล์ป้าย (.mind)'),
    rewardText: b.rewardText ? strField(b.rewardText, 'รางวัล', { max: 300 }) : null,
  };
}

function quizInput(q = {}) {
  if (!Array.isArray(q.choices) || q.choices.length < 2 || q.choices.length > 6) {
    throw new HttpError(400, 'invalid_input', 'ต้องมีตัวเลือก 2–6 ข้อ');
  }
  const choices = q.choices.map((c, i) => strField(c, `ตัวเลือกที่ ${i + 1}`, { max: 200 }));
  const skill = q.skill ?? 'critical';
  if (!SKILLS.includes(skill)) throw new HttpError(400, 'invalid_input', 'skill ต้องเป็น critical, ultimate, overdrive หรือ rally');
  return {
    question: strField(q.question, 'คำถาม', { max: 500 }),
    choices,
    answerIndex: intField(q.answerIndex, 'เฉลย', { min: 0, max: choices.length - 1 }),
    skill,
    isActive: q.isActive === undefined ? true : !!q.isActive,
  };
}

const bossRow = (b) => ({
  id: b.id, name: b.name, description: b.description, maxHp: Number(b.max_hp), timeLimitSec: b.time_limit_sec,
  modelUrl: b.model_url, mindUrl: b.mind_url, rewardText: b.reward_text, updatedAt: b.updated_at,
});
const quizRow = (q) => ({
  id: q.id, question: q.question, choices: q.choices, answerIndex: q.answer_index, skill: q.skill, isActive: q.is_active,
});

async function raidSummary(raidId) {
  const [raid, totals, top, quiz, flags, depts] = await Promise.all([
    db.query(`SELECT r.*, b.name AS boss_name, b.reward_text FROM raids r JOIN bosses b ON b.id = r.boss_id WHERE r.id = $1`, [raidId]),
    db.query(`SELECT COALESCE(SUM(damage),0)::bigint AS damage, COALESCE(SUM(hits),0)::bigint AS hits,
                     COUNT(DISTINCT employee_id)::int AS players FROM damage_logs WHERE raid_id = $1`, [raidId]),
    db.query(`SELECT e.employee_code, e.display_name, e.department, SUM(d.damage)::bigint AS damage,
                     SUM(d.hits) FILTER (WHERE d.kind = 'tap')::bigint AS taps,
                     COUNT(*) FILTER (WHERE d.kind <> 'tap')::int AS skills
                FROM damage_logs d JOIN employees e ON e.id = d.employee_id
               WHERE d.raid_id = $1 GROUP BY e.id ORDER BY damage DESC LIMIT 50`, [raidId]),
    db.query(`SELECT COUNT(*)::int AS attempts, COUNT(*) FILTER (WHERE is_correct)::int AS correct
                FROM quiz_attempts WHERE raid_id = $1`, [raidId]),
    db.query(`SELECT COUNT(*)::int AS flags, COUNT(DISTINCT employee_id)::int AS flagged_players
                FROM cheat_flags WHERE raid_id = $1`, [raidId]),
    db.query(`SELECT e.department, SUM(d.damage)::bigint AS damage, COUNT(DISTINCT e.id)::int AS players
                FROM damage_logs d JOIN employees e ON e.id = d.employee_id
               WHERE d.raid_id = $1 GROUP BY e.department ORDER BY damage DESC`, [raidId]),
  ]);
  if (!raid.rows[0]) throw new HttpError(404, 'not_found', 'ไม่พบรอบนี้');
  const r = raid.rows[0];
  return {
    raid: {
      id: r.id, bossId: r.boss_id, bossName: r.boss_name, rewardText: r.reward_text, status: r.status,
      maxHp: Number(r.max_hp), finalHp: r.final_hp === null ? null : Number(r.final_hp),
      startedAt: r.started_at, endsAt: r.ends_at, endedAt: r.ended_at,
    },
    totals: { damage: Number(totals.rows[0].damage), hits: Number(totals.rows[0].hits), players: totals.rows[0].players },
    quiz: quiz.rows[0],
    cheat: flags.rows[0],
    departments: depts.rows.map((d) => ({ ...d, damage: Number(d.damage) })),
    top: top.rows.map((t, i) => ({
      rank: i + 1, code: t.employee_code, name: t.display_name, department: t.department,
      damage: Number(t.damage), taps: Number(t.taps || 0), skills: t.skills,
    })),
  };
}

function buildApp() {
  const app = createApp('admin');
  app.use('/api/admin', requireAuth('admin'));

  // ---------- Bosses ----------
  app.get('/api/admin/bosses', async (_req, res) => {
    const { rows } = await db.query(`SELECT * FROM bosses ORDER BY id`);
    res.json(rows.map(bossRow));
  });
  app.post('/api/admin/bosses', async (req, res) => {
    const b = bossInput(req.body);
    const { rows } = await db.query(
      `INSERT INTO bosses (name, description, max_hp, time_limit_sec, model_url, mind_url, reward_text)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [b.name, b.description, b.maxHp, b.timeLimitSec, b.modelUrl, b.mindUrl, b.rewardText],
    );
    res.status(201).json(bossRow(rows[0]));
  });
  app.put('/api/admin/bosses/:id', async (req, res) => {
    const id = intField(req.params.id, 'id', { min: 1 });
    const b = bossInput(req.body);
    const { rows } = await db.query(
      `UPDATE bosses SET name=$2, description=$3, max_hp=$4, time_limit_sec=$5, model_url=$6, mind_url=$7,
              reward_text=$8, updated_at=now() WHERE id=$1 RETURNING *`,
      [id, b.name, b.description, b.maxHp, b.timeLimitSec, b.modelUrl, b.mindUrl, b.rewardText],
    );
    if (!rows[0]) throw new HttpError(404, 'not_found', 'ไม่พบบอส');
    res.json(bossRow(rows[0]));
  });

  // ---------- Quizzes ----------
  app.get('/api/admin/quizzes', async (_req, res) => {
    const { rows } = await db.query(`SELECT * FROM quizzes ORDER BY id`);
    res.json(rows.map(quizRow));
  });
  app.post('/api/admin/quizzes', async (req, res) => {
    const q = quizInput(req.body);
    const { rows } = await db.query(
      `INSERT INTO quizzes (question, choices, answer_index, skill, is_active) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [q.question, JSON.stringify(q.choices), q.answerIndex, q.skill, q.isActive],
    );
    res.status(201).json(quizRow(rows[0]));
  });
  app.put('/api/admin/quizzes/:id', async (req, res) => {
    const id = intField(req.params.id, 'id', { min: 1 });
    const q = quizInput(req.body);
    const { rows } = await db.query(
      `UPDATE quizzes SET question=$2, choices=$3, answer_index=$4, skill=$5, is_active=$6 WHERE id=$1 RETURNING *`,
      [id, q.question, JSON.stringify(q.choices), q.answerIndex, q.skill, q.isActive],
    );
    if (!rows[0]) throw new HttpError(404, 'not_found', 'ไม่พบคำถาม');
    res.json(quizRow(rows[0]));
  });
  // ไม่มีการลบควิซ: ปิดใช้งานด้วย isActive=false แทน เพื่อเก็บ quiz_attempts ไว้

  // ---------- Raid control ----------
  app.get('/api/admin/raid', async (_req, res) => {
    const current = await R.getCurrentRaid();
    const hp = current ? Number(await getStore().get(K.hp(current.raidId))) : null;
    const { rows } = await db.query(
      `SELECT r.id, r.status, r.max_hp, r.final_hp, r.started_at, r.ended_at, b.name AS boss_name
         FROM raids r JOIN bosses b ON b.id = r.boss_id ORDER BY r.id DESC LIMIT 20`,
    );
    res.json({
      current: current && { ...current, hp, active: R.isActive(current) },
      history: rows.map((r) => ({ ...r, max_hp: Number(r.max_hp), final_hp: r.final_hp === null ? null : Number(r.final_hp) })),
    });
  });

  app.post('/api/admin/raid/start', async (req, res) => {
    const bossId = intField(req.body?.bossId, 'bossId', { min: 1 });
    const store = getStore();
    const existing = await R.getCurrentRaid();
    if (existing && existing.status === 'paused') {
      throw new HttpError(409, 'raid_paused', 'มี Raid ที่หยุดชั่วคราวอยู่ ต้องดำเนินการต่อหรือสิ้นสุดก่อน');
    }
    if (existing && existing.status === 'running') {
      if (R.isActive(existing)) throw new HttpError(409, 'raid_running', 'มี Raid กำลังเล่นอยู่ ต้องสิ้นสุดก่อน');
      await R.endRaid(existing.raidId, 'failed'); // หมดเวลาแล้วแต่ยังไม่ถูกปิด
    }
    const { rows: bosses } = await db.query(`SELECT * FROM bosses WHERE id = $1`, [bossId]);
    const b = bosses[0];
    if (!b) throw new HttpError(404, 'not_found', 'ไม่พบบอส');

    let raidRow;
    try {
      ({ rows: [raidRow] } = await db.query(
        `INSERT INTO raids (boss_id, status, max_hp, ends_at)
         VALUES ($1, 'running', $2, now() + make_interval(secs => $3)) RETURNING *`,
        [b.id, b.max_hp, b.time_limit_sec],
      ));
    } catch (err) {
      if (err.code === '23505') throw new HttpError(409, 'raid_running', 'มี Raid กำลังเล่นอยู่ (ในฐานข้อมูล) ต้องหยุดก่อน');
      throw err;
    }

    const raid = {
      raidId: raidRow.id, bossId: b.id, name: b.name, description: b.description,
      maxHp: Number(b.max_hp), modelUrl: b.model_url, mindUrl: b.mind_url, rewardText: b.reward_text,
      timeLimitSec: b.time_limit_sec, status: 'running',
      startedAt: new Date(raidRow.started_at).getTime(), endsAt: new Date(raidRow.ends_at).getTime(),
    };
    await store.set(K.hp(raid.raidId), String(raid.maxHp));
    await store.set(K.current, JSON.stringify(raid));
    await store.publish(K.CHANNEL, { type: 'raid_start', raidId: raid.raidId, bossName: raid.name });
    log.info('raid started', { raidId: raid.raidId, bossId: b.id, by: req.user.code });
    res.status(201).json(raid);
  });

  // หยุดชั่วคราว (เก็บเวลาที่เหลือ) → /resume ดำเนินการต่อ | /stop = สิ้นสุดรอบนี้ (บันทึกเป็น 'stopped') แล้วเริ่มรอบใหม่ด้วย /start
  app.post('/api/admin/raid/pause', async (req, res) => {
    const raid = await R.getCurrentRaid();
    if (!raid || !R.isActive(raid)) throw new HttpError(409, 'raid_not_active', 'ไม่มี Raid ที่กำลังเล่น');
    if (!(await R.pauseRaid(raid.raidId))) throw new HttpError(409, 'raid_not_active', 'ไม่มี Raid ที่กำลังเล่น');
    log.info('raid pause requested', { raidId: raid.raidId, by: req.user.code });
    res.json({ ok: true, raidId: raid.raidId });
  });

  app.post('/api/admin/raid/resume', async (req, res) => {
    const raid = await R.getCurrentRaid();
    if (!raid || raid.status !== 'paused') throw new HttpError(409, 'raid_not_paused', 'ไม่มี Raid ที่หยุดชั่วคราว');
    if (!(await R.resumeRaid(raid.raidId))) throw new HttpError(409, 'raid_not_paused', 'ไม่มี Raid ที่หยุดชั่วคราว');
    log.info('raid resume requested', { raidId: raid.raidId, by: req.user.code });
    res.json({ ok: true, raidId: raid.raidId });
  });

  app.post('/api/admin/raid/stop', async (req, res) => {
    const raid = await R.getCurrentRaid();
    if (!raid || (raid.status !== 'running' && raid.status !== 'paused')) throw new HttpError(409, 'raid_not_active', 'ไม่มี Raid ที่กำลังเล่น');
    await R.endRaid(raid.raidId, 'stopped');
    log.info('raid stopped', { raidId: raid.raidId, by: req.user.code });
    res.json({ ok: true, raidId: raid.raidId });
  });

  app.get('/api/admin/raids/:id/summary', async (req, res) => {
    res.json(await raidSummary(intField(req.params.id, 'id', { min: 1 })));
  });

  app.get('/api/admin/raids/:id/flags', async (req, res) => {
    const id = intField(req.params.id, 'id', { min: 1 });
    const { rows } = await db.query(
      `SELECT f.id, f.reason, f.meta, f.created_at, e.employee_code, e.display_name
         FROM cheat_flags f LEFT JOIN employees e ON e.id = f.employee_id
        WHERE f.raid_id = $1 ORDER BY f.id DESC LIMIT 500`, [id],
    );
    res.json(rows);
  });

  return finalize(app);
}

function start(port) {
  const server = listen(buildApp(), port, 'admin-service');
  return { server, close: () => new Promise((r) => server.close(r)) };
}

module.exports = { buildApp, start, raidSummary };
