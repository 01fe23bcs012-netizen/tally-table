// API check for Sprint 2 (Gate 3): real HTTP requests against a running server.
// Start the server first (npm start, fresh data: npm run db:setup && npm run db:seed),
// then run:  npm run test:api
// Each case prints the test id, what was sent, the HTTP status and the message.
require('dotenv').config();
const BASE = process.env.API_BASE || `http://localhost:${process.env.PORT || 4000}/api`;

let pass = 0, fail = 0;
async function call(method, path, token, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  return { status: res.status, data };
}
const msg = (r) => (r.data && (r.data.error || r.data.message)) || '';
function check(id, what, r, expected, extra = '') {
  const ok = Array.isArray(expected) ? expected.includes(r.status) : r.status === expected;
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id.padEnd(10)} ${what.padEnd(52)} -> ${r.status} ${msg(r) || extra}`);
  return ok;
}
async function login(username, password = 'password123') {
  const r = await call('POST', '/auth/login', null, { username, password });
  return { r, token: r.data && r.data.token };
}

(async () => {
  console.log(`TallyTable API check against ${BASE}\n`);

  // ---------- E1 Access Control ----------
  const owner = await login('owner');
  check('TC-E1-01', 'Owner logs in with correct password', owner.r, 200, `role=${owner.r.data?.user?.role}`);
  check('TC-E1-02', 'Owner logs in with wrong password', (await login('owner', 'wrong')).r, 401);
  check('TC-E1-03', 'No token: GET /orders', await call('GET', '/orders'), 401);
  const cap = await login('captain.sneha');
  const chef = await login('chef.suresh');
  const cashier = await login('cashier.anita');
  check('TC-E1-04', 'Captain runs reconciliation (Owner-only)', await call('POST', '/recon/run', cap.token, {}), 403);
  check('TC-E1-05', 'Cashier opens audit verify (Owner-only)', await call('GET', '/audit/verify', cashier.token), 403);
  let last;
  for (let i = 0; i < 5; i++) last = (await login('store.mahesh', 'wrong')).r;
  check('TC-E1-06', '5 wrong passwords in a row -> account locked', last, 423);
  check('TC-E1-07', 'Correct password while locked', (await login('store.mahesh')).r, 423);

  // ---------- E2 Order Lifecycle ----------
  const menu = (await call('GET', '/menu', cap.token)).data || [];
  const dishes = menu.filter((m) => m.available);
  const d1 = dishes[0];
  const d2 = dishes.find((m) => m.name !== d1.name);
  const order = await call('POST', '/orders', cap.token,
    { orderType: 'dine_in', tableId: 1, items: [{ menuItemId: d1.id, qty: 2 }] });
  check('TC-E2-01', `Captain sends KOT: table 1, 2 x ${d1.name.replace('The ', '')}`, order, [200, 201], `order ${order.data?.orderId}, KOT ${order.data?.kotId}`);
  check('TC-E2-02', 'Second order on the same table (session running)', await call('POST', '/orders', cap.token,
    { orderType: 'dine_in', tableId: 1, items: [{ menuItemId: d1.id, qty: 1 }] }), 409);
  check('TC-E2-03', 'Dine-in order with no table', await call('POST', '/orders', cap.token,
    { orderType: 'dine_in', items: [{ menuItemId: d1.id, qty: 1 }] }), 400);
  check('TC-E2-04', 'Quantity 11 in one line (limit 10)', await call('POST', '/orders', cap.token,
    { orderType: 'takeaway', items: [{ menuItemId: d1.id, qty: 11 }] }), 400);
  check('TC-E2-05', 'Quantity 0 (malformed)', await call('POST', '/orders', cap.token,
    { orderType: 'takeaway', items: [{ menuItemId: d1.id, qty: 0 }] }), 400);

  const open = (await call('GET', '/orders', cap.token)).data || [];
  const o = open.find((x) => x.id === order.data.orderId) || open[0];
  const itemId = o && o.items && o.items[0] && o.items[0].id;
  check('TC-E2-06', 'Item placed -> served directly (skips kitchen)', await call('PATCH', `/items/${itemId}/status`, cap.token, { to: 'served' }), 409);
  check('TC-E2-07', 'Captain marks item preparing (Chef-only)', await call('PATCH', `/items/${itemId}/status`, cap.token, { to: 'preparing' }), 403);
  check('TC-E2-08', 'Cashier bills order while items still cooking', await call('POST', '/bills', cashier.token,
    { orderId: order.data.orderId, discountPct: 0 }), [400, 409]);
  check('TC-E2-09', 'Cancel with empty reason', await call('POST', `/items/${itemId}/cancel`, cap.token, { reason: '' }), 400);

  // chef ON/OFF slider (Gate 2 change)
  check('TC-E2-10', `Chef switches OFF ${d2.name}`, await call('PATCH', `/menu/${d2.id}/toggle`, chef.token, { on: false }), 200, 'chefOn=false');
  check('TC-E2-11', `Captain orders switched-off ${d2.name}`, await call('POST', '/orders', cap.token,
    { orderType: 'takeaway', items: [{ menuItemId: d2.id, qty: 1 }] }), 409);
  check('TC-E2-12', 'Captain tries the chef slider', await call('PATCH', `/menu/${d2.id}/toggle`, cap.token, { on: true }), 403);
  check('TC-E2-13', `Chef switches ${d2.name} back ON, captain orders it`, await (async () => {
    await call('PATCH', `/menu/${d2.id}/toggle`, chef.token, { on: true });
    return call('POST', '/orders', cap.token, { orderType: 'takeaway', items: [{ menuItemId: d2.id, qty: 1 }] });
  })(), [200, 201], 'order accepted');

  // ---------- E3 Kitchen ----------
  const q = await call('GET', '/kitchen/queue', chef.token);
  check('TC-E3-03', 'Chef reads kitchen queue', q, 200, `${q.data?.queue?.length} waiting, ${q.data?.cooking?.length} cooking`);
  // D-07 regression: a KOT sent seconds ago must not show hours of waiting,
  // even when MySQL and Node.js run in different time zones.
  const fresh = (q.data?.queue || []).find((t) => t.order_id === order.data.orderId);
  const waited = fresh ? fresh.waitedSeconds : -1;
  check('TC-E3-04', 'Fresh KOT shows a short wait (time-zone safe)',
    { status: waited >= 0 && waited < 600 ? 200 : 500, data: null }, 200, `waitedSeconds=${waited}`);

  // ---------- E5 Audit ----------
  const v = await call('GET', '/audit/verify', owner.token);
  check('TC-E5-03', 'Owner verifies audit chain', v, 200, `ok=${v.data?.ok}, entries checked=${v.data?.checked}`);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
