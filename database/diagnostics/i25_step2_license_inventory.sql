-- I25 step 2: read-only inventory for licensing (user limit and license storage).
-- Run on the server as postgres in a read-only transaction (dwh_app cannot read app.user_account):
--   sudo runuser -u postgres -- psql -X -d dwh -v ON_ERROR_STOP=1 -f /opt/dwh/current/src/database/diagnostics/i25_step2_license_inventory.sql
-- Output: structure only and counts; no names, logins or passwords.
SET default_transaction_read_only = on;
BEGIN;
SHOW transaction_read_only;

\echo '== 1. columns of app.user_account'
SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
 WHERE table_schema = 'app' AND table_name = 'user_account'
 ORDER BY ordinal_position;

\echo '== 2. user counts by level and state (no names)'
SELECT account_level, is_active, count(*) AS users
  FROM app.user_account
 GROUP BY account_level, is_active
 ORDER BY account_level, is_active;

\echo '== 3. triggers on app.user_account'
SELECT t.tgname, p.proname AS function_name, t.tgenabled,
       pg_get_triggerdef(t.oid) AS definition
  FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
 WHERE t.tgrelid = 'app.user_account'::regclass AND NOT t.tgisinternal
 ORDER BY t.tgname;

\echo '== 4. functions that change users (app.user_catalog_*): arguments, security definer, owner'
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef AS security_definer,
       pg_get_userbyid(p.proowner) AS owner
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'app' AND p.proname LIKE 'user_catalog%'
 ORDER BY p.proname;

\echo '== 5. owner of app.user_account and default privileges of schema app'
SELECT pg_get_userbyid(c.relowner) AS owner FROM pg_class c WHERE c.oid = 'app.user_account'::regclass;
SELECT pg_get_userbyid(d.defaclrole) AS for_role, d.defaclobjtype AS object_type, d.defaclacl AS privileges
  FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace
 WHERE n.nspname = 'app';

\echo '== 6. existing license objects (expected: none)'
SELECT n.nspname, c.relname, c.relkind
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE c.relname ILIKE '%licen%'
 ORDER BY 1, 2;

ROLLBACK;
