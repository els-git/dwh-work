-- I29 test of 045: start value of the first incremental read (initial_watermark) in the version.
-- One transaction, ROLLED BACK; session advisory locks released explicitly at the end.
-- For E0 (sandbox with fixtures) and E1 (restored copy), never the working dwh.
-- app.integration_admin_session_user() is replaced inside the transaction (as in 008/010/011).
-- Run as the schema owner: psql -v ON_ERROR_STOP=1 -f 045_initial_watermark_test.sql
-- Expected last line: ALL_TESTS_PASS (labels I01-I10: 10 checks).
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

-- Test objects: meta.source_object has more columns in dwh than in the E0 fixture,
-- so the INSERT fills every NOT NULL column without a default by name or type.
CREATE FUNCTION pg_temp.make_object(p_system bigint, p_name text, p_active boolean) RETURNS bigint
LANGUAGE plpgsql AS $fn$
DECLARE
  cols text := 'source_system_id, source_schema, source_object, is_active';
  vals text := format('%s, %L, %L, %L', p_system, 'i29_test', p_name, p_active);
  a record;
  v bigint;
BEGIN
  FOR a IN SELECT att.attname, format_type(att.atttypid, att.atttypmod) AS typ
             FROM pg_attribute att
            WHERE att.attrelid = 'meta.source_object'::regclass AND att.attnum > 0 AND NOT att.attisdropped
              AND att.attnotnull AND att.attidentity = '' AND att.attgenerated = ''
              AND NOT EXISTS (SELECT 1 FROM pg_attrdef d WHERE d.adrelid = att.attrelid AND d.adnum = att.attnum)
              AND att.attname NOT IN ('source_object_id', 'source_system_id', 'source_schema', 'source_object', 'is_active')
  LOOP
    cols := cols || ', ' || quote_ident(a.attname);
    vals := vals || ', ' || CASE
      WHEN a.attname = 'object_type' THEN quote_literal('TABLE')
      WHEN a.attname = 'load_strategy' THEN quote_literal('FULL')
      WHEN a.typ IN ('integer', 'bigint', 'smallint', 'numeric') THEN '100'
      WHEN a.typ = 'boolean' THEN 'false'
      WHEN a.typ LIKE 'timestamp%' OR a.typ = 'date' THEN 'now()'
      WHEN a.typ = 'jsonb' OR a.typ = 'json' THEN quote_literal('{}')
      ELSE quote_literal('i29t_' || p_system || '_' || p_name) END;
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
      v := CASE p_token_hash WHEN repeat('a', 64) THEN %s WHEN repeat('b', 64) THEN 999999999 END;
      IF v IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
      PERFORM set_config('dwh.actor_user_id', v::text, true);
      PERFORM set_config('dwh.security_source', 'INTEGRATION_CONTROL', true);
      RETURN v;
    END; $b$ $f$, v_admin);
END
$setup$;

CREATE FUNCTION pg_temp.cfg(p_table text, p_fields jsonb, p_key jsonb) RETURNS jsonb
LANGUAGE sql AS $fn$ SELECT jsonb_build_object('target_schema', 'stg', 'target_table', p_table, 'fields', p_fields, 'key', p_key) $fn$;

CREATE FUNCTION pg_temp.fld(p_target text, p_source text, p_policy text DEFAULT 'AUTHORITATIVE', p_null boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql AS $fn$
  SELECT jsonb_build_object('target_column', p_target, 'source_column', p_source, 'source_type', 'BIGINT',
    'target_type', 'BIGINT', 'conversion', 'NONE', 'write_policy', p_policy, 'allow_explicit_null', p_null) $fn$;

-- A source with a connection (status READY or DISABLED) and a published object over a stg table.
CREATE FUNCTION pg_temp.source(p_code text, p_status text) RETURNS bigint
LANGUAGE plpgsql AS $fn$
DECLARE v bigint;
BEGIN
  INSERT INTO meta.source_system(code, name, source_type, description, is_active, created_at, updated_at)
  VALUES (p_code, 'I29 test source', 'POSTGRESQL', NULL, true, now(), now()) RETURNING source_system_id INTO v;
  INSERT INTO meta.source_connection(source_system_id, source_kind, connection_config, status, created_by, updated_by,
      last_test_at, last_test_ok, last_test_code, last_test_by)
  VALUES (v, 'DATABASE', '{"host": "db", "port": 5432, "database": "src", "username": "reader"}', p_status, 1, 1,
      now(), true, 'OK', 1);
  RETURN v;
END
$fn$;

CREATE FUNCTION pg_temp.f(p_col text, p_type text) RETURNS jsonb
LANGUAGE sql AS $fn$
  SELECT jsonb_build_object('target_column', p_col, 'source_column', p_col, 'source_type', p_type,
    'target_type', p_type, 'conversion', 'NONE', 'write_policy', 'AUTHORITATIVE', 'allow_explicit_null', false) $fn$;

CREATE FUNCTION pg_temp.doc(p_strategy jsonb) RETURNS jsonb
LANGUAGE sql AS $fn$
  SELECT jsonb_build_object('target_schema', 'stg', 'target_table', 'i29_test_t',
    'fields', jsonb_build_array(pg_temp.f('id', 'BIGINT'), pg_temp.f('changed_at', 'TIMESTAMP'),
                                pg_temp.f('day', 'DATE'), pg_temp.f('moment', 'TIMESTAMPTZ'), pg_temp.f('seq', 'BIGINT')),
    'key', '["id"]'::jsonb) || p_strategy $fn$;

CREATE FUNCTION pg_temp.try_publish(p_label text, p_object bigint, p_rev integer, p_strategy jsonb) RETURNS integer
LANGUAGE plpgsql AS $fn$
DECLARE rev integer;
BEGIN
  rev := app.integration_object_config_save_draft(repeat('a', 64), p_object, p_rev, pg_temp.doc(p_strategy));
  PERFORM app.integration_object_config_record_validation(repeat('a', 64), p_object, rev, true, '[]');
  PERFORM pg_temp.expect_fail(p_label,
    format('SELECT app.integration_object_config_publish(%L, %s, %s)', repeat('a', 64), p_object, rev));
  RETURN rev;
END
$fn$;

DO $t$
DECLARE
  tok text := repeat('a', 64);
  src bigint;
  o1 bigint;
  o2 bigint;
  rev integer;
  vid bigint;
  j jsonb;
BEGIN
  src := pg_temp.source('I29_TEST_PG', 'READY');
  o1 := pg_temp.make_object(src, 'events', true);
  o2 := pg_temp.make_object(src, 'numbers', true);
  CREATE TABLE stg.i29_test_t (id bigint PRIMARY KEY, changed_at timestamp, day date, moment timestamptz, seq bigint);
  CREATE TABLE stg.i29_test_n (LIKE stg.i29_test_t INCLUDING ALL);

  rev := app.integration_object_config_save_draft(tok, o1, NULL,
    pg_temp.doc('{"load_strategy": "INCREMENTAL", "change_column": "changed_at", "overlap_minutes": 5}'));
  SELECT version_id INTO vid FROM meta.object_config_version WHERE source_object_id = o1 AND status = 'DRAFT';
  PERFORM pg_temp.ok('I01 without a start value the strategy is the same as in 011 (hashes unchanged)',
    meta.object_config_definition(vid) -> 'strategy' = '{"load_strategy": "INCREMENTAL", "change_column": "changed_at", "overlap_minutes": 5, "delete_flag_column": null}'::jsonb);
  rev := app.integration_object_config_save_draft(tok, o1, rev,
    pg_temp.doc('{"load_strategy": "INCREMENTAL", "change_column": "changed_at", "initial_watermark": " 2025-01-01 "}'));
  PERFORM pg_temp.ok('I02 draft stores the start value (trimmed) and the definition carries it',
    (SELECT initial_watermark FROM meta.object_config_version WHERE version_id = vid) = '2025-01-01'
    AND meta.object_config_definition(vid) #>> '{strategy,initial_watermark}' = '2025-01-01');
  rev := pg_temp.try_publish('I03 start value with the FULL strategy rejected', o1, rev,
    '{"load_strategy": "FULL", "initial_watermark": "2025-01-01"}');
  rev := pg_temp.try_publish('I04 TIMESTAMP start value that is not a date rejected', o1, rev,
    '{"load_strategy": "INCREMENTAL", "change_column": "changed_at", "initial_watermark": "2025-13-01"}');
  rev := pg_temp.try_publish('I05 TIMESTAMPTZ start value without an offset rejected', o1, rev,
    '{"load_strategy": "INCREMENTAL", "change_column": "moment", "initial_watermark": "2025-01-01 00:00"}');
  rev := pg_temp.try_publish('I06 DATE start value with a time rejected', o1, rev,
    '{"load_strategy": "INCREMENTAL", "change_column": "day", "initial_watermark": "2025-01-01 10:00"}');
  rev := pg_temp.try_publish('I07 BIGINT start value with a fraction rejected', o1, rev,
    '{"load_strategy": "INCREMENTAL", "change_column": "seq", "initial_watermark": "12.5"}');
  PERFORM pg_temp.expect_fail('I08 start value longer than 100 characters rejected',
    format('SELECT app.integration_object_config_save_draft(%L, %s, %s, %L)', tok, o1, rev,
           pg_temp.doc(jsonb_build_object('load_strategy', 'INCREMENTAL', 'change_column', 'changed_at',
                                          'initial_watermark', repeat('1', 101)))));
  rev := app.integration_object_config_save_draft(tok, o1, rev,
    pg_temp.doc('{"load_strategy": "INCREMENTAL", "change_column": "moment", "initial_watermark": "2025-01-01 00:00+04"}'));
  PERFORM app.integration_object_config_record_validation(tok, o1, rev, true, '[]');
  PERFORM app.integration_object_config_publish(tok, o1, rev);
  j := etl.object_run_begin(o1);
  PERFORM pg_temp.ok('I09 published: the first run has no watermark and gets the start value in the definition',
    j -> 'watermark' = 'null'::jsonb AND j #>> '{definition,strategy,initial_watermark}' = '2025-01-01 00:00+04');
  PERFORM pg_advisory_unlock_all();
  rev := app.integration_object_config_save_draft(tok, o2, NULL,
    pg_temp.doc('{"load_strategy": "INCREMENTAL", "change_column": "seq", "initial_watermark": "-5", "target_table": "i29_test_n"}'));
  PERFORM app.integration_object_config_record_validation(tok, o2, rev, true, '[]');
  PERFORM app.integration_object_config_publish(tok, o2, rev);
  rev := app.integration_object_config_save_draft(tok, o2, NULL,
    pg_temp.doc('{"load_strategy": "INCREMENTAL", "change_column": "day", "initial_watermark": "2024-12-31", "target_table": "i29_test_n"}'));
  PERFORM app.integration_object_config_record_validation(tok, o2, rev, true, '[]');
  PERFORM app.integration_object_config_publish(tok, o2, rev);
  PERFORM pg_temp.ok('I10 BIGINT and DATE start values published as new versions',
    (SELECT count(*) FROM meta.object_config_version WHERE source_object_id = o2 AND status <> 'DRAFT'
       AND initial_watermark IN ('-5', '2024-12-31')) = 2);
  PERFORM pg_advisory_unlock_all();
END
$t$;

SELECT 'ALL_TESTS_PASS' AS result;
ROLLBACK;
