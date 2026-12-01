-- I22-01 check of 042: read-only catalog verification -- "Reporting" reads the marts of the builder.
-- SELECT only; pg_catalog. Runs as dwh_app or as the owner.
-- Expected: 5 results, every one PASS. Check 022 stays 6/6.
SELECT current_setting('transaction_read_only') AS transaction_read_only,
       current_database() AS database_name, current_user AS role_name,
       current_setting('server_version') AS server_version;

WITH fn AS (SELECT p.oid, p.proname, p.prosrc, p.prosecdef, p.proconfig, p.proacl, p.proowner
              FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'app' AND p.proname IN ('mart_view_list', 'mart_view_begin', 'mart_view_continue')),
mk AS (SELECT p.oid, p.proacl, p.proowner FROM pg_proc p
        WHERE p.oid = to_regprocedure('meta.mart_view_from_dm_mart()')),
checks AS (
  SELECT 1 AS n, 'marker meta.mart_view_from_dm_mart() exists, owner only' AS check_name,
    EXISTS (SELECT 1 FROM mk)
    AND NOT EXISTS (SELECT 1 FROM mk, aclexplode(coalesce(mk.proacl, acldefault('f', mk.proowner))) x
                     WHERE x.grantee <> mk.proowner) AS ok
  UNION ALL SELECT 2, 'list, begin, continue read meta.dm_mart, not the AI whitelist meta.ai_report_object',
    (SELECT count(*) FROM fn) = 3
    AND NOT EXISTS (SELECT 1 FROM fn WHERE prosrc NOT LIKE '%meta.dm_mart %' OR prosrc NOT LIKE '%deleted_at%'
                                        OR prosrc LIKE '%ai_report_object%')
  UNION ALL SELECT 3, 'the three functions: SECURITY DEFINER with fixed search_path',
    NOT EXISTS (SELECT 1 FROM fn WHERE NOT (prosecdef AND EXISTS (SELECT 1 FROM unnest(proconfig) c WHERE c LIKE 'search_path=%')))
  UNION ALL SELECT 4, 'EXECUTE: dwh_app on the three functions, nobody else',
    (SELECT count(*) FROM fn WHERE has_function_privilege('dwh_app', oid, 'EXECUTE')) = 3
    AND NOT EXISTS (SELECT 1 FROM fn, aclexplode(coalesce(fn.proacl, acldefault('f', fn.proowner))) x
                     WHERE x.grantee NOT IN (fn.proowner, (SELECT oid FROM pg_roles WHERE rolname = 'dwh_app')))
  UNION ALL SELECT 5, 'dwh_app cannot change meta.dm_mart directly',
    NOT has_table_privilege('dwh_app', 'meta.dm_mart', 'INSERT, UPDATE, DELETE')
)
SELECT check_name, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY n;
