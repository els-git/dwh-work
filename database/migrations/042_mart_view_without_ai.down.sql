-- I22-01 rollback of 042: the functions of "Reporting" of package 022 again (whitelist meta.ai_report_object),
-- the marker removed. Log rows of 042 stay (they carry no whitelist numbers, so 022 does not continue them).
-- Grants of the functions are kept (CREATE OR REPLACE). Run as the owner (dwh_admin):
--   psql -v ON_ERROR_STOP=1 -f 042_mart_view_without_ai.down.sql
BEGIN;
DO $pre$
BEGIN
  IF to_regprocedure('meta.mart_view_from_dm_mart()') IS NULL THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED: 042 is not applied';
  END IF;
END
$pre$;

-- Text of package 022.
CREATE OR REPLACE FUNCTION app.mart_view_list(p_token_hash text)
RETURNS TABLE (object_id bigint, title text, description text, schema_name text, object_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, meta AS $fn$
DECLARE
  v_user bigint;
BEGIN
  v_user := app.mart_view_session_user(p_token_hash);
  RETURN QUERY
  SELECT o.object_id, o.title, o.description, o.schema_name, o.object_name FROM meta.ai_report_object o
   WHERE o.schema_name = 'dm' AND app.saved_report_objects_allowed(v_user, ARRAY[o.object_id])
   ORDER BY o.title, o.object_id;
END
$fn$;

CREATE OR REPLACE FUNCTION app.mart_view_begin(p_token_hash text, p_object_id bigint, p_detail jsonb)
RETURNS TABLE (request_id bigint, is_allowed boolean, schema_name text, object_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, meta AS $fn$
DECLARE
  v_user bigint;
  o meta.ai_report_object;
  v_ok boolean;
  v_id bigint;
BEGIN
  v_user := app.mart_view_session_user(p_token_hash);
  IF p_detail IS NULL OR jsonb_typeof(p_detail) <> 'object' OR coalesce(p_detail->>'action', '') NOT IN ('VIEW', 'EXPORT')
     OR octet_length(p_detail::text) > 8000 THEN
    RAISE EXCEPTION 'Invalid view detail';
  END IF;
  SELECT * INTO o FROM meta.ai_report_object x WHERE x.object_id = p_object_id;
  IF o.object_id IS NULL OR NOT o.is_active OR o.schema_name <> 'dm' THEN RAISE EXCEPTION 'Mart not found'; END IF;
  v_ok := app.saved_report_objects_allowed(v_user, ARRAY[o.object_id]);
  INSERT INTO app.ai_request_log (user_id, username, request_kind, question, view_detail, status, result_code,
                                  object_ids, row_count, message, finished_at)
  VALUES (v_user, coalesce(nullif(current_setting('dwh.actor_username', true), ''), 'user ' || v_user),
          'MART_VIEW', o.title, p_detail,
          CASE WHEN v_ok THEN 'RUNNING' ELSE 'DENIED' END,
          CASE WHEN v_ok THEN NULL ELSE 'AI_OBJECT_NOT_ALLOWED' END,
          ARRAY[o.object_id], CASE WHEN v_ok THEN NULL ELSE 0 END,
          CASE WHEN v_ok THEN NULL ELSE 'not available to the role' END,
          CASE WHEN v_ok THEN NULL ELSE clock_timestamp() END)
  RETURNING ai_request_log.request_id INTO v_id;
  RETURN QUERY SELECT v_id, v_ok, CASE WHEN v_ok THEN o.schema_name END, CASE WHEN v_ok THEN o.object_name END;
END
$fn$;

CREATE OR REPLACE FUNCTION app.mart_view_continue(p_token_hash text, p_request_id bigint)
RETURNS TABLE (is_allowed boolean, schema_name text, object_name text, view_detail jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, meta AS $fn$
DECLARE
  v_user bigint;
  q app.ai_request_log;
  o meta.ai_report_object;
  v_ok boolean;
BEGIN
  v_user := app.mart_view_session_user(p_token_hash);
  SELECT * INTO q FROM app.ai_request_log r WHERE r.request_id = p_request_id;
  IF q.request_id IS NULL OR q.user_id <> v_user OR q.request_kind <> 'MART_VIEW' OR q.status <> 'OK'
     OR q.view_detail->>'action' <> 'VIEW' OR q.started_at < clock_timestamp() - interval '12 hours' THEN
    RAISE EXCEPTION 'View not found or expired';
  END IF;
  SELECT * INTO o FROM meta.ai_report_object x WHERE x.object_id = q.object_ids[1];
  v_ok := o.object_id IS NOT NULL AND o.is_active AND o.schema_name = 'dm'
          AND app.saved_report_objects_allowed(v_user, ARRAY[o.object_id]);
  RETURN QUERY SELECT v_ok, CASE WHEN v_ok THEN o.schema_name END, CASE WHEN v_ok THEN o.object_name END,
                      CASE WHEN v_ok THEN q.view_detail END;
END
$fn$;

DROP FUNCTION meta.mart_view_from_dm_mart();

SELECT 'ROLLBACK_042_DONE' AS result;
COMMIT;
