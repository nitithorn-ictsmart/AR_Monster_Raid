import { useCallback, useEffect, useRef, useState } from 'react';
import Qr from '../Qr';
import { fmt, fmtTime } from '../api';
import { useNow, useRaidStatus, type RaidEvent } from '../useRaidStatus';
import { SKILL_ICON } from '../skills';
import { GameAudio } from '../audio';

// จอทีวีเล่นเพลงหลัก (ต่อลำโพงโถงกลาง) ถ้าเบราว์เซอร์ไม่ให้เล่นเอง จะมีปุ่ม "แตะเพื่อเปิดเสียง" ครั้งเดียว
// หรือเปิด Chrome แบบ kiosk ด้วย --autoplay-policy=no-user-gesture-required
const audio = new GameAudio('raid.audio.tv', { sfx: true, music: true });

// จอทีวีกลางออฟฟิศ: /tv?key=TV_DISPLAY_KEY
export default function Tv() {
  const key = new URLSearchParams(location.search).get('key') ?? '';
  const [events, setEvents] = useState<{ id: number; text: string; cls: string }[]>([]);
  const [lastHit, setLastHit] = useState('');
  const [shake, setShake] = useState(false);
  const id = useRef(0);
  const prevHp = useRef<number | undefined>(undefined);
  const [soundReady, setSoundReady] = useState(false);
  const [musicOn, setMusicOn] = useState(audio.prefs.music);
  useEffect(() => { void audio.unlock().then(setSoundReady); }, []);

  const push = useCallback((text: string, cls = '') => {
    const n = ++id.current;
    setEvents((e) => [{ id: n, text, cls }, ...e].slice(0, 6));
  }, []);

  const onEvent = useCallback((e: RaidEvent) => {
    if (e.type === 'skill') {
      const effect = e.damage > 0 ? `  −${fmt(e.damage)}` : e.skill === 'rally' ? ` ทั้งทีมแตะแรงขึ้น ×${e.mult}` : ` ×${e.mult}`;
      push(`${SKILL_ICON[e.skill]} ${e.name} ใช้ ${e.skill.toUpperCase()}${effect}`, e.skill);
      if (e.skill === 'ultimate' || e.skill === 'rally') audio.play(e.skill, 0.7); // สกิลเล็กไม่เล่นเสียงบนทีวี กันหนวกหู
    }
    if (e.type === 'raid_start') { setEvents([]); setLastHit(''); push(`⚔️ ${e.bossName} ปรากฏตัว!`); }
    if (e.type === 'last_hit') setLastHit(e.name);
    if (e.type === 'raid_resume') push('▶ ดำเนินการต่อ! สู้ต่อเลย');
    if (e.type === 'raid_end') audio.play(e.status === 'victory' ? 'victory' : 'fail');
  }, [push]);

  const { snap, connected, clockOffset } = useRaidStatus(`key=${encodeURIComponent(key)}`, onEvent);
  const now = useNow(200);

  useEffect(() => {
    if (snap?.hp !== undefined && prevHp.current !== undefined && snap.hp < prevHp.current) {
      setShake(true);
      const t = setTimeout(() => setShake(false), 200);
      prevHp.current = snap.hp;
      return () => clearTimeout(t);
    }
    prevHp.current = snap?.hp;
  }, [snap?.hp]);

  const status = snap?.status ?? 'idle';
  const maxHp = snap?.maxHp ?? 1;
  const hp = snap?.hp ?? maxHp;
  const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
  const paused = status === 'paused';
  const remaining = paused ? (snap?.remainingMs ?? 0) : snap?.endsAt ? snap.endsAt - (now + clockOffset) : 0;
  const joinUrl = `${location.origin}/play`;
  const rallyLeft = snap?.rallyUntil ? snap.rallyUntil - (now + clockOffset) : 0;
  // เพลงช่วงท้าย: บอสเหลือ ≤ 30% หรือเหลือเวลา ≤ 60 วินาที
  const track = status !== 'running' ? null : (hp / maxHp <= 0.3 || (remaining > 0 && remaining <= 60000)) ? 'climax' : 'main';
  useEffect(() => { audio.music(track); }, [track, soundReady]);

  return (
    <div className={`tv ${status}`}>
      {!connected && <div className="tv-offline">กำลังเชื่อมต่อเซิร์ฟเวอร์…</div>}
      {!soundReady && <button className="tv-sound" onClick={() => void audio.unlock().then(setSoundReady)}>🔊 แตะเพื่อเปิดเสียง</button>}
      {soundReady && (
        <button className="tv-audio" title="เปิด/ปิดเพลง" onClick={() => { audio.setPrefs({ music: !audio.prefs.music }); setMusicOn(audio.prefs.music); }}>
          {musicOn ? '🎵' : '🔇'}
        </button>
      )}

      {status === 'idle' ? (
        <div className="tv-idle">
          <div className="tv-logo">🐉</div>
          <h1>AR Monster Raid</h1>
          <p>เตรียมตัวให้พร้อม บอสกำลังจะมา!</p>
          <Qr text={joinUrl} className="tv-qr big" />
          <p className="tv-join">สแกน QR หรือเข้า <b>{joinUrl}</b> แล้วพิมพ์ชื่อเข้าเล่น</p>
        </div>
      ) : (
        <>
          <header className="tv-head">
            <h1>{snap?.bossName}</h1>
            <div className={`tv-timer ${status === 'running' && remaining < 30000 ? 'warn' : ''}`}>
              {status === 'running' || paused ? fmtTime(remaining) : '00:00'}
            </div>
          </header>

          <div className={`tv-hp ${shake ? 'shake' : ''}`}>
            <div className="fill" style={{ width: `${pct}%` }} />
            <div className="label">{fmt(hp)} / {fmt(maxHp)} HP ({pct.toFixed(1)}%)</div>
          </div>

          {status === 'running' && rallyLeft > 0 && (
            <div className="tv-rally">📣 RALLY! ดาเมจแตะของทุกคนเพิ่มขึ้น · เหลือ {Math.ceil(rallyLeft / 1000)} วินาที</div>
          )}

          <main className="tv-main">
            <section className="tv-top">
              <h2>🏆 Top Damage</h2>
              <ol>
                {(snap?.top ?? []).map((t) => (
                  <li key={t.empId} className={`r${t.rank}`}>
                    <span className="rank">{t.rank}</span>
                    <span className="name">{t.name}</span>
                    <span className="dmg">{fmt(t.damage)}</span>
                  </li>
                ))}
                {!snap?.top?.length && <li className="muted">ยังไม่มีใครโจมตี — มาเป็นคนแรก!</li>}
              </ol>
            </section>
            <section className="tv-side">
              <div className="tv-stat"><span>ผู้ร่วมรบ</span><b>{fmt(snap?.players ?? 0)}</b><span>คน</span></div>
              {snap?.rewardText && <div className="tv-reward">🎁 {snap.rewardText}</div>}
              <div className="tv-events">
                {events.map((e) => <div key={e.id} className={`ev ${e.cls}`}>{e.text}</div>)}
              </div>
              <div className="tv-joinbox">
                <Qr text={joinUrl} className="tv-qr" />
                <div className="tv-join small">ร่วมสู้! สแกน QR หรือเข้า <b>{joinUrl}</b> แล้วพิมพ์ชื่อ</div>
              </div>
            </section>
          </main>

          {paused && (
            <div className="tv-result paused">
              <h1>⏸ หยุดชั่วคราว</h1>
              <p>เวลาที่เหลือ <b>{fmtTime(remaining)}</b> · บอสเหลือ {fmt(hp)} HP</p>
              <p>รอผู้ดูแลดำเนินการต่อ</p>
            </div>
          )}
          {status !== 'running' && !paused && (
            <div className={`tv-result ${status}`}>
              <h1>{status === 'victory' ? '🎉 VICTORY! 🎉' : status === 'failed' ? '⏰ หมดเวลา…' : '⏹ สิ้นสุดการต่อสู้'}</h1>
              {status === 'victory' && lastHit && <p>ผู้ปิดฉาก: <b>{lastHit}</b></p>}
              {status === 'victory' && snap?.rewardText && <p className="reward">ปลดล็อก: {snap.rewardText}</p>}
              {status === 'failed' && <p>บอสเหลือ {fmt(hp)} HP — รอบหน้าเอาใหม่!</p>}
              {snap?.top?.[0] && <p>MVP: <b>{snap.top[0].name}</b> ({fmt(snap.top[0].damage)})</p>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
