-- I27-01 check of 043: read-only catalog verification of the chart settings of saved reports.
-- SELECT only; pg_catalog. Runs as dwh_app or as the owner.
-- Expected: 6 results, every one PASS. Check 017 stays 8/8.
SELECT current_setting('transaction_read_only') AS transaction_read_only,
       current_database() AS database_name, current_user AS role_name,
       current_setting('server_version') AS server_version;

WITH t AS (SELECT c.oid, c.relacl, c.relowner FROM pg_class c WHERE c.oid = to_regclass('app.report_chart')),
fn AS (SELECT p.oid, p.proname, p.prosecdef, p.proconfig, p.proacl, p.proowner
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'app' AND p.proname LIKE 'report\_chart\_%'),
calls AS (SELECT unnest(ARRAY['report_chart_get', 'report_chart_save', 'report_chart_delete']) AS proname),
checks AS (
  SELECT 1 AS n, 'table app.report_chart: settings checked by the database, owner only' AS check_name,
    EXISTS (SELECT 1 FROM t)
    AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = (SELECT oid FROM t) AND conname = 'report_chart_valid'
                 AND pg_get_constraintdef(oid) LIKE '%report_chart_problems%')
    AND NOT EXISTS (SELECT 1 FROM t, aclexplode(coalesce(t.relacl, acldefault('r', t.relowner))) x
                     WHERE x.grantee <> t.relowner) AS ok
  UNION ALL SELECT 2, 'foreign key report_chart -> saved_report (RESTRICT)',
    EXISTS (SELECT 1 FROM pg_constraint WHERE contype = 'f' AND confdeltype = 'r'
             AND conrelid = (SELECT oid FROM t) AND confrelid = 'app.saved_report'::regclass)
  UNION ALL SELECT 3, 'five functions report_chart_*; get/save/delete/access SECURITY DEFINER with fixed search_path',
    (SELECT count(*) FROM fn) = 5
    AND NOT EXISTS (SELECT 1 FROM fn WHERE NOT EXISTS (SELECT 1 FROM unnest(proconfig) c WHERE c LIKE 'search_path=%'))
    AND NOT EXISTS (SELECT 1 FROM fn WHERE proname <> 'report_chart_problems' AND NOT prosecdef)
  UNION ALL SELECT 4, 'EXECUTE for dwh_app on get/save/delete only, nothing for others',
    (SELECT count(*) FROM fn WHERE has_function_privilege('dwh_app', oid, 'EXECUTE')) = 3
    AND NOT EXISTS (SELECT 1 FROM fn WHERE has_function_privilege('dwh_app', oid, 'EXECUTE')
                     AND proname NOT IN (SELECT proname FROM calls))
    AND NOT EXISTS (SELECT 1 FROM fn, aclexplode(coalesce(fn.proacl, acldefault('f', fn.proowner))) x
                     WHERE x.grantee NOT IN (fn.proowner, (SELECT oid FROM pg_roles WHERE rolname = 'dwh_app')))
  UNION ALL SELECT 5, 'dwh_app cannot read or change app.report_chart directly',
    NOT has_table_privilege('dwh_app', 'app.report_chart', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
  UNION ALL SELECT 6, 'dwh_ai_ro (if present) has no access to app.report_chart and no EXECUTE on report_chart_*',
    NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dwh_ai_ro')
    OR (NOT has_table_privilege('dwh_ai_ro', 'app.report_chart', 'SELECT')
        AND NOT EXISTS (SELECT 1 FROM fn WHERE has_function_privilege('dwh_ai_ro', oid, 'EXECUTE')))
)
SELECT check_name, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY n;
