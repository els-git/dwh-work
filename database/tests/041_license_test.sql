-- I25 test of 041: license storage, events and the user limit. One transaction, ROLLED BACK.
-- For E0 (sandbox) and E1 (restored copy), never the working dwh. app.license_session_user() is replaced inside
-- the transaction after L01 (as in 008-040). Errors are compared by SQLSTATE and by our own codes.
-- Run as the owner: psql -v ON_ERROR_STOP=1 -f <this file>. Expected last line: ALL_TESTS_PASS (labels L01-L12).
BEGIN;

CREATE FUNCTION pg_temp.expect_fail(label text, stmt text, fragment text) RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF position(fragment IN SQLERRM) = 0 AND SQLSTATE <> fragment THEN
      RAISE EXCEPTION 'FAIL %: rejected with another reason (% %)', label, SQLSTATE, SQLERRM;
    END IF;
    RAISE NOTICE 'PASS %: rejected (% %)', label, SQLSTATE, SQLERRM;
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

CREATE TEMP TABLE t041 (k text PRIMARY KEY, v bigint);
INSERT INTO t041 VALUES ('events_before', (SELECT coalesce(max(security_event_id), 0) FROM audit.security_event));

-- L01: the real session check refuses a malformed token before anything else
SELECT pg_temp.expect_fail('L01', $s$SELECT app.license_reject_log('bad', 'LICENSE_FORMAT')$s$,
                           'Invalid authentication session');

DO $setup$
DECLARE
  v_admin bigint := (SELECT user_id FROM app.user_account
                      WHERE is_active AND account_level IN ('SUPERADMIN', 'ADMIN') ORDER BY user_id LIMIT 1);
BEGIN
  IF v_admin IS NULL THEN RAISE EXCEPTION 'FAIL setup: no active admin user'; END IF;
  EXECUTE format($f$
    CREATE OR REPLACE FUNCTION app.license_session_user(p_token_hash text)
     RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'app' AS $b$
    BEGIN
      IF p_token_hash = repeat('b', 64) THEN RAISE EXCEPTION 'License administration access denied'; END IF;
      IF p_token_hash IS DISTINCT FROM repeat('a', 64) THEN RAISE EXCEPTION 'Authentication required'; END IF;
      PERFORM set_config('dwh.actor_user_id', %s::text, true);
      PERFORM set_config('dwh.security_source', 'LICENSE', true);
      RETURN %s;
    END; $b$ $f$, v_admin, v_admin);
END
$setup$;

-- L02: one state row, current() returns it with no license (trial)
SELECT pg_temp.ok('L02', (SELECT count(*) = 1 AND bool_and(license_id IS NULL AND first_started_at IS NOT NULL
                                                           AND counted_users = app.license_counted_users())
                            FROM app.license_current()));

-- L03: a user that is not an administrator cannot install
SELECT pg_temp.expect_fail('L03', format($s$SELECT app.license_install(%L, 'doc', 'L-1', 'C', current_date,
  current_date + 365, 50, %L)$s$, repeat('b', 64), repeat('0', 64)), 'License administration access denied');

-- L04: install by an administrator: current, event LICENSE_INSTALLED without the file text
INSERT INTO t041 SELECT 'first', app.license_install(repeat('a', 64), '{"doc":1}', 'L-1', 'Customer', current_date,
  current_date + 365, 50, repeat('0', 64));
SELECT pg_temp.ok('L04', (SELECT is_current FROM app.license WHERE license_id = (SELECT v FROM t041 WHERE k = 'first'))
  AND EXISTS (SELECT 1 FROM audit.security_event WHERE security_event_id > (SELECT v FROM t041 WHERE k = 'events_before')
               AND event_type = 'LICENSE_INSTALLED' AND outcome = 'SUCCESS' AND entity_key = 'L-1'
               AND (details->>'max_users')::int = 50 AND NOT details ? 'document'));

-- L05: a second install leaves exactly one current license
INSERT INTO t041 SELECT 'second', app.license_install(repeat('a', 64), '{"doc":2}', 'L-2', 'Customer', current_date,
  current_date + 730, 50, repeat('1', 64));
SELECT pg_temp.ok('L05', (SELECT count(*) FROM app.license WHERE is_current) = 1
  AND NOT (SELECT is_current FROM app.license WHERE license_id = (SELECT v FROM t041 WHERE k = 'first'))
  AND (SELECT license_no FROM app.license_current()) = 'L-2');

-- L06: field checks of the table (fingerprint, users, dates)
SELECT pg_temp.expect_fail('L06', format($s$SELECT app.license_install(%L, 'doc', 'L-3', 'C', current_date,
  current_date - 1, 50, %L)$s$, repeat('a', 64), repeat('0', 64)), '23514');

-- L07: the limit: disable one counted user, set the limit to the remaining count, enabling him again is refused
INSERT INTO t041 SELECT 'u', (SELECT user_id FROM app.user_account
  WHERE is_active AND account_level <> 'SUPERADMIN' AND NOT is_system ORDER BY user_id DESC LIMIT 1);
UPDATE app.user_account SET is_active = false WHERE user_id = (SELECT v FROM t041 WHERE k = 'u');
SELECT app.license_install(repeat('a', 64), '{"doc":3}', 'L-3', 'Customer', current_date, current_date + 365,
  app.license_counted_users(), repeat('2', 64));
SELECT pg_temp.expect_fail('L07', format('UPDATE app.user_account SET is_active = true WHERE user_id = %s',
  (SELECT v FROM t041 WHERE k = 'u')), 'LICENSE_USER_LIMIT');

-- L08: at the limit an already counted user can still be saved
UPDATE app.user_account SET is_active = true
 WHERE user_id = (SELECT user_id FROM app.user_account WHERE is_active AND account_level <> 'SUPERADMIN'
                   AND NOT is_system ORDER BY user_id LIMIT 1);
SELECT pg_temp.ok('L08', true);

-- L09: with the limit raised by one the user is enabled again
SELECT app.license_install(repeat('a', 64), '{"doc":4}', 'L-4', 'Customer', current_date, current_date + 365,
  app.license_counted_users() + 1, repeat('3', 64));
UPDATE app.user_account SET is_active = true WHERE user_id = (SELECT v FROM t041 WHERE k = 'u');
SELECT pg_temp.ok('L09', (SELECT is_active FROM app.user_account WHERE user_id = (SELECT v FROM t041 WHERE k = 'u')));

-- L10: rejection event: only a code is accepted, written as FAILURE
SELECT pg_temp.expect_fail('L10', format($s$SELECT app.license_reject_log(%L, 'bad reason!')$s$, repeat('a', 64)),
                           'Invalid license rejection reason');
SELECT app.license_reject_log(repeat('a', 64), 'license_signature');
SELECT pg_temp.ok('L10b', EXISTS (SELECT 1 FROM audit.security_event
  WHERE security_event_id > (SELECT v FROM t041 WHERE k = 'events_before') AND event_type = 'LICENSE_REJECTED'
    AND outcome = 'FAILURE' AND details->>'reason' = 'LICENSE_SIGNATURE'));

-- L11: clock moved back: heartbeat returns false and logs LICENSE_CLOCK_BACK once a day
UPDATE app.license_state SET last_seen_at = clock_timestamp() + interval '3 hours';
INSERT INTO t041 SELECT 'hb1', (app.license_heartbeat())::int;
INSERT INTO t041 SELECT 'hb2', (app.license_heartbeat())::int;
SELECT pg_temp.ok('L11', (SELECT sum(v) FROM t041 WHERE k IN ('hb1', 'hb2')) = 0
  AND (SELECT count(*) FROM audit.security_event WHERE security_event_id > (SELECT v FROM t041 WHERE k = 'events_before')
        AND event_type = 'LICENSE_CLOCK_BACK') = 1);

-- L12: normal heartbeat moves last_seen forward; the dispatcher sees the current document
UPDATE app.license_state SET last_seen_at = clock_timestamp() - interval '1 minute';
INSERT INTO t041 SELECT 'hb3', (app.license_heartbeat())::int;
SELECT pg_temp.ok('L12', (SELECT v FROM t041 WHERE k = 'hb3') = 1
  AND (SELECT last_seen_at > clock_timestamp() - interval '10 seconds' FROM app.license_state)
  AND (SELECT document FROM etl.license_current()) = '{"doc":4}');

SELECT 'ALL_TESTS_PASS' AS result;
ROLLBACK;
