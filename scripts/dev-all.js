'use strict';
// Dev บน Windows (ไม่มี Redis): รันทั้ง 5 service ใน process เดียวเพื่อใช้ in-memory store ร่วมกัน
// production ใช้ PM2 + Redis (infra/ecosystem.config.cjs)
process.env.SERVICE_NAME = 'dev-all';
const { assertConfig, db, log } = require('@ar-raid/shared');

assertConfig();
const services = [
  ['auth', 3011], ['boss', 3012], ['attack', 3013], ['raid-status', 3014], ['admin', 3015],
].map(([name, port]) => require(`../services/${name}-service/src/app.js`).start(port));

const shutdown = async () => {
  log.info('dev-all shutting down');
  await Promise.allSettled(services.map((s) => s.close()));
  await db.closeDb();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
