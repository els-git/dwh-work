-- I15 check of 047: read-only catalog verification, runs as dwh_app. Expected: 7 results, every one PASS.
SELECT current_setting('transaction_read_only') AS transaction_read_only,
       current_database() AS database_name, current_user AS role_name,
       current_setting('server_version') AS server_version;

WITH t AS (SELECT c.oid, n.nspname || '.' || c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE c.relkind = 'r' AND (n.nspname, c.relname) IN (
              ('meta', 'object_group'), ('meta', 'object_group_member'), ('etl', 'object_group_schedule'),
              ('etl', 'object_group_run'), ('etl', 'object_group_run_item'), ('etl', 'object_group_schedule_event'))),
f AS (SELECT p.oid, p.proname, n.nspname, p.prosecdef, p.proconfig, p.proacl, p.proowner
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE (n.nspname = 'etl' AND p.proname IN ('object_group_object_label', 'object_group_not_ready',
                                                  'object_group_run_create', 'object_group_schedule_fire',
                                                  'object_group_advance'))
          OR (n.nspname = 'app' AND p.proname IN ('object_group_save', 'object_group_schedule_save',
                                                  'object_group_run_start', 'object_group_run_resume',
                                                  'object_group_run_stop', 'object_group_list'))),
pub AS (SELECT f.proname FROM f, aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) x WHERE x.grantee = 0),
q AS (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'etl' AND c.relname = 'object_run_request'),
checks AS (
  SELECT 1 AS n, '6 tables of groups, runs and schedules present' AS check_name, (SELECT count(*) FROM t) = 6 AS ok
  UNION ALL SELECT 2, 'run queue has group_run_item_id and accepts trigger_kind GROUP',
    EXISTS (SELECT 1 FROM pg_attribute a, q WHERE a.attrelid = q.oid AND NOT a.attisdropped
             AND a.attname = 'group_run_item_id')
    AND EXISTS (SELECT 1 FROM pg_constraint c, q WHERE c.conrelid = q.oid
                 AND c.conname = 'object_run_request_trigger_kind_check'
                 AND pg_get_constraintdef(c.oid) LIKE '%GROUP%')
  UNION ALL SELECT 3, '11 functions of 047 present; app.* and the dispatcher functions are SECURITY DEFINER with search_path',
    (SELECT count(*) FROM f) = 11
    AND (SELECT count(*) FROM f WHERE (nspname = 'app' OR proname IN ('object_group_schedule_fire', 'object_group_advance'))
          AND prosecdef AND EXISTS (SELECT 1 FROM unnest(proconfig) c WHERE c LIKE 'search_path=%')) = 8
  UNION ALL SELECT 4, 'no EXECUTE for PUBLIC', NOT EXISTS (SELECT 1 FROM pub)
  UNION ALL SELECT 5, 'dwh_app executes the 6 app functions only',
    (SELECT count(*) FROM f WHERE has_function_privilege('dwh_app', oid, 'EXECUTE')) = 6
    AND (SELECT count(*) FROM f WHERE nspname = 'app' AND has_function_privilege('dwh_app', oid, 'EXECUTE')) = 6
  UNION ALL SELECT 6, 'dwh_etl executes schedule_fire and advance only',
    (SELECT count(*) FROM f WHERE has_function_privilege('dwh_etl', oid, 'EXECUTE')) = 2
    AND (SELECT count(*) FROM f WHERE proname IN ('object_group_schedule_fire', 'object_group_advance')
          AND has_function_privilege('dwh_etl', oid, 'EXECUTE')) = 2
  UNION ALL SELECT 7, 'dwh_app and dwh_etl have no rights on the group tables',
    NOT EXISTS (SELECT 1 FROM t, unnest(ARRAY['dwh_app', 'dwh_etl']) r,
                       unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
                 WHERE has_table_privilege(r, t.oid, p))
)
SELECT check_name, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY n;
