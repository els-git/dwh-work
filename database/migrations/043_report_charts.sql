-- I27-01: charts of saved reports in "Reporting" -- package 043
-- (plan docs/DWH_I27_REPORT_CHARTS_PLAN_APPROVED_20261201.md, decisions R1-R9 = A of 01.12.2026).
--
-- R1/R5  Up to two chart panels and their layout are kept with a saved report (app.saved_report of 017) in
--        app.report_chart: one row per report, panels as a small JSON array checked by the database
--        (app.report_chart_problems in a CHECK constraint). No rows of data are kept; charts are computed by the
--        API from the report query with the rights of the viewer (as "Open").
-- R6     Settings are read by everyone who sees the report; changed or removed by those who may change the report
--        (owner; for a report in a shared folder also SUPERADMIN/ADMIN -- rule of 017).
-- R9     Layout: STACK (one under another) or ROW (side by side).
-- Panel: {"type": BAR|HBAR|LINE|AREA|PIE|DONUT|KPI, "title": text<=200, "x": field (not for KPI),
--         "date_step": DAY|WEEK|MONTH|QUARTER|YEAR|null, "series": field|null (BAR/HBAR/LINE/AREA only),
--         "stacked": boolean, "agg": COUNT|SUM|AVG|MIN|MAX, "measure": field (null only with COUNT),
--         "link": boolean (second panel only: filter by the click on the first panel)}; field = a column name of
--        the report result, 1-63 characters without control characters (checked against the result by the API).
-- Changes are written to the security log (REPORT_CHART_SAVED / REPORT_CHART_DELETED).
-- Nothing of 001-042 changes. Names report_chart_* (check 017 counts saved_report_* / report_folder_*).
-- Requires 017 and audit.log_security_event. Run as the owner of schema app (dwh_admin):
--   psql -1 -v ON_ERROR_STOP=1 -f 043_report_charts.sql
DO $pre$
BEGIN
  SET LOCAL search_path = pg_catalog;
  IF to_regclass('app.saved_report') IS NULL OR to_regprocedure('app.saved_report_session_user(text, text)') IS NULL
     OR to_regprocedure('app.saved_report_is_admin(bigint)') IS NULL
     OR to_regprocedure('app.saved_report_folder_visible(bigint, bigint)') IS NULL THEN
    RAISE EXCEPTION 'STOP: package 017 is not applied';
  END IF;
  IF to_regprocedure('audit.log_security_event(text, text, text, text, text, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'STOP: audit.log_security_event not found';
  END IF;
  IF to_regclass('app.report_chart') IS NOT NULL THEN RAISE EXCEPTION 'STOP: 043 is already applied'; END IF;
END
$pre$;

-- ------------------------------------------------------------------ settings check (pure, owner only)

-- Problems of chart settings; NULL when they are valid.
CREATE FUNCTION app.report_chart_problems(p_layout text, p_panels jsonb)
RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $fn$
DECLARE
  p jsonb;
  n integer := 0;
  v_type text;
  v_key text;
  v_first text;
BEGIN
  IF p_layout IS NULL OR p_layout NOT IN ('STACK', 'ROW') THEN RETURN 'layout must be STACK or ROW'; END IF;
  IF p_panels IS NULL OR jsonb_typeof(p_panels) <> 'array' OR jsonb_array_length(p_panels) NOT BETWEEN 1 AND 2 THEN
    RETURN 'one or two panels are required';
  END IF;
  IF octet_length(p_panels::text) > 8000 THEN RETURN 'settings are too large'; END IF;
  FOR p IN SELECT value FROM jsonb_array_elements(p_panels) LOOP
    n := n + 1;
    IF jsonb_typeof(p) <> 'object' THEN RETURN format('panel %s: not an object', n); END IF;
    FOR v_key IN SELECT jsonb_object_keys(p) LOOP
      IF v_key NOT IN ('type', 'title', 'x', 'date_step', 'series', 'stacked', 'agg', 'measure', 'link') THEN
        RETURN format('panel %s: unknown setting %s', n, v_key);
      END IF;
    END LOOP;
    v_type := p->>'type';
    IF v_type IS NULL OR v_type NOT IN ('BAR', 'HBAR', 'LINE', 'AREA', 'PIE', 'DONUT', 'KPI') THEN
      RETURN format('panel %s: unknown type', n);
    END IF;
    IF n = 1 THEN v_first := v_type; END IF;
    IF p ? 'title' AND jsonb_typeof(p->'title') NOT IN ('string', 'null') OR char_length(coalesce(p->>'title', '')) > 200 THEN
      RETURN format('panel %s: title is up to 200 characters', n);
    END IF;
    IF v_type = 'KPI' THEN
      IF coalesce(p->>'x', p->>'series', p->>'date_step') IS NOT NULL THEN
        RETURN format('panel %s: an indicator has no axis, breakdown or date step', n);
      END IF;
    ELSE
      IF jsonb_typeof(p->'x') IS DISTINCT FROM 'string' OR p->>'x' !~ '^[^[:cntrl:]]{1,63}$' THEN
        RETURN format('panel %s: the axis field is required', n);
      END IF;
    END IF;
    IF p ? 'date_step' AND jsonb_typeof(p->'date_step') <> 'null'
       AND coalesce(p->>'date_step', '') NOT IN ('DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR') THEN
      RETURN format('panel %s: unknown date step', n);
    END IF;
    IF p ? 'series' AND jsonb_typeof(p->'series') <> 'null' THEN
      IF v_type NOT IN ('BAR', 'HBAR', 'LINE', 'AREA') THEN RETURN format('panel %s: this type has no breakdown', n); END IF;
      IF jsonb_typeof(p->'series') <> 'string' OR p->>'series' !~ '^[^[:cntrl:]]{1,63}$' THEN
        RETURN format('panel %s: invalid breakdown field', n);
      END IF;
      IF p->>'series' = p->>'x' THEN RETURN format('panel %s: breakdown equals the axis', n); END IF;
    END IF;
    IF p ? 'stacked' AND jsonb_typeof(p->'stacked') NOT IN ('boolean', 'null') THEN
      RETURN format('panel %s: stacked is true or false', n);
    END IF;
    IF coalesce(p->>'agg', '') NOT IN ('COUNT', 'SUM', 'AVG', 'MIN', 'MAX') THEN
      RETURN format('panel %s: unknown measure', n);
    END IF;
    IF p->>'agg' = 'COUNT' THEN
      IF p ? 'measure' AND jsonb_typeof(p->'measure') NOT IN ('string', 'null')
         OR coalesce(p->>'measure', 'x') !~ '^[^[:cntrl:]]{1,63}$' THEN
        RETURN format('panel %s: invalid measure field', n);
      END IF;
    ELSIF jsonb_typeof(p->'measure') IS DISTINCT FROM 'string' OR p->>'measure' !~ '^[^[:cntrl:]]{1,63}$' THEN
      RETURN format('panel %s: the measure field is required', n);
    END IF;
    IF p ? 'link' AND jsonb_typeof(p->'link') NOT IN ('boolean', 'null') THEN
      RETURN format('panel %s: link is true or false', n);
    END IF;
    IF coalesce((p->>'link')::boolean, false) THEN
      IF n = 1 THEN RETURN 'the first panel cannot be linked'; END IF;
      IF v_first = 'KPI' THEN RETURN 'a panel cannot be linked to an indicator'; END IF;
    END IF;
  END LOOP;
  RETURN NULL;
END
$fn$;

-- ------------------------------------------------------------------ table (app)

CREATE TABLE app.report_chart (
  report_id bigint PRIMARY KEY REFERENCES app.saved_report(report_id) ON DELETE RESTRICT,
  layout text NOT NULL,
  panels jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by_user_id bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by_user_id bigint NOT NULL,
  CONSTRAINT report_chart_valid CHECK (app.report_chart_problems(layout, panels) IS NULL)
);

-- ------------------------------------------------------------------ functions (dwh_app)

-- The report the user may see, and whether the user may change its charts (owner; admin in a shared folder).
CREATE FUNCTION app.report_chart_access(p_user_id bigint, p_report_id bigint)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, app AS $fn$
DECLARE
  r app.saved_report;
BEGIN
  SELECT * INTO r FROM app.saved_report x WHERE x.report_id = p_report_id;
  IF r.report_id IS NULL OR NOT r.is_active OR NOT app.saved_report_folder_visible(p_user_id, r.folder_id) THEN
    RAISE EXCEPTION 'Report not found';
  END IF;
  RETURN r.owner_user_id = p_user_id
         OR (app.saved_report_is_admin(p_user_id)
             AND EXISTS (SELECT 1 FROM app.report_folder f WHERE f.folder_id = r.folder_id AND f.visibility = 'SHARED'));
END
$fn$;

-- Chart settings of a report: one row; layout and panels are NULL when the report has no charts.
CREATE FUNCTION app.report_chart_get(p_token_hash text, p_report_id bigint)
RETURNS TABLE (report_id bigint, layout text, panels jsonb, can_edit boolean, updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app AS $fn$
DECLARE
  v_user bigint;
  v_edit boolean;
BEGIN
  v_user := app.saved_report_session_user(p_token_hash, 'REPORT_VIEW');
  v_edit := app.report_chart_access(v_user, p_report_id);
  RETURN QUERY
  SELECT p_report_id, c.layout, c.panels, v_edit, c.updated_at
    FROM (SELECT 1) one LEFT JOIN app.report_chart c ON c.report_id = p_report_id;
END
$fn$;

-- Save (create or replace) the charts of a report.
CREATE FUNCTION app.report_chart_save(p_token_hash text, p_report_id bigint, p_layout text, p_panels jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, audit AS $fn$
DECLARE
  v_user bigint;
  v_problem text;
BEGIN
  v_user := app.saved_report_session_user(p_token_hash, 'REPORT_VIEW');
  PERFORM 1 FROM app.saved_report x WHERE x.report_id = p_report_id FOR UPDATE;
  IF NOT app.report_chart_access(v_user, p_report_id) THEN
    RAISE EXCEPTION 'Only the owner or an administrator may change the charts of this report';
  END IF;
  v_problem := app.report_chart_problems(p_layout, p_panels);
  IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'Invalid chart settings: %', v_problem; END IF;
  INSERT INTO app.report_chart AS c (report_id, layout, panels, created_by_user_id, updated_by_user_id)
  VALUES (p_report_id, p_layout, p_panels, v_user, v_user)
  ON CONFLICT ON CONSTRAINT report_chart_pkey DO UPDATE
    SET layout = EXCLUDED.layout, panels = EXCLUDED.panels, updated_at = clock_timestamp(),
        updated_by_user_id = EXCLUDED.updated_by_user_id;
  PERFORM audit.log_security_event('REPORT_CHART_SAVED', 'SAVED_REPORT', p_report_id::text, 'SAVE', 'SUCCESS',
    jsonb_build_object('actor_user_id', v_user, 'layout', p_layout, 'panels', jsonb_array_length(p_panels)));
END
$fn$;

-- Remove the charts of a report (the report stays).
CREATE FUNCTION app.report_chart_delete(p_token_hash text, p_report_id bigint)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, audit AS $fn$
DECLARE
  v_user bigint;
BEGIN
  v_user := app.saved_report_session_user(p_token_hash, 'REPORT_VIEW');
  PERFORM 1 FROM app.saved_report x WHERE x.report_id = p_report_id FOR UPDATE;
  IF NOT app.report_chart_access(v_user, p_report_id) THEN
    RAISE EXCEPTION 'Only the owner or an administrator may change the charts of this report';
  END IF;
  DELETE FROM app.report_chart c WHERE c.report_id = p_report_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'The report has no charts'; END IF;
  PERFORM audit.log_security_event('REPORT_CHART_DELETED', 'SAVED_REPORT', p_report_id::text, 'DELETE', 'SUCCESS',
    jsonb_build_object('actor_user_id', v_user));
END
$fn$;

-- ------------------------------------------------------------------ privileges

REVOKE ALL ON TABLE app.report_chart FROM PUBLIC;
REVOKE ALL ON FUNCTION
  app.report_chart_problems(text, jsonb),
  app.report_chart_access(bigint, bigint),
  app.report_chart_get(text, bigint),
  app.report_chart_save(text, bigint, text, jsonb),
  app.report_chart_delete(text, bigint)
FROM PUBLIC;

-- Default privileges of schema app (rule since 005): remove every grant on the new objects except the owner's.
DO $acl$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT 'TABLE app.report_chart' AS obj, x.grantee
      FROM pg_class c, aclexplode(c.relacl) x
     WHERE c.oid = 'app.report_chart'::regclass AND x.grantee <> c.relowner
    UNION ALL
    SELECT 'FUNCTION ' || p.oid::regprocedure::text, x.grantee
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, aclexplode(p.proacl) x
     WHERE n.nspname = 'app' AND p.proname LIKE 'report\_chart\_%' AND x.grantee <> p.proowner
  LOOP
    EXECUTE format('REVOKE ALL ON %s FROM %s', r.obj,
                   CASE WHEN r.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(r.grantee)) END);
    RAISE NOTICE 'DEFAULT_GRANT_REVOKED % FROM %', r.obj,
                 CASE WHEN r.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(r.grantee) END;
  END LOOP;
END
$acl$;

GRANT EXECUTE ON FUNCTION
  app.report_chart_get(text, bigint),
  app.report_chart_save(text, bigint, text, jsonb),
  app.report_chart_delete(text, bigint)
TO dwh_app;

SELECT 'MIGRATION_043_DONE' AS result;
