import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { api, ApiError, fmt, fmtTime, session, type User } from '../api';
import { AttackClient, type Skill } from '../attackClient';
import { BossStage, type StageMode } from '../ar/BossStage';
import { useNow, useRaidStatus, type RaidEvent } from '../useRaidStatus';
import Login from './Login';

interface BossInfo {
  status: string; active: boolean; raidId?: number; name?: string; description?: string;
  maxHp?: number; hp?: number; endsAt?: number; modelUrl?: string; mindUrl?: string; rewardText?: string;
}
interface Quiz { quizId: number; question: string; choices: string[]; skill: Skill; answerWithinSec: number }
interface Floater { id: number; x: number; y: number; text: string; cls: string }

const SKILL_LABEL: Record<Skill, string> = { critical: 'Critical ⚡', ultimate: 'Ultimate 🔥' };

export default function Play() {
  const [user, setUser] = useState<User | null>(() => session.get('player')?.user ?? null);
  if (!user) return <Login role="player" onDone={setUser} />;
  return <Game user={user} onLogout={() => { session.clear('player'); setUser(null); }} />;
}

function Game({ user, onLogout }: { user: User; onLogout: () => void }) {
  const token = session.get('player')?.token ?? '';
  const [boss, setBoss] = useState<BossInfo | null>(null);
  const [phase, setPhase] = useState<'lobby' | 'starting' | 'playing' | 'ended'>('lobby');
  const [mode, setMode] = useState<StageMode>('ar');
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
  const [charges, setCharges] = useState<Record<Skill, number>>({ critical: 0, ultimate: 0 }); // หมดอายุ (ms)
  const [stageError, setStageError] = useState('');

  const stageEl = useRef<HTMLDivElement>(null);
  const stage = useRef<BossStage | null>(null);
  const client = useRef<AttackClient | null>(null);
  const floaterId = useRef(0);
  const now = useNow(250);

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
      setFeed((f) => [`${e.name} ใช้ ${SKILL_LABEL[e.skill]} −${fmt(e.damage)}`, ...f].slice(0, 3));
    } else if (e.type === 'last_hit') {
      setFeed((f) => [`🏆 ${e.name} ปิดฉากบอส!`, ...f].slice(0, 3));
    } else if (e.type === 'raid_end') {
      setEndStatus(e.status); setHp(e.hp); setPhase('ended');
      client.current?.stop();
      if (e.status === 'victory') stage.current?.setDefeated();
    }
  }, [loadBoss, showToast, stopGame]);

  const { snap, connected, clockOffset } = useRaidStatus(`token=${encodeURIComponent(token)}`, onEvent);
  useEffect(() => { if (snap?.hp !== undefined && snap.raidId === boss?.raidId) setHp(snap.hp); }, [snap, boss?.raidId]);

  async function startGame(m: StageMode) {
    if (!boss?.active || !stageEl.current) return;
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
          if (r.kind !== 'tap') stage.current?.hit(r.kind);
        },
        onEnded: (reason) => { if (reason === 'logged_out') onLogout(); else void loadBoss(); },
        onError: showToast,
      });
      await c.start();
      client.current = c;
      setPhase('playing');
    } catch (err) {
      stopGame();
      setPhase('lobby');
      const msg = err instanceof ApiError ? err.message
        : m === 'ar' ? 'เปิดกล้องไม่ได้ กรุณาอนุญาตการใช้กล้อง หรือเลือกโหมดไม่ใช้กล้อง' : 'โหลดฉากไม่สำเร็จ';
      setStageError(msg);
    }
  }

  function onTap(e: PointerEvent<HTMLDivElement>) {
    if (phase !== 'playing' || !found || !client.current) return;
    client.current.tap();
    stage.current?.hit('tap');
    navigator.vibrate?.(8);
    const id = ++floaterId.current;
    setFloaters((f) => [...f.slice(-15), { id, x: e.clientX, y: e.clientY, text: `-${client.current?.tapDamage ?? 10}`, cls: '' }]);
    setTimeout(() => setFloaters((f) => f.filter((x) => x.id !== id)), 700);
  }

  async function openQuiz() {
    try {
      setQuizResult(null);
      setQuiz(await api<Quiz>('/api/boss/quiz', { as: 'player' }));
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
    setCharges((c) => ({ ...c, [s]: 0 }));
    const ok = await client.current.useSkill(s);
    if (ok) {
      const id = ++floaterId.current;
      setFloaters((f) => [...f, { id, x: innerWidth / 2, y: innerHeight * 0.4, text: SKILL_LABEL[s], cls: `skill ${s}` }]);
      setTimeout(() => setFloaters((f) => f.filter((x) => x.id !== id)), 1400);
    }
  }

  const maxHp = boss?.maxHp ?? snap?.maxHp ?? 1;
  const curHp = hp ?? maxHp;
  const pct = Math.max(0, Math.min(100, (curHp / maxHp) * 100));
  const endsAt = snap?.endsAt ?? boss?.endsAt;
  const remaining = endsAt ? endsAt - (now + clockOffset) : 0;
  const myRank = snap?.top?.find((t) => t.empId === user.id)?.rank;
  const quizCd = Math.max(0, quizCooldownUntil - now);

  return (
    <div className="play">
      <div ref={stageEl} className={`stage ${phase === 'playing' || phase === 'starting' ? 'on' : ''} ${mode}`} />

      {/* HUD */}
      <div className="hud">
        <div className="hud-top">
          <span className="boss-name">{boss?.name ?? '—'}</span>
          <span className={`timer ${remaining < 30000 ? 'warn' : ''}`}>{boss?.active || snap?.status === 'running' ? fmtTime(remaining) : ''}</span>
        </div>
        <div className="hpbar"><div className="fill" style={{ width: `${pct}%` }} /><span>{fmt(curHp)} / {fmt(maxHp)}</span></div>
        <div className="hud-sub">
          <span>{user.name}</span>
          <span>ดาเมจของฉัน <b>{fmt(myDamage)}</b>{myRank ? ` · อันดับ ${myRank}` : ''}</span>
          <span className={`dot ${connected ? 'ok' : ''}`} title={connected ? 'เชื่อมต่อแล้ว' : 'กำลังเชื่อมต่อ'} />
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
          <button className="btn quiz" onClick={openQuiz} disabled={quizCd > 0 || !!quiz}>
            {quizCd > 0 ? `ชาร์จได้ใน ${Math.ceil(quizCd / 1000)}s` : '❓ ตอบควิซชาร์จสกิล'}
          </button>
          {(['critical', 'ultimate'] as Skill[]).map((s) => (
            <button key={s} className={`btn skill-btn ${s} ${charges[s] > now ? 'ready' : ''}`}
              disabled={charges[s] <= now || !found} onClick={() => fireSkill(s)}>
              {SKILL_LABEL[s]}{charges[s] > now ? ` ${Math.ceil((charges[s] - now) / 1000)}s` : ''}
            </button>
          ))}
        </div>
      )}

      {/* Lobby */}
      {(phase === 'lobby' || phase === 'starting') && !endStatus && (
        <div className="overlay">
          <div className="card">
            <div className="logo">🐉</div>
            {boss?.active ? (
              <>
                <h2>{boss.name} กำลังอาละวาด!</h2>
                <p className="muted">{boss.description}</p>
                {boss.rewardText && <p>🎁 รางวัล: {boss.rewardText}</p>}
                {stageError && <div className="error">{stageError}</div>}
                <button className="btn primary big" disabled={phase === 'starting'} onClick={() => startGame('ar')}>
                  {phase === 'starting' ? 'กำลังเปิดกล้อง…' : '📷 สแกนป้ายเพื่อสู้'}
                </button>
                <button className="btn link" disabled={phase === 'starting'} onClick={() => startGame('plain')}>
                  เล่นแบบไม่ใช้กล้อง
                </button>
              </>
            ) : (
              <>
                <h2>รอผู้ดูแลเริ่มการต่อสู้…</h2>
                <p className="muted">หน้านี้จะอัปเดตเองเมื่อบอสปรากฏตัว</p>
              </>
            )}
            <button className="btn link small" onClick={onLogout}>ออกจากระบบ ({user.code})</button>
          </div>
        </div>
      )}

      {/* จบเกม */}
      {endStatus && (
        <div className="overlay">
          <div className={`card end ${endStatus}`}>
            <h1>{endStatus === 'victory' ? '🎉 Victory!' : endStatus === 'failed' ? '⏰ หมดเวลา' : '⏹ หยุดการต่อสู้'}</h1>
            {endStatus === 'victory' && boss?.rewardText && <p>ปลดล็อกรางวัล: <b>{boss.rewardText}</b></p>}
            <p>ดาเมจของคุณ <b>{fmt(myDamage)}</b>{myRank ? ` (อันดับ ${myRank})` : ''}</p>
            <p className="muted">รอรอบถัดไปได้เลย</p>
          </div>
        </div>
      )}

      {/* ควิซ */}
      {quiz && (
        <div className="overlay">
          <div className="card quiz-card">
            <div className="muted">ตอบถูกได้ {SKILL_LABEL[quiz.skill]}</div>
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
