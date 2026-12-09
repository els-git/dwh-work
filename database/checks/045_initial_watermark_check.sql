-- I29 check of 045: read-only catalog verification of the start value of the first incremental read.
-- SELECT only; pg_catalog only. Runs as dwh_app (dwh_sql_package.py, run_readonly_sql.ps1) or as the owner.
-- Expected: 6 results, every one PASS. The 011 check stays valid (8/8).
SELECT current_setting('transaction_read_only') AS transaction_read_only,
       current_database() AS database_name, current_user AS role_name,
       current_setting('server_version') AS server_version;

WITH fn AS (SELECT p.oid, p.proname, p.prosrc
              FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE (n.nspname = 'app' AND p.proname IN ('integration_object_config_save_draft', 'integration_object_config_publish'))
                OR (n.nspname = 'meta' AND p.proname IN ('object_config_definition', 'initial_watermark_valid'))),
checks AS (
  SELECT 1 AS n, 'version: initial_watermark text' AS check_name,
    EXISTS (SELECT 1 FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace s ON s.oid = c.relnamespace
             WHERE s.nspname = 'meta' AND c.relname = 'object_config_version' AND a.attname = 'initial_watermark'
               AND NOT a.attisdropped AND a.atttypid = 'text'::regtype) AS ok
  UNION ALL SELECT 2, 'initial_watermark limited to 100 characters',
    EXISTS (SELECT 1 FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace s ON s.oid = c.relnamespace
             WHERE s.nspname = 'meta' AND c.relname = 'object_config_version' AND k.contype = 'c'
               AND pg_get_constraintdef(k.oid) LIKE '%initial_watermark%100%')
  UNION ALL SELECT 3, 'definition and draft carry the start value',
    (SELECT prosrc LIKE '%initial_watermark%' FROM fn WHERE proname = 'object_config_definition')
    AND (SELECT prosrc LIKE '%initial_watermark%' FROM fn WHERE proname = 'integration_object_config_save_draft')
  UNION ALL SELECT 4, 'publish checks the strategy and the type of the start value',
    (SELECT prosrc LIKE '%Initial value requires the incremental strategy%' AND prosrc LIKE '%initial_watermark_valid%'
       FROM fn WHERE proname = 'integration_object_config_publish')
    AND EXISTS (SELECT 1 FROM fn WHERE proname = 'initial_watermark_valid')
  UNION ALL SELECT 5, 'replaced functions keep their grants (dwh_app draft/publish)',
    (SELECT has_function_privilege('dwh_app', oid, 'EXECUTE') FROM fn WHERE proname = 'integration_object_config_save_draft')
    AND (SELECT has_function_privilege('dwh_app', oid, 'EXECUTE') FROM fn WHERE proname = 'integration_object_config_publish')
  UNION ALL SELECT 6, 'initial_watermark_valid: no EXECUTE for PUBLIC',
    NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace,
                       aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                 WHERE n.nspname = 'meta' AND p.proname = 'initial_watermark_valid' AND x.grantee = 0)
)
SELECT check_name, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY n;
