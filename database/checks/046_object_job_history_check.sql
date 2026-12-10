-- I08-08 check of 046: read-only catalog verification of the job history of object loads.
-- SELECT only; pg_catalog only. Runs as dwh_app (dwh_sql_package.py, run_readonly_sql.ps1) or as the owner.
-- Expected: 5 results, every one PASS.
SELECT current_setting('transaction_read_only') AS transaction_read_only,
       current_database() AS database_name, current_user AS role_name,
       current_setting('server_version') AS server_version;

WITH v AS (SELECT c.oid, pg_get_viewdef(c.oid, true) AS def
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'etl' AND c.relname = 'v_integration_job_history' AND c.relkind = 'v'),
fn AS (SELECT p.oid, p.proowner, p.proacl FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'etl' AND p.proname = 'job_history_pipelines'),
checks AS (
  SELECT 1 AS n, 'job history: ODS_TRANSFORM and OBJECT_LOAD' AS check_name,
    (SELECT def LIKE '%ANY (ARRAY[''ODS_TRANSFORM''::text, ''OBJECT_LOAD''::text])%' FROM v) AS ok
  UNION ALL SELECT 2, 'job history: no other pipeline filter left',
    (SELECT def NOT LIKE '%= ''ODS_TRANSFORM''::text%' FROM v)
  UNION ALL SELECT 3, 'job history: dwh_app keeps SELECT',
    (SELECT has_table_privilege('dwh_app', oid, 'SELECT') FROM v)
  UNION ALL SELECT 4, 'marker etl.job_history_pipelines() exists',
    EXISTS (SELECT 1 FROM fn)
  UNION ALL SELECT 5, 'marker: EXECUTE only for the owner',
    NOT EXISTS (SELECT 1 FROM fn, aclexplode(coalesce(fn.proacl, acldefault('f', fn.proowner))) x
                 WHERE x.grantee <> fn.proowner)
)
SELECT check_name, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY n;
