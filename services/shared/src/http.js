'use strict';
const express = require('express');
const { config } = require('./config');
const { HttpError } = require('./http-error');
const log = require('./logger');

// Express app ที่ทุก service ใช้: JSON body จำกัดขนาด, CORS เฉพาะโดเมนบริษัท, /health, error handler
function createApp(name) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback'); // อยู่หลัง Nginx บนเครื่องเดียวกัน
  app.use(express.json({ limit: '16kb' }));

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && config.corsOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  app.get(`/api/${name}/health`, (_req, res) => res.json({ ok: true, service: name }));
  return app;
}

function finalize(app) {
  app.use((_req, _res, next) => next(new HttpError(404, 'not_found', 'ไม่พบ API')));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err.type === 'entity.parse.failed') err = new HttpError(400, 'bad_json', 'รูปแบบข้อมูลไม่ถูกต้อง');
    if (err.type === 'entity.too.large') err = new HttpError(413, 'too_large', 'ข้อมูลใหญ่เกินไป');
    const status = err.status || 500;
    if (status >= 500) log.error('request failed', { path: req.path, err: err.message, stack: err.stack });
    res.status(status).json({
      error: err.code || 'internal_error',
      message: status >= 500 ? 'ระบบขัดข้อง กรุณาลองใหม่' : err.message,
      ...(err.extra || {}),
    });
  });
  return app;
}

function listen(app, port, name) {
  const server = app.listen(port, '127.0.0.1', (err) => {
    if (err) {
      log.error(`${name} listen failed`, { port, err: err.message });
      process.exit(1);
    }
    log.info(`${name} listening`, { port });
  });
  return server;
}

// ตรวจ input แบบง่าย ไม่ใช้ library เพิ่ม
function intField(v, name, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, 'invalid_input', `${name} ไม่ถูกต้อง`);
  return n;
}
function strField(v, name, { min = 1, max = 500 } = {}) {
  if (typeof v !== 'string' || v.trim().length < min || v.length > max) throw new HttpError(400, 'invalid_input', `${name} ไม่ถูกต้อง`);
  return v.trim();
}

module.exports = { createApp, finalize, listen, intField, strField };
