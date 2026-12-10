-- I08-08 test of 046: job history shows object loads (OBJECT_LOAD) next to ODS_TRANSFORM, nothing else.
-- One transaction, ROLLED BACK. For E0 (sandbox with fixtures) and E1 (restored copy), never the working dwh.
-- Test rows are built from the mandatory columns of the catalog (dwh has more columns than the E0 fixture).
-- Run as the schema owner: psql -v ON_ERROR_STOP=1 -f 046_object_job_history_test.sql
-- Expected last line: ALL_TESTS_PASS (labels H01-H06: 6 checks).
BEGIN;

CREATE FUNCTION pg_temp.ok(label text, cond boolean) RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
  IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF;
  RAISE NOTICE 'PASS %', label;
END
$fn$;

-- INSERT of the given columns plus every other NOT NULL column without a default; returns the identity.
CREATE FUNCTION pg_temp.add(p_table regclass, p_id text, p_values jsonb) RETURNS bigint
LANGUAGE plpgsql AS $fn$
DECLARE
  cols text := '';
  vals text := '';
  k text;
  a record;
  v bigint;
BEGIN
  FOR k IN SELECT jsonb_object_keys(p_values) LOOP
    cols := cols || CASE WHEN cols = '' THEN '' ELSE ', ' END || quote_ident(k);
    vals := vals || CASE WHEN vals = '' THEN '' ELSE ', ' END || quote_nullable(p_values ->> k);
  END LOOP;
  FOR a IN SELECT att.attname, format_type(att.atttypid, att.atttypmod) AS typ
             FROM pg_attribute att
            WHERE att.attrelid = p_table AND att.attnum > 0 AND NOT att.attisdropped
              AND att.attnotnull AND att.attidentity = '' AND att.attgenerated = ''
              AND NOT EXISTS (SELECT 1 FROM pg_attrdef d WHERE d.adrelid = att.attrelid AND d.adnum = att.attnum)
              AND NOT p_values ? att.attname LOOP
    cols := cols || ', ' || quote_ident(a.attname);
    vals := vals || ', ' || CASE
      WHEN a.typ IN ('integer', 'bigint', 'smallint', 'numeric') THEN '1'
      WHEN a.typ = 'boolean' THEN 'false'
      WHEN a.typ LIKE 'timestamp%' OR a.typ = 'date' THEN 'now()'
      WHEN a.typ IN ('jsonb', 'json') THEN quote_literal('{}')
      ELSE quote_literal('t046') END;
  END LOOP;
  EXECUTE format('INSERT INTO %s (%s) VALUES (%s) RETURNING %I', p_table, cols, vals, p_id) INTO v;
  RETURN v;
END
$fn$;

DO $t$
DECLARE
  j bigint;
  b_obj bigint;
  b_ods bigint;
  b_other bigint;
  jr bigint;
BEGIN
  j := pg_temp.add('etl.job', 'job_id', jsonb_build_object('code', 'T046_OBJECT_LOAD_1', 'name', 't046',
         'job_type', 'EXTRACT', 'target_schema', 'stg', 'target_object', 't046_table'));
  b_obj := pg_temp.add('etl.batch_run', 'batch_run_id', jsonb_build_object('batch_code', 'T046_OBJ',
         'pipeline_code', 'OBJECT_LOAD', 'trigger_type', 'MANUAL', 'status', 'SUCCESS', 'run_mode', 'FULL'));
  b_ods := pg_temp.add('etl.batch_run', 'batch_run_id', jsonb_build_object('batch_code', 'T046_ODS',
         'pipeline_code', 'ODS_TRANSFORM', 'trigger_type', 'MANUAL', 'status', 'SUCCESS', 'run_mode', 'FULL'));
  b_other := pg_temp.add('etl.batch_run', 'batch_run_id', jsonb_build_object('batch_code', 'T046_OTHER',
         'pipeline_code', 'T046_OTHER', 'trigger_type', 'MANUAL', 'status', 'SUCCESS'));
  jr := pg_temp.add('etl.job_run', 'job_run_id', jsonb_build_object('batch_run_id', b_obj, 'job_id', j,
         'status', 'SUCCESS', 'rows_read', 65, 'rows_inserted', 3, 'rows_updated', 2));
  PERFORM pg_temp.add('etl.job_run', 'job_run_id', jsonb_build_object('batch_run_id', b_ods, 'job_id', j, 'status', 'SUCCESS'));
  PERFORM pg_temp.add('etl.job_run', 'job_run_id', jsonb_build_object('batch_run_id', b_other, 'job_id', j, 'status', 'SUCCESS'));

  PERFORM pg_temp.ok('H01 object load job is shown',
    (SELECT count(*) FROM etl.v_integration_job_history WHERE batch_run_id = b_obj) = 1);
  PERFORM pg_temp.ok('H02 row counts and job of the object load',
    EXISTS (SELECT 1 FROM etl.v_integration_job_history WHERE batch_run_id = b_obj AND job_run_id = jr
              AND job_code = 'T046_OBJECT_LOAD_1' AND target_object = 't046_table' AND job_status = 'SUCCESS'
              AND rows_read = 65 AND rows_inserted = 3 AND rows_updated = 2));
  PERFORM pg_temp.ok('H03 ODS_TRANSFORM job is still shown',
    (SELECT count(*) FROM etl.v_integration_job_history WHERE batch_run_id = b_ods) = 1);
  PERFORM pg_temp.ok('H04 other pipelines are not shown',
    NOT EXISTS (SELECT 1 FROM etl.v_integration_job_history WHERE batch_run_id = b_other));
  PERFORM pg_temp.ok('H05 run history counts the same object job',
    (SELECT jobs_success FROM etl.v_integration_run_history WHERE batch_run_id = b_obj) = 1);
  PERFORM pg_temp.ok('H06 marker lists the two pipelines',
    etl.job_history_pipelines() = ARRAY['ODS_TRANSFORM', 'OBJECT_LOAD']::text[]);
END
$t$;

SELECT 'ALL_TESTS_PASS' AS result;
ROLLBACK;
