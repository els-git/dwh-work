-- I15 step 2: what object groups can build on (read only; structure and counts, no business data).
-- Run on the server as postgres in a read-only transaction:
--   sudo runuser -u postgres -- psql -X -d dwh -v ON_ERROR_STOP=1 < /srv/dwh/incoming/i15_group_inventory.sql
SET default_transaction_read_only = on;
BEGIN;
SHOW transaction_read_only;

\echo '== 1. tables, views and functions whose name mentions group / chain / workflow (old mechanisms included)'
SELECT 'table' AS kind, n.nspname || '.' || c.relname AS name, c.relkind::text AS detail
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE c.relkind IN ('r', 'v', 'm', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
   AND c.relname ~* '(group|chain|workflow|pipeline|depend)'
UNION ALL
SELECT 'function', n.nspname || '.' || p.proname, pg_get_function_identity_arguments(p.oid)
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND p.proname ~* '(group|chain|workflow|depend)'
ORDER BY 1, 2;

\echo '== 2. columns and checks of the object run queue (etl.object_run_request)'
SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns WHERE table_schema = 'etl' AND table_name = 'object_run_request'
 ORDER BY ordinal_position;
SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint
 WHERE conrelid = 'etl.object_run_request'::regclass ORDER BY 1;
SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'etl' AND tablename = 'object_run_request' ORDER BY 1;

\echo '== 3. objects per source: type, active (counts only)'
SELECT s.code AS source, s.source_type, count(o.source_object_id) AS objects,
       count(o.source_object_id) FILTER (WHERE o.is_active) AS active
  FROM meta.source_system s LEFT JOIN meta.source_object o ON o.source_system_id = s.source_system_id
 GROUP BY 1, 2 ORDER BY 1;

\echo '== 4. object schedules (I09): by state, frequency and run kind'
SELECT is_enabled, frequency, run_kind, count(*) AS schedules FROM etl.object_schedule GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;

\echo '== 5. requests of the last 30 days by trigger and status (counts only)'
SELECT trigger_kind, status, count(*) AS requests
  FROM etl.object_run_request WHERE requested_at >= now() - interval '30 days' GROUP BY 1, 2 ORDER BY 1, 2;

\echo '== 6. duration of finished requests by source (minutes), last 30 days'
SELECT s.code AS source, count(*) AS finished,
       round(avg(extract(epoch FROM r.finished_at - r.started_at)) / 60, 1) AS avg_min,
       round(max(extract(epoch FROM r.finished_at - r.started_at)) / 60, 1) AS max_min
  FROM etl.object_run_request r
  JOIN meta.source_object o ON o.source_object_id = r.source_object_id
  JOIN meta.source_system s ON s.source_system_id = o.source_system_id
 WHERE r.started_at IS NOT NULL AND r.finished_at IS NOT NULL AND r.requested_at >= now() - interval '30 days'
 GROUP BY 1 ORDER BY 1;

\echo '== 7. queue and schedule functions and who may execute them'
SELECT n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS function,
       p.prosecdef AS security_definer,
       has_function_privilege('dwh_app', p.oid, 'EXECUTE') AS dwh_app,
       has_function_privilege('dwh_etl', p.oid, 'EXECUTE') AS dwh_etl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE (n.nspname = 'etl' AND p.proname ~ '^(object_run_request_|object_schedule_)')
    OR (n.nspname = 'app' AND p.proname ~ '^(integration_object_run_request_|object_schedule_)')
 ORDER BY 1;

\echo '== 8. default privileges in schemas meta, etl, app (new tables and functions of package 047)'
SELECT pg_get_userbyid(d.defaclrole) AS owner, n.nspname AS schema, d.defaclobjtype AS objtype,
       a.grantee::regrole AS grantee, a.privilege_type
  FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
  CROSS JOIN LATERAL aclexplode(d.defaclacl) a
 WHERE n.nspname IN ('meta', 'etl', 'app') OR d.defaclnamespace = 0
 ORDER BY 1, 2, 3, 4, 5;

ROLLBACK;
\echo '== I15_INVENTORY_DONE'
