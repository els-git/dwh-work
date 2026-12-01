-- I22-01: marts in "Reporting" without the AI flag -- package 042
-- (plan docs/DWH_I22_01_MART_VIEW_WITHOUT_AI_PLAN_APPROVED_20261201.md, decisions R1-R3 = A of 01.12.2026).
--
-- R1  The functions of "Reporting" of package 022 (app.mart_view_list / _begin / _continue) took marts from the
--     whitelist of the AI assistant meta.ai_report_object, whose row is active only while the mart is open to the
--     assistant (meta.dm_mart_sync_ai, 018). They now read the marts of the builder, meta.dm_mart: active, not
--     deleted, with a published version, table dm.<code> existing, the permission of the mart held by the user
--     (rule of 017: REPORT_VIEW of the session + required_permission_code). The AI flag affects the assistant only.
--     Same names, parameters, results, SECURITY DEFINER, search_path and EXECUTE (dwh_app) as in 022.
-- R2  Only marts of the builder and SQL marts (meta.dm_mart); manual rows of the whitelist are not listed.
-- R3  A further page of an opened view checks the mart again (inactive, deleted, permission gone -> not allowed).
-- The number of a mart in the answers is mart_id. A log row MART_VIEW keeps the mart in view_detail
-- (mart_id, mart_code, written by the database) and object_ids stays empty: object_ids are numbers of the
-- whitelist; views opened before 042 (whitelist numbers, no mart_id) are not continued -- the user opens the mart
-- again. After the rollback the functions of 022 do not continue views of 042 (empty object_ids).
-- Nothing else changes: the whitelist, the assistant, saved reports, app.mart_view_session_user / _finish.
-- Marker of the package: meta.mart_view_from_dm_mart() (not mart_view_*: check 022 counts app.mart_view_*).
-- Requires packages 019 and 022. Run as the owner of schemas app, meta (dwh_admin):
--   psql -1 -v ON_ERROR_STOP=1 -f 042_mart_view_without_ai.sql
DO $pre$
BEGIN
  SET LOCAL search_path = pg_catalog;
  IF to_regprocedure('app.mart_view_begin(text, bigint, jsonb)') IS NULL
     OR to_regprocedure('app.mart_view_continue(text, bigint)') IS NULL
     OR to_regprocedure('app.mart_view_list(text)') IS NULL THEN
    RAISE EXCEPTION 'STOP: package 022 is not applied';
  END IF;
  IF to_regclass('meta.dm_mart') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('meta.dm_mart') AND attname = 'deleted_at'
                     AND NOT attisdropped) THEN
    RAISE EXCEPTION 'STOP: package 019 is not applied';
  END IF;
  IF to_regprocedure('meta.mart_view_from_dm_mart()') IS NOT NULL THEN
    RAISE EXCEPTION 'STOP: 042 is already applied';
  END IF;
END
$pre$;

-- Marker: the functions of "Reporting" read meta.dm_mart.
CREATE FUNCTION meta.mart_view_from_dm_mart()
RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $fn$ SELECT true $fn$;

-- Marts of the builder the session user may open.
CREATE OR REPLACE FUNCTION app.mart_view_list(p_token_hash text)
RETURNS TABLE (object_id bigint, title text, description text, schema_name text, object_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, meta AS $fn$
DECLARE
  v_user bigint;
BEGIN
  v_user := app.mart_view_session_user(p_token_hash);
  RETURN QUERY
  SELECT m.mart_id, m.title, m.description, 'dm'::text, m.mart_code FROM meta.dm_mart m
   WHERE m.is_active AND m.deleted_at IS NULL
     AND EXISTS (SELECT 1 FROM meta.dm_mart_version v WHERE v.mart_id = m.mart_id AND v.status = 'PUBLISHED')
     AND to_regclass(format('dm.%I', m.mart_code)) IS NOT NULL
     AND EXISTS (SELECT 1 FROM app.ai_user_permissions(v_user) c WHERE c = m.required_permission_code)
   ORDER BY m.title, m.mart_id;
END
$fn$;

-- Start of a view or an export: a log row MART_VIEW (view_detail + mart_id, mart_code). Allowed: RUNNING row and
-- the table. Not allowed (permission of the mart not held): the row is finished DENIED at once, no table.
-- Unknown, inactive, deleted, unpublished mart or no table: 'Mart not found', nothing logged (as 022).
CREATE OR REPLACE FUNCTION app.mart_view_begin(p_token_hash text, p_object_id bigint, p_detail jsonb)
RETURNS TABLE (request_id bigint, is_allowed boolean, schema_name text, object_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, meta AS $fn$
DECLARE
  v_user bigint;
  m meta.dm_mart;
  v_detail jsonb;
  v_ok boolean;
  v_id bigint;
BEGIN
  v_user := app.mart_view_session_user(p_token_hash);
  IF p_detail IS NULL OR jsonb_typeof(p_detail) <> 'object' OR coalesce(p_detail->>'action', '') NOT IN ('VIEW', 'EXPORT')
     OR octet_length(p_detail::text) > 8000 THEN
    RAISE EXCEPTION 'Invalid view detail';
  END IF;
  SELECT * INTO m FROM meta.dm_mart x WHERE x.mart_id = p_object_id;
  IF m.mart_id IS NULL OR NOT m.is_active OR m.deleted_at IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM meta.dm_mart_version v WHERE v.mart_id = m.mart_id AND v.status = 'PUBLISHED')
     OR to_regclass(format('dm.%I', m.mart_code)) IS NULL THEN
    RAISE EXCEPTION 'Mart not found';
  END IF;
  v_detail := p_detail || jsonb_build_object('mart_id', m.mart_id, 'mart_code', m.mart_code);
  IF octet_length(v_detail::text) > 8000 THEN RAISE EXCEPTION 'Invalid view detail'; END IF;
  v_ok := EXISTS (SELECT 1 FROM app.ai_user_permissions(v_user) c WHERE c = m.required_permission_code);
  INSERT INTO app.ai_request_log (user_id, username, request_kind, question, view_detail, status, result_code,
                                  object_ids, row_count, message, finished_at)
  VALUES (v_user, coalesce(nullif(current_setting('dwh.actor_username', true), ''), 'user ' || v_user),
          'MART_VIEW', m.title, v_detail,
          CASE WHEN v_ok THEN 'RUNNING' ELSE 'DENIED' END,
          CASE WHEN v_ok THEN NULL ELSE 'AI_OBJECT_NOT_ALLOWED' END,
          NULL, CASE WHEN v_ok THEN NULL ELSE 0 END,
          CASE WHEN v_ok THEN NULL ELSE 'not available to the role' END,
          CASE WHEN v_ok THEN NULL ELSE clock_timestamp() END)
  RETURNING ai_request_log.request_id INTO v_id;
  RETURN QUERY SELECT v_id, v_ok, CASE WHEN v_ok THEN 'dm'::text END, CASE WHEN v_ok THEN m.mart_code END;
END
$fn$;

-- Further page of an opened view: the user's own finished OK row of action VIEW of 042 (mart_id in view_detail),
-- started at most 12 hours ago, and the mart still open to the user (R3). Not logged again.
CREATE OR REPLACE FUNCTION app.mart_view_continue(p_token_hash text, p_request_id bigint)
RETURNS TABLE (is_allowed boolean, schema_name text, object_name text, view_detail jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, meta AS $fn$
DECLARE
  v_user bigint;
  q app.ai_request_log;
  m meta.dm_mart;
  v_ok boolean;
BEGIN
  v_user := app.mart_view_session_user(p_token_hash);
  SELECT * INTO q FROM app.ai_request_log r WHERE r.request_id = p_request_id;
  IF q.request_id IS NULL OR q.user_id <> v_user OR q.request_kind <> 'MART_VIEW' OR q.status <> 'OK'
     OR q.view_detail->>'action' <> 'VIEW' OR q.started_at < clock_timestamp() - interval '12 hours'
     OR jsonb_typeof(q.view_detail->'mart_id') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'View not found or expired';
  END IF;
  SELECT * INTO m FROM meta.dm_mart x WHERE x.mart_id = (q.view_detail->>'mart_id')::bigint;
  v_ok := m.mart_id IS NOT NULL AND m.mart_code = q.view_detail->>'mart_code'
          AND m.is_active AND m.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM meta.dm_mart_version v WHERE v.mart_id = m.mart_id AND v.status = 'PUBLISHED')
          AND to_regclass(format('dm.%I', m.mart_code)) IS NOT NULL
          AND EXISTS (SELECT 1 FROM app.ai_user_permissions(v_user) c WHERE c = m.required_permission_code);
  RETURN QUERY SELECT v_ok, CASE WHEN v_ok THEN 'dm'::text END, CASE WHEN v_ok THEN m.mart_code END,
                      CASE WHEN v_ok THEN q.view_detail END;
END
$fn$;

-- ------------------------------------------------------------------ privileges
-- CREATE OR REPLACE keeps the grants of 022 (EXECUTE for dwh_app). The marker is the owner's only.
REVOKE ALL ON FUNCTION meta.mart_view_from_dm_mart() FROM PUBLIC;
DO $acl$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT x.grantee FROM pg_proc p, aclexplode(p.proacl) x
     WHERE p.oid = 'meta.mart_view_from_dm_mart()'::regprocedure AND x.grantee <> p.proowner
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION meta.mart_view_from_dm_mart() FROM %s',
                   CASE WHEN r.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(r.grantee)) END);
    RAISE NOTICE 'DEFAULT_GRANT_REVOKED meta.mart_view_from_dm_mart() FROM %',
                 CASE WHEN r.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(r.grantee) END;
  END LOOP;
END
$acl$;

SELECT 'MIGRATION_042_DONE' AS result;
