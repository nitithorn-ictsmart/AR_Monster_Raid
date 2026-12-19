// /opt/ar-raid/ecosystem.config.cjs: PM2 จัดการทั้ง 5 Node.js Services (Blueprint ข้อ 7)
// ทุก service อ่าน secret จาก /opt/ar-raid/.env (chmod 600)
const base = '/opt/ar-raid/services';
const svc = (name, dir, port, extra = {}) => ({
  name,
  cwd: `${base}/${dir}`,
  script: 'src/server.js',
  instances: 1,
  exec_mode: 'fork',
  max_memory_restart: '300M',
  kill_timeout: 10000,
  time: true,
  env: { NODE_ENV: 'production', PORT: port, SERVICE_NAME: name },
  ...extra,
});

module.exports = {
  apps: [
    svc('raid-auth-service', 'auth-service', 3001),
    svc('raid-boss-service', 'boss-service', 3002),
    // Cluster mode รับโหลดตอนรุมตีบอสพร้อมกัน (state ทั้งหมดอยู่ใน Redis)
    svc('raid-attack-service', 'attack-service', 3003, { instances: 2, exec_mode: 'cluster', max_memory_restart: '400M' }),
    // ต้องมี instance เดียว: เป็นตัวตัดจบ raid เมื่อหมดเวลา และถือ WebSocket ของทุกจอ
    svc('raid-status-service', 'raid-status-service', 3004),
    svc('raid-admin-service', 'admin-service', 3005),
  ],
};
