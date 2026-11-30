-- I12-08 check of 040: read-only catalog verification. SELECT only; pg_catalog. Runs as dwh_app or the owner.
-- Expected: 4 results, every one PASS.
SELECT current_setting('transaction_read_only') AS transaction_read_only,
       current_database() AS database_name, current_user AS role_name,
       current_setting('server_version') AS server_version;

WITH fn AS (
  SELECT p.oid, p.prosecdef, p.proconfig, p.proacl, p.proowner, p.prosrc
    FROM pg_proc p WHERE p.oid = to_regprocedure('app.integration_file_folder_log(text, bigint, text, text)')),
checks AS (
  SELECT 1 AS n, 'app.integration_file_folder_log exists' AS check_name, (SELECT count(*) FROM fn) = 1 AS ok
  UNION ALL SELECT 2, 'SECURITY DEFINER with a fixed search_path',
    EXISTS (SELECT 1 FROM fn WHERE prosecdef AND EXISTS (SELECT 1 FROM unnest(proconfig) c WHERE c LIKE 'search_path=%'))
  UNION ALL SELECT 3, 'EXECUTE: dwh_app only (besides the owner), no PUBLIC',
    EXISTS (SELECT 1 FROM fn WHERE has_function_privilege('dwh_app', oid, 'EXECUTE'))
    AND NOT EXISTS (SELECT 1 FROM fn, aclexplode(coalesce(fn.proacl, acldefault('f', fn.proowner))) x
                     WHERE x.grantee <> fn.proowner AND x.grantee <> (SELECT oid FROM pg_roles WHERE rolname = 'dwh_app'))
  UNION ALL SELECT 4, 'checks the session, FILE objects only, folder built from the source code, writes audit',
    EXISTS (SELECT 1 FROM fn WHERE prosrc LIKE '%integration_admin_session_user%' AND prosrc LIKE '%''FILE''%'
             AND prosrc LIKE '%/srv/dwh/files/%' AND prosrc LIKE '%log_security_event%')
)
SELECT check_name, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY n;
