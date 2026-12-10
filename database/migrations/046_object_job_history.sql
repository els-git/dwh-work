-- I08-08: job details of object loads in "Errors and history" -> "ETL runs".
--
-- etl.v_integration_job_history  also shows pipeline OBJECT_LOAD (STG and ODS runs of objects, packages
--                                010 and 012), as etl.v_integration_run_history does since 010. The view
--                                is rebuilt from its current definition (pg_get_viewdef) with one change
--                                of the filter; every other part stays as it is. CREATE OR REPLACE VIEW
--                                keeps the owner and the grants (dwh_app reads it for /api/etl/runs/{id}/jobs).
-- etl.job_history_pipelines()    pipelines shown by the view; the marker of the package. No EXECUTE for
--                                anyone but the owner.
-- No table, row or other function changes. The rollback restores the ODS_TRANSFORM filter.
-- Requires 010. Run as the owner of schema etl:
--   psql -1 -v ON_ERROR_STOP=1 -f 046_object_job_history.sql

DO $do$
BEGIN
  IF to_regprocedure('etl.job_history_pipelines()') IS NOT NULL THEN
    RAISE EXCEPTION 'STOP: package 046 is already applied';
  END IF;
END
$do$;

DO $view$
DECLARE
  v_def text;
  v_old text := '= ''ODS_TRANSFORM''::text';
  v_new text := '= ANY (ARRAY[''ODS_TRANSFORM''::text, ''OBJECT_LOAD''::text])';
BEGIN
  SET LOCAL search_path = pg_catalog;
  v_def := pg_get_viewdef('etl.v_integration_job_history'::regclass, true);
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1
     OR position('OBJECT_LOAD' IN v_def) > 0 THEN
    RAISE EXCEPTION 'STOP: etl.v_integration_job_history differs from the definition read on 10.12.2026';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW etl.v_integration_job_history AS ' || replace(v_def, v_old, v_new);
END
$view$;

CREATE FUNCTION etl.job_history_pipelines() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $fn$
  SELECT ARRAY['ODS_TRANSFORM', 'OBJECT_LOAD']::text[];
$fn$;
REVOKE ALL ON FUNCTION etl.job_history_pipelines() FROM PUBLIC;
DO $rev$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT x.grantee::regrole::text AS grantee
             FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
            WHERE p.oid = 'etl.job_history_pipelines()'::regprocedure AND x.grantee <> 0 AND x.grantee <> p.proowner LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION etl.job_history_pipelines() FROM %s', r.grantee);
  END LOOP;
END
$rev$;

SELECT 'MIGRATION_046_DONE' AS result;
