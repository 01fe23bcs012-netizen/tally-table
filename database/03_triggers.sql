-- =====================================================================
-- 03_triggers.sql : automatic rules inside the database
-- Triggers run even if someone bypasses the app and edits the DB
-- directly, so the audit trail cannot be skipped by the application.
-- =====================================================================
USE tallytable;
DELIMITER $$

-- ---------- order_items ------------------------------------------------
DROP TRIGGER IF EXISTS trg_items_before_update $$
CREATE TRIGGER trg_items_before_update BEFORE UPDATE ON order_items
FOR EACH ROW
BEGIN
  SET NEW.version = OLD.version + 1;
  IF NEW.status IN ('ready','served') THEN
    SET NEW.cooked = TRUE;          -- food has physically been made
  END IF;
  IF OLD.status = 'cancelled' AND NEW.status <> 'cancelled' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A cancelled item cannot be revived';
  END IF;
END $$

DROP TRIGGER IF EXISTS trg_items_after_update $$
CREATE TRIGGER trg_items_after_update AFTER UPDATE ON order_items
FOR EACH ROW
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    CALL sp_audit('ITEM_CANCELLED', 'order_item', NEW.id,
                  CONCAT('was ', OLD.status, '; qty ', NEW.qty, '; value ', NEW.qty * NEW.unit_price));
  END IF;
END $$

-- ---------- bills --------------------------------------------------------
DROP TRIGGER IF EXISTS trg_bills_before_update $$
CREATE TRIGGER trg_bills_before_update BEFORE UPDATE ON bills
FOR EACH ROW
BEGIN
  -- A paid bill's amounts are frozen. The only allowed change is a void.
  IF OLD.status = 'paid' AND (NEW.subtotal <> OLD.subtotal OR NEW.discount <> OLD.discount
                              OR NEW.total <> OLD.total) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Paid bills cannot be edited; request a void instead';
  END IF;
  IF OLD.status = 'voided' AND NEW.status <> 'voided' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A voided bill cannot be reopened';
  END IF;
  IF NEW.status = 'voided' AND OLD.status <> 'voided' THEN
    SET NEW.voided_at = NOW();
    SET NEW.voided_after_payment = (OLD.status = 'paid');
  END IF;
  IF NEW.status = 'paid' AND OLD.status <> 'paid' THEN
    SET NEW.paid_at = NOW();
  END IF;
END $$

DROP TRIGGER IF EXISTS trg_bills_after_insert $$
CREATE TRIGGER trg_bills_after_insert AFTER INSERT ON bills
FOR EACH ROW
BEGIN
  CALL sp_audit('BILL_CREATED', 'bill', NEW.id, CONCAT('order ', NEW.order_id, '; total ', NEW.total));
END $$

DROP TRIGGER IF EXISTS trg_bills_after_update $$
CREATE TRIGGER trg_bills_after_update AFTER UPDATE ON bills
FOR EACH ROW
BEGIN
  IF NEW.status = 'voided' AND OLD.status <> 'voided' THEN
    CALL sp_audit('BILL_VOIDED', 'bill', NEW.id,
                  CONCAT('was ', OLD.status, '; total ', OLD.total));
  END IF;
  IF NEW.discount <> OLD.discount THEN
    CALL sp_audit('DISCOUNT_APPLIED', 'bill', NEW.id,
                  CONCAT('discount ', OLD.discount, ' -> ', NEW.discount));
  END IF;
  IF NEW.status = 'paid' AND OLD.status <> 'paid' THEN
    CALL sp_audit('BILL_PAID', 'bill', NEW.id, CONCAT('total ', NEW.total));
  END IF;
END $$

-- ---------- approvals ----------------------------------------------------
DROP TRIGGER IF EXISTS trg_cancel_after_update $$
CREATE TRIGGER trg_cancel_after_update AFTER UPDATE ON cancellation_requests
FOR EACH ROW
BEGIN
  IF NEW.decision <> OLD.decision THEN
    CALL sp_audit('CANCEL_DECIDED', 'cancellation', NEW.id,
                  CONCAT(NEW.decision, '; item ', NEW.order_item_id, '; was ', NEW.status_at_request));
  END IF;
END $$

DROP TRIGGER IF EXISTS trg_approvals_after_update $$
CREATE TRIGGER trg_approvals_after_update AFTER UPDATE ON bill_approvals
FOR EACH ROW
BEGIN
  IF NEW.decision <> OLD.decision THEN
    CALL sp_audit('APPROVAL_DECIDED', 'bill_approval', NEW.id,
                  CONCAT(NEW.kind, ' ', NEW.decision, '; bill ', NEW.bill_id));
  END IF;
END $$

-- ---------- users --------------------------------------------------------
DROP TRIGGER IF EXISTS trg_users_after_update $$
CREATE TRIGGER trg_users_after_update AFTER UPDATE ON users
FOR EACH ROW
BEGIN
  IF NEW.role_id <> OLD.role_id OR NEW.active <> OLD.active THEN
    CALL sp_audit('USER_CHANGED', 'user', NEW.id,
                  CONCAT('role ', OLD.role_id, ' -> ', NEW.role_id, '; active ', NEW.active));
  END IF;
END $$

-- ---------- stock --------------------------------------------------------
DROP TRIGGER IF EXISTS trg_stock_after_insert $$
CREATE TRIGGER trg_stock_after_insert AFTER INSERT ON stock_movements
FOR EACH ROW
BEGIN
  -- 'issue' is only a record of hand-over to the kitchen; it does not change stock.
  IF NEW.kind <> 'issue' THEN
    UPDATE ingredients
       SET stock_qty = stock_qty + IF(NEW.kind = 'receive', NEW.qty, -NEW.qty)
     WHERE id = NEW.ingredient_id;
    -- back above the reorder level -> allow a new low-stock alert next time
    UPDATE ingredients SET low_alerted = FALSE
     WHERE id = NEW.ingredient_id AND stock_qty >= reorder_level;
  END IF;
  -- automatic recipe deductions are covered by the BILL_CREATED entry
  IF NOT NEW.auto THEN
    CALL sp_audit(CONCAT('STOCK_', UPPER(NEW.kind)), 'ingredient', NEW.ingredient_id,
                  CONCAT('qty ', NEW.qty, IFNULL(CONCAT('; ', NEW.note), '')));
  END IF;
END $$

-- ---------- menu: every price / availability change is audited ----------
DROP TRIGGER IF EXISTS trg_menu_after_insert $$
CREATE TRIGGER trg_menu_after_insert AFTER INSERT ON menu_items
FOR EACH ROW
BEGIN
  CALL sp_audit('MENU_ITEM_ADDED', 'menu_item', NEW.id, CONCAT(NEW.name, ' (', IFNULL(NEW.size,'-'), ') at ', NEW.price));
END $$

DROP TRIGGER IF EXISTS trg_menu_after_update $$
CREATE TRIGGER trg_menu_after_update AFTER UPDATE ON menu_items
FOR EACH ROW
BEGIN
  IF NEW.price <> OLD.price THEN
    CALL sp_audit('PRICE_CHANGED', 'menu_item', NEW.id, CONCAT(NEW.name, ': ', OLD.price, ' -> ', NEW.price));
  END IF;
  IF NEW.active <> OLD.active THEN
    CALL sp_audit(IF(NEW.active, 'MENU_ITEM_ON', 'MENU_ITEM_OFF'), 'menu_item', NEW.id, NEW.name);
  END IF;
  IF NEW.name <> OLD.name THEN
    CALL sp_audit('MENU_ITEM_RENAMED', 'menu_item', NEW.id, CONCAT(OLD.name, ' -> ', NEW.name));
  END IF;
END $$

DELIMITER ;
