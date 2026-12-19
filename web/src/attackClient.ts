import { api, ApiError } from './api';

import type { Skill } from './skills';
export type { Skill } from './skills';
interface SessionRes { nonce: string; tap: { damage: number; sendEveryMs: number; maxTapsPerRequest: number } }
// mult = ตัวคูณดาเมจแตะที่ Server ใช้ (จากบัฟ), until/cooldownUntil = เวลาของ Server (ms)
export interface HitRes { nonce: string | null; damage: number; hp: number; accepted?: number; mult?: number; until?: number; cooldownUntil?: number }

export interface AttackCallbacks {
  onHit: (r: { hp: number; damage: number; kind: 'tap' | Skill }) => void;
  onEnded: (reason: string) => void;
  onError: (message: string) => void;
  onRallyCooldown?: (retryAfterSec: number) => void;
}

// ส่งการโจมตีตาม nonce chain: ส่งได้ทีละคำขอ, รวมการแตะเป็นชุด, สกิลได้ลำดับก่อนการแตะ
export class AttackClient {
  tapDamage = 10;
  mult = 1; // ตัวคูณดาเมจแตะล่าสุดที่ Server แจ้งมา (ใช้แสดงผลเท่านั้น)
  private nonce: string | null = null;
  private pendingTaps = 0;
  private skillQueue: { skill: Skill; resolve: (r: HitRes | null) => void }[] = [];
  private busy = false;
  private stopped = false;
  private sendEveryMs = 400;
  private maxTaps = 30;
  private lastSend = 0;
  private timer?: ReturnType<typeof setInterval>;
  private needSession = false;

  constructor(private cb: AttackCallbacks) {}

  async start() {
    this.stopped = false;
    await this.openSession();
    this.timer = setInterval(() => void this.pump(), 50);
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    for (const q of this.skillQueue) q.resolve(null);
    this.skillQueue = [];
  }

  tap() {
    if (this.stopped) return;
    this.pendingTaps = Math.min(this.pendingTaps + 1, this.maxTaps * 2);
  }

  useSkill(skill: Skill): Promise<HitRes | null> {
    return new Promise((resolve) => this.skillQueue.push({ skill, resolve }));
  }

  private async openSession() {
    const s = await api<SessionRes>('/api/attack/session', { method: 'POST', as: 'player' });
    this.nonce = s.nonce;
    this.tapDamage = s.tap.damage;
    this.sendEveryMs = s.tap.sendEveryMs;
    this.maxTaps = s.tap.maxTapsPerRequest;
  }

  private async pump() {
    if (this.busy || this.stopped) return;
    if (!this.nonce) {
      // เปิด session ใหม่ไม่สำเร็จ (เช่น เน็ตหลุด): ลองใหม่ทุก 2 วินาที
      if (this.needSession && Date.now() - this.lastSend > 2000) {
        this.busy = true;
        this.lastSend = Date.now();
        try { await this.openSession(); this.needSession = false; } catch (e) {
          if (e instanceof ApiError && e.code === 'raid_not_active' && e.body.status !== 'paused') { this.stop(); this.cb.onEnded('ended'); }
        } finally { this.busy = false; }
      }
      return;
    }
    const skill = this.skillQueue.shift();
    if (!skill && (this.pendingTaps === 0 || Date.now() - this.lastSend < this.sendEveryMs)) return;

    this.busy = true;
    this.lastSend = Date.now();
    const nonce = this.nonce;
    this.nonce = null;
    try {
      if (skill) {
        const r = await api<HitRes>('/api/attack/skill', { body: { nonce, skill: skill.skill }, as: 'player' });
        this.nonce = r.nonce;
        skill.resolve(r);
        this.cb.onHit({ hp: r.hp, damage: r.damage, kind: skill.skill });
      } else {
        const taps = Math.min(this.pendingTaps, this.maxTaps);
        this.pendingTaps -= taps;
        const r = await api<HitRes>('/api/attack/tap', { body: { nonce, taps }, as: 'player' });
        this.nonce = r.nonce;
        this.mult = r.mult ?? 1;
        this.cb.onHit({ hp: r.hp, damage: r.damage, kind: 'tap' });
      }
      if (!this.nonce) { this.stop(); this.cb.onEnded('boss_defeated'); }
    } catch (err) {
      skill?.resolve(null);
      await this.recover(err);
    } finally {
      this.busy = false;
    }
  }

  private async recover(err: unknown) {
    const e = err instanceof ApiError ? err : new ApiError(0, 'unknown', 'เกิดข้อผิดพลาด');
    if (e.code === 'raid_not_active' && e.body.status === 'paused') {
      // ผู้ดูแลหยุดชั่วคราว: ทิ้งแตะที่ค้างไว้ แล้วรอเปิด session ใหม่เมื่อดำเนินการต่อ (pump ลองใหม่ทุก 2 วินาที)
      this.pendingTaps = 0;
      this.needSession = true;
      return;
    }
    if (e.code === 'raid_not_active') { this.stop(); this.cb.onEnded(String(e.body.status || 'ended')); return; }
    if ((e.code === 'no_charge' || e.code === 'rally_cooldown') && typeof e.body.nonce === 'string') {
      this.nonce = e.body.nonce;
      if (e.code === 'rally_cooldown') this.cb.onRallyCooldown?.(Number(e.body.retryAfterSec) || 45);
      this.cb.onError(e.message);
      return;
    }
    if (e.status === 401) { this.stop(); this.cb.onEnded('logged_out'); return; }
    if (e.status !== 409) this.cb.onError(e.message);
    // bad_nonce / เน็ตหลุด / 429: รอเล็กน้อยแล้วเปิด session ใหม่
    await new Promise((r) => setTimeout(r, e.status === 429 ? 1000 : 600));
    if (this.stopped) return;
    try { await this.openSession(); } catch (e2) {
      if (e2 instanceof ApiError && e2.code === 'raid_not_active' && e2.body.status !== 'paused') { this.stop(); this.cb.onEnded('ended'); }
      else this.needSession = true;
    }
  }
}
