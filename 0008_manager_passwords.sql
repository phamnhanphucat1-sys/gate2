ALTER TABLE accounts ADD COLUMN sealed_password TEXT;
CREATE TRIGGER end_manager_sessions AFTER UPDATE OF secret ON accounts
WHEN NEW.role='manager' AND OLD.secret<>NEW.secret
BEGIN
  DELETE FROM sessions WHERE account=NEW.id;
END;
