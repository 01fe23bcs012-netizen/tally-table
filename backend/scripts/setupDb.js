// Creates the database by running database/*.sql in order.
// Handles the DELIMITER lines used by procedures/triggers, so it works
// without the mysql command-line client (useful on Windows).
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
    const isComment = /^\s*--/.test(line);
    if (!isComment && line.trimEnd().endsWith(delim)) {
      const stmt = buf.trimEnd().slice(0, -delim.length).trim();
      if (stmt.replace(/^\s*--.*$/gm, '').trim()) out.push(stmt);
      buf = '';
    }
  }
  return out;
}

(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST, port: +process.env.DB_PORT || 3306,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD });
  const dir = path.join(__dirname, '..', '..', 'database');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    const stmts = splitSql(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const s of stmts) await conn.query(s);
    console.log(`✓ ${f} (${stmts.length} statements)`);
  }
  await conn.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
