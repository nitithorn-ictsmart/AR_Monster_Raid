import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { SKILLS, SKILL_LABEL, type Skill } from '../skills';
import { api, ApiError, fmt, fmtTime, session, type User } from '../api';
import { useNow, useRaidStatus } from '../useRaidStatus';
import Login from './Login';

interface Boss { id: number; name: string; description: string | null; maxHp: number; timeLimitSec: number; modelUrl: string; mindUrl: string; rewardText: string | null }
interface Quiz { id: number; question: string; choices: string[]; answerIndex: number; skill: Skill; isActive: boolean }
interface RaidHistory { id: number; status: string; max_hp: number; final_hp: number | null; started_at: string; ended_at: string | null; boss_name: string }
interface Summary {
  raid: { id: number; bossName: string; status: string; maxHp: number; finalHp: number | null; startedAt: string; endedAt: string | null; rewardText: string | null };
  totals: { damage: number; hits: number; players: number };
  quiz: { attempts: number; correct: number };
  cheat: { flags: number; flagged_players: number };
  departments: { department: string; damage: number; players: number }[];
  top: { rank: number; code: string; name: string; department: string; damage: number; taps: number; skills: number }[];
}

const STATUS_TH: Record<string, string> = { running: 'กำลังเล่น', paused: 'หยุดชั่วคราว', victory: 'ชนะ', failed: 'หมดเวลา', stopped: 'สิ้นสุด', idle: 'ว่าง' };

export default function Admin() {
  const [user, setUser] = useState<User | null>(() => session.get('admin')?.user ?? null);
  const [tab, setTab] = useState<'raid' | 'bosses' | 'quizzes'>('raid');
  if (!user) return <Login role="admin" onDone={setUser} />;
  const logout = () => { session.clear('admin'); setUser(null); };
  return (
    <div className="admin">
      <nav className="admin-nav">
        <b>🐉 Raid Admin</b>
        {(['raid', 'bosses', 'quizzes'] as const).map((t) => (
          <button key={t} className={`tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>
            {{ raid: 'ควบคุม Raid', bosses: 'บอส', quizzes: 'ควิซ' }[t]}
          </button>
        ))}
        <span className="spacer" />
        <a href="/tv" target="_blank" rel="noreferrer">เปิดจอทีวี ↗</a>
        <button className="btn link small" onClick={logout}>ออก ({user.code})</button>
      </nav>
      <div className="admin-body">
        {tab === 'raid' && <RaidPanel onAuthError={logout} />}
        {tab === 'bosses' && <BossPanel />}
        {tab === 'quizzes' && <QuizPanel />}
      </div>
    </div>
  );
}

function useAsync() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true); setError('');
    try { return await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'ผิดพลาด'); } finally { setBusy(false); }
  }, []);
  return { error, busy, run, setError };
}

function RaidPanel({ onAuthError }: { onAuthError: () => void }) {
  const token = session.get('admin')?.token ?? '';
  const { snap, connected, clockOffset } = useRaidStatus(`token=${encodeURIComponent(token)}`);
  const now = useNow(500);
  const [bosses, setBosses] = useState<Boss[]>([]);
  const [bossId, setBossId] = useState<number>(0);
  const [history, setHistory] = useState<RaidHistory[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const { error, busy, run } = useAsync();

  const refresh = useCallback(async () => {
    try {
      const [b, r] = await Promise.all([
        api<Boss[]>('/api/admin/bosses', { as: 'admin' }),
        api<{ history: RaidHistory[] }>('/api/admin/raid', { as: 'admin' }),
      ]);
      setBosses(b);
      setBossId((id) => id || b.at(-1)?.id || 0);
      setHistory(r.history);
    } catch (e) { if (e instanceof ApiError && e.status === 401) onAuthError(); }
  }, [onAuthError]);
  useEffect(() => { void refresh(); }, [refresh, snap?.status]);

  const running = snap?.status === 'running';
  const paused = snap?.status === 'paused';
  const live = running || paused; // มี Raid ค้างอยู่ ต้องสิ้นสุดก่อนจึงเริ่มรอบใหม่ได้
  const start = () => run(async () => { await api('/api/admin/raid/start', { body: { bossId }, as: 'admin' }); await refresh(); });
  const pause = () => run(async () => { await api('/api/admin/raid/pause', { method: 'POST', as: 'admin' }); await refresh(); });
  const resume = () => run(async () => { await api('/api/admin/raid/resume', { method: 'POST', as: 'admin' }); await refresh(); });
  const stop = () => {
    if (!confirm('สิ้นสุด Raid นี้เลย? ผลจะถูกบันทึกเป็น "สิ้นสุด" เล่นต่อไม่ได้ และต้องเริ่มรอบใหม่')) return;
    void run(async () => { await api('/api/admin/raid/stop', { method: 'POST', as: 'admin' }); await refresh(); });
  };
  // สรุปผลเปิดเป็นหน้าต่างลอย (เดิมแสดงต่อท้ายตารางประวัติ 20 แถว จึงมองไม่เห็นว่ากดแล้วมีอะไรเกิดขึ้น)
  const [summaryState, setSummaryState] = useState<{ id: number; error?: string } | null>(null);
  const openSummary = async (id: number) => {
    setSummary(null); setSummaryState({ id });
    try { setSummary(await api<Summary>(`/api/admin/raids/${id}/summary`, { as: 'admin' })); }
    catch (e) {
      if (e instanceof ApiError && e.status === 401) { onAuthError(); return; }
      setSummaryState({ id, error: e instanceof Error ? e.message : 'โหลดสรุปผลไม่สำเร็จ' });
    }
  };
  const closeSummary = () => { setSummary(null); setSummaryState(null); };
  useEffect(() => {
    if (!summaryState) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeSummary(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [summaryState]);

  function exportCsv(s: Summary) {
    const rows = [['อันดับ', 'รหัส', 'ชื่อ', 'แผนก', 'ดาเมจ', 'จำนวนแตะ', 'สกิล'], ...s.top.map((t) => [t.rank, t.code, t.name, t.department, t.damage, t.taps, t.skills])];
    const csv = '\uFEFF' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `raid-${s.raid.id}-summary.csv`;
    a.click();
  }

  const remaining = snap?.endsAt ? snap.endsAt - (now + clockOffset) : 0;
  return (
    <div className="grid2">
      <section className="card">
        <h2>สถานะปัจจุบัน <span className={`dot ${connected ? 'ok' : ''}`} /></h2>
        {snap && snap.status !== 'idle' ? (
          <>
            <p><b>{snap.bossName}</b> — <span className={`badge ${snap.status}`}>{STATUS_TH[snap.status]}</span></p>
            <div className="hpbar"><div className="fill" style={{ width: `${((snap.hp ?? 0) / (snap.maxHp || 1)) * 100}%` }} /><span>{fmt(snap.hp ?? 0)} / {fmt(snap.maxHp ?? 0)}</span></div>
            <p>เวลาเหลือ {running ? fmtTime(remaining) : paused ? fmtTime(snap.remainingMs ?? 0) : '—'} · ผู้เล่น {fmt(snap.players ?? 0)} คน</p>
          </>
        ) : <p className="muted">ยังไม่มี Raid</p>}
        <hr />
        <label>เลือกบอส
          <select value={bossId} onChange={(e) => setBossId(Number(e.target.value))} disabled={live}>
            {bosses.map((b) => <option key={b.id} value={b.id}>{b.name} — {fmt(b.maxHp)} HP / {Math.round(b.timeLimitSec / 60)} นาที</option>)}
          </select>
        </label>
        <div className="row">
          <button className="btn primary" disabled={busy || live || !bossId} onClick={start}>▶ เริ่ม Raid</button>
          {paused
            ? <button className="btn primary" disabled={busy} onClick={resume}>⏵ ดำเนินการต่อ</button>
            : <button className="btn" disabled={busy || !running} onClick={pause}>⏸ หยุดชั่วคราว</button>}
          <button className="btn danger" disabled={busy || !live} onClick={stop}>⏹ สิ้นสุด</button>
        </div>
        {error && <div className="error">{error}</div>}
      </section>

      <section className="card">
        <h2>Top Damage (สด)</h2>
        <table><tbody>
          {(snap?.top ?? []).map((t) => <tr key={t.empId}><td>{t.rank}</td><td>{t.name}</td><td className="num">{fmt(t.damage)}</td></tr>)}
        </tbody></table>
      </section>

      <section className="card wide">
        <h2>ประวัติ Raid</h2>
        <table>
          <thead><tr><th>#</th><th>บอส</th><th>ผล</th><th>HP เหลือ</th><th>เริ่ม</th><th /></tr></thead>
          <tbody>
            {history.map((h) => (
              <tr key={h.id}>
                <td>{h.id}</td><td>{h.boss_name}</td>
                <td><span className={`badge ${h.status}`}>{STATUS_TH[h.status] ?? h.status}</span></td>
                <td className="num">{h.final_hp === null ? '—' : fmt(h.final_hp)}</td>
                <td>{new Date(h.started_at).toLocaleString('th-TH')}</td>
                <td><button className="btn link small" onClick={() => openSummary(h.id)}>สรุปผล</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {summaryState && (
        <div className="modal" onClick={closeSummary}>
          <section className="card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <button className="btn link modal-close" onClick={closeSummary} aria-label="ปิด">✕</button>
            {!summary ? (
              summaryState.error
                ? <><h2>สรุปผล Raid #{summaryState.id}</h2><div className="error">{summaryState.error}</div></>
                : <p className="muted">กำลังโหลดสรุปผล Raid #{summaryState.id}…</p>
            ) : (<>
          <h2>สรุปผล Raid #{summary.raid.id}: {summary.raid.bossName} <span className={`badge ${summary.raid.status}`}>{STATUS_TH[summary.raid.status]}</span></h2>
          <div className="stats">
            <div><b>{fmt(summary.totals.damage)}</b><span>ดาเมจรวม</span></div>
            <div><b>{fmt(summary.totals.players)}</b><span>ผู้เล่น</span></div>
            <div><b>{fmt(summary.totals.hits)}</b><span>การโจมตี</span></div>
            <div><b>{summary.quiz.correct}/{summary.quiz.attempts}</b><span>ควิซถูก</span></div>
            <div><b>{summary.cheat.flags}</b><span>ธงโกง ({summary.cheat.flagged_players} คน)</span></div>
          </div>
          <h3>ตามแผนก</h3>
          <table><tbody>{summary.departments.map((d) => <tr key={d.department ?? '-'}><td>{d.department ?? 'ไม่ระบุแผนก'}</td><td className="num">{fmt(d.damage)}</td><td className="num">{d.players} คน</td></tr>)}</tbody></table>
          <h3>Top 50 <button className="btn link small" onClick={() => exportCsv(summary)}>ดาวน์โหลด CSV</button></h3>
          <table>
            <thead><tr><th>#</th><th>รหัส</th><th>ชื่อ</th><th>แผนก</th><th>ดาเมจ</th><th>แตะ</th><th>สกิล</th></tr></thead>
            <tbody>{summary.top.map((t) => <tr key={t.code}><td>{t.rank}</td><td>{t.code}</td><td>{t.name}</td><td>{t.department}</td><td className="num">{fmt(t.damage)}</td><td className="num">{fmt(t.taps)}</td><td className="num">{t.skills}</td></tr>)}</tbody>
          </table>
            </>)}
          </section>
        </div>
      )}
    </div>
  );
}

const emptyBoss: Omit<Boss, 'id'> = { name: '', description: '', maxHp: 200000, timeLimitSec: 600, modelUrl: '/assets/boss/boss.glb', mindUrl: '/assets/targets/boss.mind', rewardText: '' };

function BossPanel() {
  const [list, setList] = useState<Boss[]>([]);
  const [edit, setEdit] = useState<(Omit<Boss, 'id'> & { id?: number }) | null>(null);
  const { error, busy, run } = useAsync();
  const load = useCallback(() => run(async () => setList(await api<Boss[]>('/api/admin/bosses', { as: 'admin' }))), [run]);
  useEffect(() => { void load(); }, [load]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!edit) return;
    const { id, ...body } = edit;
    const ok = await run(async () => {
      await api(id ? `/api/admin/bosses/${id}` : '/api/admin/bosses', { method: id ? 'PUT' : 'POST', body, as: 'admin' });
      return true;
    });
    if (ok) { setEdit(null); void load(); }
  }
  const set = (k: keyof Boss, v: string | number) => setEdit((b) => (b ? { ...b, [k]: v } : b));

  return (
    <div className="grid2">
      <section className="card">
        <h2>บอสทั้งหมด <button className="btn small" onClick={() => setEdit({ ...emptyBoss })}>+ เพิ่ม</button></h2>
        <table><tbody>
          {list.map((b) => (
            <tr key={b.id}><td>{b.id}</td><td>{b.name}</td><td className="num">{fmt(b.maxHp)} HP</td><td>{Math.round(b.timeLimitSec / 60)} นาที</td>
              <td><button className="btn link small" onClick={() => setEdit({ ...b, description: b.description ?? '', rewardText: b.rewardText ?? '' })}>แก้ไข</button></td></tr>
          ))}
        </tbody></table>
        <p className="muted small">ไฟล์โมเดล (.glb) และป้าย (.mind) ให้วางไว้ใน <code>web/public/assets/</code> แล้ว build ใหม่ ถ้าไม่มีไฟล์ .glb ระบบจะใช้บอสสำรองที่สร้างจากรูปทรงพื้นฐาน</p>
      </section>
      {edit && (
        <form className="card" onSubmit={save}>
          <h2>{edit.id ? `แก้ไขบอส #${edit.id}` : 'เพิ่มบอส'}</h2>
          <label>ชื่อ<input value={edit.name} onChange={(e) => set('name', e.target.value)} required maxLength={100} /></label>
          <label>คำอธิบาย<textarea value={edit.description ?? ''} onChange={(e) => set('description', e.target.value)} maxLength={1000} /></label>
          <div className="row">
            <label>HP สูงสุด<input type="number" min={1} value={edit.maxHp} onChange={(e) => set('maxHp', Number(e.target.value))} required /></label>
            <label>เวลา (วินาที)<input type="number" min={30} value={edit.timeLimitSec} onChange={(e) => set('timeLimitSec', Number(e.target.value))} required /></label>
          </div>
          <label>ไฟล์โมเดล .glb<input value={edit.modelUrl} onChange={(e) => set('modelUrl', e.target.value)} required /></label>
          <label>ไฟล์ป้าย .mind<input value={edit.mindUrl} onChange={(e) => set('mindUrl', e.target.value)} required /></label>
          <label>รางวัล<input value={edit.rewardText ?? ''} onChange={(e) => set('rewardText', e.target.value)} maxLength={300} /></label>
          <p className="muted small">แนะนำ HP ≈ จำนวนคน × 10 ดาเมจ × 6 แตะ/วินาที × เวลา(วินาที) × 0.3 เช่น 150 คน × 5 นาที ≈ 800,000</p>
          {error && <div className="error">{error}</div>}
          <div className="row"><button className="btn primary" disabled={busy}>บันทึก</button><button type="button" className="btn" onClick={() => setEdit(null)}>ยกเลิก</button></div>
        </form>
      )}
    </div>
  );
}

const emptyQuiz: Omit<Quiz, 'id'> = { question: '', choices: ['', '', '', ''], answerIndex: 0, skill: 'critical', isActive: true };

function QuizPanel() {
  const [list, setList] = useState<Quiz[]>([]);
  const [edit, setEdit] = useState<(Omit<Quiz, 'id'> & { id?: number }) | null>(null);
  const { error, busy, run } = useAsync();
  const load = useCallback(() => run(async () => setList(await api<Quiz[]>('/api/admin/quizzes', { as: 'admin' }))), [run]);
  useEffect(() => { void load(); }, [load]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!edit) return;
    const { id, ...rest } = edit;
    const kept = rest.choices.map((c, i) => ({ c: c.trim(), i })).filter((x) => x.c);
    const answerIndex = kept.findIndex((x) => x.i === rest.answerIndex);
    const ok = await run(async () => {
      if (answerIndex < 0) throw new Error('ตัวเลือกที่เป็นเฉลยต้องไม่ว่าง');
      await api(id ? `/api/admin/quizzes/${id}` : '/api/admin/quizzes', {
        method: id ? 'PUT' : 'POST', body: { ...rest, choices: kept.map((x) => x.c), answerIndex }, as: 'admin',
      });
      return true;
    });
    if (ok) { setEdit(null); void load(); }
  }
  const toggle = (q: Quiz) => run(async () => {
    await api(`/api/admin/quizzes/${q.id}`, { method: 'PUT', body: { ...q, isActive: !q.isActive }, as: 'admin' });
    await load();
  });

  return (
    <div className="grid2">
      <section className="card">
        <h2>คลังควิซ <button className="btn small" onClick={() => setEdit({ ...emptyQuiz, choices: ['', '', '', ''] })}>+ เพิ่ม</button></h2>
        <table><tbody>
          {list.map((q) => (
            <tr key={q.id} className={q.isActive ? '' : 'inactive'}>
              <td>{q.id}</td><td>{q.question}<div className="muted small">เฉลย: {q.choices[q.answerIndex]}</div></td>
              <td><span className={`badge ${q.skill}`}>{q.skill}</span></td>
              <td><button className="btn link small" onClick={() => setEdit({ ...q })}>แก้ไข</button>
                <button className="btn link small" onClick={() => toggle(q)}>{q.isActive ? 'ปิด' : 'เปิด'}</button></td>
            </tr>
          ))}
        </tbody></table>
      </section>
      {edit && (
        <form className="card" onSubmit={save}>
          <h2>{edit.id ? `แก้ไขควิซ #${edit.id}` : 'เพิ่มควิซ'}</h2>
          <label>คำถาม<textarea value={edit.question} onChange={(e) => setEdit({ ...edit, question: e.target.value })} required maxLength={500} /></label>
          {edit.choices.map((c, i) => (
            <label key={i} className="choice-row">
              <input type="radio" name="ans" checked={edit.answerIndex === i} onChange={() => setEdit({ ...edit, answerIndex: i })} />
              <input value={c} placeholder={`ตัวเลือก ${i + 1}`} maxLength={200}
                onChange={(e) => setEdit({ ...edit, choices: edit.choices.map((x, j) => (j === i ? e.target.value : x)) })} />
            </label>
          ))}
          <p className="muted small">เลือกวงกลมหน้าคำตอบที่ถูก (ใส่ได้ 2–6 ตัวเลือก ช่องว่างจะถูกตัดออก)</p>
          <label>สกิลที่ได้
            <select value={edit.skill} onChange={(e) => setEdit({ ...edit, skill: e.target.value as Quiz['skill'] })}>
              {SKILLS.map((s) => <option key={s} value={s}>{SKILL_LABEL[s]}</option>)}
            </select>
          </label>
          {error && <div className="error">{error}</div>}
          <div className="row"><button className="btn primary" disabled={busy}>บันทึก</button><button type="button" className="btn" onClick={() => setEdit(null)}>ยกเลิก</button></div>
        </form>
      )}
    </div>
  );
}
