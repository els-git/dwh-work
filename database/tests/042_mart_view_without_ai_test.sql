-- I22-01 test of 042: "Reporting" lists and opens the marts of the builder whatever their AI flag. One transaction,
-- ROLLED BACK. For E0 (sandbox with fixtures) and E1 (restored copy), never the working dwh.
-- As the test of 022: app.saved_report_session_user and app.ai_user_permissions are replaced inside the transaction
-- by test users; the test creates its own marts (meta.dm_mart i42_*) and tables dm.i42_*, independent of real marts.
-- Run as the schema owner: psql -v ON_ERROR_STOP=1 -f 042_mart_view_without_ai_test.sql
-- Expected last line: ALL_TESTS_PASS (labels K01-K12: 12 checks).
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
CREATE FUNCTION pg_temp.make_mart(p_code text, p_permission text, p_ai boolean, p_published boolean, p_table boolean)
RETURNS bigint LANGUAGE plpgsql AS $fn$
DECLARE
  v bigint;
BEGIN
  INSERT INTO meta.dm_mart (mart_code, title, description, required_permission_code, ai_enabled,
                            created_by_user_id, updated_by_user_id)
  VALUES (p_code, 'I42 ' || p_code, 'test', p_permission, p_ai, 900001, 900001)
  RETURNING mart_id INTO v;
  INSERT INTO meta.dm_mart_version (mart_id, version_no, status, created_by_user_id, published_at)
  VALUES (v, 1, CASE WHEN p_published THEN 'PUBLISHED' ELSE 'DRAFT' END, 900001,
          CASE WHEN p_published THEN clock_timestamp() END);
  IF p_table THEN EXECUTE format('CREATE TABLE dm.%I (id bigint)', p_code); END IF;
  RETURN v;
END
$fn$;

SELECT pg_temp.expect_fail('K01a real session check: malformed token', $s$SELECT * FROM app.mart_view_list('xyz')$s$);
SELECT pg_temp.expect_fail('K01b real session check: unknown session', $s$SELECT * FROM app.mart_view_list(repeat('f', 64))$s$);
SELECT pg_temp.ok('K01 real session check is fail-closed', true);

DO $setup$
BEGIN
  IF EXISTS (SELECT 1 FROM app.user_account WHERE user_id BETWEEN 900001 AND 900004) THEN
    RAISE EXCEPTION 'FAIL setup: test user ids 900001-900004 are taken';
  END IF;
  IF EXISTS (SELECT 1 FROM meta.dm_mart WHERE mart_code LIKE 'i42\_%') THEN
    RAISE EXCEPTION 'FAIL setup: test marts i42_* already exist';
  END IF;
END
$setup$;

-- Test users: b = viewer with REPORT_VIEW; c = second viewer; d = no REPORT_VIEW.
CREATE OR REPLACE FUNCTION app.ai_user_permissions(p_user_id bigint)
RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, app AS $fn$
  SELECT x FROM unnest(CASE p_user_id
    WHEN 900001 THEN ARRAY['REPORT_VIEW']
    WHEN 900002 THEN ARRAY['REPORT_VIEW']
    WHEN 900003 THEN ARRAY['AI_ASSISTANT_USE', 'AI_REPORT_RUN'] END) x
$fn$;
CREATE OR REPLACE FUNCTION app.saved_report_session_user(p_token_hash text, p_permission_code text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app AS $b$
DECLARE v bigint;
BEGIN
  v := CASE p_token_hash WHEN repeat('b', 64) THEN 900001 WHEN repeat('c', 64) THEN 900002
                         WHEN repeat('d', 64) THEN 900003 END;
  IF v IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.ai_user_permissions(v) c WHERE c = p_permission_code) THEN
    RAISE EXCEPTION 'Access denied: %', p_permission_code;
  END IF;
  PERFORM set_config('dwh.actor_user_id', v::text, true);
  PERFORM set_config('dwh.actor_username', 'i42-test-' || v, true);
  RETURN v;
END; $b$;

DO $t$
DECLARE
  b text := repeat('b', 64);
  c text := repeat('c', 64);
  d text := repeat('d', 64);
  m_noai bigint;
  m_ai bigint;
  m_closed bigint;
  m_draft bigint;
  m_notable bigint;
  m_off bigint;
  m_del bigint;
  r record;
  q_view bigint;
  q_old bigint;
  v_list bigint[];
BEGIN
  m_noai    := pg_temp.make_mart('i42_noai', 'REPORT_VIEW', false, true, true);
  m_ai      := pg_temp.make_mart('i42_ai', 'REPORT_VIEW', true, true, true);
  m_closed  := pg_temp.make_mart('i42_closed', 'ADMIN_INTEGRATION_MANAGE', false, true, true);
  m_draft   := pg_temp.make_mart('i42_draft', 'REPORT_VIEW', false, false, true);
  m_notable := pg_temp.make_mart('i42_notable', 'REPORT_VIEW', false, true, false);
  m_off     := pg_temp.make_mart('i42_off', 'REPORT_VIEW', false, true, true);
  m_del     := pg_temp.make_mart('i42_del', 'REPORT_VIEW', false, true, true);
  UPDATE meta.dm_mart SET is_active = false WHERE mart_id = m_off;
  UPDATE meta.dm_mart SET deleted_at = clock_timestamp(), deleted_by_user_id = 900001 WHERE mart_id = m_del;
  -- The AI whitelist knows only the AI mart; a stale active whitelist row of the mart without AI must not matter.
  DELETE FROM meta.ai_report_object WHERE schema_name = 'dm' AND object_name LIKE 'i42\_%';

  SELECT array_agg(l.object_id ORDER BY l.object_id) INTO v_list FROM app.mart_view_list(b) l
   WHERE l.object_name LIKE 'i42\_%';
  PERFORM pg_temp.ok('K02 list: published marts with and without the AI flag, numbers = mart_id, schema dm',
    v_list = ARRAY[m_noai, m_ai]
    AND EXISTS (SELECT 1 FROM app.mart_view_list(b) l WHERE l.object_id = m_noai AND l.object_name = 'i42_noai'
                 AND l.schema_name = 'dm' AND l.title = 'I42 i42_noai'));
  PERFORM pg_temp.ok('K03 list: no closed, draft-only, table-less, inactive or deleted mart',
    NOT EXISTS (SELECT 1 FROM app.mart_view_list(b) l
                 WHERE l.object_id IN (m_closed, m_draft, m_notable, m_off, m_del)));
  PERFORM pg_temp.expect_fail('K04 list without REPORT_VIEW', format('SELECT * FROM app.mart_view_list(%L)', d));

  SELECT * INTO r FROM app.mart_view_begin(b, m_noai, '{"action": "VIEW", "filters": [{"column": "x", "op": "eq", "value": "1"}], "mart_id": -5}');
  q_view := r.request_id;
  PERFORM pg_temp.ok('K05 begin VIEW of a mart without AI: allowed, table, RUNNING row, mart in view_detail (set by the database)',
    r.is_allowed AND r.schema_name = 'dm' AND r.object_name = 'i42_noai'
    AND EXISTS (SELECT 1 FROM app.ai_request_log l WHERE l.request_id = q_view AND l.request_kind = 'MART_VIEW'
                 AND l.status = 'RUNNING' AND l.user_id = 900001 AND l.object_ids IS NULL
                 AND (l.view_detail->>'mart_id')::bigint = m_noai AND l.view_detail->>'mart_code' = 'i42_noai'
                 AND l.view_detail->'filters'->0->>'column' = 'x' AND l.question = 'I42 i42_noai'));

  SELECT * INTO r FROM app.mart_view_begin(b, m_closed, '{"action": "EXPORT", "format": "CSV"}');
  PERFORM pg_temp.ok('K06 begin on a mart without the permission: DENIED row, no table',
    NOT r.is_allowed AND r.schema_name IS NULL AND r.object_name IS NULL
    AND EXISTS (SELECT 1 FROM app.ai_request_log l WHERE l.request_id = r.request_id AND l.status = 'DENIED'
                 AND l.result_code = 'AI_OBJECT_NOT_ALLOWED' AND l.finished_at IS NOT NULL));

  PERFORM pg_temp.expect_fail('K07a unknown mart', format('SELECT * FROM app.mart_view_begin(%L, -1, %L)', b, '{"action": "VIEW"}'));
  PERFORM pg_temp.expect_fail('K07b draft-only mart', format('SELECT * FROM app.mart_view_begin(%L, %s, %L)', b, m_draft, '{"action": "VIEW"}'));
  PERFORM pg_temp.expect_fail('K07c mart without its table', format('SELECT * FROM app.mart_view_begin(%L, %s, %L)', b, m_notable, '{"action": "VIEW"}'));
  PERFORM pg_temp.expect_fail('K07d inactive mart', format('SELECT * FROM app.mart_view_begin(%L, %s, %L)', b, m_off, '{"action": "VIEW"}'));
  PERFORM pg_temp.expect_fail('K07e deleted mart', format('SELECT * FROM app.mart_view_begin(%L, %s, %L)', b, m_del, '{"action": "VIEW"}'));
  PERFORM pg_temp.expect_fail('K07f invalid view detail', format('SELECT * FROM app.mart_view_begin(%L, %s, %L)', b, m_noai, '{"x": 1}'));
  PERFORM pg_temp.ok('K07 begin: not found / invalid is rejected', true);

  PERFORM app.mart_view_finish(b, q_view, 'OK', NULL, 5, NULL);
  SELECT * INTO r FROM app.mart_view_continue(b, q_view);
  PERFORM pg_temp.ok('K08 continue: own finished view of a mart without AI, table and filters returned',
    r.is_allowed AND r.schema_name = 'dm' AND r.object_name = 'i42_noai' AND r.view_detail->'filters'->0->>'value' = '1');
  PERFORM pg_temp.expect_fail('K09 continue of another user''s view', format('SELECT * FROM app.mart_view_continue(%L, %s)', c, q_view));

  -- R3: the mart closed after the view was opened.
  UPDATE meta.dm_mart SET required_permission_code = 'ADMIN_INTEGRATION_MANAGE' WHERE mart_id = m_noai;
  SELECT * INTO r FROM app.mart_view_continue(b, q_view);
  PERFORM pg_temp.ok('K10a continue after the permission changed: not allowed', NOT r.is_allowed AND r.object_name IS NULL AND r.view_detail IS NULL);
  UPDATE meta.dm_mart SET required_permission_code = 'REPORT_VIEW', is_active = false WHERE mart_id = m_noai;
  SELECT * INTO r FROM app.mart_view_continue(b, q_view);
  PERFORM pg_temp.ok('K10b continue after the mart was switched off: not allowed', NOT r.is_allowed AND r.object_name IS NULL);
  UPDATE meta.dm_mart SET is_active = true WHERE mart_id = m_noai;

  -- A view opened before 042 (whitelist number in object_ids, no mart_id in view_detail) is not continued.
  INSERT INTO app.ai_request_log (user_id, username, request_kind, question, view_detail, status, object_ids, row_count,
                                  finished_at)
  VALUES (900001, 'i42', 'MART_VIEW', 'old', '{"action": "VIEW"}', 'OK', ARRAY[m_noai], 1, clock_timestamp())
  RETURNING request_id INTO q_old;
  PERFORM pg_temp.expect_fail('K11 continue of a view of 022', format('SELECT * FROM app.mart_view_continue(%L, %s)', b, q_old));

  -- The AI flag changes nothing for "Reporting".
  UPDATE meta.dm_mart SET ai_enabled = NOT ai_enabled WHERE mart_id IN (m_noai, m_ai);
  SELECT array_agg(l.object_id ORDER BY l.object_id) INTO v_list FROM app.mart_view_list(b) l
   WHERE l.object_name LIKE 'i42\_%';
  PERFORM pg_temp.ok('K12 the AI flag does not change the list', v_list = ARRAY[m_noai, m_ai]);
END
$t$;

SELECT 'ALL_TESTS_PASS' AS result;
ROLLBACK;
