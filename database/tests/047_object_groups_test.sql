-- I15 test of 047 (E0 sandbox, E1 copy), run after the package as the owner (dwh_admin):
--   psql -v ON_ERROR_STOP=1 -f 047_object_groups_test.sql
-- One transaction, ROLLED BACK. Inside it app.integration_run_admin_session_user() and etl.object_schedule_ready()
-- are replaced (as in the test of 032): token 'a'x64 = an active admin, 'b'x64 = refused; the test objects count as
-- READY except the one marked not ready. Requests are finished by updating the queue, as the dispatcher would.
-- Errors are compared by SQLSTATE (the server writes messages in Russian). Expected last line: ALL_TESTS_PASS (G01-G14).
BEGIN;

CREATE FUNCTION pg_temp.ok(label text, cond boolean) RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
  IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF;
  RAISE NOTICE 'PASS %', label;
END
$fn$;

CREATE FUNCTION pg_temp.err(p_sql text) RETURNS text
LANGUAGE plpgsql AS $fn$
BEGIN
  EXECUTE p_sql;
  RETURN 'NO ERROR';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || ': ' || SQLERRM;
END
$fn$;

-- one catalog row: the given values plus every other required column without a default; returns the key
CREATE FUNCTION pg_temp.make_row(p_table regclass, p_key text, p_values jsonb) RETURNS bigint
LANGUAGE plpgsql AS $fn$
DECLARE cols text := ''; vals text := ''; a record; k text; v bigint;
BEGIN
  FOR k IN SELECT jsonb_object_keys(p_values) LOOP
    cols := cols || CASE WHEN cols = '' THEN '' ELSE ', ' END || quote_ident(k);
    vals := vals || CASE WHEN vals = '' THEN '' ELSE ', ' END || coalesce(quote_literal(p_values ->> k), 'NULL');
  END LOOP;
  FOR a IN SELECT att.attname, format_type(att.atttypid, att.atttypmod) AS typ
             FROM pg_attribute att
            WHERE att.attrelid = p_table AND att.attnum > 0 AND NOT att.attisdropped
              AND att.attnotnull AND att.attidentity = '' AND att.attgenerated = ''
              AND NOT EXISTS (SELECT 1 FROM pg_attrdef d WHERE d.adrelid = att.attrelid AND d.adnum = att.attnum)
              AND NOT p_values ? att.attname::text
  LOOP
    cols := cols || ', ' || quote_ident(a.attname);
    vals := vals || ', ' || CASE
      WHEN a.attname = 'object_type' THEN quote_literal('TABLE')
      WHEN a.attname = 'load_strategy' THEN quote_literal('FULL')
      WHEN a.typ IN ('integer', 'bigint', 'smallint', 'numeric') THEN '1'
      WHEN a.typ = 'boolean' THEN 'false'
      WHEN a.typ LIKE 'timestamp%' OR a.typ = 'date' THEN 'now()'
      WHEN a.typ IN ('jsonb', 'json') THEN quote_literal('{}')
      ELSE quote_literal('i1547')
    END;
  END LOOP;
  EXECUTE format('INSERT INTO %s (%s) VALUES (%s) RETURNING %I', p_table, cols, vals, p_key) INTO v;
  RETURN v;
END
$fn$;

-- finish a queue request as the dispatcher would
CREATE FUNCTION pg_temp.finish(p_request_id bigint, p_status text, p_code text) RETURNS void
LANGUAGE sql AS $fn$
  UPDATE etl.object_run_request
     SET status = p_status, claimed_by = 'i15-test-worker', claimed_at = clock_timestamp(),
         started_at = clock_timestamp(), finished_at = clock_timestamp(), result_code = p_code,
         message = CASE WHEN p_status = 'FAILED' THEN 'i15 test failure' END
   WHERE request_id = p_request_id
$fn$;

-- the request currently queued for an object of a group run
CREATE FUNCTION pg_temp.req(p_run bigint, p_object bigint) RETURNS bigint
LANGUAGE sql AS $fn$
  SELECT request_id FROM etl.object_group_run_item WHERE group_run_id = p_run AND source_object_id = p_object
$fn$;

CREATE FUNCTION pg_temp.item(p_run bigint, p_object bigint) RETURNS text
LANGUAGE sql AS $fn$
  SELECT status FROM etl.object_group_run_item WHERE group_run_id = p_run AND source_object_id = p_object
$fn$;

CREATE FUNCTION pg_temp.run_status(p_run bigint) RETURNS text
LANGUAGE sql AS $fn$ SELECT status FROM etl.object_group_run WHERE group_run_id = p_run $fn$;

CREATE FUNCTION pg_temp.set_ready(p_ids bigint[]) RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
  EXECUTE format($f$
    CREATE OR REPLACE FUNCTION etl.object_schedule_ready(p_source_object_id bigint)
     RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $b$
      SELECT p_source_object_id = ANY (%L::bigint[]) $b$ $f$, p_ids);
END
$fn$;

DO $setup$
DECLARE
  v_admin bigint := (SELECT user_id FROM app.user_account
                      WHERE is_active AND account_level IN ('SUPERADMIN', 'ADMIN') ORDER BY user_id LIMIT 1);
  v_src bigint;
  o bigint[] := ARRAY[]::bigint[];
  i integer;
BEGIN
  IF v_admin IS NULL THEN RAISE EXCEPTION 'FAIL setup: no active admin user'; END IF;
  IF EXISTS (SELECT 1 FROM etl.object_group_run WHERE status = 'RUNNING') THEN
    RAISE EXCEPTION 'FAIL setup: running group runs exist; the test would move them';
  END IF;
  EXECUTE format($f$
    CREATE OR REPLACE FUNCTION app.integration_run_admin_session_user(p_token_hash text)
     RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'app', 'audit' AS $b$
    DECLARE v bigint;
    BEGIN
      v := CASE p_token_hash WHEN repeat('a', 64) THEN %s END;
      IF v IS NULL THEN RAISE EXCEPTION 'Integration run access denied'; END IF;
      PERFORM set_config('dwh.actor_user_id', v::text, true);
      PERFORM set_config('dwh.actor_username', 'i15-test', true);
      RETURN v;
    END; $b$ $f$, v_admin);
  v_src := pg_temp.make_row('meta.source_system', 'source_system_id',
            jsonb_build_object('code', 'I1547_SRC', 'name', 'I15 test source', 'is_active', true,
              'source_type', coalesce((SELECT source_type FROM meta.source_system ORDER BY source_system_id LIMIT 1), 'POSTGRESQL')));
  FOR i IN 1..5 LOOP
    o := o || pg_temp.make_row('meta.source_object', 'source_object_id',
           jsonb_build_object('source_system_id', v_src, 'source_schema', 'i1547', 'source_object', 'obj' || i,
                              'is_active', true));
  END LOOP;
  -- o4 is not ready
  PERFORM pg_temp.set_ready(ARRAY[o[1], o[2], o[3], o[5]]);
  PERFORM set_config('t1547.o', array_to_string(o, ','), true);
END
$setup$;

DO $t$
DECLARE
  tok text := repeat('a', 64);
  bad text := repeat('b', 64);
  o bigint[] := string_to_array(current_setting('t1547.o'), ',')::bigint[];
  members text;
  r jsonb;
  g1 bigint;
  g2 bigint;
  run bigint;
  v_req bigint;
  v_manual bigint;
  v_n integer;
  v_audit integer;
  v_sid bigint;
BEGIN
  members := format('[{"source_object_id": %s, "step_no": 2}, {"source_object_id": %s, "step_no": 1}, '
                    || '{"source_object_id": %s, "step_no": 1}, {"source_object_id": %s, "step_no": 3}]',
                    o[2], o[1], o[3], o[5]);

  PERFORM pg_temp.ok('G01 save refused: other session, bad code, no objects, an object twice, step 0, unknown object',
    pg_temp.err(format('SELECT app.object_group_save(%L, NULL, %L, %L, NULL, true, %L)', bad, 'I15_T', 'n', members)) LIKE 'P0001:%'
    AND pg_temp.err(format('SELECT app.object_group_save(%L, NULL, %L, %L, NULL, true, %L)', tok, '1BAD', 'n', members)) LIKE 'P0001:%'
    AND pg_temp.err(format('SELECT app.object_group_save(%L, NULL, %L, %L, NULL, true, %L)', tok, 'I15_T', 'n', '[]')) LIKE 'P0001:%'
    AND pg_temp.err(format('SELECT app.object_group_save(%L, NULL, %L, %L, NULL, true, %L)', tok, 'I15_T', 'n',
          format('[{"source_object_id": %s, "step_no": 1}, {"source_object_id": %s, "step_no": 2}]', o[1], o[1]))) LIKE 'P0001:%'
    AND pg_temp.err(format('SELECT app.object_group_save(%L, NULL, %L, %L, NULL, true, %L)', tok, 'I15_T', 'n',
          format('[{"source_object_id": %s, "step_no": 0}]', o[1]))) LIKE 'P0001:%'
    AND pg_temp.err(format('SELECT app.object_group_save(%L, NULL, %L, %L, NULL, true, %L)', tok, 'I15_T', 'n',
          '[{"source_object_id": 999999999999, "step_no": 1}]')) LIKE 'P0001:%'
    AND NOT EXISTS (SELECT 1 FROM meta.object_group WHERE group_code = 'I15_T'));

  SELECT count(*) INTO v_audit FROM audit.security_event WHERE event_type = 'OBJECT_GROUP_SAVED';
  r := app.object_group_save(tok, NULL, 'i15_t', 'I15 test group', 'test', true, members::jsonb);
  g1 := (r ->> 'group_id')::bigint;
  PERFORM pg_temp.ok('G02 group created: code in capitals, steps and positions by the list order, audit event',
    r ->> 'group_code' = 'I15_T' AND (r ->> 'members')::int = 4
    AND (SELECT array_agg(source_object_id ORDER BY step_no, position) FROM meta.object_group_member WHERE group_id = g1)
        = ARRAY[o[1], o[3], o[2], o[5]]
    AND (SELECT position FROM meta.object_group_member WHERE group_id = g1 AND source_object_id = o[3]) = 2
    AND (SELECT count(*) FROM audit.security_event WHERE event_type = 'OBJECT_GROUP_SAVED') = v_audit + 1
    AND pg_temp.err(format('SELECT app.object_group_save(%L, %s, %L, %L, NULL, true, %L)', tok, g1, 'OTHER', 'n', members)) LIKE 'P0001:%'
    AND pg_temp.err(format('SELECT app.object_group_save(%L, NULL, %L, %L, NULL, true, %L)', tok, 'I15_T', 'n', members)) LIKE 'P0001:%');

  r := app.object_group_save(tok, NULL, 'I15_T2', 'Group with a not ready object', NULL, true,
         format('[{"source_object_id": %s, "step_no": 1}, {"source_object_id": %s, "step_no": 1}]', o[1], o[4])::jsonb);
  g2 := (r ->> 'group_id')::bigint;
  PERFORM pg_temp.ok('G03 start refused: other session, unknown kind, an object not ready, inactive group',
    pg_temp.err(format('SELECT app.object_group_run_start(%L, %s, %L)', bad, g1, 'RUN')) LIKE 'P0001:%'
    AND pg_temp.err(format('SELECT app.object_group_run_start(%L, %s, %L)', tok, g1, 'CONTINUE_ODS')) LIKE 'P0001:%'
    AND pg_temp.err(format('SELECT app.object_group_run_start(%L, %s, %L)', tok, g2, 'RUN')) LIKE '%obj4%'
    AND NOT EXISTS (SELECT 1 FROM etl.object_group_run WHERE group_id = g2));
  PERFORM app.object_group_save(tok, g2, NULL, 'Group with a not ready object', NULL, false,
         format('[{"source_object_id": %s, "step_no": 1}]', o[1])::jsonb);
  PERFORM pg_temp.ok('G03b inactive group cannot be started',
    pg_temp.err(format('SELECT app.object_group_run_start(%L, %s, %L)', tok, g2, 'RUN')) LIKE 'P0001:%');

  run := app.object_group_run_start(tok, g1, 'RUN');
  PERFORM pg_temp.ok('G04 run started: RUNNING, 4 PENDING items, no request yet; a second start is refused',
    pg_temp.run_status(run) = 'RUNNING'
    AND (SELECT count(*) FROM etl.object_group_run_item WHERE group_run_id = run AND status = 'PENDING') = 4
    AND NOT EXISTS (SELECT 1 FROM etl.object_run_request WHERE trigger_kind = 'GROUP' AND source_object_id = ANY (o))
    AND pg_temp.err(format('SELECT app.object_group_run_start(%L, %s, %L)', tok, g1, 'RUN')) LIKE 'P0001:%'
    AND EXISTS (SELECT 1 FROM audit.security_event WHERE event_type = 'OBJECT_GROUP_RUN_STARTED'
                 AND entity_key = 'I15_T' AND (details ->> 'group_run_id')::bigint = run));

  v_n := etl.object_group_advance('i15-test-worker');
  v_req := pg_temp.req(run, o[1]);
  PERFORM pg_temp.ok('G05 advance queues the first object (step 1, position 1) as a GROUP request; nothing more until it ends',
    v_n = 1 AND pg_temp.item(run, o[1]) = 'QUEUED'
    AND (SELECT trigger_kind = 'GROUP' AND run_kind = 'RUN' AND status = 'QUEUED' AND requested_by_username = 'i15-test'
           AND schedule_id IS NULL AND group_run_item_id IS NOT NULL FROM etl.object_run_request WHERE request_id = v_req)
    AND pg_temp.item(run, o[3]) = 'PENDING'
    AND etl.object_group_advance('i15-test-worker') = 0);

  PERFORM pg_temp.finish(v_req, 'SUCCESS', NULL);
  v_n := etl.object_group_advance('i15-test-worker');
  PERFORM pg_temp.ok('G06 success of the first object: the next of the same step is queued',
    v_n = 1 AND pg_temp.item(run, o[1]) = 'SUCCESS' AND pg_temp.item(run, o[3]) = 'QUEUED'
    AND pg_temp.item(run, o[2]) = 'PENDING');

  -- G4: o2 (step 2) is busy with a manual request when the group reaches it
  INSERT INTO etl.object_run_request(source_object_id, run_kind, requested_by_user_id, requested_by_username)
  VALUES (o[2], 'RUN', 1, 'someone') RETURNING request_id INTO v_manual;
  PERFORM pg_temp.finish(pg_temp.req(run, o[3]), 'SUCCESS', NULL);
  v_n := etl.object_group_advance('i15-test-worker');
  PERFORM pg_temp.ok('G07 a busy object is waited for: WAITING, no second request; queued when the other request ends',
    v_n = 0 AND pg_temp.item(run, o[2]) = 'WAITING' AND pg_temp.req(run, o[2]) IS NULL
    AND (SELECT count(*) FROM etl.object_run_request WHERE source_object_id = o[2]) = 1);
  PERFORM pg_temp.finish(v_manual, 'SUCCESS', NULL);
  v_n := etl.object_group_advance('i15-test-worker');
  PERFORM pg_temp.ok('G07b the waited object is queued after the other request',
    v_n = 1 AND pg_temp.item(run, o[2]) = 'QUEUED' AND pg_temp.req(run, o[2]) <> v_manual);

  PERFORM pg_temp.finish(pg_temp.req(run, o[2]), 'FAILED', 'DATABASE_ERROR');
  v_n := etl.object_group_advance('i15-test-worker');
  PERFORM pg_temp.ok('G08 an error stops the run: item FAILED with the code, later objects NOT_RUN, run FAILED, audit',
    v_n = 0 AND pg_temp.item(run, o[2]) = 'FAILED' AND pg_temp.item(run, o[5]) = 'NOT_RUN'
    AND pg_temp.run_status(run) = 'FAILED'
    AND (SELECT result_code FROM etl.object_group_run_item WHERE group_run_id = run AND source_object_id = o[2]) = 'DATABASE_ERROR'
    AND (SELECT message LIKE '%obj2%DATABASE_ERROR%' AND finished_at IS NOT NULL FROM etl.object_group_run WHERE group_run_id = run)
    AND EXISTS (SELECT 1 FROM audit.security_event WHERE event_type = 'OBJECT_GROUP_RUN_FINISHED' AND outcome = 'FAILURE'
                 AND (details ->> 'group_run_id')::bigint = run));

  PERFORM pg_temp.ok('G09 continue refused for another session; stop refused for a finished run',
    pg_temp.err(format('SELECT app.object_group_run_resume(%L, %s)', bad, run)) LIKE 'P0001:%'
    AND pg_temp.err(format('SELECT app.object_group_run_stop(%L, %s)', tok, run)) LIKE 'P0001:%');
  r := app.object_group_run_resume(tok, run);
  PERFORM pg_temp.ok('G09b continue from the failed object: failed and not run objects PENDING, done ones kept',
    (r ->> 'items')::int = 2 AND pg_temp.run_status(run) = 'RUNNING'
    AND pg_temp.item(run, o[1]) = 'SUCCESS' AND pg_temp.item(run, o[2]) = 'PENDING' AND pg_temp.item(run, o[5]) = 'PENDING'
    AND (SELECT resumed_count = 1 AND finished_at IS NULL FROM etl.object_group_run WHERE group_run_id = run));
  v_n := etl.object_group_advance('i15-test-worker');
  PERFORM pg_temp.ok('G09c the failed object is repeated (attempt 2)',
    v_n = 1 AND pg_temp.item(run, o[2]) = 'QUEUED'
    AND (SELECT attempts FROM etl.object_group_run_item WHERE group_run_id = run AND source_object_id = o[2]) = 2);
  PERFORM pg_temp.finish(pg_temp.req(run, o[2]), 'SUCCESS', NULL);
  PERFORM etl.object_group_advance('i15-test-worker');
  PERFORM pg_temp.finish(pg_temp.req(run, o[5]), 'SUCCESS', NULL);
  PERFORM etl.object_group_advance('i15-test-worker');
  PERFORM pg_temp.ok('G09d all objects done: run SUCCESS; a successful run cannot be continued',
    pg_temp.run_status(run) = 'SUCCESS'
    AND (SELECT count(*) FROM etl.object_group_run_item WHERE group_run_id = run AND status = 'SUCCESS') = 4
    AND pg_temp.err(format('SELECT app.object_group_run_resume(%L, %s)', tok, run)) LIKE 'P0001:%');

  -- G10: stop while the first object is loading, then stop with nothing queued
  run := app.object_group_run_start(tok, g1, 'FULL_RERUN');
  PERFORM etl.object_group_advance('i15-test-worker');
  r := app.object_group_run_stop(tok, run);
  PERFORM pg_temp.ok('G10 stop: the loading object finishes, the others NOT_RUN, run still RUNNING',
    NOT (r ->> 'stopped')::boolean AND pg_temp.run_status(run) = 'RUNNING' AND pg_temp.item(run, o[1]) = 'QUEUED'
    AND pg_temp.item(run, o[3]) = 'NOT_RUN' AND pg_temp.item(run, o[5]) = 'NOT_RUN'
    AND (SELECT run_kind FROM etl.object_run_request WHERE request_id = pg_temp.req(run, o[1])) = 'FULL_RERUN');
  PERFORM pg_temp.finish(pg_temp.req(run, o[1]), 'SUCCESS', NULL);
  v_n := etl.object_group_advance('i15-test-worker');
  PERFORM pg_temp.ok('G10b after the loading object: run CANCELLED, nothing more queued',
    v_n = 0 AND pg_temp.run_status(run) = 'CANCELLED' AND pg_temp.item(run, o[1]) = 'SUCCESS');
  run := app.object_group_run_start(tok, g1, 'RUN');
  r := app.object_group_run_stop(tok, run);
  PERFORM pg_temp.ok('G10c stop with nothing queued: CANCELLED at once',
    (r ->> 'stopped')::boolean AND pg_temp.run_status(run) = 'CANCELLED'
    AND (SELECT count(*) FROM etl.object_group_run_item WHERE group_run_id = run AND status = 'NOT_RUN') = 4);

  -- G11: an object stops being ready during the run
  run := app.object_group_run_start(tok, g1, 'RUN');
  PERFORM pg_temp.set_ready(ARRAY[o[2], o[3], o[5]]);
  v_n := etl.object_group_advance('i15-test-worker');
  PERFORM pg_temp.ok('G11 an object not ready during the run: FAILED OBJECT_NOT_READY, run FAILED; continue refused while not ready',
    v_n = 0 AND pg_temp.item(run, o[1]) = 'FAILED' AND pg_temp.run_status(run) = 'FAILED'
    AND (SELECT result_code FROM etl.object_group_run_item WHERE group_run_id = run AND source_object_id = o[1]) = 'OBJECT_NOT_READY'
    AND pg_temp.err(format('SELECT app.object_group_run_resume(%L, %s)', tok, run)) LIKE '%obj1%');
  PERFORM pg_temp.set_ready(ARRAY[o[1], o[2], o[3], o[5]]);

  -- G12: schedule of a group
  PERFORM pg_temp.ok('G12 schedule refused: other session, minutes below 15, bad time',
    pg_temp.err(format('SELECT app.object_group_schedule_save(%L, %s, true, %L, 30, NULL, NULL, %L)', bad, g1, 'EVERY_MINUTES', 'RUN')) LIKE 'P0001:%'
    AND pg_temp.err(format('SELECT app.object_group_schedule_save(%L, %s, true, %L, 5, NULL, NULL, %L)', tok, g1, 'EVERY_MINUTES', 'RUN')) LIKE 'P0001:%'
    AND pg_temp.err(format('SELECT app.object_group_schedule_save(%L, %s, true, %L, NULL, %L, NULL, %L)', tok, g1, 'DAILY', '24:00', 'RUN')) LIKE 'P0001:%'
    AND pg_temp.err(format('SELECT app.object_group_schedule_save(%L, %s, true, %L, NULL, %L, NULL, %L)', tok, g2, 'DAILY', '03:00', 'RUN')) LIKE 'P0001:%');
  r := app.object_group_schedule_save(tok, g1, true, 'EVERY_MINUTES', 15, NULL, NULL, 'RUN');
  v_sid := (r ->> 'schedule_id')::bigint;
  UPDATE etl.object_group_schedule SET next_run_at = clock_timestamp() - interval '2 hours' WHERE schedule_id = v_sid;
  v_n := etl.object_group_schedule_fire('i15-test-worker');
  SELECT group_run_id INTO run FROM etl.object_group_run WHERE group_id = g1 AND trigger_kind = 'SCHEDULED';
  PERFORM pg_temp.ok('G12b due schedule: one SCHEDULED run by the owner, event STARTED, next run after now',
    v_n = 1 AND run IS NOT NULL AND pg_temp.run_status(run) = 'RUNNING'
    AND (SELECT requested_by_username = 'i15-test' AND schedule_id = v_sid FROM etl.object_group_run WHERE group_run_id = run)
    AND EXISTS (SELECT 1 FROM etl.object_group_schedule_event WHERE schedule_id = v_sid AND event = 'STARTED' AND group_run_id = run)
    AND (SELECT next_run_at > clock_timestamp() FROM etl.object_group_schedule WHERE schedule_id = v_sid)
    AND etl.object_group_schedule_fire('i15-test-worker') = 0);
  UPDATE etl.object_group_schedule SET next_run_at = clock_timestamp() - interval '1 minute' WHERE schedule_id = v_sid;
  v_n := etl.object_group_schedule_fire('i15-test-worker');
  PERFORM pg_temp.ok('G12c the group still runs: skipped and recorded',
    v_n = 0 AND (SELECT count(*) FROM etl.object_group_run WHERE group_id = g1 AND trigger_kind = 'SCHEDULED') = 1
    AND EXISTS (SELECT 1 FROM etl.object_group_schedule_event WHERE schedule_id = v_sid AND event = 'SKIPPED_BUSY'));
  PERFORM app.object_group_run_stop(tok, run);
  PERFORM app.object_group_save(tok, g1, NULL, 'I15 test group', 'test', false, members::jsonb);
  UPDATE etl.object_group_schedule SET next_run_at = clock_timestamp() - interval '1 minute' WHERE schedule_id = v_sid;
  v_n := etl.object_group_schedule_fire('i15-test-worker');
  PERFORM pg_temp.ok('G12d inactive group: skipped as not ready',
    v_n = 0 AND EXISTS (SELECT 1 FROM etl.object_group_schedule_event WHERE schedule_id = v_sid AND event = 'SKIPPED_NOT_READY'));
  PERFORM app.object_group_save(tok, g1, NULL, 'I15 test group', 'test', true, members::jsonb);

  r := app.object_group_list(tok);
  PERFORM pg_temp.ok('G13 list: members in order with readiness, schedule, runs with items and labels; other session refused',
    r ->> 'time_zone' = 'Asia/Baku'
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'groups') x WHERE (x ->> 'group_id')::bigint = g1
                 AND (x -> 'members' -> 0 ->> 'source_object_id')::bigint = o[1]
                 AND (x -> 'members' -> 2 ->> 'step_no')::int = 2
                 AND x -> 'schedule' ->> 'frequency' = 'EVERY_MINUTES'
                 AND jsonb_array_length(x -> 'runs') = 5
                 AND x -> 'runs' -> 0 -> 'items' -> 0 ->> 'label' = 'I1547_SRC.i1547.obj1'
                 AND jsonb_array_length(x -> 'events') >= 3)
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'groups') x WHERE (x ->> 'group_id')::bigint = g2
                 AND NOT (x ->> 'is_active')::boolean)
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'objects') x WHERE (x ->> 'source_object_id')::bigint = o[4]
                 AND NOT (x ->> 'ready')::boolean)
    AND pg_temp.err(format('SELECT app.object_group_list(%L)', bad)) LIKE 'P0001:%');

  PERFORM pg_temp.ok('G14 queue: GROUP needs an item, other kinds must not have one; rights of dwh_app and dwh_etl',
    pg_temp.err(format('INSERT INTO etl.object_run_request(source_object_id, run_kind, requested_by_user_id, '
          || 'requested_by_username, trigger_kind) VALUES (%s, %L, 1, %L, %L)', o[5], 'RUN', 'x', 'GROUP')) LIKE '23514:%'
    AND pg_temp.err(format('INSERT INTO etl.object_run_request(source_object_id, run_kind, requested_by_user_id, '
          || 'requested_by_username, group_run_item_id) VALUES (%s, %L, 1, %L, %s)', o[5], 'RUN', 'x',
          (SELECT min(item_id) FROM etl.object_group_run_item WHERE group_run_id = run))) LIKE '23514:%'
    AND has_function_privilege('dwh_app', 'app.object_group_list(text)', 'EXECUTE')
    AND has_function_privilege('dwh_app', 'app.object_group_run_start(text,bigint,text)', 'EXECUTE')
    AND NOT has_function_privilege('dwh_app', 'etl.object_group_advance(text)', 'EXECUTE')
    AND has_function_privilege('dwh_etl', 'etl.object_group_advance(text)', 'EXECUTE')
    AND has_function_privilege('dwh_etl', 'etl.object_group_schedule_fire(text)', 'EXECUTE')
    AND NOT has_function_privilege('dwh_etl', 'app.object_group_save(text,bigint,text,text,text,boolean,jsonb)', 'EXECUTE')
    AND NOT has_table_privilege('dwh_etl', 'etl.object_group_run', 'SELECT')
    AND NOT has_table_privilege('dwh_app', 'meta.object_group', 'SELECT'));
END
$t$;

ROLLBACK;
SELECT 'ALL_TESTS_PASS' AS result;
