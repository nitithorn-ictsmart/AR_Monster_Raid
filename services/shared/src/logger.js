'use strict';
// JSON log หนึ่งบรรทัดต่อเหตุการณ์ (pm2-logrotate จัดการขนาดไฟล์)
const svc = process.env.SERVICE_NAME || process.env.name || 'ar-raid';

function write(level, msg, meta) {
  const line = JSON.stringify({ t: new Date().toISOString(), level, svc, msg, ...meta });
  (level === 'error' ? console.error : console.log)(line);
}

module.exports = {
  info: (msg, meta) => write('info', msg, meta),
  warn: (msg, meta) => write('warn', msg, meta),
  error: (msg, meta) => write('error', msg, meta),
};
