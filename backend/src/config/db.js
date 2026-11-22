// Database connection pool + transaction helper.
// A pool keeps a few open connections and hands one to each request
// (OS/DBMS link: shared resource management).
const mysql = require('mysql2/promise');
require('dotenv').config();

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'tallytable',
  connectionLimit: 10,
  dateStrings: true,          // return DATETIME as 'YYYY-MM-DD HH:MM:SS' strings
  decimalNumbers: true,       // DECIMAL -> JS number
});

/**
 * Run fn(conn) inside one ACID transaction.
 * - @actor_id is set so database triggers know who made the change (audit log).
 * - opts.isolation: e.g. 'READ COMMITTED' for this transaction only.
 * - Any error -> ROLLBACK, so partial changes never reach the database (Atomicity).
 */
async function withTransaction(actorId, fn, { isolation } = {}) {
  const conn = await pool.getConnection();
  try {
    await conn.query('SET @actor_id = ?', [actorId || 0]);
    // READ COMMITTED for KOTs: after waiting for a row lock, the next read
    // sees what the other (now committed) transaction wrote - needed for the
    // last-plate check. Applies to this one transaction only.
    if (isolation) await conn.query(`SET TRANSACTION ISOLATION LEVEL ${isolation}`);
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    await conn.query('SET @actor_id = NULL');
    conn.release();
  }
}

module.exports = { pool, withTransaction };
