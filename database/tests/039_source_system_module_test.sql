-- I13-16 test of 039: module of a source system. One transaction, ROLLED BACK.
-- For E0 (sandbox) and E1 (restored copy), never the working dwh. app.integration_admin_session_user() is
-- replaced inside the transaction (as in 008-028). Run as the owner: psql -v ON_ERROR_STOP=1 -f <this file>
-- Errors of the triggers are compared by SQLSTATE (the server of dwh writes its own messages in Russian).
-- Expected last line: ALL_TESTS_PASS (labels M01-M12).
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

CREATE FUNCTION pg_temp.expect_state(label text, stmt text, state text) RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> state THEN
      RAISE EXCEPTION 'FAIL %: rejected with SQLSTATE % instead of % (%)', label, SQLSTATE, state, SQLERRM;
    END IF;
    RAISE NOTICE 'PASS %: rejected, SQLSTATE %', label, SQLSTATE;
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

-- Test modules: every NOT NULL column without a default is filled by name or type (dwh has more of them than E0).
CREATE FUNCTION pg_temp.make_module(p_code text) RETURNS bigint
LANGUAGE plpgsql AS $fn$
DECLARE
  cols text := 'resource_type, resource_code, is_active';
  vals text := format('%L, %L, true', 'MODULE', p_code);
  a record;
  v bigint;
BEGIN
  FOR a IN SELECT att.attname, format_type(att.atttypid, att.atttypmod) AS typ
             FROM pg_attribute att
            WHERE att.attrelid = 'app.resource'::regclass AND att.attnum > 0 AND NOT att.attisdropped
              AND att.attnotnull AND att.attidentity = '' AND att.attgenerated = ''
              AND NOT EXISTS (SELECT 1 FROM pg_attrdef d WHERE d.adrelid = att.attrelid AND d.adnum = att.attnum)
              AND att.attname NOT IN ('resource_type', 'resource_code', 'is_active')
  LOOP
    cols := cols || ', ' || quote_ident(a.attname);
    vals := vals || ', ' || CASE
      WHEN a.attname = 'resource_id' THEN '(SELECT coalesce(max(resource_id), 0) + 1 FROM app.resource)'
      WHEN a.attname = 'is_system' THEN 'false'
      WHEN a.typ IN ('integer', 'bigint', 'smallint', 'numeric') THEN '0'
      WHEN a.typ = 'boolean' THEN 'false'
      WHEN a.typ LIKE 'timestamp%' OR a.typ = 'date' THEN 'now()'
      WHEN a.typ = 'jsonb' OR a.typ = 'json' THEN quote_literal('{}')
      ELSE quote_literal('test 039 ' || p_code) END;
  END LOOP;
  EXECUTE format('INSERT INTO app.resource (%s) VALUES (%s) RETURNING resource_id', cols, vals) INTO v;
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
  v_cdp bigint := (SELECT resource_id FROM app.resource WHERE resource_type = 'MODULE' AND resource_code = 'CDP');
  v_a bigint; v_b bigint; v_off bigint;
  v_src bigint;
BEGIN
  v_a := pg_temp.make_module('T039_A');
  v_b := pg_temp.make_module('T039_B');
  v_off := pg_temp.make_module('T039_OFF');
  UPDATE app.resource SET is_active = false WHERE resource_id = v_off;
  INSERT INTO meta.source_system(code, name, source_type, description, is_active, created_at, updated_at)
  VALUES ('T039_SRC', 'test 039', 'POSTGRESQL', NULL, true, now(), now()) RETURNING source_system_id INTO v_src;

  PERFORM pg_temp.ok('M01 every source has a module; a new source without a module gets CDP',
    NOT EXISTS (SELECT 1 FROM meta.source_system WHERE module_resource_id IS NULL)
    AND (SELECT module_resource_id FROM meta.source_system WHERE source_system_id = v_src) = v_cdp);
  PERFORM pg_temp.ok('M02 set_module to T039_A (code in any case) returns true',
    app.integration_source_system_set_module(a, v_src, ' t039_a '));
  PERFORM pg_temp.ok('M03 the source is in T039_A; the same module again: false',
    (SELECT module_resource_id FROM meta.source_system WHERE source_system_id = v_src) = v_a
    AND NOT app.integration_source_system_set_module(a, v_src, 'T039_A'));
  PERFORM pg_temp.ok('M04 audit: MODULE_CHANGED from CDP to T039_A',
    EXISTS (SELECT 1 FROM audit.security_event WHERE event_type = 'INTEGRATION_SOURCE_SYSTEM_MODULE_CHANGED'
             AND entity_key = v_src::text AND details ->> 'before' = 'CDP' AND details ->> 'after' = 'T039_A'));
  PERFORM pg_temp.expect_fail('M05 unknown module',
    format('SELECT app.integration_source_system_set_module(%L, %s, %L)', a, v_src, 'T039_NONE'), 'Invalid module');
  PERFORM pg_temp.expect_fail('M06 disabled module',
    format('SELECT app.integration_source_system_set_module(%L, %s, %L)', a, v_src, 'T039_OFF'), 'Invalid module');
  PERFORM pg_temp.expect_fail('M07 without an administrator session',
    format('SELECT app.integration_source_system_set_module(%L, %s, %L)', repeat('b', 64), v_src, 'CDP'),
    'Authentication required');
  PERFORM pg_temp.expect_state('M08 a module with sources cannot be disabled (M6)',
    format('UPDATE app.resource SET is_active = false WHERE resource_id = %s', v_a), '23503');
  UPDATE app.resource SET is_active = false WHERE resource_id = v_b;
  PERFORM pg_temp.ok('M09 a module without sources can be disabled',
    NOT (SELECT is_active FROM app.resource WHERE resource_id = v_b));
  PERFORM pg_temp.expect_state('M10 a source cannot be put into a disabled module directly',
    format('UPDATE meta.source_system SET module_resource_id = %s WHERE source_system_id = %s', v_off, v_src), '23514');
  PERFORM pg_temp.ok('M11 modules(): T039_A for the test source; options(): active modules only, with CDP',
    EXISTS (SELECT 1 FROM app.integration_source_system_modules(a) m
             WHERE m.source_system_id = v_src AND m.module_code = 'T039_A')
    AND EXISTS (SELECT 1 FROM app.integration_module_options(a) o WHERE o.module_code = 'CDP')
    AND NOT EXISTS (SELECT 1 FROM app.integration_module_options(a) o WHERE o.module_code IN ('T039_B', 'T039_OFF')));
  PERFORM app.integration_source_system_update(a, v_src, 'test 039 renamed', 'POSTGRESQL', NULL);
  PERFORM pg_temp.ok('M12 the old update function works and keeps the module',
    EXISTS (SELECT 1 FROM meta.source_system WHERE source_system_id = v_src
             AND name = 'test 039 renamed' AND module_resource_id = v_a));
END
$t$;

SELECT 'ALL_TESTS_PASS' AS result;
ROLLBACK;
