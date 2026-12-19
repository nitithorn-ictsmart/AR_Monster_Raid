import { useEffect, useRef, useState } from 'react';
import type { Skill } from './skills';

export interface TopEntry { rank: number; empId: number; name: string; damage: number }
export interface Snapshot {
  type: 'snapshot';
  status: 'idle' | 'running' | 'paused' | 'victory' | 'failed' | 'stopped';
  raidId?: number;
  bossName?: string;
  rewardText?: string;
  maxHp?: number;
  hp?: number;
  startedAt?: number;
  endsAt?: number;
  remainingMs?: number; // มีเฉพาะตอนหยุดชั่วคราว
  players?: number;
  rallyUntil?: number; // บัฟทีมที่กำลังทำงาน (เวลาของ Server)
  top?: TopEntry[];
  serverTime: number;
}
export type RaidEvent =
  | { type: 'raid_start'; raidId: number; bossName: string }
  | { type: 'raid_pause'; raidId: number; remainingMs: number }
  | { type: 'raid_resume'; raidId: number; endsAt: number }
  | { type: 'raid_end'; raidId: number; status: Snapshot['status']; hp: number }
  | { type: 'skill'; raidId: number; empId: number; name: string; skill: Skill; damage: number; mult?: number; until?: number; cooldownUntil?: number }
  | { type: 'last_hit'; raidId: number; empId: number; name: string };

// ต่อ WebSocket ไปที่ raid-status พร้อม reconnect อัตโนมัติ
// clockOffset = serverTime - Date.now() ใช้นับเวลาถอยหลังให้ตรงกับ server
export function useRaidStatus(query: string | null, onEvent?: (e: RaidEvent) => void) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [clockOffset, setClockOffset] = useState(0);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (query === null) return;
    let ws: WebSocket | null = null;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout>;
    let closed = false;

    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/api/raid-status/ws?${query}`);
      ws.onopen = () => { retry = 0; setConnected(true); };
      ws.onmessage = (m) => {
        const msg = JSON.parse(m.data);
        if (msg.serverTime) setClockOffset(msg.serverTime - Date.now());
        if (msg.type === 'snapshot') setSnap(msg);
        else if (msg.type !== 'clock') onEventRef.current?.(msg);
      };
      ws.onclose = () => {
        setConnected(false);
        if (closed) return;
        timer = setTimeout(connect, Math.min(1000 * 2 ** retry++, 10000));
      };
      ws.onerror = () => ws?.close();
    };
    connect();
    return () => { closed = true; clearTimeout(timer); ws?.close(); };
  }, [query]);

  return { snap, connected, clockOffset };
}

// นาฬิกาที่ render ใหม่ทุก ~250ms
export function useNow(intervalMs = 250) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
