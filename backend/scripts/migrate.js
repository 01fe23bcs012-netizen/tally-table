// Applies database/05_sessions_and_availability.sql to an EXISTING
// database once (keeps all orders, bills and stock). Safe to run again:
// it does nothing if the changes are already there.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

function splitSql(text) {
  const out = []; let delim = ';'; let buf = '';
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*DELIMITER\s+(\S+)\s*$/i);
    if (m) { delim = m[1]; continue; }
    buf += line + '\n';
    if (!/^\s*--/.test(line) && line.trimEnd().endsWith(delim)) {
      const stmt = buf.trimEnd().slice(0, -delim.length).trim();
      if (stmt.replace(/^\s*--.*$/gm, '').trim()) out.push(stmt);
      buf = '';
    }
  }
  return out;
}

(async () => {
  const db = process.env.DB_NAME || 'tallytable';
  const conn = await mysql.createConnection({ host: process.env.DB_HOST, port: +process.env.DB_PORT || 3306,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD });
  const [[hasDb]] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.schemata WHERE schema_name=?', [db]);
  if (!Number(hasDb.n)) { console.log('NO_DATABASE'); await conn.end(); process.exit(2); }
  const [[done]] = await conn.query(`SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=? AND table_name='user_sessions'`, [db]);
  if (Number(done.n)) { console.log('✓ database already up to date'); await conn.end(); return; }
  const file = path.join(__dirname, '..', '..', 'database', '05_sessions_and_availability.sql');
  const stmts = splitSql(fs.readFileSync(file, 'utf8'));
  for (const s of stmts) await conn.query(s);
  console.log(`✓ applied 05_sessions_and_availability.sql (${stmts.length} statements) - existing data kept`);
  await conn.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
