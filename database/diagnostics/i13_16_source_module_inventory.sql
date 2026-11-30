-- I13-16 step 2: read-only inventory for "module of a source" (plan docs/DWH_I13_16_SOURCE_MODULE_PLAN_APPROVED_20261130.md).
-- Run on the server as postgres in a read-only transaction (the source functions are not in git; dwh_app cannot
-- read app.resource):
--   sudo runuser -u postgres -- psql -X -d dwh -v ON_ERROR_STOP=1 -f /opt/dwh/current/src/database/diagnostics/i13_16_source_module_inventory.sql
-- Output: structure and counts only; no credentials (meta.source_system holds none, connection settings are not read).
SET default_transaction_read_only = on;
BEGIN;
SHOW transaction_read_only;

\echo '== 1. columns of meta.source_system'
SELECT a.attnum, a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null,
       pg_get_expr(d.adbin, d.adrelid) AS default_value, a.attidentity AS identity
  FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
 WHERE a.attrelid = 'meta.source_system'::regclass AND a.attnum > 0 AND NOT a.attisdropped
 ORDER BY a.attnum;

\echo '== 2. constraints and triggers of meta.source_system'
SELECT conname, contype, pg_get_constraintdef(oid) AS definition
  FROM pg_constraint WHERE conrelid = 'meta.source_system'::regclass ORDER BY conname;
SELECT tgname, pg_get_triggerdef(oid) AS definition
  FROM pg_trigger WHERE tgrelid = 'meta.source_system'::regclass AND NOT tgisinternal ORDER BY tgname;

\echo '== 3. grants on meta.source_system'
SELECT pg_get_userbyid(x.grantee) AS grantee, x.privilege_type
  FROM pg_class c, aclexplode(c.relacl) x
 WHERE c.oid = 'meta.source_system'::regclass ORDER BY 1, 2;

\echo '== 4. sources: counts by type and activity'
SELECT source_type, is_active, count(*) AS sources FROM meta.source_system GROUP BY 1, 2 ORDER BY 1, 2;

\echo '== 5. module resources'
SELECT a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null
  FROM pg_attribute a WHERE a.attrelid = 'app.resource'::regclass AND a.attnum > 0 AND NOT a.attisdropped
 ORDER BY a.attnum;
SELECT resource_id, resource_code, is_active FROM app.resource WHERE resource_type = 'MODULE' ORDER BY resource_id;

\echo '== 6. functions that read or write meta.source_system (signature, owner, security definer)'
SELECT p.oid::regprocedure AS function, pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS security_definer,
       pg_get_function_result(p.oid) AS returns
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname IN ('app', 'meta', 'etl') AND p.prosrc ~ 'source_system\M'
   AND p.prosrc ~* '(insert\s+into|update|from|join)\s+meta\.source_system\M'
 ORDER BY 1::text;

\echo '== 7. full text of the source functions of the "Integrations" screen'
SELECT pg_get_functiondef(p.oid)
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'app' AND p.proname IN ('integration_source_system_create', 'integration_source_system_update',
                                           'integration_source_system_list', 'integration_source_system_set_active')
 ORDER BY p.proname;

\echo '== 8. functions that disable a module (to forbid disabling a module that still has sources)'
SELECT p.oid::regprocedure AS function FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'app' AND p.proname LIKE 'module_catalog\_%' ORDER BY 1::text;

ROLLBACK;
