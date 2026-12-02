-- I28: charts of marts in "Reporting" -- package 044
-- (plan docs/DWH_I28_MART_CHARTS_PLAN_APPROVED_20261202.md, decisions R1-R6 = A of 02.12.2026).
--
-- R1  Up to two chart panels and their layout are kept with a mart of the builder (meta.dm_mart of 018) in
--     app.mart_chart: one row per mart, panels as in I27 -- the same JSON checked by the database with
--     app.report_chart_problems (043) in a CHECK constraint. No rows of data are kept.
--     Read by everyone who may open the mart in "Reporting" (rule of 042: active, not deleted, published, table
--     dm.<code>, REPORT_VIEW of the session + required_permission_code of the mart); changed or removed by
--     SUPERADMIN/ADMIN (app.saved_report_is_admin of 017) who may open the mart.
-- R2/R4  Charts are computed by the API inside an opened view of the mart (app.mart_view_continue of 042: the access
--     check and the filters of the view), so a computation writes no new log rows. Changes of the settings are
--     written to the security log (MART_CHART_SAVED / MART_CHART_DELETED, entity DM_MART -- named in "Logs" by 031).
-- A deleted mart keeps its row (marts are deleted softly, deleted_at); its charts are not shown with it.
-- Nothing of 001-043 changes. Names mart_chart_* (check 042 counts nothing of them; check 022 counts mart_view_*).
-- Requires 017, 018/019, 042, 043 and audit.log_security_event. Run as the owner of schema app (dwh_admin):
--   psql -1 -v ON_ERROR_STOP=1 -f 044_mart_charts.sql
DO $pre$
BEGIN
  SET LOCAL search_path = pg_catalog;
  IF to_regprocedure('app.report_chart_problems(text, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'STOP: package 043 is not applied';
  END IF;
  IF to_regprocedure('meta.mart_view_from_dm_mart()') IS NULL OR to_regprocedure('app.mart_view_session_user(text)') IS NULL THEN
    RAISE EXCEPTION 'STOP: package 042 is not applied';
  END IF;
  IF to_regprocedure('app.saved_report_is_admin(bigint)') IS NULL OR to_regprocedure('app.ai_user_permissions(bigint)') IS NULL THEN
    RAISE EXCEPTION 'STOP: packages 016/017 are not applied';
  END IF;
  IF to_regprocedure('audit.log_security_event(text, text, text, text, text, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'STOP: audit.log_security_event not found';
  END IF;
  IF to_regclass('app.mart_chart') IS NOT NULL THEN RAISE EXCEPTION 'STOP: 044 is already applied'; END IF;
END
$pre$;

-- ------------------------------------------------------------------ table (app)

CREATE TABLE app.mart_chart (
  mart_id bigint PRIMARY KEY REFERENCES meta.dm_mart(mart_id) ON DELETE RESTRICT,
  layout text NOT NULL,
  panels jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by_user_id bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by_user_id bigint NOT NULL,
  CONSTRAINT mart_chart_valid CHECK (app.report_chart_problems(layout, panels) IS NULL)
);

-- ------------------------------------------------------------------ functions (dwh_app)

-- The mart the user may open in "Reporting" (rule of 042), else 'Mart not found'; true when the user may change its
-- charts (SUPERADMIN/ADMIN).
CREATE FUNCTION app.mart_chart_access(p_user_id bigint, p_mart_id bigint)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, app, meta AS $fn$
DECLARE
  m meta.dm_mart;
BEGIN
  SELECT * INTO m FROM meta.dm_mart x WHERE x.mart_id = p_mart_id;
  IF m.mart_id IS NULL OR NOT m.is_active OR m.deleted_at IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM meta.dm_mart_version v WHERE v.mart_id = m.mart_id AND v.status = 'PUBLISHED')
     OR to_regclass(format('dm.%I', m.mart_code)) IS NULL
     OR NOT EXISTS (SELECT 1 FROM app.ai_user_permissions(p_user_id) c WHERE c = m.required_permission_code) THEN
    RAISE EXCEPTION 'Mart not found';
  END IF;
  RETURN app.saved_report_is_admin(p_user_id);
END
$fn$;

-- Chart settings of a mart: one row; layout and panels are NULL when the mart has no charts.
CREATE FUNCTION app.mart_chart_get(p_token_hash text, p_mart_id bigint)
RETURNS TABLE (mart_id bigint, layout text, panels jsonb, can_edit boolean, updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app AS $fn$
DECLARE
  v_user bigint;
  v_edit boolean;
BEGIN
  v_user := app.mart_view_session_user(p_token_hash);
  v_edit := app.mart_chart_access(v_user, p_mart_id);
  RETURN QUERY
  SELECT p_mart_id, c.layout, c.panels, v_edit, c.updated_at
    FROM (SELECT 1) one LEFT JOIN app.mart_chart c ON c.mart_id = p_mart_id;
END
$fn$;

-- Save (create or replace) the charts of a mart.
CREATE FUNCTION app.mart_chart_save(p_token_hash text, p_mart_id bigint, p_layout text, p_panels jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, meta, audit AS $fn$
DECLARE
  v_user bigint;
  v_problem text;
BEGIN
  v_user := app.mart_view_session_user(p_token_hash);
  PERFORM 1 FROM meta.dm_mart x WHERE x.mart_id = p_mart_id FOR SHARE;
  IF NOT app.mart_chart_access(v_user, p_mart_id) THEN
    RAISE EXCEPTION 'Only an administrator may change the charts of a mart';
  END IF;
  v_problem := app.report_chart_problems(p_layout, p_panels);
  IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'Invalid chart settings: %', v_problem; END IF;
  INSERT INTO app.mart_chart AS c (mart_id, layout, panels, created_by_user_id, updated_by_user_id)
  VALUES (p_mart_id, p_layout, p_panels, v_user, v_user)
  ON CONFLICT ON CONSTRAINT mart_chart_pkey DO UPDATE
    SET layout = EXCLUDED.layout, panels = EXCLUDED.panels, updated_at = clock_timestamp(),
        updated_by_user_id = EXCLUDED.updated_by_user_id;
  PERFORM audit.log_security_event('MART_CHART_SAVED', 'DM_MART', p_mart_id::text, 'SAVE', 'SUCCESS',
    jsonb_build_object('actor_user_id', v_user, 'layout', p_layout, 'panels', jsonb_array_length(p_panels)));
END
$fn$;

-- Remove the charts of a mart (the mart stays).
CREATE FUNCTION app.mart_chart_delete(p_token_hash text, p_mart_id bigint)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, meta, audit AS $fn$
DECLARE
  v_user bigint;
BEGIN
  v_user := app.mart_view_session_user(p_token_hash);
  PERFORM 1 FROM meta.dm_mart x WHERE x.mart_id = p_mart_id FOR SHARE;
  IF NOT app.mart_chart_access(v_user, p_mart_id) THEN
    RAISE EXCEPTION 'Only an administrator may change the charts of a mart';
  END IF;
  DELETE FROM app.mart_chart c WHERE c.mart_id = p_mart_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'The mart has no charts'; END IF;
  PERFORM audit.log_security_event('MART_CHART_DELETED', 'DM_MART', p_mart_id::text, 'DELETE', 'SUCCESS',
    jsonb_build_object('actor_user_id', v_user));
END
$fn$;

-- ------------------------------------------------------------------ privileges

REVOKE ALL ON TABLE app.mart_chart FROM PUBLIC;
REVOKE ALL ON FUNCTION
  app.mart_chart_access(bigint, bigint),
  app.mart_chart_get(text, bigint),
  app.mart_chart_save(text, bigint, text, jsonb),
  app.mart_chart_delete(text, bigint)
FROM PUBLIC;

-- Default privileges of schema app (rule since 005): remove every grant on the new objects except the owner's.
DO $acl$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT 'TABLE app.mart_chart' AS obj, x.grantee
      FROM pg_class c, aclexplode(c.relacl) x
     WHERE c.oid = 'app.mart_chart'::regclass AND x.grantee <> c.relowner
    UNION ALL
    SELECT 'FUNCTION ' || p.oid::regprocedure::text, x.grantee
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, aclexplode(p.proacl) x
     WHERE n.nspname = 'app' AND p.proname LIKE 'mart\_chart\_%' AND x.grantee <> p.proowner
  LOOP
    EXECUTE format('REVOKE ALL ON %s FROM %s', r.obj,
                   CASE WHEN r.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(r.grantee)) END);
    RAISE NOTICE 'DEFAULT_GRANT_REVOKED % FROM %', r.obj,
                 CASE WHEN r.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(r.grantee) END;
  END LOOP;
END
$acl$;

GRANT EXECUTE ON FUNCTION
  app.mart_chart_get(text, bigint),
  app.mart_chart_save(text, bigint, text, jsonb),
  app.mart_chart_delete(text, bigint)
TO dwh_app;

SELECT 'MIGRATION_044_DONE' AS result;
