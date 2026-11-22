-- =====================================================================
-- TallyTable - Role-Based Restaurant Management System
-- 01_schema.sql : tables in Third Normal Form (3NF)
--
-- 3NF in one line: every non-key column depends on the key, the whole
-- key, and nothing but the key. Example: a menu item's price lives only
-- in menu_items. An order line copies the price at order time
-- (unit_price) because the menu price can change later - that is a
-- historical fact about the sale, not a duplicate.
-- =====================================================================
DROP DATABASE IF EXISTS tallytable;
CREATE DATABASE tallytable CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE tallytable;

-- ---------- E1: users, roles, permissions (RBAC) ---------------------
-- DM link: role_permissions is a RELATION  R ⊆ Roles × Permissions.
-- users.role_id is a FUNCTION  f: User -> Role (exactly one role each).
CREATE TABLE roles (
  id    TINYINT UNSIGNED PRIMARY KEY,
  name  VARCHAR(30) NOT NULL UNIQUE
) ENGINE=InnoDB;

CREATE TABLE permissions (
  id          SMALLINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code        VARCHAR(50) NOT NULL UNIQUE,
  description VARCHAR(150) NOT NULL
) ENGINE=InnoDB;

CREATE TABLE role_permissions (
  role_id       TINYINT UNSIGNED NOT NULL,
  permission_id SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (role_id, permission_id),
  FOREIGN KEY (role_id) REFERENCES roles(id),
  FOREIGN KEY (permission_id) REFERENCES permissions(id)
) ENGINE=InnoDB;

CREATE TABLE users (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  full_name     VARCHAR(80)  NOT NULL,
  username      VARCHAR(40)  NOT NULL UNIQUE,
  password_hash CHAR(60)     NOT NULL,
  role_id       TINYINT UNSIGNED NOT NULL,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (role_id) REFERENCES roles(id)
) ENGINE=InnoDB;

-- Fingerprint / passkey login (WebAuthn). The fingerprint itself never
-- leaves the phone or laptop: the device keeps a private key unlocked by
-- the fingerprint, and we store only the matching PUBLIC key. At login the
-- server sends a random challenge; the device signs it after the finger is
-- recognised; the server checks the signature with the public key.
CREATE TABLE webauthn_credentials (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id       INT UNSIGNED NOT NULL,
  credential_id VARCHAR(512) NOT NULL UNIQUE,     -- base64url, chosen by the device
  public_key    TEXT NOT NULL,                    -- base64url COSE public key
  counter       BIGINT UNSIGNED NOT NULL DEFAULT 0, -- signature counter (detects cloned keys)
  transports    VARCHAR(100) NULL,
  device_name   VARCHAR(60) NOT NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at  DATETIME NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

-- ---------- Menu, ingredients, recipes --------------------------------
CREATE TABLE menu_categories (
  id   SMALLINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(40) NOT NULL UNIQUE
) ENGINE=InnoDB;

CREATE TABLE menu_items (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code        VARCHAR(40) NOT NULL UNIQUE,
  name        VARCHAR(80) NOT NULL,
  category_id SMALLINT UNSIGNED NOT NULL,
  size        VARCHAR(10) NULL,
  price       DECIMAL(8,2) NOT NULL CHECK (price > 0),
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  FOREIGN KEY (category_id) REFERENCES menu_categories(id)
) ENGINE=InnoDB;

CREATE TABLE ingredients (
  id        INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name      VARCHAR(60) NOT NULL UNIQUE,
  unit      VARCHAR(10) NOT NULL DEFAULT 'g',
  stock_qty DECIMAL(12,2) NOT NULL DEFAULT 0,
  reorder_level DECIMAL(12,2) NOT NULL DEFAULT 5000,   -- alert when stock falls below this (grams)
  low_alerted   BOOLEAN NOT NULL DEFAULT FALSE          -- so each drop below the level alerts only once
) ENGINE=InnoDB;

-- One recipe line = how much of one ingredient one portion uses.
CREATE TABLE recipes (
  menu_item_id  INT UNSIGNED NOT NULL,
  ingredient_id INT UNSIGNED NOT NULL,
  qty_per_unit  DECIMAL(8,2) NOT NULL CHECK (qty_per_unit > 0),
  PRIMARY KEY (menu_item_id, ingredient_id),
  FOREIGN KEY (menu_item_id) REFERENCES menu_items(id),
  FOREIGN KEY (ingredient_id) REFERENCES ingredients(id)
) ENGINE=InnoDB;

CREATE TABLE dining_tables (
  id    SMALLINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  label VARCHAR(10) NOT NULL UNIQUE
) ENGINE=InnoDB;

-- ---------- E2: orders, KOTs, order lines -----------------------------
CREATE TABLE orders (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_type  ENUM('dine_in','takeaway','delivery') NOT NULL,
  table_id    SMALLINT UNSIGNED NULL,
  captain_id  INT UNSIGNED NOT NULL,
  status      ENUM('open','billed','paid') NOT NULL DEFAULT 'open',
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (table_id) REFERENCES dining_tables(id),
  FOREIGN KEY (captain_id) REFERENCES users(id),
  INDEX idx_orders_created (created_at)
) ENGINE=InnoDB;

-- One KOT is sent per "round" of ordering on an order.
CREATE TABLE kots (
  id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id   INT UNSIGNED NOT NULL,
  created_by INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB;

-- Each order line belongs to exactly one KOT (a "KOT line").
-- status follows the finite state machine in engines/e2-orders/stateMachine.js
CREATE TABLE order_items (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id      INT UNSIGNED NOT NULL,
  kot_id        INT UNSIGNED NOT NULL,
  menu_item_id  INT UNSIGNED NOT NULL,
  qty           SMALLINT UNSIGNED NOT NULL CHECK (qty > 0),
  unit_price    DECIMAL(8,2) NOT NULL,
  status        ENUM('placed','preparing','ready','served','cancelled') NOT NULL DEFAULT 'placed',
  cooked        BOOLEAN NOT NULL DEFAULT FALSE,   -- TRUE once it reaches 'ready'
  version       INT UNSIGNED NOT NULL DEFAULT 0,  -- bumped on every change
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (kot_id) REFERENCES kots(id),
  FOREIGN KEY (menu_item_id) REFERENCES menu_items(id),
  INDEX idx_items_status (status),
  INDEX idx_items_created (created_at)
) ENGINE=InnoDB;

CREATE TABLE cancellation_requests (
  id                 INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_item_id      INT UNSIGNED NOT NULL,
  requested_by       INT UNSIGNED NOT NULL,
  reason             VARCHAR(200) NOT NULL,
  status_at_request  ENUM('placed','preparing','ready','served') NOT NULL,
  decision           ENUM('pending','approved','rejected','auto_approved') NOT NULL DEFAULT 'pending',
  decided_by         INT UNSIGNED NULL,
  flagged            BOOLEAN NOT NULL DEFAULT FALSE,  -- asked after ready/served
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at         DATETIME NULL,
  FOREIGN KEY (order_item_id) REFERENCES order_items(id),
  FOREIGN KEY (requested_by) REFERENCES users(id),
  FOREIGN KEY (decided_by) REFERENCES users(id),
  CONSTRAINT chk_cancel_sod CHECK (decided_by IS NULL OR decided_by <> requested_by)
) ENGINE=InnoDB;

-- ---------- Billing ---------------------------------------------------
CREATE TABLE bills (
  id                   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id             INT UNSIGNED NOT NULL UNIQUE,
  cashier_id           INT UNSIGNED NOT NULL,
  subtotal             DECIMAL(10,2) NOT NULL,
  discount             DECIMAL(10,2) NOT NULL DEFAULT 0,
  tax                  DECIMAL(10,2) NOT NULL DEFAULT 0,
  total                DECIMAL(10,2) NOT NULL,
  status               ENUM('open','paid','voided') NOT NULL DEFAULT 'open',
  voided_after_payment BOOLEAN NOT NULL DEFAULT FALSE,
  discount_reason      VARCHAR(200) NULL,                     -- required whenever a discount is asked for
  print_count          SMALLINT UNSIGNED NOT NULL DEFAULT 0,  -- 2nd print onwards = DUPLICATE copy
  created_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at              DATETIME NULL,
  voided_at            DATETIME NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (cashier_id) REFERENCES users(id),
  CONSTRAINT chk_bill_discount CHECK (discount >= 0 AND discount <= subtotal),
  CONSTRAINT chk_bill_total CHECK (total >= 0),
  CONSTRAINT chk_bill_discount_reason CHECK (discount = 0 OR discount_reason IS NOT NULL)
) ENGINE=InnoDB;

-- Which KOT line is charged on which bill. UNIQUE: a line is billed once.
CREATE TABLE bill_items (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  bill_id       INT UNSIGNED NOT NULL,
  order_item_id INT UNSIGNED NOT NULL UNIQUE,
  qty           SMALLINT UNSIGNED NOT NULL,
  unit_price    DECIMAL(8,2) NOT NULL,
  FOREIGN KEY (bill_id) REFERENCES bills(id),
  FOREIGN KEY (order_item_id) REFERENCES order_items(id)
) ENGINE=InnoDB;

CREATE TABLE payments (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  bill_id     INT UNSIGNED NOT NULL,
  amount      DECIMAL(10,2) NOT NULL CHECK (amount > 0),
  method      ENUM('cash','card','upi') NOT NULL,
  received_by INT UNSIGNED NOT NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (bill_id) REFERENCES bills(id),
  FOREIGN KEY (received_by) REFERENCES users(id)
) ENGINE=InnoDB;

-- Voids and large discounts need a second person's approval.
CREATE TABLE bill_approvals (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  bill_id      INT UNSIGNED NOT NULL,
  kind         ENUM('void','discount') NOT NULL,
  amount       DECIMAL(10,2) NOT NULL DEFAULT 0,
  reason       VARCHAR(200) NOT NULL,
  requested_by INT UNSIGNED NOT NULL,
  decision     ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  decided_by   INT UNSIGNED NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at   DATETIME NULL,
  FOREIGN KEY (bill_id) REFERENCES bills(id),
  FOREIGN KEY (requested_by) REFERENCES users(id),
  FOREIGN KEY (decided_by) REFERENCES users(id),
  CONSTRAINT chk_approval_sod CHECK (decided_by IS NULL OR decided_by <> requested_by)
) ENGINE=InnoDB;

-- ---------- Stock ------------------------------------------------------
-- Stock rules (see trigger trg_stock_after_insert):
--   receive  -> stock goes UP      (supplier delivery, entered by Storekeeper)
--   sale     -> stock goes DOWN    (AUTOMATIC when a bill is created: qty × recipe)
--   wastage  -> stock goes DOWN    (spoiled food; auto = cooked then cancelled)
--   issue    -> no change          (record of what the store handed to the kitchen,
--                                   used only to check the kitchen against recipes)
CREATE TABLE stock_movements (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ingredient_id INT UNSIGNED NOT NULL,
  kind          ENUM('receive','issue','wastage','sale') NOT NULL,
  qty           DECIMAL(10,2) NOT NULL CHECK (qty > 0),
  recorded_by   INT UNSIGNED NOT NULL,
  bill_id       INT UNSIGNED NULL,                -- set for automatic 'sale' deductions
  auto          BOOLEAN NOT NULL DEFAULT FALSE,   -- made by the system, not typed in
  note          VARCHAR(120) NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (ingredient_id) REFERENCES ingredients(id),
  FOREIGN KEY (recorded_by) REFERENCES users(id),
  FOREIGN KEY (bill_id) REFERENCES bills(id),
  INDEX idx_stock_created (created_at)
) ENGINE=InnoDB;

-- ---------- Notifications (one row per recipient) ---------------------
CREATE TABLE notifications (
  id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED NOT NULL,
  kind       VARCHAR(40) NOT NULL,
  title      VARCHAR(120) NOT NULL,
  body       VARCHAR(300) NOT NULL,
  entity     VARCHAR(30) NULL,
  entity_id  INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at    DATETIME NULL,
  FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_notif_user (user_id, read_at)
) ENGINE=InnoDB;

-- ---------- Daily store report: Manager requests, Storekeeper sends -------
-- The report is frozen as a JSON snapshot at the moment it is sent, so
-- later stock entries cannot change what the Manager received.
CREATE TABLE store_report_requests (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  report_date   DATE NOT NULL,
  requested_by  INT UNSIGNED NOT NULL,
  requested_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status        ENUM('pending','sent') NOT NULL DEFAULT 'pending',
  sent_by       INT UNSIGNED NULL,
  sent_at       DATETIME NULL,
  note          VARCHAR(300) NULL,
  report        JSON NULL,
  seen_at       DATETIME NULL,          -- when the Manager/Owner first opened it
  FOREIGN KEY (requested_by) REFERENCES users(id),
  FOREIGN KEY (sent_by) REFERENCES users(id),
  CONSTRAINT chk_store_report_sod CHECK (sent_by IS NULL OR sent_by <> requested_by),
  INDEX idx_srr_status (status)
) ENGINE=InnoDB;

-- ---------- Shift cash closing (Cashier) -----------------------------------
-- expected_cash = cash payments this cashier received since their last
-- closing. Any difference from the counted cash is recorded and alerted.
CREATE TABLE cash_closings (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  cashier_id    INT UNSIGNED NOT NULL,
  period_start  DATETIME NOT NULL,
  period_end    DATETIME NOT NULL,
  bills_count   INT UNSIGNED NOT NULL DEFAULT 0,
  expected_cash DECIMAL(10,2) NOT NULL,
  counted_cash  DECIMAL(10,2) NOT NULL CHECK (counted_cash >= 0),
  card_total    DECIMAL(10,2) NOT NULL DEFAULT 0,
  upi_total     DECIMAL(10,2) NOT NULL DEFAULT 0,
  difference    DECIMAL(10,2) NOT NULL,
  note          VARCHAR(200) NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (cashier_id) REFERENCES users(id)
) ENGINE=InnoDB;

-- ---------- Staff attendance: clock in / out with fingerprint ------------
-- Hours worked come from here, not from a camera: a fingerprint proves WHO
-- clocked in without storing any face images.
CREATE TABLE staff_shifts (
  id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED NOT NULL,
  clock_in   DATETIME NOT NULL,
  clock_out  DATETIME NULL,
  method     ENUM('fingerprint','no_fingerprint') NOT NULL,   -- no_fingerprint = not verified, shown in reports
  FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_shift_user (user_id, clock_in)
) ENGINE=InnoDB;

-- ---------- Face recognition: descriptors only, never photos --------------
-- The browser turns a face into 128 numbers (a face descriptor). We keep a
-- few of these per person - no image is ever stored. Enrolment needs the
-- person's own consent; they (or the Owner) can delete it at any time.
CREATE TABLE face_profiles (
  user_id     INT UNSIGNED PRIMARY KEY,
  descriptors JSON NOT NULL,               -- [[128 numbers], ...] 3-10 samples
  consent_at  DATETIME NOT NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

-- ---------- Camera supervisor: events only, never video -------------------
-- The AI runs in the browser on the camera device. Only these small event
-- rows reach the server: what was seen, when, and for how long.
CREATE TABLE camera_events (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  camera_name VARCHAR(40) NOT NULL,
  mode        ENUM('staff_area','kitchen_pass') NOT NULL,
  event_type  ENUM('PHONE_USE','FOOD_OUT','PEOPLE_COUNT','PRESENCE') NOT NULL,
  user_id     INT UNSIGNED NULL,           -- recognised staff member (face), if any
  label       VARCHAR(30) NULL,            -- e.g. pizza, bowl
  qty         INT UNSIGNED NOT NULL DEFAULT 1,
  duration_s  INT UNSIGNED NULL,           -- for PHONE_USE
  people      TINYINT UNSIGNED NULL,       -- for PEOPLE_COUNT (average in that minute)
  confidence  DECIMAL(4,3) NULL,
  occurred_at DATETIME NOT NULL,
  reported_by INT UNSIGNED NOT NULL,       -- user logged in on the camera device
  FOREIGN KEY (reported_by) REFERENCES users(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_cam_time (occurred_at),
  INDEX idx_cam_type (event_type)
) ENGINE=InnoDB;

-- ---------- E5: tamper-evident audit log -------------------------------
-- hash = SHA-256(prev_hash|actor|action|entity|entity_id|details|ts)
-- audit_head holds the latest hash and is locked (FOR UPDATE) while
-- appending, so two concurrent writers cannot fork the chain.
CREATE TABLE audit_log (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_id   INT UNSIGNED NOT NULL DEFAULT 0,   -- 0 = system
  action     VARCHAR(40) NOT NULL,
  entity     VARCHAR(30) NOT NULL,
  entity_id  BIGINT UNSIGNED NOT NULL,
  details    VARCHAR(500) NOT NULL DEFAULT '',
  ts         DATETIME NOT NULL,
  prev_hash  CHAR(64) NOT NULL,
  hash       CHAR(64) NOT NULL
) ENGINE=InnoDB;

CREATE TABLE audit_head (
  id        TINYINT PRIMARY KEY,
  last_hash CHAR(64) NOT NULL
) ENGINE=InnoDB;
INSERT INTO audit_head VALUES (1, REPEAT('0', 64));

-- ---------- E4: reconciliation results --------------------------------
CREATE TABLE recon_runs (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  period_start DATETIME NOT NULL,
  period_end   DATETIME NOT NULL,
  started_at   DATETIME NOT NULL,
  finished_at  DATETIME NULL,
  run_by       INT UNSIGNED NOT NULL,
  summary      JSON NULL
) ENGINE=InnoDB;

CREATE TABLE leakage_flags (
  id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  run_id     INT UNSIGNED NOT NULL,
  flag_type  ENUM('UNBILLED_KOT','LATE_CANCELLATION','VOID_AFTER_PAYMENT',
                  'HIGH_CANCEL_RATE','HIGH_VOID_RATE','STOCK_VARIANCE') NOT NULL,
  entity     VARCHAR(30) NOT NULL,
  entity_id  BIGINT UNSIGNED NOT NULL,
  user_id    INT UNSIGNED NULL,
  amount     DECIMAL(10,2) NOT NULL DEFAULT 0,
  details    VARCHAR(300) NOT NULL,
  FOREIGN KEY (run_id) REFERENCES recon_runs(id),
  INDEX idx_flags_type (flag_type)
) ENGINE=InnoDB;
