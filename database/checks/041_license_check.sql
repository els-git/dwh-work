-- I25 check of 041: read-only catalog verification. SELECT only; pg_catalog. Runs as dwh_app or the owner.
-- Expected: 7 results, every one PASS.
SELECT current_setting('transaction_read_only') AS transaction_read_only,
       current_database() AS database_name, current_user AS role_name,
       current_setting('server_version') AS server_version;

WITH fn AS (
  SELECT p.oid, p.proname, n.nspname, p.prosecdef, p.proconfig, p.proacl, p.proowner, p.prosrc
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE p.oid IN (to_regprocedure('app.license_install(text, text, text, text, date, date, integer, text)'),
                   to_regprocedure('app.license_reject_log(text, text)'), to_regprocedure('app.license_current()'),
                   to_regprocedure('app.license_heartbeat()'), to_regprocedure('etl.license_current()'),
                   to_regprocedure('app.license_session_user(text)'), to_regprocedure('app.license_counted_users()'),
                   to_regprocedure('app.license_user_limit()'))),
tb AS (
  SELECT c.oid, c.relacl, c.relowner FROM pg_class c
   WHERE c.oid IN (to_regclass('app.license'), to_regclass('app.license_state'))),
checks AS (
  SELECT 1 AS n, 'tables app.license and app.license_state exist' AS check_name,
    (SELECT count(*) FROM tb) = 2 AS ok
  UNION ALL SELECT 2, 'eight license functions exist, all SECURITY DEFINER with a fixed search_path',
    (SELECT count(*) FROM fn) = 8
    AND NOT EXISTS (SELECT 1 FROM fn WHERE NOT prosecdef
                     OR NOT EXISTS (SELECT 1 FROM unnest(proconfig) c WHERE c LIKE 'search_path=%'))
  UNION ALL SELECT 3, 'dwh_app executes install / reject_log / current / heartbeat; dwh_etl executes etl.license_current',
    (SELECT bool_and(has_function_privilege('dwh_app', oid, 'EXECUTE')) FROM fn
      WHERE nspname = 'app' AND proname IN ('license_install', 'license_reject_log', 'license_current', 'license_heartbeat'))
    AND (SELECT bool_and(has_function_privilege('dwh_etl', oid, 'EXECUTE')) FROM fn WHERE nspname = 'etl')
  UNION ALL SELECT 4, 'no EXECUTE for PUBLIC on license functions',
    NOT EXISTS (SELECT 1 FROM fn, aclexplode(coalesce(fn.proacl, acldefault('f', fn.proowner))) x WHERE x.grantee = 0)
  UNION ALL SELECT 5, 'no direct table access for anyone but the owner',
    NOT EXISTS (SELECT 1 FROM tb, aclexplode(coalesce(tb.relacl, acldefault('r', tb.relowner))) x
                 WHERE x.grantee <> tb.relowner)
  UNION ALL SELECT 6, 'trigger trg_license_user_limit on app.user_account (insert, enable, level, system flag)',
    EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = to_regclass('app.user_account')
             AND t.tgname = 'trg_license_user_limit' AND t.tgenabled = 'O'
             AND t.tgfoid = to_regprocedure('app.license_user_limit()'))
  UNION ALL SELECT 7, 'install checks the session and writes audit; limit counts active non-SUPERADMIN non-system users',
    EXISTS (SELECT 1 FROM fn WHERE proname = 'license_install' AND prosrc LIKE '%license_session_user%'
             AND prosrc LIKE '%LICENSE_INSTALLED%')
    AND EXISTS (SELECT 1 FROM fn WHERE proname = 'license_user_limit' AND prosrc LIKE '%SUPERADMIN%'
             AND prosrc LIKE '%is_system%' AND prosrc LIKE '%LICENSE_USER_LIMIT%')
)
SELECT check_name, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY n;
