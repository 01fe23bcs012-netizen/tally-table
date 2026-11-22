-- =====================================================================
-- 02_procedures.sql : stored procedures
-- The application sets the session variable @actor_id to the logged-in
-- user's id before each write, so triggers know WHO did the change.
-- =====================================================================
USE tallytable;
DELIMITER $$

-- ---------------------------------------------------------------------
-- sp_audit: append one entry to the hash-chained audit log (E5).
--   1. Lock the chain head row (FOR UPDATE) -> critical section, so two
--      concurrent transactions cannot both use the same prev_hash.
--   2. hash = SHA-256 of prev_hash + this entry's fields.
--   3. Insert the entry and move the head forward.
-- Editing any old row later changes its hash, which no longer matches
-- the prev_hash stored in the next row -> tampering is detectable.
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_audit $$
CREATE PROCEDURE sp_audit(IN p_action VARCHAR(40), IN p_entity VARCHAR(30),
                          IN p_entity_id BIGINT UNSIGNED, IN p_details VARCHAR(500))
BEGIN
  DECLARE v_prev  CHAR(64);
  DECLARE v_hash  CHAR(64);
  DECLARE v_ts    DATETIME;
  DECLARE v_actor INT UNSIGNED;

  IF IFNULL(@audit_off, 0) = 0 THEN
    SET v_actor = IFNULL(@actor_id, 0);
    SET v_ts    = IFNULL(@audit_ts, NOW());
    SELECT last_hash INTO v_prev FROM audit_head WHERE id = 1 FOR UPDATE;
    SET v_hash = SHA2(CONCAT_WS('|', v_prev, v_actor, p_action, p_entity, p_entity_id,
                                IFNULL(p_details, ''), DATE_FORMAT(v_ts, '%Y-%m-%d %H:%i:%s')), 256);
    INSERT INTO audit_log (actor_id, action, entity, entity_id, details, ts, prev_hash, hash)
    VALUES (v_actor, p_action, p_entity, p_entity_id, IFNULL(p_details, ''), v_ts, v_prev, v_hash);
    UPDATE audit_head SET last_hash = v_hash WHERE id = 1;
  END IF;
END $$

-- ---------------------------------------------------------------------
-- sp_daily_sales: revenue summary for one day (used by the Owner report)
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_daily_sales $$
CREATE PROCEDURE sp_daily_sales(IN p_day DATE)
BEGIN
  SELECT COUNT(*)                                   AS bills,
         SUM(status = 'paid')                       AS paid_bills,
         SUM(status = 'voided')                     AS voided_bills,
         IFNULL(SUM(CASE WHEN status='paid' THEN total END), 0)    AS revenue,
         IFNULL(SUM(CASE WHEN status='paid' THEN discount END), 0) AS discounts
  FROM bills
  WHERE DATE(created_at) = p_day;
END $$

-- ---------------------------------------------------------------------
-- sp_expected_usage: expected ingredient use for a period = Σ over
-- cooked lines of (qty × recipe quantity). Joins 3 tables.
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_expected_usage $$
CREATE PROCEDURE sp_expected_usage(IN p_from DATETIME, IN p_to DATETIME)
BEGIN
  SELECT r.ingredient_id, i.name, i.unit,
         ROUND(SUM(oi.qty * r.qty_per_unit), 2) AS expected_qty
  FROM order_items oi
  JOIN recipes r     ON r.menu_item_id = oi.menu_item_id
  JOIN ingredients i ON i.id = r.ingredient_id
  WHERE oi.cooked = TRUE AND oi.created_at >= p_from AND oi.created_at < p_to
  GROUP BY r.ingredient_id, i.name, i.unit;
END $$

DELIMITER ;
