-- I13-16: module of a source system -- package 039
-- (plan docs/DWH_I13_16_SOURCE_MODULE_PLAN_APPROVED_20261130.md, decisions M1-M6 = A).
--
-- M1  meta.source_system.module_resource_id: NOT NULL, foreign key to app.resource, default = the id of module CDP
--     read at installation. The default fills every existing source (active and inactive, M4) and keeps the old
--     functions app.integration_source_system_create/_update working unchanged.
-- M2  app.integration_source_system_set_module(token, source, module code): administrators (session as the other
--     functions of the "Integrations" screen); refuses a module that does not exist or is disabled; writes the
--     audit event INTEGRATION_SOURCE_SYSTEM_MODULE_CHANGED (before/after) and returns false when nothing changes.
--     app.integration_source_system_modules(token): module of every source; app.integration_module_options(token):
--     active modules for the form (the integration administrator may lack the right to the "Modules" screen).
-- M3  the database keeps NOT NULL + default; the form requires an explicit choice.
-- M5  the module groups sources only; access checks do not change.
-- M6  trigger on app.resource: a module that still has source systems cannot be disabled or change its type.
--     trigger on meta.source_system: the module of a source is an active resource of type MODULE.
-- Nothing of 001-038 changes. Run as the owner of meta.source_system and app.resource (dwh_admin):
--   psql -1 -v ON_ERROR_STOP=1 -f 039_source_system_module.sql
DO $pre$
BEGIN
  SET LOCAL search_path = pg_catalog;
  IF to_regprocedure('app.integration_source_system_set_module(text, bigint, text)') IS NOT NULL THEN
    RAISE EXCEPTION 'STOP: 039 is already applied';
  END IF;
  IF to_regprocedure('app.integration_admin_session_user(text)') IS NULL
     OR to_regprocedure('audit.log_security_event(text, text, text, text, text, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'STOP: app.integration_admin_session_user or audit.log_security_event is missing';
  END IF;
  IF NOT pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid = 'meta.source_system'::regclass), 'USAGE')
     OR NOT pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid = 'app.resource'::regclass), 'USAGE') THEN
    RAISE EXCEPTION 'STOP: run as the owner of meta.source_system and app.resource';
  END IF;
  IF (SELECT count(*) FROM app.resource WHERE resource_type = 'MODULE' AND resource_code = 'CDP' AND is_active) <> 1 THEN
    RAISE EXCEPTION 'STOP: exactly one active module CDP is required';
  END IF;
END
$pre$;

-- M1: the column; the default is the id of CDP as a constant (8 rows in dwh, the table is rewritten once)
DO $col$
DECLARE
  v_cdp bigint := (SELECT resource_id FROM app.resource WHERE resource_type = 'MODULE' AND resource_code = 'CDP');
BEGIN
  EXECUTE format('ALTER TABLE meta.source_system ADD COLUMN module_resource_id bigint NOT NULL DEFAULT %s', v_cdp);
END
$col$;
ALTER TABLE meta.source_system
  ADD CONSTRAINT source_system_module_fk FOREIGN KEY (module_resource_id) REFERENCES app.resource (resource_id)
  ON DELETE RESTRICT;
CREATE INDEX source_system_module_idx ON meta.source_system (module_resource_id);

CREATE FUNCTION meta.source_system_module_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.module_resource_id IS NOT DISTINCT FROM OLD.module_resource_id THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.resource r WHERE r.resource_id = NEW.module_resource_id
                    AND r.resource_type = 'MODULE' AND r.is_active) THEN
    RAISE EXCEPTION 'Module is not an active module' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$fn$;
CREATE TRIGGER trg_source_system_module_check
  BEFORE INSERT OR UPDATE OF module_resource_id ON meta.source_system
  FOR EACH ROW EXECUTE FUNCTION meta.source_system_module_check();

-- M6
CREATE FUNCTION app.resource_module_in_use_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_sources text;
BEGIN
  IF OLD.resource_type = 'MODULE' AND OLD.is_active
     AND (NOT NEW.is_active OR NEW.resource_type IS DISTINCT FROM 'MODULE') THEN
    SELECT string_agg(s.code::text, ', ' ORDER BY s.code) INTO v_sources
      FROM meta.source_system s WHERE s.module_resource_id = OLD.resource_id;
    IF v_sources IS NOT NULL THEN
      RAISE EXCEPTION 'Module is used by source systems: %', v_sources USING ERRCODE = '23503';
    END IF;
  END IF;
  RETURN NEW;
END;
$fn$;
CREATE TRIGGER trg_resource_module_in_use
  BEFORE UPDATE OF is_active, resource_type ON app.resource
  FOR EACH ROW EXECUTE FUNCTION app.resource_module_in_use_guard();

-- M2
CREATE FUNCTION app.integration_source_system_set_module(p_token_hash text, p_source_system_id bigint, p_module_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, meta, audit AS $fn$
DECLARE
  v_actor bigint := app.integration_admin_session_user(p_token_hash);
  v_code text := upper(btrim(coalesce(p_module_code, '')));
  v_module app.resource;
  v_before text;
  v_before_id bigint;
BEGIN
  IF p_source_system_id IS NULL THEN RAISE EXCEPTION 'Source system id is required'; END IF;
  IF v_code = '' THEN RAISE EXCEPTION 'Module is required'; END IF;
  SELECT * INTO v_module FROM app.resource r WHERE r.resource_type = 'MODULE' AND r.resource_code = v_code;
  IF NOT FOUND OR NOT v_module.is_active THEN
    RAISE EXCEPTION 'Invalid module (unknown or disabled): %', v_code;
  END IF;
  SELECT s.module_resource_id INTO v_before_id FROM meta.source_system s
   WHERE s.source_system_id = p_source_system_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source system does not exist'; END IF;
  IF v_before_id = v_module.resource_id THEN
    RETURN false;
  END IF;
  SELECT r.resource_code INTO v_before FROM app.resource r WHERE r.resource_id = v_before_id;
  UPDATE meta.source_system SET module_resource_id = v_module.resource_id, updated_at = clock_timestamp()
   WHERE source_system_id = p_source_system_id;
  PERFORM audit.log_security_event('INTEGRATION_SOURCE_SYSTEM_MODULE_CHANGED', 'SOURCE_SYSTEM',
    p_source_system_id::text, 'UPDATE', 'SUCCESS',
    jsonb_build_object('before', v_before, 'after', v_code, 'actor_user_id', v_actor));
  RETURN true;
END;
$fn$;

CREATE FUNCTION app.integration_source_system_modules(p_token_hash text)
RETURNS TABLE (source_system_id bigint, module_code text, module_name text, module_is_active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, meta AS $fn$
BEGIN
  PERFORM app.integration_admin_session_user(p_token_hash);
  RETURN QUERY
  SELECT s.source_system_id, r.resource_code, r.resource_name, r.is_active
    FROM meta.source_system s JOIN app.resource r ON r.resource_id = s.module_resource_id
   ORDER BY s.source_system_id;
END;
$fn$;

CREATE FUNCTION app.integration_module_options(p_token_hash text)
RETURNS TABLE (module_code text, module_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app AS $fn$
BEGIN
  PERFORM app.integration_admin_session_user(p_token_hash);
  RETURN QUERY
  SELECT r.resource_code, r.resource_name FROM app.resource r
   WHERE r.resource_type = 'MODULE' AND r.is_active ORDER BY r.resource_code;
END;
$fn$;

REVOKE ALL ON FUNCTION meta.source_system_module_check() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.resource_module_in_use_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.integration_source_system_set_module(text, bigint, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.integration_source_system_modules(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.integration_module_options(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.integration_source_system_set_module(text, bigint, text) TO dwh_app;
GRANT EXECUTE ON FUNCTION app.integration_source_system_modules(text) TO dwh_app;
GRANT EXECUTE ON FUNCTION app.integration_module_options(text) TO dwh_app;

SELECT 'MIGRATION_039_DONE' AS result;
