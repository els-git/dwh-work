-- I12-08 test of 040: events of the button "Create folder". One transaction, ROLLED BACK.
-- For E0 (sandbox) and E1 (restored copy), never the working dwh. app.integration_admin_session_user() is
-- replaced inside the transaction (as in 008-039). Test rows are made from the required columns of the catalog.
-- Run as the owner: psql -v ON_ERROR_STOP=1 -f <this file>. Expected last line: ALL_TESTS_PASS (labels G01-G08).
BEGIN;

CREATE FUNCTION pg_temp.expect_fail(label text, stmt text, fragment text) RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF position(fragment IN SQLERRM) = 0 THEN
      RAISE EXCEPTION 'FAIL %: rejected with another reason (%)', label, SQLERRM;
    END IF;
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

CREATE FUNCTION pg_temp.make_object(p_system bigint, p_type text, p_name text) RETURNS bigint
LANGUAGE plpgsql AS $fn$
DECLARE
  cols text := 'source_system_id, source_schema, source_object, object_type';
  vals text := format('%s, %L, %L, %L', p_system, 't040', p_name, p_type);
  a record;
  v bigint;
BEGIN
  FOR a IN SELECT att.attname, format_type(att.atttypid, att.atttypmod) AS typ
             FROM pg_attribute att
            WHERE att.attrelid = 'meta.source_object'::regclass AND att.attnum > 0 AND NOT att.attisdropped
              AND att.attnotnull AND att.attidentity = '' AND att.attgenerated = ''
              AND NOT EXISTS (SELECT 1 FROM pg_attrdef d WHERE d.adrelid = att.attrelid AND d.adnum = att.attnum)
              AND att.attname NOT IN ('source_object_id', 'source_system_id', 'source_schema', 'source_object', 'object_type')
  LOOP
    cols := cols || ', ' || quote_ident(a.attname);
    vals := vals || ', ' || CASE
      WHEN a.attname = 'load_strategy' THEN quote_literal('FULL')
      WHEN a.attname = 'is_active' THEN 'true'
      WHEN a.typ IN ('integer', 'bigint', 'smallint', 'numeric') THEN '100'
      WHEN a.typ = 'boolean' THEN 'false'
      WHEN a.typ LIKE 'timestamp%' OR a.typ = 'date' THEN 'now()'
      WHEN a.typ = 'jsonb' OR a.typ = 'json' THEN quote_literal('{}')
      ELSE quote_literal('t040_' || p_name) END;
  END LOOP;
  EXECUTE format('INSERT INTO meta.source_object (%s) VALUES (%s) RETURNING source_object_id', cols, vals) INTO v;
  RETURN v;
END
$fn$;

DO $setup$
DECLARE
  v_admin bigint := (SELECT user_id FROM app.user_account
                      WHERE is_active AND account_level IN ('SUPERADMIN', 'ADMIN') ORDER BY user_id LIMIT 1);
BEGIN
  IF v_admin IS NULL THEN RAISE EXCEPTION 'FAIL setup: no active admin user'; END IF;
  EXECUTE format($f$
    CREATE OR REPLACE FUNCTION app.integration_admin_session_user(p_token_hash text)
     RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'app', 'audit' AS $b$
    DECLARE v bigint;
    BEGIN
      v := CASE p_token_hash WHEN repeat('a', 64) THEN %s END;
      IF v IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
      PERFORM set_config('dwh.actor_user_id', v::text, true);
      PERFORM set_config('dwh.security_source', 'INTEGRATION_CONTROL', true);
      RETURN v;
    END; $b$ $f$, v_admin);
END
$setup$;

DO $t$
DECLARE
  a text := repeat('a', 64);
  v_src bigint;
  v_file bigint;
  v_table bigint;
  v_e1 bigint; v_e2 bigint; v_e3 bigint;
  e audit.security_event;
BEGIN
  INSERT INTO meta.source_system(code, name, source_type, description, is_active, created_at, updated_at)
  VALUES ('T040_FILES', 'test 040', 'FILE', NULL, true, now(), now()) RETURNING source_system_id INTO v_src;
  v_file := pg_temp.make_object(v_src, 'FILE', 'files');
  v_table := pg_temp.make_object(v_src, 'TABLE', 'table');

  v_e1 := app.integration_file_folder_log(a, v_file, 'requested', NULL);
  SELECT * INTO e FROM audit.security_event WHERE security_event_id = v_e1;
  PERFORM pg_temp.ok('G01 REQUESTED: FILE_FOLDER_CREATE_REQUESTED, SUCCESS, entity SOURCE_SYSTEM, folder from the code',
    e.event_type = 'FILE_FOLDER_CREATE_REQUESTED' AND e.outcome = 'SUCCESS' AND e.entity_type = 'SOURCE_SYSTEM'
    AND e.entity_key = v_src::text AND e.details ->> 'folder' = '/srv/dwh/files/T040_FILES'
    AND e.details ->> 'source_code' = 'T040_FILES');
  v_e2 := app.integration_file_folder_log(a, v_file, 'CREATED');
  SELECT * INTO e FROM audit.security_event WHERE security_event_id = v_e2;
  PERFORM pg_temp.ok('G02 CREATED: FILE_FOLDER_CREATED, SUCCESS, no message',
    e.event_type = 'FILE_FOLDER_CREATED' AND e.outcome = 'SUCCESS' AND NOT (e.details ? 'message'));
  v_e3 := app.integration_file_folder_log(a, v_file, 'FAILED', repeat('x', 700));
  SELECT * INTO e FROM audit.security_event WHERE security_event_id = v_e3;
  PERFORM pg_temp.ok('G03 FAILED: FILE_FOLDER_CREATED, FAILURE, message cut to 500',
    e.event_type = 'FILE_FOLDER_CREATED' AND e.outcome = 'FAILURE' AND length(e.details ->> 'message') = 500);
  PERFORM pg_temp.ok('G04 actor of the session in the details',
    (e.details ->> 'actor_user_id')::bigint = app.integration_admin_session_user(a));
  PERFORM pg_temp.expect_fail('G05 unknown stage',
    format('SELECT app.integration_file_folder_log(%L, %s, %L)', a, v_file, 'DELETED'), 'Invalid folder stage');
  PERFORM pg_temp.expect_fail('G06 object that is not a file object',
    format('SELECT app.integration_file_folder_log(%L, %s, %L)', a, v_table, 'REQUESTED'), 'not a file object');
  PERFORM pg_temp.expect_fail('G07 unknown object',
    format('SELECT app.integration_file_folder_log(%L, %s, %L)', a, -1, 'REQUESTED'), 'not found');
  PERFORM pg_temp.expect_fail('G08 without an administrator session',
    format('SELECT app.integration_file_folder_log(%L, %s, %L)', repeat('b', 64), v_file, 'REQUESTED'),
    'Authentication required');
END
$t$;

SELECT 'ALL_TESTS_PASS' AS result;
ROLLBACK;
