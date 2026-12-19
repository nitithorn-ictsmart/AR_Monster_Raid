import { useState, type FormEvent } from 'react';
import { api, ApiError, session, type Role, type User } from '../api';

export default function Login({ role, onDone }: { role: Role; onDone: (u: User) => void }) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [needPassword, setNeedPassword] = useState(role === 'admin');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ token: string; user: User }>('/api/auth/login', {
        body: { employeeCode: code.trim(), ...(needPassword ? { password } : {}) },
      });
      if (role === 'admin' && r.user.role !== 'admin') throw new ApiError(403, 'forbidden', 'บัญชีนี้ไม่ใช่ผู้ดูแล');
      session.set(role, r.token, r.user);
      onDone(r.user);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'password_required') setNeedPassword(true);
      setError(err instanceof Error ? err.message : 'เข้าสู่ระบบไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center-screen">
      <form className="card login" onSubmit={submit}>
        <div className="logo">🐉</div>
        <h1>AR Monster Raid</h1>
        <p className="muted">{role === 'admin' ? 'ระบบหลังบ้าน' : 'ตีบอสกลางออฟฟิศ — ช่วยกันปราบบอสให้ทันเวลา!'}</p>
        <label>
          รหัสพนักงาน
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="เช่น E0001" autoComplete="username"
            autoCapitalize="characters" required maxLength={32} autoFocus />
        </label>
        {needPassword && (
          <label>
            รหัสผ่าน
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </label>
        )}
        {error && <div className="error">{error}</div>}
        <button className="btn primary" disabled={busy}>{busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}</button>
      </form>
    </div>
  );
}
