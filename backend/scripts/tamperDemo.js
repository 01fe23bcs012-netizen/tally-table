// AUDIT TAMPER DEMO (E5): edits one audit entry directly in MySQL - the way
// a dishonest insider with database access might - and shows that the
// hash-chain verification catches it. The entry is restored afterwards.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { pool } = require('../src/config/db');
const { verifyChain } = require('../src/engines/e5-audit/auditService');

(async () => {
  console.log('1. Verify the untouched chain:', await verifyChain());
  const [[row]] = await pool.query('SELECT id, details FROM audit_log ORDER BY id DESC LIMIT 1 OFFSET 1');
  if (!row) { console.log('Need at least 2 audit entries - use the app or run npm run evaluate first'); return pool.end(); }
  console.log(`\n2. Secretly change entry #${row.id}: "${row.details}"  ->  "nothing happened"`);
  await pool.query('UPDATE audit_log SET details=? WHERE id=?', ['nothing happened', row.id]);
  console.log('   Verify again:', await verifyChain());
  await pool.query('UPDATE audit_log SET details=? WHERE id=?', [row.details, row.id]);
  console.log('\n3. Restored the original text. Verify:', await verifyChain());
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
