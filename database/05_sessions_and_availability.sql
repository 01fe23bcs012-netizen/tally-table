-- =====================================================================
-- TallyTable - 05_sessions_and_availability.sql
-- Added after the Review 3 (Gate 2) feedback:
--   1. Login sessions + lock-out after repeated wrong passwords (E1)
--   2. Table sessions with a time limit (E2)
--   3. Chef's ON/OFF slider per dish (E2/E3)
--   4. Dish availability worked out automatically from store stock (E1/E3)
--
-- Runs automatically after 01-04 with `npm run db:setup`.
-- On an EXISTING database you can apply only this file:
--     mysql -u root -p tallytable < database/05_sessions_and_availability.sql
-- =====================================================================
USE tallytable;

-- ---------- 1. Login sessions and lock-out -----------------------------
-- failed_logins = wrong passwords in a row; locked_until is set after 5.
ALTER TABLE users
  ADD COLUMN failed_logins TINYINT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN locked_until  DATETIME NULL;

-- One row per login. The JWT carries this id (jti), so a session can be
-- ended on the server (log out, idle, account disabled) even though the
-- token itself has not expired yet.
CREATE TABLE user_sessions (
  id           CHAR(36) PRIMARY KEY,                  -- random UUID = JWT "jti"
  user_id      INT UNSIGNED NOT NULL,
  method       ENUM('password','fingerprint') NOT NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at   DATETIME NOT NULL,                     -- absolute limit: one shift (10 h)
  ended_at     DATETIME NULL,
  end_reason   ENUM('logout','idle','expired','disabled') NULL,
  FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_sessions_user (user_id, ended_at)
) ENGINE=InnoDB;

-- ---------- 2. Table sessions with a time limit ------------------------
-- A table session = one dine-in order, from seating the guests to payment.
-- orders.created_at is the start; session_ends_at = start + SESSION_MAX_MIN
-- (180 min by default); closed_at is set when the bill is paid.
-- The index (status, session_ends_at) finds overdue tables fast.
ALTER TABLE orders
  ADD COLUMN session_ends_at DATETIME NULL,
  ADD COLUMN session_warned  BOOLEAN NOT NULL DEFAULT FALSE,      -- "30 min left" alert sent
  ADD COLUMN session_overdue_alerted BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN extended_by     INT UNSIGNED NULL,
  ADD COLUMN closed_at       DATETIME NULL,
  ADD CONSTRAINT fk_orders_extended_by FOREIGN KEY (extended_by) REFERENCES users(id),
  ADD INDEX idx_orders_session (status, session_ends_at);

-- ---------- 3. Chef's ON/OFF slider -----------------------------------
-- menu_items.active  = the Manager's permanent on/off (dish is on the menu)
-- menu_items.chef_on = the Chef's slider for TODAY (right = ON, left = OFF)
ALTER TABLE menu_items
  ADD COLUMN chef_on     BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN chef_set_by INT UNSIGNED NULL,
  ADD COLUMN chef_set_at DATETIME NULL;

-- ---------- 4. Availability from store stock ---------------------------
-- Stock is deducted when the bill is created. Until then, food on open
-- orders is "reserved": it will use store stock soon.
--   reserved(i)  = Σ qty × qty_per_unit over non-cancelled lines of OPEN orders
--   free(i)      = stock_qty(i) - reserved(i)
--   plates(dish) = MIN over its recipe of FLOOR(free(i) / qty_per_unit)
--   available    = active AND chef_on AND plates >= 1
CREATE OR REPLACE VIEW v_ingredient_free AS
SELECT i.id AS ingredient_id, i.name, i.unit, i.stock_qty,
       IFNULL(rv.reserved, 0) AS reserved,
       i.stock_qty - IFNULL(rv.reserved, 0) AS free_qty
  FROM ingredients i
  LEFT JOIN (
        SELECT r.ingredient_id, SUM(oi.qty * r.qty_per_unit) AS reserved
          FROM order_items oi
          JOIN orders o  ON o.id = oi.order_id AND o.status = 'open'
          JOIN recipes r ON r.menu_item_id = oi.menu_item_id
         WHERE oi.status <> 'cancelled'
         GROUP BY r.ingredient_id) rv ON rv.ingredient_id = i.id;

CREATE OR REPLACE VIEW v_menu_availability AS
SELECT m.id AS menu_item_id, m.active, m.chef_on,
       GREATEST(0, FLOOR(MIN(f.free_qty / r.qty_per_unit))) AS plates   -- NULL when the dish has no recipe
  FROM menu_items m
  LEFT JOIN recipes r          ON r.menu_item_id = m.id
  LEFT JOIN v_ingredient_free f ON f.ingredient_id = r.ingredient_id
 GROUP BY m.id, m.active, m.chef_on;

-- ---------- permissions ------------------------------------------------
INSERT INTO permissions (code, description) VALUES
 ('menu.toggle',    'Switch a dish ON or OFF for today (chef slider)'),
 ('session.extend', 'Extend a table session past its time limit');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON
     (r.name = 'Chef'    AND p.code = 'menu.toggle')
  OR (r.name = 'Manager' AND p.code IN ('menu.toggle', 'session.extend'))
  OR (r.name = 'Owner'   AND p.code IN ('menu.toggle', 'session.extend'));
