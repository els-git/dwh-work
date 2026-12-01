-- I27-01 rollback of 043: remove app.report_chart and the report_chart_* functions. Refuses and changes nothing if
-- removal would destroy data: any saved chart settings. Run as the owner (dwh_admin):
--   psql -v ON_ERROR_STOP=1 -f 043_report_charts.down.sql
BEGIN;
LOCK TABLE app.report_chart IN ACCESS EXCLUSIVE MODE;
DO $do$
BEGIN
  IF EXISTS (SELECT 1 FROM app.report_chart) THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED: chart settings exist in app.report_chart';
  END IF;
END
$do$;
DROP FUNCTION app.report_chart_delete(text, bigint);
DROP FUNCTION app.report_chart_save(text, bigint, text, jsonb);
DROP FUNCTION app.report_chart_get(text, bigint);
DROP FUNCTION app.report_chart_access(bigint, bigint);
DROP TABLE app.report_chart;
DROP FUNCTION app.report_chart_problems(text, jsonb);
SELECT 'ROLLBACK_043_DONE' AS result;
COMMIT;
