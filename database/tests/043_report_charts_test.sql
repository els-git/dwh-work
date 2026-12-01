-- I27-01 test of 043: chart settings of saved reports -- check of settings, rights, log. One transaction, ROLLED BACK.
-- For E0 (sandbox with fixtures) and E1 (restored copy), never the working dwh. As the test of 017:
-- app.saved_report_session_user and app.ai_user_permissions are replaced inside the transaction by test users;
-- the test creates its own folders, reports and log rows.
-- Run as the schema owner: psql -v ON_ERROR_STOP=1 -f 043_report_charts_test.sql
-- Expected last line: ALL_TESTS_PASS (labels C01-C12: 12 checks).
BEGIN;

CREATE FUNCTION pg_temp.expect_fail(label text, stmt text) RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'PASS %: rejected (%)', label, SQLERRM;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL %: statement was accepted', label;
END
$fn$;

CREATE FUNCTION pg_temp.ok(label text, cond boolean) RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
  IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF;
  RAISE NOTICE 'PASS %', label;
END
$fn$;

SELECT pg_temp.expect_fail('C01a real session check: malformed token', $s$SELECT * FROM app.report_chart_get('xyz', 1)$s$);
SELECT pg_temp.expect_fail('C01b real session check: unknown session', $s$SELECT * FROM app.report_chart_get(repeat('f', 64), 1)$s$);
SELECT pg_temp.ok('C01 real session check is fail-closed', true);

DO $setup$
DECLARE
  v_admin bigint := (SELECT user_id FROM app.user_account
                      WHERE is_active AND account_level IN ('SUPERADMIN', 'ADMIN') ORDER BY user_id LIMIT 1);
BEGIN
  IF v_admin IS NULL THEN RAISE EXCEPTION 'FAIL setup: no active admin user'; END IF;
  IF EXISTS (SELECT 1 FROM app.user_account WHERE user_id BETWEEN 900001 AND 900003) THEN
    RAISE EXCEPTION 'FAIL setup: test user ids 900001-900003 are taken';
  END IF;
  PERFORM set_config('i27.admin', v_admin::text, true);
END
$setup$;

-- Test users: a = administrator (real); b = owner; c = viewer; d = no REPORT_VIEW.
CREATE OR REPLACE FUNCTION app.ai_user_permissions(p_user_id bigint)
RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, app AS $fn$
  SELECT x FROM unnest(CASE p_user_id
    WHEN 900001 THEN ARRAY['REPORT_VIEW', 'AI_REPORT_RUN']
    WHEN 900002 THEN ARRAY['REPORT_VIEW']
    WHEN 900003 THEN ARRAY['AI_REPORT_RUN'] END) x
  UNION ALL
  SELECT g.permission_code FROM app.auth_get_permissions(p_user_id) g WHERE p_user_id < 900000
$fn$;
DO $s$
BEGIN
  EXECUTE format($f$
    CREATE OR REPLACE FUNCTION app.saved_report_session_user(p_token_hash text, p_permission_code text)
    RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app AS $b$
    DECLARE v bigint;
    BEGIN
      v := CASE p_token_hash WHEN repeat('a', 64) THEN %s WHEN repeat('b', 64) THEN 900001
                             WHEN repeat('c', 64) THEN 900002 WHEN repeat('d', 64) THEN 900003 END;
      IF v IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
      IF NOT EXISTS (SELECT 1 FROM app.ai_user_permissions(v) c WHERE c = p_permission_code) THEN
        RAISE EXCEPTION 'Access denied: %%', p_permission_code;
      END IF;
      PERFORM set_config('dwh.actor_user_id', v::text, true);
      RETURN v;
    END; $b$ $f$, current_setting('i27.admin'));
END
$s$;

DO $t$
DECLARE
  a text := repeat('a', 64);
  b text := repeat('b', 64);
  c text := repeat('c', 64);
  d text := repeat('d', 64);
  f_shared bigint;
  f_personal bigint;
  q bigint;
  r_shared bigint;
  r_personal bigint;
  r_gone bigint;
  x record;
  v_events bigint;
  p_ok jsonb := '[{"type": "BAR", "title": "Выдача по месяцам", "x": "month", "date_step": "MONTH", "series": "channel",
                   "stacked": true, "agg": "SUM", "measure": "credit_amount"},
                  {"type": "PIE", "x": "branch", "agg": "SUM", "measure": "credit_amount", "link": true}]';
BEGIN
  INSERT INTO app.report_folder (folder_name, visibility, owner_user_id, owner_username, updated_by_user_id)
  VALUES ('i27 shared', 'SHARED', 900001, 'i27-b', 900001) RETURNING folder_id INTO f_shared;
  INSERT INTO app.report_folder (folder_name, visibility, owner_user_id, owner_username, updated_by_user_id)
  VALUES ('i27 personal', 'PERSONAL', 900001, 'i27-b', 900001) RETURNING folder_id INTO f_personal;
  INSERT INTO app.ai_request_log (user_id, username, request_kind, question, status, sql_text, object_ids, row_count, finished_at)
  VALUES (900001, 'i27-b', 'REPORT', 'Выдача', 'OK', 'SELECT 1', ARRAY[1], 1, clock_timestamp()) RETURNING request_id INTO q;
  INSERT INTO app.saved_report (folder_id, title, question, sql_text, object_ids, source_request_id, owner_user_id,
                                owner_username, updated_by_user_id)
  VALUES (f_shared, 'i27 shared report', 'Выдача', 'SELECT 1', ARRAY[1], q, 900001, 'i27-b', 900001) RETURNING report_id INTO r_shared;
  INSERT INTO app.saved_report (folder_id, title, question, sql_text, object_ids, source_request_id, owner_user_id,
                                owner_username, updated_by_user_id)
  VALUES (f_personal, 'i27 personal report', 'Выдача', 'SELECT 1', ARRAY[1], q, 900001, 'i27-b', 900001) RETURNING report_id INTO r_personal;
  INSERT INTO app.saved_report (folder_id, title, question, sql_text, object_ids, source_request_id, owner_user_id,
                                owner_username, updated_by_user_id, is_active)
  VALUES (f_shared, 'i27 deleted report', 'Выдача', 'SELECT 1', ARRAY[1], q, 900001, 'i27-b', 900001, false) RETURNING report_id INTO r_gone;

  SELECT * INTO x FROM app.report_chart_get(b, r_shared);
  PERFORM pg_temp.ok('C02 get without charts: one row, no settings, owner may edit',
    x.report_id = r_shared AND x.layout IS NULL AND x.panels IS NULL AND x.can_edit);

  v_events := (SELECT count(*) FROM audit.security_event WHERE event_type LIKE 'REPORT\_CHART\_%');
  PERFORM app.report_chart_save(b, r_shared, 'STACK', p_ok);
  SELECT * INTO x FROM app.report_chart_get(c, r_shared);
  PERFORM pg_temp.ok('C03 owner saves; a viewer of the shared folder reads them but may not edit',
    x.layout = 'STACK' AND x.panels = p_ok AND NOT x.can_edit
    AND (SELECT count(*) FROM audit.security_event WHERE event_type = 'REPORT_CHART_SAVED') >= 1);

  PERFORM pg_temp.expect_fail('C04 viewer may not save',
    format('SELECT app.report_chart_save(%L, %s, %L, %L)', c, r_shared, 'ROW', p_ok));
  PERFORM app.report_chart_save(a, r_shared, 'ROW', p_ok);
  PERFORM pg_temp.ok('C05 administrator changes charts of a report in a shared folder',
    (SELECT layout FROM app.report_chart WHERE report_id = r_shared) = 'ROW');
  PERFORM pg_temp.expect_fail('C06a personal report is not visible to another user',
    format('SELECT * FROM app.report_chart_get(%L, %s)', c, r_personal));
  PERFORM pg_temp.expect_fail('C06b nor to an administrator', format('SELECT * FROM app.report_chart_get(%L, %s)', a, r_personal));
  PERFORM pg_temp.expect_fail('C06c deleted report', format('SELECT * FROM app.report_chart_get(%L, %s)', b, r_gone));
  PERFORM pg_temp.expect_fail('C06d without REPORT_VIEW', format('SELECT * FROM app.report_chart_get(%L, %s)', d, r_shared));
  PERFORM pg_temp.ok('C06 visibility follows the report', true);

  PERFORM pg_temp.expect_fail('C07a layout', format('SELECT app.report_chart_save(%L, %s, %L, %L)', b, r_personal, 'GRID', p_ok));
  PERFORM pg_temp.expect_fail('C07b no panels', format('SELECT app.report_chart_save(%L, %s, %L, %L)', b, r_personal, 'STACK', '[]'));
  PERFORM pg_temp.expect_fail('C07c three panels', format('SELECT app.report_chart_save(%L, %s, %L, %L)', b, r_personal, 'STACK',
    '[{"type":"KPI","agg":"COUNT"},{"type":"KPI","agg":"COUNT"},{"type":"KPI","agg":"COUNT"}]'));
  PERFORM pg_temp.expect_fail('C07d unknown type', format('SELECT app.report_chart_save(%L, %s, %L, %L)', b, r_personal, 'STACK',
    '[{"type":"RADAR","x":"a","agg":"COUNT"}]'));
  PERFORM pg_temp.expect_fail('C07e unknown setting', format('SELECT app.report_chart_save(%L, %s, %L, %L)', b, r_personal, 'STACK',
    '[{"type":"BAR","x":"a","agg":"COUNT","sql":"DROP TABLE x"}]'));
  PERFORM pg_temp.expect_fail('C07f SUM without a field', format('SELECT app.report_chart_save(%L, %s, %L, %L)', b, r_personal, 'STACK',
    '[{"type":"BAR","x":"a","agg":"SUM"}]'));
  PERFORM pg_temp.expect_fail('C07g pie with a breakdown', format('SELECT app.report_chart_save(%L, %s, %L, %L)', b, r_personal, 'STACK',
    '[{"type":"PIE","x":"a","series":"b","agg":"COUNT"}]'));
  PERFORM pg_temp.expect_fail('C07h first panel linked', format('SELECT app.report_chart_save(%L, %s, %L, %L)', b, r_personal, 'STACK',
    '[{"type":"BAR","x":"a","agg":"COUNT","link":true}]'));
  PERFORM pg_temp.expect_fail('C07i link to an indicator', format('SELECT app.report_chart_save(%L, %s, %L, %L)', b, r_personal, 'STACK',
    '[{"type":"KPI","agg":"COUNT"},{"type":"PIE","x":"a","agg":"COUNT","link":true}]'));
  PERFORM pg_temp.expect_fail('C07j field with a control character', format('SELECT app.report_chart_save(%L, %s, %L, %L)', b, r_personal, 'STACK',
    jsonb_build_array(jsonb_build_object('type', 'BAR', 'x', 'a' || chr(10) || 'b', 'agg', 'COUNT'))));
  PERFORM pg_temp.expect_fail('C07k unknown date step', format('SELECT app.report_chart_save(%L, %s, %L, %L)', b, r_personal, 'STACK',
    '[{"type":"LINE","x":"d","date_step":"HOUR","agg":"COUNT"}]'));
  PERFORM pg_temp.expect_fail('C07l indicator with an axis', format('SELECT app.report_chart_save(%L, %s, %L, %L)', b, r_personal, 'STACK',
    '[{"type":"KPI","x":"a","agg":"COUNT"}]'));
  PERFORM pg_temp.ok('C07 invalid settings are rejected by the function', true);

  PERFORM pg_temp.expect_fail('C08 invalid settings are rejected by the table itself',
    format('INSERT INTO app.report_chart (report_id, layout, panels, created_by_user_id, updated_by_user_id) VALUES (%s, %L, %L, 1, 1)',
           r_personal, 'STACK', '[{"type":"BAR","agg":"COUNT"}]'));

  PERFORM app.report_chart_save(b, r_personal, 'ROW',
    '[{"type":"DONUT","x":"channel","agg":"COUNT"},{"type":"KPI","title":"Всего","agg":"SUM","measure":"credit_amount"}]');
  PERFORM pg_temp.ok('C09 owner saves charts of a personal report (count, indicator)',
    (SELECT jsonb_array_length(panels) FROM app.report_chart WHERE report_id = r_personal) = 2);

  PERFORM pg_temp.expect_fail('C10a viewer may not delete', format('SELECT app.report_chart_delete(%L, %s)', c, r_shared));
  PERFORM app.report_chart_delete(b, r_shared);
  PERFORM pg_temp.expect_fail('C10b second delete', format('SELECT app.report_chart_delete(%L, %s)', b, r_shared));
  SELECT * INTO x FROM app.report_chart_get(b, r_shared);
  PERFORM pg_temp.ok('C10 delete: charts removed, report stays', x.layout IS NULL
    AND EXISTS (SELECT 1 FROM app.saved_report WHERE report_id = r_shared AND is_active));

  PERFORM pg_temp.ok('C11 every save and delete is in the security log',
    (SELECT count(*) FROM audit.security_event WHERE event_type LIKE 'REPORT\_CHART\_%') = v_events + 4);

  PERFORM pg_temp.expect_fail('C12 a report with charts cannot be removed physically',
    format('DELETE FROM app.saved_report WHERE report_id = %s', r_personal));
END
$t$;

SELECT 'ALL_TESTS_PASS' AS result;
ROLLBACK;
