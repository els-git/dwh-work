-- E0 ONLY (sandbox), after e0_app_audit_stub.sql: app.resource with the columns of dwh (inventory
-- database/diagnostics/i13_16_source_module_inventory.sql, 30.11.2026), module CDP, and the old functions
-- app.integration_source_system_create/_update as read from dwh. Never run against dwh or a copy of it.
ALTER TABLE app.resource
  ADD COLUMN resource_name text NOT NULL DEFAULT 'x',
  ADD COLUMN description text,
  ADD COLUMN is_system boolean NOT NULL DEFAULT false,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN created_by_user_id bigint,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE app.resource ALTER COLUMN resource_name DROP DEFAULT;
INSERT INTO app.resource (resource_id, resource_type, resource_code, resource_name, is_active, is_system)
VALUES (1, 'MODULE', 'CDP', 'Хранилище данных', true, true);
INSERT INTO meta.source_system (code, name, source_type, is_active)
VALUES ('PROCESS_VIEWER', 'Process viewer', 'POSTGRESQL', true), ('OLD_SRC', 'old', 'API', false);

CREATE FUNCTION app.integration_source_system_create(p_token_hash text, p_code text, p_name text, p_source_type text, p_description text DEFAULT NULL::text)
 RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'app', 'meta', 'audit' AS $function$
DECLARE v_actor_user_id bigint; v_source_system_id bigint; v_code text; v_name text; v_source_type text; v_description text;
BEGIN
  v_actor_user_id := app.integration_admin_session_user(p_token_hash);
  v_code := upper(btrim(coalesce(p_code, ''))); v_name := btrim(coalesce(p_name, ''));
  v_source_type := upper(btrim(coalesce(p_source_type, ''))); v_description := nullif(btrim(coalesce(p_description, '')), '');
  IF v_code = '' OR v_code !~ '^[A-Z][A-Z0-9_]*$' THEN RAISE EXCEPTION 'Invalid source system code'; END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'Source system name is required'; END IF;
  IF v_source_type = '' THEN RAISE EXCEPTION 'Source type is required'; END IF;
  INSERT INTO meta.source_system (code, name, source_type, description, is_active, created_at, updated_at)
  VALUES (v_code, v_name, v_source_type, v_description, true, clock_timestamp(), clock_timestamp())
  RETURNING source_system_id INTO v_source_system_id;
  PERFORM audit.log_security_event('INTEGRATION_SOURCE_SYSTEM_CREATED', 'SOURCE_SYSTEM', v_source_system_id::text, 'CREATE', 'SUCCESS',
    jsonb_build_object('code', v_code, 'name', v_name, 'source_type', v_source_type, 'actor_user_id', v_actor_user_id));
  RETURN v_source_system_id;
END;
$function$;

CREATE FUNCTION app.integration_source_system_update(p_token_hash text, p_source_system_id bigint, p_name text, p_source_type text, p_description text DEFAULT NULL::text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'app', 'meta', 'audit' AS $function$
DECLARE v_actor_user_id bigint; v_name text; v_source_type text; v_description text;
BEGIN
  v_actor_user_id := app.integration_admin_session_user(p_token_hash);
  IF p_source_system_id IS NULL THEN RAISE EXCEPTION 'Source system id is required'; END IF;
  v_name := btrim(coalesce(p_name, '')); v_source_type := upper(btrim(coalesce(p_source_type, '')));
  v_description := nullif(btrim(coalesce(p_description, '')), '');
  IF v_name = '' THEN RAISE EXCEPTION 'Source system name is required'; END IF;
  IF v_source_type = '' THEN RAISE EXCEPTION 'Source type is required'; END IF;
  UPDATE meta.source_system SET name = v_name, source_type = v_source_type, description = v_description, updated_at = clock_timestamp()
   WHERE source_system_id = p_source_system_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source system does not exist'; END IF;
  PERFORM audit.log_security_event('INTEGRATION_SOURCE_SYSTEM_UPDATED', 'SOURCE_SYSTEM', p_source_system_id::text, 'UPDATE', 'SUCCESS',
    jsonb_build_object('name', v_name, 'source_type', v_source_type, 'actor_user_id', v_actor_user_id));
  RETURN true;
END;
$function$;
