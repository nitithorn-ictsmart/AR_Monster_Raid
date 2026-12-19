import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { api, ApiError, fmt, fmtTime, session, type User } from '../api';
import { AttackClient } from '../attackClient';
import { GameAudio } from '../audio';
import { SKILLS, SKILL_HINT, SKILL_LABEL, type Skill } from '../skills';
import { BossStage, type StageMode } from '../ar/BossStage';
import { useNow, useRaidStatus, type RaidEvent } from '../useRaidStatus';
import Login from './Login';

interface BossInfo {
  status: string; active: boolean; raidId?: number; name?: string; description?: string;
  maxHp?: number; hp?: number; endsAt?: number; modelUrl?: string; mindUrl?: string; rewardText?: string;
}
interface Quiz { quizId: number; question: string; choices: string[]; skill: Skill; answerWithinSec: number }
interface Floater { id: number; x: number; y: number; text: string; cls: string }

// มือถือ: เปิดเอฟเฟกต์ ปิดเพลงพื้นหลังเป็นค่าเริ่มต้น (คนเกือบ 300 คนอยู่ห้องเดียวกัน) เพลงหลักเล่นที่จอทีวี
const audio = new GameAudio('raid.audio.play', { sfx: true, music: false });

interface Buff { until: number; mult: number } // เวลาของ Server (ms)
const NO_BUFF: Buff = { until: 0, mult: 0 };

export default function Play() {
  const [user, setUser] = useState<User | null>(() => session.get('player')?.user ?? null);
  if (!user) return <Login role="player" onDone={setUser} />;
  return <Game user={user} onLogout={() => { session.clear('player'); setUser(null); }} />;
}

function Game({ user, onLogout }: { user: User; onLogout: () => void }) {
  const token = session.get('player')?.token ?? '';
  const [boss, setBoss] = useState<BossInfo | null>(null);
  const [phase, setPhase] = useState<'lobby' | 'starting' | 'playing' | 'ended'>('lobby');
  const [mode, setMode] = useState<StageMode>('camera');
  const [found, setFound] = useState(false);
  const [hp, setHp] = useState<number | null>(null);
  const [myDamage, setMyDamage] = useState(0);
  const [endStatus, setEndStatus] = useState<string>('');
  const [toast, setToast] = useState<string>('');
  const [feed, setFeed] = useState<string[]>([]);
  const [floaters, setFloaters] = useState<Floater[]>([]);
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [quizResult, setQuizResult] = useState<{ correct: boolean; correctIndex: number; picked: number } | null>(null);
  const [quizCooldownUntil, setQuizCooldownUntil] = useState(0);
  const [charges, setCharges] = useState<Record<Skill, number>>({ critical: 0, ultimate: 0, overdrive: 0, rally: 0 }); // หมดอายุ (ms)
  const [buffs, setBuffs] = useState<{ overdrive: Buff; rally: Buff }>({ overdrive: NO_BUFF, rally: NO_BUFF });
  const [rallyCdUntil, setRallyCdUntil] = useState(0); // Rally ใช้ซ้ำได้เมื่อไหร่ (เวลาของ Server)
  const [stageError, setStageError] = useState('');
  const [audioPrefs, setAudioPrefs] = useState(audio.prefs);

  const stageEl = useRef<HTMLDivElement>(null);
  const stage = useRef<BossStage | null>(null);
  const client = useRef<AttackClient | null>(null);
  const floaterId = useRef(0);
  const now = useNow(250);
  const clockOffsetRef = useRef(0);

  const showToast = useCallback((t: string) => {
    setToast(t);
    setTimeout(() => setToast((cur) => (cur === t ? '' : cur)), 2500);
  }, []);

  const loadBoss = useCallback(async () => {
    try {
      const b = await api<BossInfo>('/api/boss/current', { as: 'player' });
      setBoss(b);
      setHp(b.hp ?? null);
      if (b.status === 'victory' || b.status === 'failed' || b.status === 'stopped') {
        setEndStatus(b.status);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onLogout();
    }
  }, [onLogout]);

  useEffect(() => { void loadBoss(); }, [loadBoss]);

  const stopGame = useCallback(() => {
    client.current?.stop();
    client.current = null;
    stage.current?.dispose();
    stage.current = null;
    setFound(false);
  }, []);
  useEffect(() => stopGame, [stopGame]);

  const onEvent = useCallback((e: RaidEvent) => {
    if (e.type === 'raid_start') {
      setEndStatus(''); setMyDamage(0); setPhase('lobby'); stopGame(); void loadBoss();
      showToast(`⚔️ ${e.bossName} ปรากฏตัวแล้ว!`);
    } else if (e.type === 'skill') {
      const label = SKILL_LABEL[e.skill];
      const text = e.damage > 0 ? `${e.name} ใช้ ${label} −${fmt(e.damage)}`
        : e.skill === 'rally' ? `${e.name} ใช้ ${label} ทั้งทีมแตะแรงขึ้น ×${e.mult}` : `${e.name} ใช้ ${label} ×${e.mult}`;
      setFeed((f) => [text, ...f].slice(0, 3));
      if (e.skill === 'rally' && e.until) {
        setBuffs((b) => ({ ...b, rally: { until: e.until!, mult: e.mult ?? 0 } }));
        if (e.cooldownUntil) setRallyCdUntil(e.cooldownUntil);
        if (e.empId !== user.id) stage.current?.hit('rally');
      } else if (e.skill === 'overdrive' && e.empId === user.id && e.until) {
        setBuffs((b) => ({ ...b, overdrive: { until: e.until!, mult: e.mult ?? 0 } }));
      }
    } else if (e.type === 'raid_pause' || e.type === 'raid_resume') {
      void loadBoss(); // อัปเดต active (คนที่ยังอยู่ lobby จะกดเริ่มได้เมื่อดำเนินการต่อ)
      if (e.type === 'raid_pause') audio.music(null);
      else showToast('▶ ดำเนินการต่อ! กลับมาสู้กันต่อ');
    } else if (e.type === 'last_hit') {
      setFeed((f) => [`🏆 ${e.name} ปิดฉากบอส!`, ...f].slice(0, 3));
    } else if (e.type === 'raid_end') {
      setEndStatus(e.status); setHp(e.hp); setPhase('ended');
      audio.play(e.status === 'victory' ? 'victory' : 'fail', 0.8);
      audio.music(null);
      client.current?.stop();
      if (e.status === 'victory') stage.current?.setDefeated();
    }
  }, [loadBoss, showToast, stopGame, user.id]);

  const { snap, connected, clockOffset } = useRaidStatus(`token=${encodeURIComponent(token)}`, onEvent);
  clockOffsetRef.current = clockOffset;
  useEffect(() => { if (snap?.hp !== undefined && snap.raidId === boss?.raidId) setHp(snap.hp); }, [snap, boss?.raidId]);
  // คนที่เข้ามาตอน Rally กำลังทำงาน ให้เห็นบัฟด้วย
  useEffect(() => {
    const u = snap?.rallyUntil;
    if (u) setBuffs((b) => (b.rally.until >= u ? b : { ...b, rally: { until: u, mult: b.rally.mult } }));
  }, [snap?.rallyUntil]);

  async function startGame(m: StageMode) {
    if (!boss?.active || !stageEl.current) return;
    void audio.unlock(); // ต้องเรียกตอนผู้ใช้กดปุ่ม ไม่งั้นเบราว์เซอร์ไม่ให้เล่นเสียง
    setMode(m);
    setStageError('');
    setPhase('starting');
    try {
      stage.current = await BossStage.create(stageEl.current, {
        mode: m, modelUrl: boss.modelUrl!, mindUrl: boss.mindUrl!,
        onTargetFound: () => setFound(true),
        onTargetLost: () => setFound(false),
      });
      const c = new AttackClient({
        onHit: (r) => {
          setHp(r.hp);
          setMyDamage((d) => d + r.damage);
          if (r.kind !== 'tap') { stage.current?.hit(r.kind); audio.play(r.kind); }
        },
        onEnded: (reason) => { if (reason === 'logged_out') onLogout(); else void loadBoss(); },
        onError: showToast,
        onRallyCooldown: (sec) => setRallyCdUntil(Date.now() + clockOffsetRef.current + sec * 1000),
      });
      await c.start();
      client.current = c;
      setPhase('playing');
      audio.music('main');
    } catch (err) {
      stopGame();
      setPhase('lobby');
      const msg = err instanceof ApiError ? err.message
        : m !== 'plain' ? 'เปิดกล้องไม่ได้ กรุณาอนุญาตการใช้กล้อง หรือเลือกโหมดไม่ใช้กล้อง' : 'โหลดฉากไม่สำเร็จ';
      setStageError(msg);
    }
  }

  function toggleAudio(k: 'sfx' | 'music') {
    audio.setPrefs({ [k]: !audio.prefs[k] });
    setAudioPrefs(audio.prefs);
    void audio.unlock();
    if (k === 'music' && audio.prefs.music && phase === 'playing') audio.music('main');
  }

  function onTap(e: PointerEvent<HTMLDivElement>) {
    if (phase !== 'playing' || !found || !client.current) return;
    client.current.tap();
    stage.current?.hit('tap');
    audio.play('tap', 0.5, 0.9 + Math.random() * 0.3);
    navigator.vibrate?.(8);
    const id = ++floaterId.current;
    const m = client.current?.mult ?? 1;
    setFloaters((f) => [...f.slice(-15), { id, x: e.clientX, y: e.clientY, text: `-${(client.current?.tapDamage ?? 10) * m}`, cls: m > 1 ? 'buffed' : '' }]);
    setTimeout(() => setFloaters((f) => f.filter((x) => x.id !== id)), 700);
  }

  async function openQuiz(skill: Skill) {
    try {
      setQuizResult(null);
      setQuiz(await api<Quiz>(`/api/boss/quiz?skill=${skill}`, { as: 'player' }));
      audio.play('quiz');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'quiz_cooldown') {
        setQuizCooldownUntil(Date.now() + Number(err.body.retryAfterSec || 15) * 1000);
      }
      showToast(err instanceof Error ? err.message : 'โหลดคำถามไม่สำเร็จ');
    }
  }

  async function answer(i: number) {
    if (!quiz || quizResult) return;
    try {
      const r = await api<{ correct: boolean; correctIndex: number; skill: Skill; chargeTtlSec: number }>(
        '/api/boss/quiz/answer', { body: { quizId: quiz.quizId, answerIndex: i }, as: 'player' });
      setQuizResult({ correct: r.correct, correctIndex: r.correctIndex, picked: i });
      audio.play(r.correct ? 'right' : 'wrong');
      setQuizCooldownUntil(Date.now() + 15000);
      if (r.correct) setCharges((c) => ({ ...c, [r.skill]: Date.now() + r.chargeTtlSec * 1000 }));
      setTimeout(() => { setQuiz(null); setQuizResult(null); }, r.correct ? 1200 : 2000);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'ส่งคำตอบไม่สำเร็จ');
      setQuiz(null);
    }
  }

  async function fireSkill(s: Skill) {
    if (!client.current || charges[s] < Date.now()) return;
    const prev = charges[s];
    setCharges((c) => ({ ...c, [s]: 0 }));
    const r = await client.current.useSkill(s);
    // Rally ติด cooldown: Server เก็บ charge ไว้ให้ ไม่ต้องให้ผู้เล่นตอบควิซใหม่
    if (!r && s === 'rally') setCharges((c) => (c.rally ? c : { ...c, rally: prev }));
    if (r) {
      if (s === 'overdrive' && r.until) setBuffs((b) => ({ ...b, overdrive: { until: r.until!, mult: r.mult ?? 0 } }));
      if (s === 'rally' && r.until) {
        setBuffs((b) => ({ ...b, rally: { until: r.until!, mult: r.mult ?? 0 } }));
        if (r.cooldownUntil) setRallyCdUntil(r.cooldownUntil);
      }
      const id = ++floaterId.current;
      setFloaters((f) => [...f, { id, x: innerWidth / 2, y: innerHeight * 0.4, text: SKILL_LABEL[s], cls: `skill ${s}` }]);
      setTimeout(() => setFloaters((f) => f.filter((x) => x.id !== id)), 1400);
    }
  }

  const maxHp = boss?.maxHp ?? snap?.maxHp ?? 1;
  const curHp = hp ?? maxHp;
  const pct = Math.max(0, Math.min(100, (curHp / maxHp) * 100));
  const paused = snap?.status === 'paused';
  const endsAt = snap?.endsAt ?? boss?.endsAt;
  const remaining = paused ? (snap?.remainingMs ?? 0) : endsAt ? endsAt - (now + clockOffset) : 0;
  const myRank = snap?.top?.find((t) => t.empId === user.id)?.rank;
  const quizCd = Math.max(0, quizCooldownUntil - now);
  const serverNow = now + clockOffset;

  return (
    <div className="play">
      <div ref={stageEl} className={`stage ${phase === 'playing' || phase === 'starting' ? 'on' : ''} ${mode}`} />

      {/* HUD */}
      <div className="hud">
        <div className="hud-top">
          <span className="boss-name">{boss?.name ?? '—'}</span>
          <span className={`timer ${remaining < 30000 ? 'warn' : ''}`}>{boss?.active || snap?.status === 'running' || paused ? fmtTime(remaining) : ''}</span>
        </div>
        <div className="hpbar"><div className="fill" style={{ width: `${pct}%` }} /><span>{fmt(curHp)} / {fmt(maxHp)}</span></div>
        <div className="hud-sub">
          <span>{user.name}</span>
          <span>ดาเมจของฉัน <b>{fmt(myDamage)}</b>{myRank ? ` · อันดับ ${myRank}` : ''}</span>
          <span className="audio-btns">
            <button onClick={() => toggleAudio('sfx')} title="เอฟเฟกต์เสียง">{audioPrefs.sfx ? '🔊' : '🔇'}</button>
            <button onClick={() => toggleAudio('music')} title="เพลงพื้นหลัง" className={audioPrefs.music ? 'on' : ''}>🎵</button>
          </span>
          <span className={`dot ${connected ? 'ok' : ''}`} title={connected ? 'เชื่อมต่อแล้ว' : 'กำลังเชื่อมต่อ'} />
        </div>
        <div className="buffs">
          {(['overdrive', 'rally'] as const).map((k) => buffs[k].until > serverNow && (
            <span key={k} className={`buff ${k}`}>{SKILL_LABEL[k]}{buffs[k].mult ? ` ×${buffs[k].mult}` : ''} {Math.ceil((buffs[k].until - serverNow) / 1000)}s</span>
          ))}
        </div>
        <div className="feed">{feed.map((f, i) => <div key={i}>{f}</div>)}</div>
      </div>

      {/* พื้นที่แตะ */}
      {phase === 'playing' && (
        <div className="tap-layer" onPointerDown={onTap}>
          {!found && <div className="scan-hint">📷 ส่องกล้องไปที่ป้ายบอสที่โถงกลาง</div>}
          {found && <div className="tap-hint">แตะรัว ๆ เพื่อโจมตี!</div>}
        </div>
      )}
      {floaters.map((f) => <div key={f.id} className={`floater ${f.cls}`} style={{ left: f.x, top: f.y }}>{f.text}</div>)}

      {/* ปุ่มสกิล */}
      {phase === 'playing' && (
        <div className="skills">
          {SKILLS.map((s) => {
            const ready = charges[s] > now;
            const cd = s === 'rally' ? Math.max(0, rallyCdUntil - serverNow) : 0; // Rally พักสกิลทั้งรอบ
            const sub = ready
              ? (cd > 0 ? `พักสกิล ${Math.ceil(cd / 1000)}s` : `พร้อมใช้ · ${Math.ceil((charges[s] - now) / 1000)}s`)
              : (quizCd > 0 ? `ชาร์จได้ใน ${Math.ceil(quizCd / 1000)}s` : '❓ ตอบควิซเพื่อชาร์จ');
            return (
              <button key={s} title={SKILL_HINT[s]} className={`btn skill-btn ${s} ${ready && cd === 0 ? 'ready' : ''}`}
                disabled={ready ? !found || cd > 0 : quizCd > 0 || !!quiz}
                onClick={() => (ready ? fireSkill(s) : openQuiz(s))}>
                <span>{SKILL_LABEL[s]}</span><small>{sub}</small>
              </button>
            );
          })}
        </div>
      )}

      {/* Lobby */}
      {(phase === 'lobby' || phase === 'starting') && !endStatus && !paused && (
        <div className="overlay">
          <div className="card">
            <div className="logo">🐉</div>
            {boss?.active ? (
              <>
                <h2>{boss.name} กำลังอาละวาด!</h2>
                <p className="muted">{boss.description}</p>
                {boss.rewardText && <p>🎁 รางวัล: {boss.rewardText}</p>}
                {stageError && <div className="error">{stageError}</div>}
                <button className="btn primary big" disabled={phase === 'starting'} onClick={() => startGame('camera')}>
                  {phase === 'starting' ? 'กำลังเรียกบอส…' : '⚔️ เรียกบอสออกมาสู้'}
                </button>
                <button className="btn link" disabled={phase === 'starting'} onClick={() => startGame('plain')}>
                  เล่นแบบไม่ใช้กล้อง
                </button>
                <button className="btn link small" disabled={phase === 'starting'} onClick={() => startGame('ar')}>
                  มีป้ายบอส? สแกนป้ายแบบ AR
                </button>
              </>
            ) : (
              <>
                <h2>รอผู้ดูแลเริ่มการต่อสู้…</h2>
                <p className="muted">หน้านี้จะอัปเดตเองเมื่อบอสปรากฏตัว</p>
              </>
            )}
            <p className="muted small">🔔 ถ้าไม่ได้ยินเสียง ให้ปิดโหมดเงียบของมือถือ</p>
            <button className="btn link small" onClick={onLogout}>ไม่ใช่ {user.name}? เปลี่ยนชื่อ</button>
          </div>
        </div>
      )}

      {/* หยุดชั่วคราว (ผู้ดูแลกด) ไม่ใช่จบเกม: เวลาหยุดนับ และกลับมาเล่นต่อได้เอง */}
      {paused && !endStatus && (
        <div className="overlay">
          <div className="card">
            <div className="logo">⏸</div>
            <h2>หยุดการต่อสู้ชั่วคราว</h2>
            <p className="muted">เวลาและเลือดบอสยังเก็บไว้ รอผู้ดูแลกดดำเนินการต่อ หน้านี้จะกลับมาเล่นเองอัตโนมัติ</p>
            <p>เวลาที่เหลือ <b>{fmtTime(remaining)}</b></p>
          </div>
        </div>
      )}

      {/* จบเกม */}
      {endStatus && (
        <div className="overlay">
          <div className={`card end ${endStatus}`}>
            <h1>{endStatus === 'victory' ? '🎉 Victory!' : endStatus === 'failed' ? '⏰ หมดเวลา' : '⏹ สิ้นสุดการต่อสู้'}</h1>
            {endStatus === 'victory' && boss?.rewardText && <p>ปลดล็อกรางวัล: <b>{boss.rewardText}</b></p>}
            <p>ดาเมจของคุณ <b>{fmt(myDamage)}</b>{myRank ? ` (อันดับ ${myRank})` : ''}</p>
            <p className="muted">รอรอบถัดไปได้เลย</p>
            <button className="btn link small" onClick={onLogout}>ไม่ใช่ {user.name}? เปลี่ยนชื่อ</button>
          </div>
        </div>
      )}

      {/* ควิซ */}
      {quiz && (
        <div className="overlay">
          <div className="card quiz-card">
            <div className="muted">ตอบถูกได้ {SKILL_LABEL[quiz.skill]} · {SKILL_HINT[quiz.skill]}</div>
            <h3>{quiz.question}</h3>
            <div className="choices">
              {quiz.choices.map((c, i) => (
                <button key={i} onClick={() => answer(i)} disabled={!!quizResult}
                  className={`btn choice ${quizResult ? (i === quizResult.correctIndex ? 'correct' : i === quizResult.picked ? 'wrong' : '') : ''}`}>
                  {c}
                </button>
              ))}
            </div>
            {quizResult && <div className={quizResult.correct ? 'ok-text' : 'error'}>{quizResult.correct ? 'ถูกต้อง! สกิลพร้อมใช้' : 'ผิด ลองใหม่รอบหน้า'}</div>}
            {!quizResult && <button className="btn link small" onClick={() => setQuiz(null)}>ปิด</button>}
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
