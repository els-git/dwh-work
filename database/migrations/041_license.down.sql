-- Rollback of 041: refuses while a license is installed (the installed license would be lost; restore from the copy
-- pre-041 instead). Events already written stay in the audit journal.
DO $pre$
BEGIN
  IF EXISTS (SELECT 1 FROM app.license) THEN
    RAISE EXCEPTION 'STOP: app.license has rows; rollback would lose the installed license';
  END IF;
END
$pre$;
DROP TRIGGER trg_license_user_limit ON app.user_account;
DROP FUNCTION app.license_user_limit();
DROP FUNCTION etl.license_current();
DROP FUNCTION app.license_heartbeat();
DROP FUNCTION app.license_current();
DROP FUNCTION app.license_reject_log(text, text);
DROP FUNCTION app.license_install(text, text, text, text, date, date, integer, text);
DROP FUNCTION app.license_session_user(text);
DROP FUNCTION app.license_counted_users();
DROP TABLE app.license_state;
DROP TABLE app.license;
SELECT 'ROLLBACK_041_DONE' AS result;
