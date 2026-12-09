-- I29 (step 2): start value of the first incremental read (plan I29, decisions R1-R5 = A).
--
-- meta.object_config_version  + initial_watermark (text, at most 100): the change value the first read
--                             of an INCREMENTAL version starts from when the version has no
--                             watermark yet (and for "rerun in full", R2). It is part of the version
--                             (R1, R4): the definition carries it in "strategy" only when set, so the
--                             stored hashes of earlier versions do not change.
-- meta.initial_watermark_valid(value, type)  format of a start value (marker of the package).
-- app.integration_object_config_save_draft  stores "initial_watermark" of the draft document.
-- app.integration_object_config_publish     requires INCREMENTAL and a value of the type of the
--                             change column (R5): DATE YYYY-MM-DD, TIMESTAMP YYYY-MM-DD[ HH:MM[:SS]],
--                             TIMESTAMPTZ with an offset, INTEGER/BIGINT digits.
-- Functions of 011 are replaced in place (CREATE OR REPLACE keeps their grants); a column added to an
-- existing table takes its grants, so no default privileges apply. The rollback restores 011.
-- Requires 001-011. Run as the owner of schemas app, meta:
--   psql -1 -v ON_ERROR_STOP=1 -f 045_initial_watermark.sql

DO $do$
BEGIN
  IF to_regprocedure('meta.initial_watermark_valid(text,text)') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'meta' AND c.relname = 'object_config_version' AND a.attname = 'initial_watermark'
                AND NOT a.attisdropped) THEN
    RAISE EXCEPTION 'STOP: package 045 is already applied';
  END IF;
END
$do$;

ALTER TABLE meta.object_config_version
  ADD COLUMN initial_watermark text CHECK (length(initial_watermark) <= 100);

-- True when p_value is a start value of the change column type (decision R5); also the marker of 045.
CREATE FUNCTION meta.initial_watermark_valid(p_value text, p_type text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $fn$
  SELECT CASE p_type
    WHEN 'DATE' THEN p_value ~ '^\d{4}-\d{2}-\d{2}$' AND pg_input_is_valid(p_value, 'date')
    WHEN 'TIMESTAMP' THEN p_value ~ '^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$' AND pg_input_is_valid(p_value, 'timestamp')
    WHEN 'TIMESTAMPTZ' THEN p_value ~ '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?([+-]\d{2}(:\d{2})?|Z)$'
                            AND pg_input_is_valid(p_value, 'timestamptz')
    WHEN 'INTEGER' THEN p_value ~ '^-?\d{1,10}$' AND pg_input_is_valid(p_value, 'integer')
    WHEN 'BIGINT' THEN p_value ~ '^-?\d{1,19}$' AND pg_input_is_valid(p_value, 'bigint')
    ELSE false END;
$fn$;
REVOKE ALL ON FUNCTION meta.initial_watermark_valid(text, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION meta.object_config_definition(p_version_id bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, meta AS $fn$
  SELECT jsonb_build_object(
    'target_schema', v.target_schema, 'target_table', v.target_table,
    'fields', coalesce((SELECT jsonb_agg(jsonb_build_object(
                'target_column', f.target_column, 'source_column', f.source_column,
                'source_type', f.source_type, 'target_type', f.target_type, 'conversion', f.conversion,
                'write_policy', f.write_policy, 'allow_explicit_null', f.allow_explicit_null)
              ORDER BY f.field_position) FROM meta.object_config_field f WHERE f.version_id = v.version_id), '[]'::jsonb),
    'key', coalesce((SELECT jsonb_agg(k.target_column ORDER BY k.key_position)
              FROM meta.object_config_key_part k WHERE k.version_id = v.version_id), '[]'::jsonb),
    'strategy', jsonb_build_object('load_strategy', v.load_strategy, 'change_column', v.change_column,
              'overlap_minutes', v.overlap_minutes, 'delete_flag_column', v.delete_flag_column)
              -- I29 (045): present only when set, so the hashes of earlier versions do not change.
              || CASE WHEN v.initial_watermark IS NULL THEN '{}'::jsonb
                      ELSE jsonb_build_object('initial_watermark', v.initial_watermark) END)
    FROM meta.object_config_version v WHERE v.version_id = p_version_id;
$fn$;

CREATE OR REPLACE FUNCTION app.integration_object_config_save_draft(
  p_token_hash text, p_source_object_id bigint, p_expected_revision integer, p_config jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, meta, audit AS $fn$
DECLARE
  v_actor bigint := app.integration_admin_session_user(p_token_hash);
  o meta.source_object;
  d meta.object_config_version;
  v_current bigint;
  f jsonb;
  k jsonb;
  i integer := 0;
BEGIN
  SELECT * INTO o FROM meta.source_object x WHERE x.source_object_id = p_source_object_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source object not found'; END IF;
  IF NOT o.is_active THEN RAISE EXCEPTION 'Source object is not active'; END IF;
  IF meta.source_is_legacy(o.source_system_id) THEN
    RAISE EXCEPTION 'Legacy CRM sources keep their existing contracts and mappings';
  END IF;
  IF jsonb_typeof(p_config) IS DISTINCT FROM 'object' OR jsonb_typeof(p_config -> 'fields') IS DISTINCT FROM 'array'
     OR jsonb_typeof(coalesce(p_config -> 'key', '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Invalid configuration document';
  END IF;
  SELECT * INTO d FROM meta.object_config_version x
   WHERE x.source_object_id = p_source_object_id AND x.status = 'DRAFT' FOR UPDATE;
  IF d.version_id IS NULL THEN
    IF p_expected_revision IS NOT NULL THEN RAISE EXCEPTION 'Draft not found or changed by another user'; END IF;
    SELECT version_id INTO v_current FROM meta.object_config_current WHERE source_object_id = p_source_object_id;
    INSERT INTO meta.object_config_version(source_object_id, version_no, based_on_version_id, created_by, updated_by)
    VALUES (p_source_object_id,
            coalesce((SELECT max(version_no) FROM meta.object_config_version WHERE source_object_id = p_source_object_id), 0) + 1,
            v_current, v_actor, v_actor)
    RETURNING * INTO d;
  ELSIF p_expected_revision IS DISTINCT FROM d.draft_revision THEN
    RAISE EXCEPTION 'Draft not found or changed by another user';
  ELSE
    DELETE FROM meta.object_config_key_part WHERE version_id = d.version_id;
    DELETE FROM meta.object_config_field WHERE version_id = d.version_id;
  END IF;
  FOR f IN SELECT * FROM jsonb_array_elements(p_config -> 'fields') LOOP
    i := i + 1;
    INSERT INTO meta.object_config_field(version_id, target_column, field_position, source_column, source_type,
        target_type, conversion, write_policy, allow_explicit_null)
    VALUES (d.version_id, f ->> 'target_column', i, f ->> 'source_column', f ->> 'source_type', f ->> 'target_type',
        coalesce(f ->> 'conversion', 'NONE'), coalesce(f ->> 'write_policy', 'AUTHORITATIVE'),
        coalesce((f ->> 'allow_explicit_null')::boolean, false));
  END LOOP;
  i := 0;
  FOR k IN SELECT * FROM jsonb_array_elements(coalesce(p_config -> 'key', '[]'::jsonb)) LOOP
    i := i + 1;
    INSERT INTO meta.object_config_key_part(version_id, key_position, target_column) VALUES (d.version_id, i, k #>> '{}');
  END LOOP;
  UPDATE meta.object_config_version
     SET target_schema = nullif(p_config ->> 'target_schema', ''), target_table = nullif(p_config ->> 'target_table', ''),
         load_strategy = coalesce(nullif(p_config ->> 'load_strategy', ''), 'FULL'),
         change_column = nullif(p_config ->> 'change_column', ''),
         overlap_minutes = coalesce((p_config ->> 'overlap_minutes')::integer, 10),
         delete_flag_column = nullif(p_config ->> 'delete_flag_column', ''),
         initial_watermark = nullif(btrim(p_config ->> 'initial_watermark'), ''),
         draft_revision = CASE WHEN p_expected_revision IS NULL THEN draft_revision ELSE draft_revision + 1 END,
         updated_at = clock_timestamp(), updated_by = v_actor
   WHERE version_id = d.version_id RETURNING * INTO d;
  UPDATE meta.object_config_version SET definition_hash = meta.object_config_hash(d.version_id)
   WHERE version_id = d.version_id;
  PERFORM audit.log_security_event('INTEGRATION_OBJECT_CONFIG_SAVED', 'SOURCE_OBJECT', p_source_object_id::text,
    CASE WHEN p_expected_revision IS NULL THEN 'CREATE' ELSE 'UPDATE' END, 'SUCCESS',
    jsonb_build_object('version_id', d.version_id, 'version_no', d.version_no, 'draft_revision', d.draft_revision,
                       'actor_user_id', v_actor));
  RETURN d.draft_revision;
END;
$fn$;

CREATE OR REPLACE FUNCTION app.integration_object_config_publish(
  p_token_hash text, p_source_object_id bigint, p_draft_revision integer)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app, meta, audit AS $fn$
DECLARE
  v_actor bigint := app.integration_admin_session_user(p_token_hash);
  d meta.object_config_version;
  lv meta.object_config_validation;
  v_missing text;
  v_conflict text;
  v_change_type text;
BEGIN
  SELECT * INTO d FROM meta.object_config_version x
   WHERE x.source_object_id = p_source_object_id AND x.status = 'DRAFT' FOR UPDATE;
  IF NOT FOUND OR d.draft_revision IS DISTINCT FROM p_draft_revision THEN
    RAISE EXCEPTION 'Draft not found or changed by another user';
  END IF;
  IF d.definition_hash IS DISTINCT FROM meta.object_config_hash(d.version_id) THEN
    RAISE EXCEPTION 'Draft hash mismatch';
  END IF;
  SELECT * INTO lv FROM meta.object_config_validation x WHERE x.version_id = d.version_id
   ORDER BY x.validation_id DESC LIMIT 1;
  IF NOT FOUND OR NOT lv.ok OR lv.draft_revision <> d.draft_revision OR lv.definition_hash <> d.definition_hash THEN
    RAISE EXCEPTION 'Publish requires a successful validation of this draft revision';
  END IF;
  IF d.target_schema IS NULL OR d.target_table IS NULL THEN RAISE EXCEPTION 'Target table not selected'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
                  WHERE n.nspname = d.target_schema AND t.relname = d.target_table AND t.relkind IN ('r', 'p')) THEN
    RAISE EXCEPTION 'Target table %.% does not exist; apply its change proposal first', d.target_schema, d.target_table;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM meta.object_config_field WHERE version_id = d.version_id) THEN
    RAISE EXCEPTION 'Configuration has no fields';
  END IF;
  SELECT string_agg(f.target_column, ', ' ORDER BY f.field_position) INTO v_missing
    FROM meta.object_config_field f
   WHERE f.version_id = d.version_id
     AND NOT EXISTS (SELECT 1 FROM pg_attribute a JOIN pg_class t ON t.oid = a.attrelid
                       JOIN pg_namespace n ON n.oid = t.relnamespace
                      WHERE n.nspname = d.target_schema AND t.relname = d.target_table
                        AND a.attname = f.target_column AND a.attnum > 0 AND NOT a.attisdropped);
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'Target columns do not exist: %', v_missing; END IF;
  IF NOT EXISTS (SELECT 1 FROM meta.object_config_key_part WHERE version_id = d.version_id) THEN
    RAISE EXCEPTION 'Business key not selected';
  END IF;
  IF EXISTS (SELECT 1 FROM meta.object_config_key_part k JOIN meta.object_config_field f
               ON f.version_id = k.version_id AND f.target_column = k.target_column
              WHERE k.version_id = d.version_id AND (f.write_policy = 'NO_WRITE' OR f.allow_explicit_null)) THEN
    RAISE EXCEPTION 'Key fields must be written and may not be NULL';
  END IF;
  -- I07: strategy of the version (package 011).
  IF d.load_strategy = 'INCREMENTAL' AND d.change_column IS NULL THEN
    RAISE EXCEPTION 'Incremental strategy requires a change column';
  END IF;
  IF d.change_column IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM meta.object_config_field f
        WHERE f.version_id = d.version_id AND f.target_column = d.change_column AND f.source_column IS NOT NULL
          AND f.write_policy <> 'NO_WRITE' AND f.target_type ~ '^(DATE|TIMESTAMP|TIMESTAMPTZ|INTEGER|BIGINT)$') THEN
    RAISE EXCEPTION 'Change column must be a written date, time or integer field';
  END IF;
  IF d.delete_flag_column IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM meta.object_config_field f
        WHERE f.version_id = d.version_id AND f.target_column = d.delete_flag_column AND f.source_column IS NOT NULL
          AND f.write_policy <> 'NO_WRITE' AND f.target_type = 'BOOLEAN') THEN
    RAISE EXCEPTION 'Delete flag must be a written BOOLEAN field';
  END IF;
  -- I29 (045): start value of the first incremental read, in the type of the change column.
  IF d.initial_watermark IS NOT NULL THEN
    IF d.load_strategy <> 'INCREMENTAL' THEN
      RAISE EXCEPTION 'Initial value requires the incremental strategy';
    END IF;
    SELECT f.target_type INTO v_change_type FROM meta.object_config_field f
     WHERE f.version_id = d.version_id AND f.target_column = d.change_column;
    IF NOT meta.initial_watermark_valid(d.initial_watermark, v_change_type) THEN
      RAISE EXCEPTION 'Initial value % is not a % value', d.initial_watermark, v_change_type;
    END IF;
  END IF;
  SELECT string_agg(DISTINCT f.target_column, ', ') INTO v_conflict
    FROM meta.object_config_field f
    JOIN meta.object_config_current oc ON oc.source_object_id <> p_source_object_id
    JOIN meta.object_config_version ov ON ov.version_id = oc.version_id
    JOIN meta.object_config_field of2 ON of2.version_id = ov.version_id AND of2.target_column = f.target_column
                                      AND of2.write_policy = 'AUTHORITATIVE'
   WHERE f.version_id = d.version_id AND f.write_policy = 'AUTHORITATIVE'
     AND ov.target_schema = d.target_schema AND ov.target_table = d.target_table;
  IF v_conflict IS NOT NULL THEN
    RAISE EXCEPTION 'Another object is already AUTHORITATIVE for: %', v_conflict;
  END IF;
  UPDATE meta.object_config_version
     SET status = 'PUBLISHED', published_at = clock_timestamp(), published_by = v_actor,
         updated_at = clock_timestamp(), updated_by = v_actor
   WHERE version_id = d.version_id;
  INSERT INTO meta.object_config_current(source_object_id, version_id, status, updated_by)
  VALUES (p_source_object_id, d.version_id, 'READY', v_actor)
  ON CONFLICT (source_object_id) DO UPDATE
     SET version_id = EXCLUDED.version_id, status = 'READY', status_details = '{}'::jsonb,
         updated_at = clock_timestamp(), updated_by = v_actor;
  PERFORM audit.log_security_event('INTEGRATION_OBJECT_CONFIG_PUBLISHED', 'SOURCE_OBJECT', p_source_object_id::text,
    'PUBLISH', 'SUCCESS', jsonb_build_object('version_id', d.version_id, 'version_no', d.version_no,
    'definition_hash', d.definition_hash, 'actor_user_id', v_actor));
  RETURN d.version_no;
END;
$fn$;

SELECT 'MIGRATION_045_DONE' AS result;
