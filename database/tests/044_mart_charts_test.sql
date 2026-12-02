-- I28 test of 044: chart settings of marts -- visibility by the rule of 042, changes by administrators, check of
-- settings, log. One transaction, ROLLED BACK. For E0 (sandbox with fixtures) and E1 (restored copy), never the
-- working dwh. As the tests of 042/043: app.saved_report_session_user and app.ai_user_permissions are replaced inside
-- the transaction by test users; the test creates its own marts (meta.dm_mart i44_*) and tables dm.i44_*.
-- Run as the schema owner: psql -v ON_ERROR_STOP=1 -f 044_mart_charts_test.sql
-- Expected last line: ALL_TESTS_PASS (labels G01-G12: 12 checks).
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

-- A mart of the builder: optionally published, with or without its table.
CREATE FUNCTION pg_temp.make_mart(p_code text, p_permission text, p_published boolean, p_table boolean)
RETURNS bigint LANGUAGE plpgsql AS $fn$
DECLARE
  v bigint;
BEGIN
  INSERT INTO meta.dm_mart (mart_code, title, description, required_permission_code, created_by_user_id, updated_by_user_id)
  VALUES (p_code, 'I44 ' || p_code, 'test', p_permission, 900001, 900001)
  RETURNING mart_id INTO v;
  IF p_published IS NOT NULL THEN
    INSERT INTO meta.dm_mart_version (mart_id, version_no, status, created_by_user_id, published_at)
    VALUES (v, 1, CASE WHEN p_published THEN 'PUBLISHED' ELSE 'DRAFT' END, 900001,
            CASE WHEN p_published THEN clock_timestamp() END);
  END IF;
  IF p_table THEN EXECUTE format('CREATE TABLE dm.%I (id bigint, channel text, amount numeric)', p_code); END IF;
  RETURN v;
END
$fn$;

SELECT pg_temp.expect_fail('G01a real session check: malformed token', $s$SELECT * FROM app.mart_chart_get('xyz', 1)$s$);
SELECT pg_temp.expect_fail('G01b real session check: unknown session', $s$SELECT * FROM app.mart_chart_get(repeat('f', 64), 1)$s$);
SELECT pg_temp.ok('G01 real session check is fail-closed', true);

DO $setup$
DECLARE
  v_admin bigint := (SELECT user_id FROM app.user_account
                      WHERE is_active AND account_level IN ('SUPERADMIN', 'ADMIN') ORDER BY user_id LIMIT 1);
BEGIN
  IF v_admin IS NULL THEN RAISE EXCEPTION 'FAIL setup: no active admin user'; END IF;
  IF EXISTS (SELECT 1 FROM app.user_account WHERE user_id BETWEEN 900001 AND 900003) THEN
    RAISE EXCEPTION 'FAIL setup: test user ids 900001-900003 are taken';
  END IF;
  IF EXISTS (SELECT 1 FROM meta.dm_mart WHERE mart_code LIKE 'i44\_%') THEN
    RAISE EXCEPTION 'FAIL setup: test marts i44_* already exist';
  END IF;
  PERFORM set_config('i44.admin', v_admin::text, true);
END
$setup$;

-- Test users: a = administrator (real user, permissions replaced: REPORT_VIEW only); b = viewer with the secret
-- permission; c = viewer with REPORT_VIEW only; d = no REPORT_VIEW.
DO $s$
BEGIN
  EXECUTE format($f$
    CREATE OR REPLACE FUNCTION app.ai_user_permissions(p_user_id bigint)
    RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, app AS $b$
      SELECT x FROM unnest(CASE p_user_id
        WHEN %s THEN ARRAY['REPORT_VIEW']
        WHEN 900001 THEN ARRAY['REPORT_VIEW', 'I44_SECRET']
        WHEN 900002 THEN ARRAY['REPORT_VIEW']
        WHEN 900003 THEN ARRAY['I44_SECRET'] END) x $b$ $f$, current_setting('i44.admin'));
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
    END; $b$ $f$, current_setting('i44.admin'));
END
$s$;

DO $t$
DECLARE
  a text := repeat('a', 64);
  b text := repeat('b', 64);
  c text := repeat('c', 64);
  d text := repeat('d', 64);
  m_open bigint := pg_temp.make_mart('i44_open', 'REPORT_VIEW', true, true);
  m_secret bigint := pg_temp.make_mart('i44_secret', 'I44_SECRET', true, true);
  m_draft bigint := pg_temp.make_mart('i44_draft', 'REPORT_VIEW', false, true);
  m_notable bigint := pg_temp.make_mart('i44_notable', 'REPORT_VIEW', true, false);
  m_deleted bigint := pg_temp.make_mart('i44_deleted', 'REPORT_VIEW', true, true);
  m_bare bigint := pg_temp.make_mart('i44_bare', 'REPORT_VIEW', NULL, false);
  x record;
  v_events bigint;
  p_ok jsonb := '[{"type": "BAR", "title": "Суммы по каналам", "x": "channel", "agg": "SUM", "measure": "amount"},
                  {"type": "PIE", "x": "channel", "agg": "COUNT", "link": true}]';
BEGIN
  UPDATE meta.dm_mart SET deleted_at = clock_timestamp(), is_active = false WHERE mart_id = m_deleted;

  SELECT * INTO x FROM app.mart_chart_get(a, m_open);
  PERFORM pg_temp.ok('G02 get without charts: one row, no settings; administrator may edit',
    x.mart_id = m_open AND x.layout IS NULL AND x.panels IS NULL AND x.can_edit);
  SELECT * INTO x FROM app.mart_chart_get(c, m_open);
  PERFORM pg_temp.ok('G03 a user who is not an administrator reads but may not edit', x.mart_id = m_open AND NOT x.can_edit);

  v_events := (SELECT count(*) FROM audit.security_event WHERE event_type LIKE 'MART\_CHART\_%');
  PERFORM app.mart_chart_save(a, m_open, 'ROW', p_ok);
  SELECT * INTO x FROM app.mart_chart_get(c, m_open);
  PERFORM pg_temp.ok('G04 administrator saves; a viewer of the mart reads the same settings',
    x.layout = 'ROW' AND x.panels = p_ok AND NOT x.can_edit);

  PERFORM pg_temp.expect_fail('G05a viewer may not save', format('SELECT app.mart_chart_save(%L, %s, %L, %L)', c, m_open, 'STACK', p_ok));
  PERFORM pg_temp.expect_fail('G05b viewer may not delete', format('SELECT app.mart_chart_delete(%L, %s)', c, m_open));
  PERFORM pg_temp.ok('G05 only an administrator changes charts', true);

  PERFORM pg_temp.expect_fail('G06a mart permission not held: not visible',
    format('SELECT * FROM app.mart_chart_get(%L, %s)', c, m_secret));
  PERFORM pg_temp.expect_fail('G06b an administrator without the mart permission may not save',
    format('SELECT app.mart_chart_save(%L, %s, %L, %L)', a, m_secret, 'STACK', p_ok));
  SELECT * INTO x FROM app.mart_chart_get(b, m_secret);
  PERFORM pg_temp.ok('G06 visibility follows the permission of the mart', x.mart_id = m_secret AND NOT x.can_edit);

  PERFORM pg_temp.expect_fail('G07a unpublished mart', format('SELECT * FROM app.mart_chart_get(%L, %s)', a, m_draft));
  PERFORM pg_temp.expect_fail('G07b mart without table', format('SELECT * FROM app.mart_chart_get(%L, %s)', a, m_notable));
  PERFORM pg_temp.expect_fail('G07c deleted mart', format('SELECT * FROM app.mart_chart_get(%L, %s)', a, m_deleted));
  PERFORM pg_temp.expect_fail('G07d unknown mart', format('SELECT * FROM app.mart_chart_get(%L, %s)', a, -1));
  PERFORM pg_temp.expect_fail('G07e without REPORT_VIEW', format('SELECT * FROM app.mart_chart_get(%L, %s)', d, m_open));
  PERFORM pg_temp.ok('G07 marts closed in "Reporting" have no charts', true);

  PERFORM pg_temp.expect_fail('G08a layout', format('SELECT app.mart_chart_save(%L, %s, %L, %L)', a, m_open, 'GRID', p_ok));
  PERFORM pg_temp.expect_fail('G08b unknown setting', format('SELECT app.mart_chart_save(%L, %s, %L, %L)', a, m_open, 'STACK',
    '[{"type":"BAR","x":"a","agg":"COUNT","sql":"DROP TABLE x"}]'));
  PERFORM pg_temp.expect_fail('G08c first panel linked', format('SELECT app.mart_chart_save(%L, %s, %L, %L)', a, m_open, 'STACK',
    '[{"type":"BAR","x":"a","agg":"COUNT","link":true}]'));
  PERFORM pg_temp.expect_fail('G08d three panels', format('SELECT app.mart_chart_save(%L, %s, %L, %L)', a, m_open, 'STACK',
    '[{"type":"KPI","agg":"COUNT"},{"type":"KPI","agg":"COUNT"},{"type":"KPI","agg":"COUNT"}]'));
  PERFORM pg_temp.expect_fail('G08e invalid settings are rejected by the table itself',
    format('INSERT INTO app.mart_chart (mart_id, layout, panels, created_by_user_id, updated_by_user_id) VALUES (%s, %L, %L, 1, 1)',
           m_secret, 'STACK', '[{"type":"BAR","agg":"COUNT"}]'));
  PERFORM pg_temp.ok('G08 invalid settings are rejected (rules of 043)', true);

  PERFORM app.mart_chart_save(a, m_open, 'STACK', '[{"type":"KPI","title":"Всего","agg":"SUM","measure":"amount"}]');
  PERFORM pg_temp.ok('G09 save again replaces the settings',
    (SELECT layout = 'STACK' AND jsonb_array_length(panels) = 1 FROM app.mart_chart WHERE mart_id = m_open)
    AND (SELECT count(*) FROM app.mart_chart WHERE mart_id = m_open) = 1);

  PERFORM app.mart_chart_delete(a, m_open);
  PERFORM pg_temp.expect_fail('G10a second delete', format('SELECT app.mart_chart_delete(%L, %s)', a, m_open));
  SELECT * INTO x FROM app.mart_chart_get(c, m_open);
  PERFORM pg_temp.ok('G10 delete: charts removed, mart stays', x.layout IS NULL
    AND EXISTS (SELECT 1 FROM meta.dm_mart WHERE mart_id = m_open AND is_active));

  PERFORM pg_temp.ok('G11 every save and delete is in the security log (entity DM_MART)',
    (SELECT count(*) FROM audit.security_event WHERE event_type LIKE 'MART\_CHART\_%') = v_events + 3
    AND NOT EXISTS (SELECT 1 FROM audit.security_event
                     WHERE event_type LIKE 'MART\_CHART\_%' AND entity_type <> 'DM_MART'));

  INSERT INTO app.mart_chart (mart_id, layout, panels, created_by_user_id, updated_by_user_id)
  VALUES (m_bare, 'STACK', '[{"type":"KPI","agg":"COUNT"}]', 1, 1);
  DECLARE
    v_con text;
  BEGIN
    DELETE FROM meta.dm_mart WHERE mart_id = m_bare;
    RAISE EXCEPTION 'FAIL G12: a mart with charts was removed';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS v_con = CONSTRAINT_NAME;
    PERFORM pg_temp.ok('G12 a mart with charts cannot be removed physically (foreign key of app.mart_chart)',
      v_con = 'mart_chart_mart_id_fkey');
  END;
END
$t$;

SELECT 'ALL_TESTS_PASS' AS result;
ROLLBACK;
