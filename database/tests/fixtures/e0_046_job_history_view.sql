-- E0 ONLY (sandbox): etl.v_integration_job_history as read from dwh on 10.12.2026
-- (pg_get_viewdef, I08-08) and the OBJECT_LOAD filter of etl.v_integration_run_history added by 010.
-- Apply after e0_010_etl_journal_stub.sql. Never run against dwh or a copy.
CREATE VIEW etl.v_integration_job_history AS
 SELECT br.batch_run_id, br.source_batch_run_id, br.root_batch_run_id, br.attempt_no, br.run_mode,
    br.status AS batch_status, j.job_id, j.code AS job_code, j.execution_order, j.target_schema, j.target_object,
    jr.job_run_id, jr.status AS job_status, jr.reused_from_job_run_id, jr.skip_reason, jr.rows_read,
    jr.rows_inserted, jr.rows_updated, jr.rows_rejected, jr.error_count, jr.started_at, jr.finished_at, jr.message
   FROM etl.batch_run br
     JOIN etl.job_run jr ON jr.batch_run_id = br.batch_run_id
     JOIN etl.job j ON j.job_id = jr.job_id
  WHERE br.pipeline_code::text = 'ODS_TRANSFORM'::text;
GRANT SELECT ON etl.v_integration_job_history TO dwh_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON etl.v_integration_job_history TO dwh_etl;
DO $view$
DECLARE v_def text;
BEGIN
  SET LOCAL search_path = pg_catalog;
  v_def := pg_get_viewdef('etl.v_integration_run_history'::regclass, true);
  EXECUTE 'CREATE OR REPLACE VIEW etl.v_integration_run_history AS '
    || replace(v_def, '= ''ODS_TRANSFORM''::text', '= ANY (ARRAY[''ODS_TRANSFORM''::text, ''OBJECT_LOAD''::text])');
END
$view$;
