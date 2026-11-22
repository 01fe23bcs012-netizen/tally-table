// All REST endpoints. Each route states the permission it needs, so the
// RBAC rule is visible right next to the URL (E1).
const express = require('express');
const { pool, withTransaction } = require('../config/db');
const { login, logout, authenticate, idleLimitFor } = require('../engines/e1-access/auth');
const avail = require('../engines/e2-orders/availability');
const sessions = require('../engines/e2-orders/tableSessionService');
const finger = require('../engines/e1-access/fingerprintService');
const { requirePermission: need, requireAny: needAny, permissionsOf, can } = require('../engines/e1-access/rbac');
const orders = require('../engines/e2-orders/orderService');
const billing = require('../engines/e2-orders/billingService');
const kitchen = require('../engines/e3-kitchen/kitchenService');
const recon = require('../engines/e4-reconcile/reconService');
const audit = require('../engines/e5-audit/auditService');
const reports = require('../engines/e5-audit/reportService');
const store = require('../engines/e5-audit/storeReportService');
const menu = require('../engines/e2-orders/menuService');
const cash = require('../engines/e2-orders/cashService');
const dash = require('../engines/e5-audit/dashboardService');
const sup = require('../engines/e5-audit/supervisionService');
const faces = require('../engines/e5-audit/faceService');
const dayReport = require('../engines/e5-audit/dayReportService');
const { checkLowStock } = require('../engines/e5-audit/stockAlerts');
const notes = require('../engines/e5-audit/notifyService');

const r = express.Router();
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then((d) => res.json(d)).catch(next);

// ---------- E1: authentication ----------
// Wi-Fi addresses of this computer, so the app can show a QR code for phones
r.get('/network', h(() => ({ addresses: require('../lanUrls').addresses() })));
r.post('/auth/login', h((req) => login(req.body.username, req.body.password)));
// fingerprint login (WebAuthn) - before authenticate: the user is not logged in yet
r.post('/auth/fingerprint/options', h((req) => finger.loginOptions({ username: (req.body.username || '').trim() })));
r.post('/auth/fingerprint/verify', h((req) => finger.loginVerify({ challengeId: req.body.challengeId, response: req.body.response })));
r.use(authenticate);
r.post('/auth/logout', h((req) => logout(req)));
// my fingerprints (any logged-in user)
r.get('/me/fingerprints', h((req) => finger.listMine(req.user.id)));
r.post('/me/fingerprints/options', h((req) => finger.registerOptions(req.user)));
r.post('/me/fingerprints', h((req) => finger.registerVerify(req.user, req.body)));
r.delete('/me/fingerprints/:id', h((req) => finger.removeMine(req.user, +req.params.id)));
// attendance: clock in / out (fingerprint-checked when the user has one)
r.get('/me/shift', h((req) => sup.myShift(req.user.id)));
r.post('/me/shift/options', h((req) => finger.checkOptionsFor(req.user.id)));
r.post('/me/shift/clock', h((req) => sup.clock(req.user, req.body)));
// my face (self-enrolment with consent)
r.get('/me/face', h((req) => faces.myFace(req.user.id)));
r.put('/me/face', h((req) => faces.enroll(req.user, req.body)));
r.delete('/me/face', h((req) => faces.remove(req.user, req.user.id, 'deleted by the person')));
r.get('/me', h((req) => ({ ...req.user, permissions: permissionsOf(req.user.role), idleLimitMin: idleLimitFor(req.user.role) })));
r.get('/notifications', h((req) => notes.listMine(req.user.id)));
r.post('/notifications/read', h((req) => notes.markAllRead(req.user.id)));

// ---------- reference data ----------
// Menu with live availability: chef slider + plates possible from store stock
r.get('/menu', need('menu.view'), h(() => avail.menuWithAvailability()));
r.get('/tables', need('order.create'), h(async () => (await pool.query('SELECT * FROM dining_tables ORDER BY id'))[0]));

// ---------- E2: orders & KOTs ----------
r.post('/orders', need('order.create'), h((req) => orders.createOrder({ user: req.user, ...req.body })));
r.post('/orders/:id/kots', need('order.create'), h((req) => orders.addKot({ user: req.user, orderId: +req.params.id, items: req.body.items })));
r.get('/orders', need('order.view'), h((req) => orders.listOrders({
  status: req.query.status || 'open', captainId: req.query.mine ? req.user.id : undefined })));
// who may do which transition is checked inside (state machine + role)
r.patch('/items/:id/status', h((req) => orders.updateItemStatus({ itemId: +req.params.id, to: req.body.to, user: req.user })));
r.post('/items/:id/cancel', need('cancel.request'), h((req) => orders.requestCancellation({ itemId: +req.params.id, reason: req.body.reason, user: req.user })));
r.get('/cancellations', need('cancel.approve'), h((req) => orders.listCancellationRequests({ decision: req.query.decision || 'pending' })));
r.post('/cancellations/:id/decide', need('cancel.approve'), h((req) => orders.decideCancellation({
  requestId: +req.params.id, approve: !!req.body.approve, cooked: !!req.body.cooked, user: req.user })));

// ---------- E3: kitchen ----------
r.get('/kitchen/queue', need('kitchen.view'), h(() => kitchen.getQueue()));
// Chef's "today's menu": slider per dish + plates the store can still make
r.get('/kitchen/menu', need('kitchen.view'), h(() => avail.kitchenMenu()));
r.patch('/menu/:id/toggle', need('menu.toggle'), h((req) => avail.setChefToggle({ id: +req.params.id, on: !!req.body.on, user: req.user, withTransaction })));

// ---------- billing ----------
r.get('/billing/ready', need('bill.create'), h(() => billing.billableOrders()));
r.get('/billing/orders/:id', need('bill.create'), h((req) => billing.orderForBilling(+req.params.id)));
r.get('/bills/:id', need('bill.create'), h((req) => billing.getBill(+req.params.id)));
r.post('/bills/:id/print', need('bill.create'), h((req) => billing.markPrinted({ billId: +req.params.id, user: req.user })));
r.get('/bills', need('order.view'), h((req) => billing.listBills({ status: req.query.status || 'open' })));
r.post('/bills', need('bill.create'), h((req) => billing.createBill({ orderId: req.body.orderId, discountPct: req.body.discountPct,
  discountReason: req.body.discountReason, user: req.user })));
r.post('/bills/:id/pay', need('bill.pay'), h((req) => billing.payBill({ billId: +req.params.id, method: req.body.method, user: req.user })));
r.post('/bills/:id/void-request', need('void.request'), h((req) => billing.requestVoid({ billId: +req.params.id, reason: req.body.reason, user: req.user })));
r.get('/approvals', need('approval.decide'), h((req) => billing.listApprovals({ decision: req.query.decision || 'pending' })));
r.post('/approvals/:id/decide', need('approval.decide'), h((req) => billing.decideApproval({ approvalId: +req.params.id, approve: !!req.body.approve, user: req.user })));

// ---------- stock ----------
r.get('/stock', need('stock.view'), h(async () => (await pool.query(
  `SELECT i.*,
          SUM(CASE WHEN s.kind='sale'    THEN s.qty ELSE 0 END) AS sold_today,
          SUM(CASE WHEN s.kind='wastage' THEN s.qty ELSE 0 END) AS wasted_today,
          SUM(CASE WHEN s.kind='receive' THEN s.qty ELSE 0 END) AS received_today,
          SUM(CASE WHEN s.kind='issue'   THEN s.qty ELSE 0 END) AS issued_today
     FROM ingredients i LEFT JOIN stock_movements s ON s.ingredient_id=i.id AND s.created_at >= CURDATE()
    GROUP BY i.id ORDER BY i.name`))[0]));
r.post('/stock', need('stock.record'), h(async (req) => {
  const { ingredientId, kind, qty } = req.body;
  if (!['receive', 'issue', 'wastage'].includes(kind)) throw Object.assign(new Error('kind must be receive, issue or wastage'), { status: 400 });
  return withTransaction(req.user.id, async (c) => {
    const [x] = await c.query('INSERT INTO stock_movements (ingredient_id, kind, qty, recorded_by) VALUES (?,?,?,?)',
      [ingredientId, kind, qty, req.user.id]);
    await checkLowStock(c);
    return { id: x.insertId };
  });
}));

r.patch('/stock/:id/reorder', need('stock.record'), h(async (req) => {
  const level = Number(req.body.reorderLevel);
  if (!(level >= 0)) throw Object.assign(new Error('Reorder level must be 0 or more'), { status: 400 });
  return withTransaction(req.user.id, async (c) => {
    await c.query('UPDATE ingredients SET reorder_level=?, low_alerted = (stock_qty < ?) WHERE id=?', [level, level, req.params.id]);
    await c.query('CALL sp_audit(?,?,?,?)', ['REORDER_LEVEL_SET', 'ingredient', +req.params.id, `${level} g`]);
    return { ok: true };
  });
}));

// ---------- dashboard, tables ----------
r.get('/dashboard/today', need('report.view'), h(() => dash.today()));
r.get('/tables/status', need('order.create'), h(() => dash.tableStatus()));
// Table sessions (time limit) - Manager sees and extends them
r.get('/tables/sessions', needAny('session.extend', 'order.create'), h(() => sessions.listSessions()));
r.post('/orders/:id/extend', need('session.extend'), h((req) => sessions.extend({ orderId: +req.params.id, minutes: req.body.minutes, user: req.user })));

// ---------- menu management (Manager / Owner) ----------
r.get('/menu/admin', need('menu.manage'), h(() => menu.listAdmin()));
r.get('/menu/categories', need('menu.manage'), h(() => menu.categories()));
r.get('/menu/ingredients', need('menu.manage'), h(() => menu.ingredients()));
r.post('/menu', need('menu.manage'), h((req) => menu.createItem({ ...req.body, user: req.user })));
r.patch('/menu/:id', need('menu.manage'), h((req) => menu.updateItem({ id: +req.params.id, ...req.body, user: req.user })));
r.get('/menu/:id/recipe', need('menu.manage'), h((req) => menu.getRecipe(+req.params.id)));
r.put('/menu/:id/recipe', need('menu.manage'), h((req) => menu.setRecipe({ id: +req.params.id, lines: req.body.lines, user: req.user })));

// ---------- shift cash closing ----------
r.get('/cash/summary', need('cash.close'), h((req) => cash.summary(req.user.id)));
r.post('/cash/close', need('cash.close'), h((req) => cash.closeShift({ user: req.user, counted: req.body.counted, note: req.body.note })));
r.get('/cash/closings', needAny('report.view', 'cash.close'), h((req) => cash.listClosings({
  days: +req.query.days || 7, cashierId: can(req.user.role, 'report.view') ? undefined : req.user.id })));   // cashiers see only their own

// ---------- supervision: hours, camera, tables ----------
r.post('/camera/events', need('camera.run'), h((req) => sup.recordCameraEvents(req.user, req.body)));
r.get('/camera/faces', need('camera.run'), h(() => faces.allForMatching()));
r.get('/reports/day', need('report.view'), h((req) => dayReport.build(req.query.day)));
r.get('/reports/hours', need('report.view'), h((req) => sup.hoursReport(Math.min(31, +req.query.days || 7))));
r.get('/reports/camera', need('report.view'), h((req) => sup.cameraReport(req.query.day)));
r.get('/reports/tables', need('report.view'), h((req) => sup.tablesReport(req.query.day)));

// ---------- E4: reconciliation ----------
r.post('/recon/run', need('recon.run'), h((req) => {
  const to = req.body.to || new Date().toISOString().slice(0, 19).replace('T', ' ');
  const from = req.body.from || '2000-01-01 00:00:00';
  return recon.runReconciliation({ userId: req.user.id, from, to });
}));
r.get('/recon/latest', need('report.view'), h(() => recon.latestRun()));
r.get('/recon/:id', need('report.view'), h((req) => recon.getRun(+req.params.id)));

// ---------- E5: reports & audit ----------
r.get('/reports/sales', need('report.view'), h((req) => reports.salesByDay(+req.query.days || 14)));
r.get('/reports/staff-cancellations', need('report.view'), h(() => reports.staffCancellations()));
r.get('/reports/unbilled', need('report.view'), h(() => reports.unbilledNow()));
r.get('/audit', need('audit.view'), h((req) => audit.listAudit({ limit: req.query.limit || 100, action: req.query.action })));
r.get('/audit/verify', need('audit.verify'), h(() => audit.verifyChain()));

// ---------- daily store report (Manager asks, Storekeeper sends) ----------
r.post('/store-reports/request', need('store_report.request'), h((req) => store.requestReport({ user: req.user })));
r.get('/store-reports/pending', need('store_report.send'), h(() => store.pendingRequests()));
r.get('/store-reports/preview', need('store_report.send'), h(() => store.buildReport(store.today())));
r.get('/store-reports/unread', need('report.view'), h(() => store.unreadCount()));
r.get('/store-reports', needAny('report.view', 'store_report.send'), h(() => store.listReports()));
r.get('/store-reports/:id', needAny('report.view', 'store_report.send'), h((req) =>
  store.getReport({ id: +req.params.id, markSeen: can(req.user.role, 'store_report.request') })));
r.post('/store-reports/:id/send', need('store_report.send'), h((req) => store.sendReport({ requestId: +req.params.id, note: req.body.note, user: req.user })));

// ---------- users (Owner) ----------
r.get('/users', need('user.manage'), h(async () => (await pool.query(
  `SELECT u.id, u.full_name, u.username, u.active, r.name AS role,
          (SELECT COUNT(*) FROM webauthn_credentials w WHERE w.user_id=u.id) AS fingerprints,
          EXISTS(SELECT 1 FROM face_profiles fp WHERE fp.user_id=u.id) AS face_enrolled
     FROM users u JOIN roles r ON r.id=u.role_id ORDER BY r.id, u.full_name`))[0]));
r.delete('/users/:id/fingerprints', need('user.manage'), h((req) => finger.resetForUser(req.user, +req.params.id)));
r.delete('/users/:id/face', need('user.manage'), h((req) => faces.remove(req.user, +req.params.id, 'deleted by the owner')));
r.get('/roles', need('user.manage'), h(async () => (await pool.query('SELECT * FROM roles ORDER BY id'))[0]));
r.patch('/users/:id', need('user.manage'), h(async (req) => withTransaction(req.user.id, async (c) => {
  if (+req.params.id === req.user.id) throw Object.assign(new Error('You cannot change your own role'), { status: 403 });
  await c.query('UPDATE users SET role_id=COALESCE(?,role_id), active=COALESCE(?,active) WHERE id=?',
    [req.body.roleId ?? null, req.body.active ?? null, req.params.id]);
  return { ok: true };
})));

module.exports = r;
