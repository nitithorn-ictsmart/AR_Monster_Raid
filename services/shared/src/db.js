'use strict';
const { Pool } = require('pg');
const { config } = require('./config');
const log = require('./logger');

let pool;

function getPool() {
  if (!pool) {
    pool = new Pool({ ...config.db, idleTimeoutMillis: 30000 });
    pool.on('error', (err) => log.error('pg pool error', { err: err.message }));
  }
  return pool;
}

// ใช้ parameterized query เสมอ: query('SELECT ... WHERE id = $1', [id])
const query = (text, params) => getPool().query(text, params);

async function tx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function closeDb() {
  if (pool) await pool.end();
  pool = undefined;
}

module.exports = { query, tx, getPool, closeDb };
