-- =====================================================================
-- 04_views_and_roles.sql : reporting views + RBAC reference data
-- =====================================================================
USE tallytable;

-- ---------- Views --------------------------------------------------------
-- SET DIFFERENCE in SQL:  KOT lines  −  billed lines
-- A LEFT JOIN keeps every KOT line; "bi.id IS NULL" keeps only the lines
-- that have no bill line. (E4 does the same thing in memory with a hash map.)
CREATE OR REPLACE VIEW v_unbilled_kot_lines AS
SELECT oi.id AS order_item_id, oi.order_id, oi.kot_id, o.captain_id,
       mi.name AS item_name, oi.qty, oi.unit_price,
       oi.qty * oi.unit_price AS line_value, oi.status, oi.created_at
FROM order_items oi
JOIN orders o      ON o.id = oi.order_id
JOIN menu_items mi ON mi.id = oi.menu_item_id
LEFT JOIN bill_items bi ON bi.order_item_id = oi.id
WHERE oi.status <> 'cancelled' AND bi.id IS NULL;

-- Cancellations per staff member, with how many came late (after cooking)
CREATE OR REPLACE VIEW v_staff_cancellations AS
SELECT u.id AS user_id, u.full_name,
       COUNT(cr.id)                                   AS cancellations,
       SUM(cr.status_at_request IN ('ready','served')) AS late_cancellations
FROM users u
LEFT JOIN cancellation_requests cr ON cr.requested_by = u.id
GROUP BY u.id, u.full_name;

-- Daily sales from paid bills
CREATE OR REPLACE VIEW v_daily_sales AS
SELECT DATE(b.created_at) AS day,
       COUNT(*)           AS bills,
       SUM(b.status = 'paid')   AS paid_bills,
       SUM(b.status = 'voided') AS voided_bills,
       SUM(CASE WHEN b.status = 'paid' THEN b.total ELSE 0 END) AS revenue
FROM bills b
GROUP BY DATE(b.created_at);

-- Kitchen queue source: lines still waiting to be cooked
CREATE OR REPLACE VIEW v_kitchen_pending AS
SELECT oi.id AS order_item_id, oi.order_id, oi.kot_id, o.order_type, o.table_id,
       mi.name AS item_name, mi.size, oi.qty, oi.status, oi.created_at
FROM order_items oi
JOIN orders o      ON o.id = oi.order_id
JOIN menu_items mi ON mi.id = oi.menu_item_id
WHERE oi.status IN ('placed', 'preparing');

-- ---------- RBAC reference data -------------------------------------------
INSERT INTO roles (id, name) VALUES
 (1,'Owner'),(2,'Manager'),(3,'Captain'),(4,'Chef'),(5,'Cashier'),(6,'Storekeeper');

INSERT INTO permissions (code, description) VALUES
 ('order.create',       'Create orders and send KOTs'),
 ('order.view',         'View orders'),
 ('item.serve',         'Mark a ready item as served'),
 ('kitchen.view',       'View the kitchen queue'),
 ('item.cook',          'Move items to preparing / ready'),
 ('cancel.request',     'Request an item cancellation'),
 ('cancel.approve',     'Approve or reject cancellations'),
 ('bill.create',        'Create bills from served items'),
 ('bill.pay',           'Record payments'),
 ('discount.small',     'Apply a discount up to the limit without approval'),
 ('void.request',       'Request a bill void'),
 ('approval.decide',    'Approve or reject voids and large discounts'),
 ('menu.view',          'View menu'),
 ('stock.record',       'Record stock received / issued / wasted'),
 ('stock.view',         'View stock levels'),
 ('report.view',        'View sales and leakage reports'),
 ('recon.run',          'Run reconciliation'),
 ('audit.view',         'View the audit log'),
 ('audit.verify',       'Verify the audit hash chain'),
 ('user.manage',        'Manage users and roles'),
 ('store_report.request','Ask the Storekeeper for the daily store report'),
 ('store_report.send',  'Send the daily store report'),
 ('menu.manage',        'Add dishes, change prices and recipes'),
 ('cash.close',         'Close a cashier shift and count the cash'),
 ('camera.run',         'Run a camera supervisor on this device');

-- Helper: give a role a list of permissions
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON
  (r.name = 'Owner'       AND p.code IN ('order.view','menu.view','stock.view','report.view','recon.run',
                                         'audit.view','audit.verify','user.manage','kitchen.view',
                                         'store_report.request','menu.manage','camera.run'))
  OR (r.name = 'Manager'  AND p.code IN ('order.view','menu.view','cancel.approve','approval.decide',
                                         'stock.view','report.view','recon.run','kitchen.view',
                                         'store_report.request','menu.manage','camera.run'))
  OR (r.name = 'Captain'  AND p.code IN ('order.create','order.view','item.serve','cancel.request','menu.view'))
  OR (r.name = 'Chef'     AND p.code IN ('kitchen.view','item.cook','menu.view'))
  OR (r.name = 'Cashier'  AND p.code IN ('order.view','bill.create','bill.pay','discount.small',
                                         'void.request','menu.view','cash.close'))
  OR (r.name = 'Storekeeper' AND p.code IN ('stock.record','stock.view','menu.view','store_report.send'));
