'use strict';
// Dev บน Windows (ไม่มี Redis): รันทั้ง 5 service ใน process เดียวเพื่อใช้ in-memory store ร่วมกัน
// production ใช้ PM2 + Redis (infra/ecosystem.config.cjs)
process.env.SERVICE_NAME = 'dev-all';
const { assertConfig, db, log } = require('@ar-raid/shared');

assertConfig();
// เครื่อง dev มีโปรแกรมอื่นใช้ :3001 อยู่ จึงเลื่อน port ด้วย DEV_PORT_OFFSET (default 100 → 3101–3105)
const offset = Number(process.env.DEV_PORT_OFFSET ?? 100);
const services = [
  ['auth', 3001], ['boss', 3002], ['attack', 3003], ['raid-status', 3004], ['admin', 3005],
].map(([name, port]) => require(`../services/${name}-service/src/app.js`).start(port + offset));

const shutdown = async () => {
  log.info('dev-all shutting down');
  await Promise.allSettled(services.map((s) => s.close()));
  await db.closeDb();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
