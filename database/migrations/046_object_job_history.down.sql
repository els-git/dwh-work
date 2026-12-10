-- Rollback of 046: etl.v_integration_job_history shows ODS_TRANSFORM only again; drops the marker.
-- Refuses when the view is not the 046 definition. No data changes.
-- Run as the owner of schema etl: psql -1 -v ON_ERROR_STOP=1 -f 046_object_job_history.down.sql

DO $view$
DECLARE
  v_def text;
  v_old text := '= ANY (ARRAY[''ODS_TRANSFORM''::text, ''OBJECT_LOAD''::text])';
  v_new text := '= ''ODS_TRANSFORM''::text';
BEGIN
  SET LOCAL search_path = pg_catalog;
  v_def := pg_get_viewdef('etl.v_integration_job_history'::regclass, true);
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'STOP: etl.v_integration_job_history is not the 046 definition';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW etl.v_integration_job_history AS ' || replace(v_def, v_old, v_new);
END
$view$;

DROP FUNCTION etl.job_history_pipelines();

SELECT 'ROLLBACK_046_DONE' AS result;
