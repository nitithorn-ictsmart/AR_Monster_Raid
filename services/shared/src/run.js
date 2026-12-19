'use strict';
// entry point ของแต่ละ service ใต้ PM2: ตรวจ config, start, ปิดอย่างนุ่มนวลเมื่อได้ SIGINT/SIGTERM
const { assertConfig } = require('./config');
const log = require('./logger');
const db = require('./db');

function runService(name, start, defaultPort) {
  assertConfig();
  const port = Number(process.env.PORT || defaultPort);
  const svc = start(port);
  let closing = false;
  const shutdown = async (sig) => {
    if (closing) return;
    closing = true;
    log.info(`${name} shutting down`, { sig });
    const timer = setTimeout(() => process.exit(1), 8000);
    try {
      await svc.close();
      await db.closeDb();
    } finally {
      clearTimeout(timer);
      process.exit(0);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('unhandledRejection', (err) => log.error('unhandledRejection', { err: String(err?.stack || err) }));
}

module.exports = { runService };
