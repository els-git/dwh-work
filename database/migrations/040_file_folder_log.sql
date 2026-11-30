-- I12-08: audit of the button "Create folder" of a file source -- package 040
-- (plan docs/DWH_I12_08_CREATE_FOLDER_PLAN_APPROVED_20261130.md, decisions F1-F4 = A).
--
-- The folder itself is created by the root service dwh-folders (F1 = A); the API writes the events:
--   app.integration_file_folder_log(token, source object, stage, message)
--     stage REQUESTED -> FILE_FOLDER_CREATE_REQUESTED, outcome SUCCESS (written BEFORE the request, so without this
--                        package no folder is ever requested)
--     stage CREATED   -> FILE_FOLDER_CREATED, outcome SUCCESS
--     stage FAILED    -> FILE_FOLDER_CREATED, outcome FAILURE, with the message (no file contents)
--   The folder in the event is built from the code of the source system (F2 = A), never taken from the client.
--   Entity SOURCE_SYSTEM (names are shown by app.audit_entity_name of 031).
-- Only administrators of integrations (app.integration_admin_session_user), only objects of type FILE.
-- Nothing of 001-039 changes. Run as the owner (dwh_admin): psql -1 -v ON_ERROR_STOP=1 -f 040_file_folder_log.sql
DO $pre$
BEGIN
  SET LOCAL search_path = pg_catalog;
  IF to_regprocedure('app.integration_file_folder_log(text, bigint, text, text)') IS NOT NULL THEN
    RAISE EXCEPTION 'STOP: 040 is already applied';
  END IF;
  IF to_regprocedure('app.integration_admin_session_user(text)') IS NULL
     OR to_regprocedure('audit.log_security_event(text, text, text, text, text, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'STOP: app.integration_admin_session_user or audit.log_security_event is missing';
  END IF;
  IF to_regclass('meta.source_object') IS NULL OR to_regclass('meta.source_system') IS NULL THEN
    RAISE EXCEPTION 'STOP: meta.source_object or meta.source_system is missing';
  END IF;
END
$pre$;

CREATE FUNCTION app.integration_file_folder_log(p_token_hash text, p_source_object_id bigint, p_stage text,
                                                p_message text DEFAULT NULL)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, meta, audit AS $fn$
DECLARE
  v_actor bigint := app.integration_admin_session_user(p_token_hash);
  v_stage text := upper(btrim(coalesce(p_stage, '')));
  v_system bigint;
  v_code text;
  v_type text;
BEGIN
  IF v_stage NOT IN ('REQUESTED', 'CREATED', 'FAILED') THEN
    RAISE EXCEPTION 'Invalid folder stage: %', v_stage;
  END IF;
  SELECT o.source_system_id, s.code::text, o.object_type INTO v_system, v_code, v_type
    FROM meta.source_object o JOIN meta.source_system s ON s.source_system_id = o.source_system_id
   WHERE o.source_object_id = p_source_object_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source object not found'; END IF;
  IF v_type <> 'FILE' THEN RAISE EXCEPTION 'Object is not a file object'; END IF;
  RETURN audit.log_security_event(
    CASE v_stage WHEN 'REQUESTED' THEN 'FILE_FOLDER_CREATE_REQUESTED' ELSE 'FILE_FOLDER_CREATED' END,
    'SOURCE_SYSTEM', v_system::text, 'CREATE',
    CASE v_stage WHEN 'FAILED' THEN 'FAILURE' ELSE 'SUCCESS' END,
    jsonb_strip_nulls(jsonb_build_object(
      'source_code', v_code, 'folder', '/srv/dwh/files/' || v_code, 'source_object_id', p_source_object_id,
      'message', left(nullif(btrim(coalesce(p_message, '')), ''), 500), 'actor_user_id', v_actor)));
END;
$fn$;

REVOKE ALL ON FUNCTION app.integration_file_folder_log(text, bigint, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.integration_file_folder_log(text, bigint, text, text) TO dwh_app;

SELECT 'MIGRATION_040_DONE' AS result;
