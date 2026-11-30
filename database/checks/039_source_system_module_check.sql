-- I13-16 check of 039: read-only catalog verification. SELECT only; pg_catalog. Runs as dwh_app or the owner.
-- Expected: 6 results, every one PASS.
SELECT current_setting('transaction_read_only') AS transaction_read_only,
       current_database() AS database_name, current_user AS role_name,
       current_setting('server_version') AS server_version;

WITH fn AS (
  SELECT p.oid, p.oid::regprocedure::text AS name, p.prosecdef, p.proconfig, p.proacl, p.proowner, p.prosrc
    FROM pg_proc p
   WHERE p.oid IN (to_regprocedure('app.integration_source_system_set_module(text, bigint, text)'),
                   to_regprocedure('app.integration_source_system_modules(text)'),
                   to_regprocedure('app.integration_module_options(text)'),
                   to_regprocedure('meta.source_system_module_check()'),
                   to_regprocedure('app.resource_module_in_use_guard()'))),
api AS (SELECT * FROM fn WHERE name LIKE 'app.integration%'),
trg AS (SELECT * FROM fn WHERE name NOT LIKE 'app.integration%'),
col AS (
  SELECT a.attnotnull, format_type(a.atttypid, a.atttypmod) AS typ,
         EXISTS (SELECT 1 FROM pg_attrdef d WHERE d.adrelid = a.attrelid AND d.adnum = a.attnum) AS has_default
    FROM pg_attribute a
   WHERE a.attrelid = 'meta.source_system'::regclass AND a.attname = 'module_resource_id' AND NOT a.attisdropped),
checks AS (
  SELECT 1 AS n, 'meta.source_system.module_resource_id: bigint NOT NULL with a default (CDP)' AS check_name,
    EXISTS (SELECT 1 FROM col WHERE attnotnull AND typ = 'bigint' AND has_default) AS ok
  UNION ALL SELECT 2, 'foreign key of module_resource_id to app.resource',
    EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = 'meta.source_system'::regclass AND c.contype = 'f'
             AND c.confrelid = 'app.resource'::regclass AND c.conname = 'source_system_module_fk')
  UNION ALL SELECT 3, 'triggers: module of a source is an active module; a used module cannot be disabled',
    EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'meta.source_system'::regclass
             AND t.tgname = 'trg_source_system_module_check' AND t.tgenabled <> 'D')
    AND EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'app.resource'::regclass
             AND t.tgname = 'trg_resource_module_in_use' AND t.tgenabled <> 'D')
  UNION ALL SELECT 4, 'five functions SECURITY DEFINER with a fixed search_path',
    (SELECT count(*) FROM fn WHERE prosecdef AND EXISTS (SELECT 1 FROM unnest(proconfig) c WHERE c LIKE 'search_path=%')) = 5
  UNION ALL SELECT 5, 'EXECUTE of the three app functions: dwh_app only (besides the owner); trigger functions: nobody',
    (SELECT count(*) FROM api WHERE has_function_privilege('dwh_app', oid, 'EXECUTE')) = 3
    AND NOT EXISTS (SELECT 1 FROM api, aclexplode(coalesce(api.proacl, acldefault('f', api.proowner))) x
                     WHERE x.grantee <> api.proowner AND x.grantee <> (SELECT oid FROM pg_roles WHERE rolname = 'dwh_app'))
    AND NOT EXISTS (SELECT 1 FROM trg, aclexplode(coalesce(trg.proacl, acldefault('f', trg.proowner))) x
                     WHERE x.grantee <> trg.proowner)
  UNION ALL SELECT 6, 'set_module checks the session, locks the source and writes audit',
    EXISTS (SELECT 1 FROM api WHERE name LIKE '%set_module%' AND prosrc LIKE '%integration_admin_session_user%'
             AND prosrc LIKE '%FOR UPDATE%' AND prosrc LIKE '%log_security_event%')
)
SELECT check_name, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY n;
