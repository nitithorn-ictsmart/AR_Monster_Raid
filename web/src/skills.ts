// สกิลทั้งหมดฝั่งเว็บ (ต้องตรงกับ services/shared/src/skills.js)
export type Skill = 'critical' | 'ultimate' | 'overdrive' | 'rally';
export const SKILLS: Skill[] = ['critical', 'ultimate', 'overdrive', 'rally'];
export const SKILL_LABEL: Record<Skill, string> = {
  critical: 'Critical ⚡', ultimate: 'Ultimate 🔥', overdrive: 'Overdrive 💨', rally: 'Rally 📣',
};
export const SKILL_HINT: Record<Skill, string> = {
  critical: 'ดาเมจแรง 1 ครั้ง', ultimate: 'ดาเมจแรงที่สุด', overdrive: 'แตะแรงขึ้น (ตัวเอง)', rally: 'แตะแรงขึ้น (ทั้งทีม)',
};
export const SKILL_ICON: Record<Skill, string> = { critical: '⚡', ultimate: '🔥', overdrive: '💨', rally: '📣' };
