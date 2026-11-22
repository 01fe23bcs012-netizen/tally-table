// Measures how well E4 catches the fraud that data/generate.py injected.
//   precision = TP / (TP + FP)   "of what we flagged, how much was really fraud"
//   recall    = TP / (TP + FN)   "of the real fraud, how much did we catch"
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { pool } = require('../src/config/db');
const { runReconciliation } = require('../src/engines/e4-reconcile/reconService');

function score(name, flagged, truth) {
  const F = new Set(flagged.map(String)), T = new Set(truth.map(String));
  const tp = [...F].filter((x) => T.has(x)).length;
  const fp = F.size - tp, fn = T.size - tp;
  const p = F.size ? tp / F.size : 1, r = T.size ? tp / T.size : 1;
  console.log(`${name.padEnd(22)} injected ${String(T.size).padStart(3)} | flagged ${String(F.size).padStart(3)} | ` +
    `TP ${tp} FP ${fp} FN ${fn} | precision ${(p * 100).toFixed(0)}% recall ${(r * 100).toFixed(0)}%`);
  return { tp, fp, fn };
}

(async () => {
  const truth = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'generated', 'ground_truth.json'), 'utf8'));
  const [[owner]] = await pool.query(`SELECT id FROM users WHERE username='owner'`);
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM bills');
  if (n < 100) {
    console.log('The database has no demo history. Load it first with:  npm run db:setup  then  npm run db:seed:demo');
    return pool.end();
  }
  const to = new Date(Date.now() + 60e3).toISOString().slice(0, 19).replace('T', ' ');
  const { runId, flags, summary } = await runReconciliation({ userId: owner.id, from: '2000-01-01 00:00:00', to });
  const of = (t) => flags.filter((f) => f.flag_type === t);
  console.log(`\nReconciliation run #${runId}: ${flags.length} flags, estimated loss ₹${summary.estimatedLoss}\n`);
  const totals = [
    score('Unbilled KOT lines', of('UNBILLED_KOT').map((f) => f.entity_id), truth.unbilled_items),
    score('Late cancellations', of('LATE_CANCELLATION').map((f) => f.entity_id), truth.late_cancel_ids),
    score('Voids after payment', of('VOID_AFTER_PAYMENT').map((f) => f.entity_id), truth.void_bill_ids),
    score('High cancel rate', of('HIGH_CANCEL_RATE').map((f) => f.entity_id), truth.high_cancel_users),
    score('High void rate', of('HIGH_VOID_RATE').map((f) => f.entity_id), truth.high_void_users),
    score('Stock variance', of('STOCK_VARIANCE').map((f) => `${f.details.slice(0, 10)}|${f.entity_id}`),
      truth.stock.map((s) => `${s.day}|${s.ingredient_id}`)),
  ];
  const t = totals.reduce((a, x) => ({ tp: a.tp + x.tp, fp: a.fp + x.fp, fn: a.fn + x.fn }), { tp: 0, fp: 0, fn: 0 });
  console.log(`\nOverall: precision ${(100 * t.tp / (t.tp + t.fp)).toFixed(1)}%, recall ${(100 * t.tp / (t.tp + t.fn)).toFixed(1)}%`);
  console.log('False positives on late cancellations are the genuine complaint cases the generator adds on purpose:');
  console.log('the Owner still has to review every flag - the system points, a person decides.');
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
