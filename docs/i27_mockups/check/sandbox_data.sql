-- I27 sandbox check data (E0 database e0043 only, never dwh): test session, a mart and a saved report.
DELETE FROM app.report_chart; 
CREATE OR REPLACE FUNCTION app.ai_user_permissions(p_user_id bigint)
RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, app AS $fn$
  SELECT x FROM unnest(ARRAY['REPORT_VIEW','AI_REPORT_RUN','AI_ASSISTANT_USE']) x $fn$;
CREATE OR REPLACE FUNCTION app.saved_report_session_user(p_token_hash text, p_permission_code text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app AS $b$
BEGIN
  IF p_token_hash <> encode(sha256(convert_to('sandbox-token-043', 'UTF8')), 'hex') THEN RAISE EXCEPTION 'Authentication required'; END IF;
  PERFORM set_config('dwh.actor_username', 'admin', true);
  RETURN (SELECT user_id FROM app.user_account WHERE username = 'admin');
END; $b$;
SET ROLE dwh_admin;
DROP TABLE IF EXISTS dm.credit_issue; CREATE TABLE dm.credit_issue (id bigint, month date, channel text, branch text, credit_amount numeric(12,2));
INSERT INTO dm.credit_issue
SELECT g, (date '2026-01-01' + (g % 12) * interval '1 month')::date + (g % 25),
       (ARRAY['Онлайн','Отделение','Партнёр'])[1 + g % 3], 'Филиал ' || (g % 26), 1000 + (g * 37) % 5000
  FROM generate_series(1, 3000) g;
RESET ROLE;
GRANT SELECT ON dm.credit_issue TO dwh_ai_ro;
INSERT INTO meta.ai_report_object (schema_name, object_name, title, description, required_permission_code)
VALUES ('dm', 'credit_issue', 'Выдачи', 't', 'REPORT_VIEW');
INSERT INTO app.ai_request_log (user_id, username, request_kind, question, status, sql_text, object_ids, row_count, finished_at)
SELECT (SELECT user_id FROM app.user_account WHERE username='admin'), 'admin', 'REPORT', 'Выдачи за год', 'OK',
       'SELECT month, channel, branch, credit_amount FROM dm.credit_issue',
       ARRAY[(SELECT object_id FROM meta.ai_report_object WHERE object_name='credit_issue')], 3000, now();
INSERT INTO app.report_folder (folder_name, visibility, owner_user_id, owner_username, updated_by_user_id)
SELECT 'Кредиты', 'SHARED', user_id, 'admin', user_id FROM app.user_account WHERE username='admin';
INSERT INTO app.saved_report (folder_id, title, question, sql_text, object_ids, source_request_id, owner_user_id, owner_username, updated_by_user_id)
SELECT (SELECT max(folder_id) FROM app.report_folder), 'Сумма выданных кредитов за 2026 год', 'Выдачи за год',
       l.sql_text, l.object_ids, l.request_id, l.user_id, 'admin', l.user_id FROM app.ai_request_log l ORDER BY request_id DESC LIMIT 1;
-- sandbox only: set a password of dwh_ai_ro for the local check (ALTER ROLE dwh_ai_ro PASSWORD '...'), never on a server
GRANT CONNECT ON DATABASE dwh TO dwh_ai_ro;
SELECT report_id FROM app.saved_report ORDER BY 1 DESC LIMIT 1;
