-- I25: licensing -- package 041 (plan docs/DWH_I25_LICENSING_PLAN_APPROVED_20261130.md, R1 = A, R2 = A with stages,
-- R2' = A, R3 = A, R4 = B, R5 = A).
--
-- The signature of the license file (Ed25519) is checked by the API before it is stored and again every time the
-- license is read: the database keeps the text of the file and the fields the API read from it.
--   app.license          installed licenses; one current (is_current); the text of the file (document) is kept as is.
--   app.license_state    one row: date of the first start of a release with I25 (start of the 30-day trial, R5 = A)
--                        and the latest time seen by the API (a clock moved back is reported, nothing is blocked).
--   app.license_install(token, document, license_no, customer, valid_from, valid_until, max_users, fingerprint)
--                        ADMIN / SUPERADMIN session; previous license stops being current; event LICENSE_INSTALLED.
--   app.license_reject_log(token, reason)   event LICENSE_REJECTED (reason code only, never the file).
--   app.license_current()                   the current license, the trial start and the number of counted users.
--   app.license_heartbeat()                 moves last_seen_at forward; event LICENSE_CLOCK_BACK at most once a day.
--   etl.license_current()                   the same data for the dispatcher (dwh_etl).
--   trigger trg_license_user_limit on app.user_account (R1 = A, decision of 30.11.2026 on system accounts):
--     counted = active, not SUPERADMIN, not a system account. Creating or enabling a counted user beyond the
--     limit of the current license is refused (SQLSTATE P0001, message LICENSE_USER_LIMIT). Users already enabled
--     are never switched off. Without a license (trial) there is no user limit.
-- Nothing of 001-040 changes. Run as the owner (dwh_admin): psql -1 -v ON_ERROR_STOP=1 -f 041_license.sql
DO $pre$
BEGIN
  SET LOCAL search_path = pg_catalog;
  IF to_regclass('app.license') IS NOT NULL THEN
    RAISE EXCEPTION 'STOP: 041 is already applied';
  END IF;
  IF to_regprocedure('audit.log_security_event(text, text, text, text, text, jsonb)') IS NULL
     OR to_regclass('app.auth_session') IS NULL OR to_regclass('app.user_account') IS NULL THEN
    RAISE EXCEPTION 'STOP: audit.log_security_event, app.auth_session or app.user_account is missing';
  END IF;
  IF (SELECT count(*) FROM pg_attribute WHERE attrelid = 'app.user_account'::regclass AND NOT attisdropped
       AND attname IN ('user_id', 'account_level', 'is_active', 'is_system')) <> 4 THEN
    RAISE EXCEPTION 'STOP: app.user_account has no user_id / account_level / is_active / is_system';
  END IF;
  IF to_regnamespace('etl') IS NULL THEN
    RAISE EXCEPTION 'STOP: schema etl is missing';
  END IF;
END
$pre$;

CREATE TABLE app.license (
  license_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  license_no text NOT NULL CHECK (length(btrim(license_no)) BETWEEN 1 AND 100),
  customer text NOT NULL CHECK (length(btrim(customer)) BETWEEN 1 AND 300),
  valid_from date NOT NULL,
  valid_until date NOT NULL,
  max_users integer NOT NULL CHECK (max_users > 0),
  server_fingerprint text NOT NULL CHECK (server_fingerprint ~ '^[0-9a-f]{64}$'),
  document text NOT NULL CHECK (length(document) BETWEEN 1 AND 20000),
  document_sha256 text NOT NULL CHECK (document_sha256 ~ '^[0-9a-f]{64}$'),
  is_current boolean NOT NULL DEFAULT true,
  installed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  installed_by_user_id bigint NOT NULL,
  CHECK (valid_until >= valid_from)
);
CREATE UNIQUE INDEX license_one_current ON app.license (is_current) WHERE is_current;

CREATE TABLE app.license_state (
  state_id integer PRIMARY KEY CHECK (state_id = 1),
  first_started_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  clock_back_logged_at timestamptz
);
INSERT INTO app.license_state (state_id, first_started_at, last_seen_at) VALUES (1, now(), now());

-- R1 = A: active users, without SUPERADMIN and without system accounts.
CREATE FUNCTION app.license_counted_users() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, app AS $fn$
  SELECT count(*)::integer FROM app.user_account
   WHERE is_active AND account_level <> 'SUPERADMIN' AND NOT is_system;
$fn$;

CREATE FUNCTION app.license_session_user(p_token_hash text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app AS $fn$
DECLARE
  v_user bigint; v_name text; v_level text;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Invalid authentication session'; END IF;
  SELECT s.user_id, u.username, u.account_level INTO v_user, v_name, v_level
    FROM app.auth_session s JOIN app.user_account u ON u.user_id = s.user_id
   WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp() AND u.is_active;
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF v_level NOT IN ('SUPERADMIN', 'ADMIN') THEN RAISE EXCEPTION 'License administration access denied'; END IF;
  PERFORM set_config('dwh.actor_user_id', v_user::text, true);
  PERFORM set_config('dwh.actor_username', v_name, true);
  PERFORM set_config('dwh.security_source', 'LICENSE', true);
  RETURN v_user;
END;
$fn$;

CREATE FUNCTION app.license_install(p_token_hash text, p_document text, p_license_no text, p_customer text,
                                    p_valid_from date, p_valid_until date, p_max_users integer, p_fingerprint text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, audit AS $fn$
DECLARE
  v_actor bigint := app.license_session_user(p_token_hash);
  v_id bigint;
BEGIN
  UPDATE app.license SET is_current = false WHERE is_current;
  INSERT INTO app.license (license_no, customer, valid_from, valid_until, max_users, server_fingerprint, document,
                           document_sha256, installed_by_user_id)
  VALUES (btrim(p_license_no), btrim(p_customer), p_valid_from, p_valid_until, p_max_users, lower(p_fingerprint),
          p_document, encode(sha256(convert_to(p_document, 'UTF8')), 'hex'), v_actor)
  RETURNING license_id INTO v_id;
  PERFORM audit.log_security_event('LICENSE_INSTALLED', 'LICENSE', btrim(p_license_no), 'CREATE', 'SUCCESS',
    jsonb_build_object('license_id', v_id, 'customer', btrim(p_customer), 'valid_from', p_valid_from,
                       'valid_until', p_valid_until, 'max_users', p_max_users,
                       'counted_users', app.license_counted_users(), 'actor_user_id', v_actor));
  RETURN v_id;
END;
$fn$;

CREATE FUNCTION app.license_reject_log(p_token_hash text, p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, audit AS $fn$
DECLARE
  v_actor bigint := app.license_session_user(p_token_hash);
  v_reason text := upper(left(btrim(coalesce(p_reason, '')), 60));
BEGIN
  IF v_reason !~ '^[A-Z_]{1,60}$' THEN RAISE EXCEPTION 'Invalid license rejection reason'; END IF;
  RETURN audit.log_security_event('LICENSE_REJECTED', 'LICENSE', NULL, 'CREATE', 'FAILURE',
    jsonb_build_object('reason', v_reason, 'actor_user_id', v_actor));
END;
$fn$;

CREATE FUNCTION app.license_current()
RETURNS TABLE (license_id bigint, license_no text, customer text, valid_from date, valid_until date, max_users integer,
               server_fingerprint text, document text, installed_at timestamptz, first_started_at timestamptz,
               last_seen_at timestamptz, counted_users integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, app AS $fn$
  SELECT l.license_id, l.license_no, l.customer, l.valid_from, l.valid_until, l.max_users, l.server_fingerprint,
         l.document, l.installed_at, s.first_started_at, s.last_seen_at, app.license_counted_users()
    FROM app.license_state s LEFT JOIN app.license l ON l.is_current
   WHERE s.state_id = 1;
$fn$;

CREATE FUNCTION app.license_heartbeat() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, audit AS $fn$
DECLARE
  v_state app.license_state%ROWTYPE;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO v_state FROM app.license_state WHERE state_id = 1 FOR UPDATE;
  IF v_now < v_state.last_seen_at - interval '1 hour' THEN
    IF v_state.clock_back_logged_at IS NULL OR v_state.clock_back_logged_at < v_now - interval '1 day'
       OR v_state.clock_back_logged_at > v_now THEN
      PERFORM audit.log_security_event('LICENSE_CLOCK_BACK', 'LICENSE', NULL, 'CHECK', 'FAILURE',
        jsonb_build_object('last_seen_at', v_state.last_seen_at, 'now', v_now));
      UPDATE app.license_state SET clock_back_logged_at = v_now WHERE state_id = 1;
    END IF;
    RETURN false;
  END IF;
  UPDATE app.license_state SET last_seen_at = greatest(last_seen_at, v_now) WHERE state_id = 1;
  RETURN true;
END;
$fn$;

CREATE FUNCTION etl.license_current()
RETURNS TABLE (document text, first_started_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, app AS $fn$
  SELECT l.document, s.first_started_at
    FROM app.license_state s LEFT JOIN app.license l ON l.is_current
   WHERE s.state_id = 1;
$fn$;

CREATE FUNCTION app.license_user_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app AS $fn$
DECLARE
  v_limit integer;
  v_others integer;
BEGIN
  IF NOT (NEW.is_active AND NEW.account_level <> 'SUPERADMIN' AND NOT NEW.is_system) THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.is_active AND OLD.account_level <> 'SUPERADMIN' AND NOT OLD.is_system THEN
    RETURN NEW;  -- already counted: editing a counted user is always allowed
  END IF;
  SELECT max_users INTO v_limit FROM app.license WHERE is_current;
  IF v_limit IS NULL THEN RETURN NEW; END IF;  -- no license: trial without a user limit
  SELECT count(*) INTO v_others FROM app.user_account
   WHERE is_active AND account_level <> 'SUPERADMIN' AND NOT is_system AND user_id IS DISTINCT FROM NEW.user_id;
  IF v_others >= v_limit THEN
    RAISE EXCEPTION 'LICENSE_USER_LIMIT: % of % users', v_others, v_limit USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER trg_license_user_limit BEFORE INSERT OR UPDATE OF is_active, account_level, is_system
  ON app.user_account FOR EACH ROW EXECUTE FUNCTION app.license_user_limit();

-- Tables: no direct access for anyone but the owner (schema app may have default privileges).
DO $acl$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(x.grantee)) END
                   AS role_name, c.oid::regclass::text AS tbl
             FROM pg_class c, aclexplode(c.relacl) x
            WHERE c.oid IN ('app.license'::regclass, 'app.license_state'::regclass) AND x.grantee <> c.relowner
  LOOP
    EXECUTE format('REVOKE ALL ON %s FROM %s', r.tbl, r.role_name);
    RAISE NOTICE 'DEFAULT_GRANT_REVOKED % %', r.tbl, r.role_name;
  END LOOP;
END
$acl$;
REVOKE ALL ON app.license, app.license_state FROM PUBLIC;

REVOKE ALL ON FUNCTION app.license_counted_users(), app.license_session_user(text),
  app.license_install(text, text, text, text, date, date, integer, text), app.license_reject_log(text, text),
  app.license_current(), app.license_heartbeat(), etl.license_current(), app.license_user_limit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.license_install(text, text, text, text, date, date, integer, text),
  app.license_reject_log(text, text), app.license_current(), app.license_heartbeat() TO dwh_app;
GRANT EXECUTE ON FUNCTION etl.license_current() TO dwh_etl;

SELECT 'MIGRATION_041_DONE' AS result;
