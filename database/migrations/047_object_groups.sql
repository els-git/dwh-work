-- I15 (package 047): groups of objects. Plan: docs/DWH_I15_OBJECT_GROUPS_PLAN_APPROVED_20261211.md
-- (G1-G10 = A, user decision 11.12.2026). A group is a named list of objects of any sources with step numbers; a run
-- of the group loads its objects one after another (step, then position) with ordinary object run requests of the
-- queue 015 marked GROUP. The dispatcher moves the runs forward (etl.object_group_advance) and starts the group
-- schedules (etl.object_group_schedule_fire). A failed object stops the run (G3); "continue" repeats the failed
-- object and goes on (I15-04); a busy object is waited for (G4); "stop" lets the current object finish (G10).
--   meta.object_group                 code (fixed), name, description, active
--   meta.object_group_member          object, step 1-99, position inside the step (an object may be in several groups)
--   etl.object_group_schedule         one schedule per group, the form of I09, no retries (G6)
--   etl.object_group_schedule_event   STARTED, SKIPPED_BUSY, SKIPPED_NOT_READY
--   etl.object_group_run              a run of a group: RUNNING / SUCCESS / FAILED / CANCELLED
--   etl.object_group_run_item         an object of the run: PENDING / WAITING / QUEUED / SUCCESS / FAILED / NOT_RUN
--   etl.object_run_request            + trigger_kind GROUP, group_run_item_id
--   app.object_group_list / _save / _schedule_save / _run_start / _run_resume / _run_stop   (dwh_app)
--   etl.object_group_advance(worker) / etl.object_group_schedule_fire(worker)              (dwh_etl, dispatcher)
-- Session and rights as for manual runs: app.integration_run_admin_session_user (G9).
-- Run as the owner of schemas app, etl, meta, audit (dwh_admin):  psql -1 -v ON_ERROR_STOP=1 -f 047_object_groups.sql
DO $pre$
BEGIN
  IF to_regclass('etl.object_run_request') IS NULL OR to_regclass('etl.object_schedule') IS NULL
     OR to_regclass('meta.source_object') IS NULL OR to_regclass('meta.source_system') IS NULL
     OR to_regprocedure('etl.object_schedule_next(text, integer, time, smallint[], timestamptz)') IS NULL
     OR to_regprocedure('etl.object_schedule_ready(bigint)') IS NULL THEN
    RAISE EXCEPTION 'STOP: object run queue (015) or object schedules (032) not found';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'etl.object_run_request'::regclass
                  AND conname = 'object_run_request_trigger')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'etl.object_run_request'::regclass
                     AND conname = 'object_run_request_trigger_kind_check') THEN
    RAISE EXCEPTION 'STOP: checks of the run queue differ from package 032';
  END IF;
  IF to_regprocedure('app.integration_run_admin_session_user(text)') IS NULL
     OR to_regprocedure('audit.log_security_event(text,text,text,text,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'STOP: app.integration_run_admin_session_user or audit.log_security_event not found';
  END IF;
  IF to_regclass('meta.object_group') IS NOT NULL
     OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'etl'
                 AND table_name = 'object_run_request' AND column_name = 'group_run_item_id') THEN
    RAISE EXCEPTION 'STOP: 047 is already applied';
  END IF;
END
$pre$;

-- ------------------------------------------------------------------ tables

CREATE TABLE meta.object_group (
  group_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  group_code text NOT NULL UNIQUE CHECK (group_code ~ '^[A-Z][A-Z0-9_]{1,59}$'),
  group_name text NOT NULL CHECK (char_length(btrim(group_name)) BETWEEN 1 AND 200),
  description text CHECK (char_length(description) <= 1000),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by_user_id bigint NOT NULL,
  updated_by_username text NOT NULL CHECK (char_length(updated_by_username) BETWEEN 1 AND 255)
);

CREATE TABLE meta.object_group_member (
  group_id bigint NOT NULL REFERENCES meta.object_group(group_id) ON DELETE RESTRICT,
  source_object_id bigint NOT NULL REFERENCES meta.source_object(source_object_id) ON DELETE RESTRICT,
  step_no smallint NOT NULL CHECK (step_no BETWEEN 1 AND 99),
  position smallint NOT NULL CHECK (position BETWEEN 1 AND 999),
  PRIMARY KEY (group_id, source_object_id),
  UNIQUE (group_id, step_no, position)
);
CREATE INDEX object_group_member_object ON meta.object_group_member (source_object_id);

CREATE TABLE etl.object_group_schedule (
  schedule_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  group_id bigint NOT NULL UNIQUE REFERENCES meta.object_group(group_id) ON DELETE RESTRICT,
  is_enabled boolean NOT NULL DEFAULT false,
  frequency text NOT NULL CHECK (frequency IN ('EVERY_MINUTES', 'EVERY_HOURS', 'DAILY', 'WEEKLY')),
  every_n integer,
  at_time time without time zone CHECK (at_time IS NULL OR extract(second FROM at_time) = 0),
  week_days smallint[],
  run_kind text NOT NULL DEFAULT 'RUN' CHECK (run_kind IN ('RUN', 'FULL_RERUN')),
  time_zone text NOT NULL DEFAULT 'Asia/Baku' CHECK (time_zone = 'Asia/Baku'),
  owner_user_id bigint,
  owner_username text CHECK (char_length(owner_username) BETWEEN 1 AND 255),
  next_run_at timestamptz,
  last_fired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by_user_id bigint NOT NULL,
  updated_by_username text NOT NULL CHECK (char_length(updated_by_username) BETWEEN 1 AND 255),
  CONSTRAINT object_group_schedule_shape CHECK (
       (frequency = 'EVERY_MINUTES' AND every_n BETWEEN 15 AND 720 AND at_time IS NULL AND week_days IS NULL)
    OR (frequency = 'EVERY_HOURS' AND every_n BETWEEN 1 AND 24 AND at_time IS NULL AND week_days IS NULL)
    OR (frequency = 'DAILY' AND every_n IS NULL AND at_time IS NOT NULL AND week_days IS NULL)
    OR (frequency = 'WEEKLY' AND every_n IS NULL AND at_time IS NOT NULL AND week_days IS NOT NULL
        AND cardinality(week_days) BETWEEN 1 AND 7 AND week_days <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[])),
  CONSTRAINT object_group_schedule_enabled CHECK (
    NOT is_enabled OR (next_run_at IS NOT NULL AND owner_user_id IS NOT NULL AND owner_username IS NOT NULL)),
  CONSTRAINT object_group_schedule_disabled CHECK (is_enabled OR next_run_at IS NULL)
);
CREATE INDEX object_group_schedule_due ON etl.object_group_schedule (next_run_at) WHERE is_enabled;

CREATE TABLE etl.object_group_run (
  group_run_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  group_id bigint NOT NULL REFERENCES meta.object_group(group_id) ON DELETE RESTRICT,
  run_kind text NOT NULL CHECK (run_kind IN ('RUN', 'FULL_RERUN')),
  trigger_kind text NOT NULL CHECK (trigger_kind IN ('MANUAL', 'SCHEDULED')),
  schedule_id bigint REFERENCES etl.object_group_schedule(schedule_id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'SUCCESS', 'FAILED', 'CANCELLED')),
  requested_by_user_id bigint NOT NULL,
  requested_by_username text NOT NULL CHECK (char_length(requested_by_username) BETWEEN 1 AND 255),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  stop_requested_at timestamptz,
  stop_requested_by_username text CHECK (char_length(stop_requested_by_username) BETWEEN 1 AND 255),
  resumed_count smallint NOT NULL DEFAULT 0 CHECK (resumed_count BETWEEN 0 AND 1000),
  message text CHECK (char_length(message) <= 4000),
  CONSTRAINT object_group_run_finished CHECK ((status = 'RUNNING') = (finished_at IS NULL)),
  CONSTRAINT object_group_run_trigger CHECK ((trigger_kind = 'SCHEDULED') = (schedule_id IS NOT NULL))
);
-- One running run per group.
CREATE UNIQUE INDEX object_group_run_active ON etl.object_group_run (group_id) WHERE status = 'RUNNING';
CREATE INDEX object_group_run_group ON etl.object_group_run (group_id, group_run_id DESC);

CREATE TABLE etl.object_group_run_item (
  item_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  group_run_id bigint NOT NULL REFERENCES etl.object_group_run(group_run_id) ON DELETE RESTRICT,
  source_object_id bigint NOT NULL REFERENCES meta.source_object(source_object_id) ON DELETE RESTRICT,
  step_no smallint NOT NULL CHECK (step_no BETWEEN 1 AND 99),
  position smallint NOT NULL CHECK (position BETWEEN 1 AND 999),
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'WAITING', 'QUEUED', 'SUCCESS', 'FAILED', 'NOT_RUN')),
  request_id bigint REFERENCES etl.object_run_request(request_id) ON DELETE RESTRICT,
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 1000),
  result_code text CHECK (result_code ~ '^[A-Z][A-Z0-9_]{0,59}$'),
  message text CHECK (char_length(message) <= 4000),
  started_at timestamptz,
  finished_at timestamptz,
  UNIQUE (group_run_id, source_object_id),
  UNIQUE (group_run_id, step_no, position),
  CONSTRAINT object_group_run_item_queued CHECK (status <> 'QUEUED' OR request_id IS NOT NULL)
);
CREATE INDEX object_group_run_item_request ON etl.object_group_run_item (request_id) WHERE request_id IS NOT NULL;

CREATE TABLE etl.object_group_schedule_event (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  schedule_id bigint NOT NULL REFERENCES etl.object_group_schedule(schedule_id) ON DELETE RESTRICT,
  group_id bigint NOT NULL REFERENCES meta.object_group(group_id) ON DELETE RESTRICT,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  event text NOT NULL CHECK (event IN ('STARTED', 'SKIPPED_BUSY', 'SKIPPED_NOT_READY')),
  planned_at timestamptz,
  group_run_id bigint REFERENCES etl.object_group_run(group_run_id) ON DELETE RESTRICT,
  message text CHECK (char_length(message) <= 1000),
  CONSTRAINT object_group_schedule_event_run CHECK ((event = 'STARTED') = (group_run_id IS NOT NULL))
);
CREATE INDEX object_group_schedule_event_schedule ON etl.object_group_schedule_event (schedule_id, event_id DESC);

-- The run queue: a request of a group run points to its item; GROUP requests carry no schedule (G9 of I09 unchanged).
ALTER TABLE etl.object_run_request
  ADD COLUMN group_run_item_id bigint REFERENCES etl.object_group_run_item(item_id) ON DELETE RESTRICT,
  DROP CONSTRAINT object_run_request_trigger_kind_check,
  ADD CONSTRAINT object_run_request_trigger_kind_check
    CHECK (trigger_kind IN ('MANUAL', 'SCHEDULED', 'RETRY', 'GROUP')),
  DROP CONSTRAINT object_run_request_trigger,
  ADD CONSTRAINT object_run_request_trigger CHECK (
    (trigger_kind IN ('SCHEDULED', 'RETRY')) = (schedule_id IS NOT NULL)
    AND (trigger_kind = 'RETRY') = (retry_of_request_id IS NOT NULL)
    AND (trigger_kind = 'RETRY') = (attempt > 1)
    AND (trigger_kind = 'GROUP') = (group_run_item_id IS NOT NULL));

-- ------------------------------------------------------------------ helpers (owner only)

-- "SOURCE.schema.object" of an object, for messages.
CREATE FUNCTION etl.object_group_object_label(p_source_object_id bigint)
RETURNS text
LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'meta' AS $fn$
  SELECT coalesce((SELECT s.code || '.' || o.source_schema || '.' || o.source_object
                     FROM meta.source_object o JOIN meta.source_system s ON s.source_system_id = o.source_system_id
                    WHERE o.source_object_id = p_source_object_id), 'object ' || p_source_object_id)
$fn$;

-- Objects of an active group that cannot be loaded now (labels, at most 5); NULL when every member is ready.
CREATE FUNCTION etl.object_group_not_ready(p_group_id bigint)
RETURNS text
LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'etl', 'meta' AS $fn$
  SELECT string_agg(x.label, ', ' ORDER BY x.step_no, x.position)
    FROM (SELECT etl.object_group_object_label(m.source_object_id) AS label, m.step_no, m.position
            FROM meta.object_group_member m
           WHERE m.group_id = p_group_id AND NOT etl.object_schedule_ready(m.source_object_id)
           ORDER BY m.step_no, m.position LIMIT 5) x
$fn$;

-- A new run of the group with one PENDING item per member (the order is fixed at the start). Checks are done by the
-- callers; a running run of the group gives unique_violation.
CREATE FUNCTION etl.object_group_run_create(p_group_id bigint, p_run_kind text, p_trigger_kind text,
  p_schedule_id bigint, p_user_id bigint, p_username text)
RETURNS bigint
LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'etl', 'meta' AS $fn$
DECLARE v_id bigint;
BEGIN
  INSERT INTO etl.object_group_run(group_id, run_kind, trigger_kind, schedule_id, requested_by_user_id,
                                   requested_by_username)
  VALUES (p_group_id, p_run_kind, p_trigger_kind, p_schedule_id, p_user_id, p_username)
  RETURNING group_run_id INTO v_id;
  INSERT INTO etl.object_group_run_item(group_run_id, source_object_id, step_no, position)
  SELECT v_id, m.source_object_id, m.step_no, m.position FROM meta.object_group_member m WHERE m.group_id = p_group_id;
  RETURN v_id;
END
$fn$;

-- ------------------------------------------------------------------ UI (dwh_app)

-- Create (p_group_id NULL) or change a group. The code is fixed after creation. p_members: JSON array of
-- {"source_object_id": n, "step_no": n}; the order inside a step is the order in the array. Members are replaced
-- as a whole; a running run keeps the list it started with.
CREATE FUNCTION app.object_group_save(p_token_hash text, p_group_id bigint, p_group_code text, p_group_name text,
  p_description text, p_is_active boolean, p_members jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'app', 'etl', 'meta', 'audit' AS $fn$
DECLARE
  v_actor bigint;
  v_username text;
  v_code text := upper(btrim(coalesce(p_group_code, '')));
  v_name text := btrim(coalesce(p_group_name, ''));
  v_desc text := nullif(btrim(coalesce(p_description, '')), '');
  v_count integer;
  g meta.object_group;
BEGIN
  v_actor := app.integration_run_admin_session_user(p_token_hash);
  v_username := left(coalesce(nullif(current_setting('dwh.actor_username', true), ''), 'user ' || v_actor), 255);
  IF p_is_active IS NULL THEN RAISE EXCEPTION 'Invalid group: active flag is required'; END IF;
  IF char_length(v_name) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid group: name must be 1-200 characters'; END IF;
  IF char_length(coalesce(v_desc, '')) > 1000 THEN RAISE EXCEPTION 'Invalid group: description is too long'; END IF;
  IF p_members IS NULL OR jsonb_typeof(p_members) <> 'array' THEN
    RAISE EXCEPTION 'Invalid group: members must be a list';
  END IF;
  v_count := jsonb_array_length(p_members);
  IF v_count NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid group: from 1 to 200 objects'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_members) e
              WHERE jsonb_typeof(e) <> 'object'
                 OR coalesce(e ->> 'source_object_id', '') !~ '^[1-9][0-9]{0,17}$'
                 OR coalesce(e ->> 'step_no', '') !~ '^[1-9][0-9]?$') THEN
    RAISE EXCEPTION 'Invalid group: each member needs an object and a step from 1 to 99';
  END IF;
  IF (SELECT count(DISTINCT (e ->> 'source_object_id')::bigint) FROM jsonb_array_elements(p_members) e) <> v_count THEN
    RAISE EXCEPTION 'Invalid group: an object is listed twice';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_members) e
              WHERE NOT EXISTS (SELECT 1 FROM meta.source_object o
                                 WHERE o.source_object_id = (e ->> 'source_object_id')::bigint)) THEN
    RAISE EXCEPTION 'Invalid group: source object not found';
  END IF;
  IF p_group_id IS NULL THEN
    IF v_code !~ '^[A-Z][A-Z0-9_]{1,59}$' THEN
      RAISE EXCEPTION 'Invalid group: code must be 2-60 Latin capital letters, digits or _ and start with a letter';
    END IF;
    IF EXISTS (SELECT 1 FROM meta.object_group x WHERE x.group_code = v_code) THEN
      RAISE EXCEPTION 'Invalid group: code is already used';
    END IF;
    INSERT INTO meta.object_group(group_code, group_name, description, is_active, updated_by_user_id, updated_by_username)
    VALUES (v_code, v_name, v_desc, p_is_active, v_actor, v_username)
    RETURNING * INTO g;
  ELSE
    SELECT * INTO g FROM meta.object_group x WHERE x.group_id = p_group_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Group not found'; END IF;
    IF v_code <> '' AND v_code <> g.group_code THEN RAISE EXCEPTION 'Invalid group: code cannot be changed'; END IF;
    UPDATE meta.object_group x
       SET group_name = v_name, description = v_desc, is_active = p_is_active, updated_at = clock_timestamp(),
           updated_by_user_id = v_actor, updated_by_username = v_username
     WHERE x.group_id = g.group_id
    RETURNING * INTO g;
    DELETE FROM meta.object_group_member m WHERE m.group_id = g.group_id;
  END IF;
  INSERT INTO meta.object_group_member(group_id, source_object_id, step_no, position)
  SELECT g.group_id, (e ->> 'source_object_id')::bigint, (e ->> 'step_no')::smallint,
         row_number() OVER (PARTITION BY (e ->> 'step_no')::smallint ORDER BY n)::smallint
    FROM jsonb_array_elements(p_members) WITH ORDINALITY AS a(e, n);
  PERFORM audit.log_security_event('OBJECT_GROUP_SAVED', 'OBJECT_GROUP', g.group_code,
    CASE WHEN p_group_id IS NULL THEN 'CREATE' ELSE 'UPDATE' END, 'SUCCESS',
    jsonb_build_object('group_id', g.group_id, 'group_name', g.group_name, 'is_active', g.is_active,
      'members', (SELECT jsonb_agg(jsonb_build_object('source_object_id', m.source_object_id, 'step_no', m.step_no,
                    'position', m.position) ORDER BY m.step_no, m.position)
                    FROM meta.object_group_member m WHERE m.group_id = g.group_id),
      'actor_user_id', v_actor));
  RETURN jsonb_build_object('group_id', g.group_id, 'group_code', g.group_code, 'members', v_count);
END
$fn$;

-- Create, change, enable or disable the schedule of a group (the form of I09; no retries, G6).
CREATE FUNCTION app.object_group_schedule_save(p_token_hash text, p_group_id bigint, p_enabled boolean,
  p_frequency text, p_every_n integer, p_at_time text, p_week_days integer[], p_run_kind text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'app', 'etl', 'meta', 'audit' AS $fn$
DECLARE
  v_actor bigint;
  v_username text;
  v_freq text := upper(btrim(coalesce(p_frequency, '')));
  v_kind text := upper(btrim(coalesce(p_run_kind, 'RUN')));
  v_time time;
  v_days smallint[];
  v_n integer := p_every_n;
  v_next timestamptz;
  g meta.object_group;
  s etl.object_group_schedule;
BEGIN
  v_actor := app.integration_run_admin_session_user(p_token_hash);
  v_username := left(coalesce(nullif(current_setting('dwh.actor_username', true), ''), 'user ' || v_actor), 255);
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'Invalid schedule: enabled flag is required'; END IF;
  SELECT * INTO g FROM meta.object_group x WHERE x.group_id = p_group_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group not found'; END IF;
  IF v_freq NOT IN ('EVERY_MINUTES', 'EVERY_HOURS', 'DAILY', 'WEEKLY') THEN
    RAISE EXCEPTION 'Invalid schedule: unknown frequency';
  END IF;
  IF v_kind NOT IN ('RUN', 'FULL_RERUN') THEN RAISE EXCEPTION 'Invalid schedule: unknown run kind'; END IF;
  IF v_freq = 'EVERY_MINUTES' AND (v_n IS NULL OR v_n NOT BETWEEN 15 AND 720) THEN
    RAISE EXCEPTION 'Invalid schedule: minutes must be from 15 to 720';
  END IF;
  IF v_freq = 'EVERY_HOURS' AND (v_n IS NULL OR v_n NOT BETWEEN 1 AND 24) THEN
    RAISE EXCEPTION 'Invalid schedule: hours must be from 1 to 24';
  END IF;
  IF v_freq IN ('DAILY', 'WEEKLY') THEN
    v_n := NULL;
    IF coalesce(p_at_time, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
      RAISE EXCEPTION 'Invalid schedule: time must be HH:MM';
    END IF;
    v_time := p_at_time::time;
  END IF;
  IF v_freq = 'WEEKLY' THEN
    IF p_week_days IS NULL OR cardinality(p_week_days) = 0
       OR EXISTS (SELECT 1 FROM unnest(p_week_days) d WHERE d IS NULL OR d NOT BETWEEN 1 AND 7) THEN
      RAISE EXCEPTION 'Invalid schedule: week days must be 1 (Monday) to 7 (Sunday)';
    END IF;
    SELECT array_agg(DISTINCT d::smallint ORDER BY d::smallint) INTO v_days FROM unnest(p_week_days) d;
  END IF;
  IF p_enabled AND NOT g.is_active THEN RAISE EXCEPTION 'Invalid schedule: the group is not active'; END IF;
  IF p_enabled THEN
    v_next := etl.object_schedule_next(v_freq, v_n, v_time, v_days, clock_timestamp());
  END IF;
  INSERT INTO etl.object_group_schedule AS x (group_id, is_enabled, frequency, every_n, at_time, week_days, run_kind,
      owner_user_id, owner_username, next_run_at, updated_by_user_id, updated_by_username)
  VALUES (p_group_id, p_enabled, v_freq, CASE WHEN v_freq IN ('EVERY_MINUTES', 'EVERY_HOURS') THEN v_n END,
      v_time, v_days, v_kind, CASE WHEN p_enabled THEN v_actor END, CASE WHEN p_enabled THEN v_username END,
      v_next, v_actor, v_username)
  ON CONFLICT (group_id) DO UPDATE
     SET is_enabled = EXCLUDED.is_enabled, frequency = EXCLUDED.frequency, every_n = EXCLUDED.every_n,
         at_time = EXCLUDED.at_time, week_days = EXCLUDED.week_days, run_kind = EXCLUDED.run_kind,
         owner_user_id = CASE WHEN EXCLUDED.is_enabled THEN EXCLUDED.owner_user_id ELSE x.owner_user_id END,
         owner_username = CASE WHEN EXCLUDED.is_enabled THEN EXCLUDED.owner_username ELSE x.owner_username END,
         next_run_at = EXCLUDED.next_run_at, updated_at = clock_timestamp(),
         updated_by_user_id = EXCLUDED.updated_by_user_id, updated_by_username = EXCLUDED.updated_by_username
  RETURNING * INTO s;
  PERFORM audit.log_security_event('OBJECT_GROUP_SCHEDULE_SAVED', 'OBJECT_GROUP', g.group_code, 'UPDATE', 'SUCCESS',
    jsonb_strip_nulls(jsonb_build_object('group_id', g.group_id, 'schedule_id', s.schedule_id, 'enabled', s.is_enabled,
      'frequency', s.frequency, 'every_n', s.every_n, 'at_time', to_char(s.at_time, 'HH24:MI'), 'week_days', s.week_days,
      'run_kind', s.run_kind, 'next_run_at', s.next_run_at, 'actor_user_id', v_actor)));
  RETURN jsonb_build_object('schedule_id', s.schedule_id, 'group_id', s.group_id, 'enabled', s.is_enabled,
    'next_run_at', s.next_run_at);
END
$fn$;

-- Manual run of a group: RUN or FULL_RERUN for every object (G7). The first object is queued by the dispatcher.
CREATE FUNCTION app.object_group_run_start(p_token_hash text, p_group_id bigint, p_run_kind text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'app', 'etl', 'meta', 'audit' AS $fn$
DECLARE
  v_actor bigint;
  v_username text;
  v_kind text := upper(btrim(coalesce(p_run_kind, '')));
  v_not_ready text;
  v_id bigint;
  g meta.object_group;
BEGIN
  v_actor := app.integration_run_admin_session_user(p_token_hash);
  v_username := left(coalesce(nullif(current_setting('dwh.actor_username', true), ''), 'user ' || v_actor), 255);
  IF v_kind NOT IN ('RUN', 'FULL_RERUN') THEN RAISE EXCEPTION 'Unsupported run kind'; END IF;
  SELECT * INTO g FROM meta.object_group x WHERE x.group_id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group not found'; END IF;
  IF NOT g.is_active THEN RAISE EXCEPTION 'Group is not active'; END IF;
  IF NOT EXISTS (SELECT 1 FROM meta.object_group_member m WHERE m.group_id = g.group_id) THEN
    RAISE EXCEPTION 'Group has no objects';
  END IF;
  v_not_ready := etl.object_group_not_ready(g.group_id);
  IF v_not_ready IS NOT NULL THEN
    RAISE EXCEPTION 'Objects of the group are not ready (no published READY configuration or not active): %', v_not_ready;
  END IF;
  BEGIN
    v_id := etl.object_group_run_create(g.group_id, v_kind, 'MANUAL', NULL, v_actor, v_username);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'Group already has a running run';
  END;
  PERFORM audit.log_security_event('OBJECT_GROUP_RUN_STARTED', 'OBJECT_GROUP', g.group_code, 'CREATE', 'SUCCESS',
    jsonb_build_object('group_id', g.group_id, 'group_run_id', v_id, 'run_kind', v_kind, 'trigger_kind', 'MANUAL',
      'actor_user_id', v_actor));
  RETURN v_id;
END
$fn$;

-- Continue a FAILED or CANCELLED run from its failed object (I15-04): the failed and not run objects become PENDING
-- again; only the last run of the group, and only when the group has no running run.
CREATE FUNCTION app.object_group_run_resume(p_token_hash text, p_group_run_id bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'app', 'etl', 'meta', 'audit' AS $fn$
DECLARE
  v_actor bigint;
  v_username text;
  v_not_ready text;
  v_items integer;
  r etl.object_group_run;
  g meta.object_group;
BEGIN
  v_actor := app.integration_run_admin_session_user(p_token_hash);
  v_username := left(coalesce(nullif(current_setting('dwh.actor_username', true), ''), 'user ' || v_actor), 255);
  SELECT * INTO r FROM etl.object_group_run x WHERE x.group_run_id = p_group_run_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group run not found'; END IF;
  SELECT * INTO g FROM meta.object_group x WHERE x.group_id = r.group_id FOR UPDATE;
  IF r.status NOT IN ('FAILED', 'CANCELLED') THEN
    RAISE EXCEPTION 'Only a failed or stopped group run can be continued';
  END IF;
  IF EXISTS (SELECT 1 FROM etl.object_group_run x WHERE x.group_id = r.group_id AND x.group_run_id > r.group_run_id) THEN
    RAISE EXCEPTION 'Only the last run of the group can be continued';
  END IF;
  IF EXISTS (SELECT 1 FROM etl.object_group_run x WHERE x.group_id = r.group_id AND x.status = 'RUNNING') THEN
    RAISE EXCEPTION 'Group already has a running run';
  END IF;
  IF NOT g.is_active THEN RAISE EXCEPTION 'Group is not active'; END IF;
  SELECT string_agg(etl.object_group_object_label(i.source_object_id), ', ' ORDER BY i.step_no, i.position)
    INTO v_not_ready
    FROM etl.object_group_run_item i
   WHERE i.group_run_id = r.group_run_id AND i.status IN ('FAILED', 'NOT_RUN')
     AND NOT etl.object_schedule_ready(i.source_object_id);
  IF v_not_ready IS NOT NULL THEN
    RAISE EXCEPTION 'Objects of the group are not ready (no published READY configuration or not active): %', v_not_ready;
  END IF;
  UPDATE etl.object_group_run_item i
     SET status = 'PENDING', request_id = NULL, result_code = NULL, message = NULL, started_at = NULL, finished_at = NULL
   WHERE i.group_run_id = r.group_run_id AND i.status IN ('FAILED', 'NOT_RUN');
  GET DIAGNOSTICS v_items = ROW_COUNT;
  IF v_items = 0 THEN RAISE EXCEPTION 'Group run has nothing to continue'; END IF;
  UPDATE etl.object_group_run x
     SET status = 'RUNNING', finished_at = NULL, message = NULL, stop_requested_at = NULL,
         stop_requested_by_username = NULL, resumed_count = x.resumed_count + 1
   WHERE x.group_run_id = r.group_run_id;
  PERFORM audit.log_security_event('OBJECT_GROUP_RUN_RESUMED', 'OBJECT_GROUP', g.group_code, 'UPDATE', 'SUCCESS',
    jsonb_build_object('group_id', g.group_id, 'group_run_id', r.group_run_id, 'items', v_items,
      'previous_status', r.status, 'actor_user_id', v_actor, 'actor_username', v_username));
  RETURN jsonb_build_object('group_run_id', r.group_run_id, 'items', v_items);
END
$fn$;

-- Stop a running group run (G10): objects not yet queued are not run; the object being loaded finishes and the run
-- becomes CANCELLED then (at once when nothing is queued).
CREATE FUNCTION app.object_group_run_stop(p_token_hash text, p_group_run_id bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'app', 'etl', 'meta', 'audit' AS $fn$
DECLARE
  v_actor bigint;
  v_username text;
  v_queued integer;
  r etl.object_group_run;
  v_code text;
BEGIN
  v_actor := app.integration_run_admin_session_user(p_token_hash);
  v_username := left(coalesce(nullif(current_setting('dwh.actor_username', true), ''), 'user ' || v_actor), 255);
  SELECT * INTO r FROM etl.object_group_run x WHERE x.group_run_id = p_group_run_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group run not found'; END IF;
  IF r.status <> 'RUNNING' THEN RAISE EXCEPTION 'Only a running group run can be stopped'; END IF;
  SELECT group_code INTO v_code FROM meta.object_group WHERE group_id = r.group_id;
  UPDATE etl.object_group_run_item i SET status = 'NOT_RUN', message = 'Stopped by ' || v_username
   WHERE i.group_run_id = r.group_run_id AND i.status IN ('PENDING', 'WAITING');
  SELECT count(*) INTO v_queued FROM etl.object_group_run_item i
   WHERE i.group_run_id = r.group_run_id AND i.status = 'QUEUED';
  UPDATE etl.object_group_run x
     SET stop_requested_at = clock_timestamp(), stop_requested_by_username = v_username,
         status = CASE WHEN v_queued = 0 THEN 'CANCELLED' ELSE x.status END,
         finished_at = CASE WHEN v_queued = 0 THEN clock_timestamp() END,
         message = CASE WHEN v_queued = 0 THEN 'Stopped by ' || v_username END
   WHERE x.group_run_id = r.group_run_id;
  PERFORM audit.log_security_event('OBJECT_GROUP_RUN_STOP_REQUESTED', 'OBJECT_GROUP', v_code, 'UPDATE', 'SUCCESS',
    jsonb_build_object('group_id', r.group_id, 'group_run_id', r.group_run_id, 'objects_loading', v_queued,
      'actor_user_id', v_actor));
  RETURN jsonb_build_object('group_run_id', r.group_run_id, 'stopped', v_queued = 0, 'objects_loading', v_queued);
END
$fn$;

-- Groups, members, schedules, last runs and the objects that may be added (tab "Groups").
CREATE FUNCTION app.object_group_list(p_token_hash text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'app', 'etl', 'meta' AS $fn$
DECLARE v_groups jsonb; v_objects jsonb;
BEGIN
  PERFORM app.integration_run_admin_session_user(p_token_hash);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'group_id', g.group_id, 'group_code', g.group_code, 'group_name', g.group_name, 'description', g.description,
      'is_active', g.is_active, 'updated_at', g.updated_at, 'updated_by_username', g.updated_by_username,
      'members', (SELECT coalesce(jsonb_agg(jsonb_build_object(
            'source_object_id', m.source_object_id, 'step_no', m.step_no, 'position', m.position,
            'source_code', s.code, 'source_schema', o.source_schema, 'source_object', o.source_object,
            'is_active', o.is_active, 'ready', etl.object_schedule_ready(m.source_object_id),
            'own_schedule_enabled', coalesce((SELECT sc.is_enabled FROM etl.object_schedule sc
                                               WHERE sc.source_object_id = m.source_object_id), false))
            ORDER BY m.step_no, m.position), '[]'::jsonb)
          FROM meta.object_group_member m
          JOIN meta.source_object o ON o.source_object_id = m.source_object_id
          JOIN meta.source_system s ON s.source_system_id = o.source_system_id
         WHERE m.group_id = g.group_id),
      'schedule', (SELECT jsonb_build_object('schedule_id', sc.schedule_id, 'enabled', sc.is_enabled,
            'frequency', sc.frequency, 'every_n', sc.every_n, 'at_time', to_char(sc.at_time, 'HH24:MI'),
            'week_days', sc.week_days, 'run_kind', sc.run_kind, 'time_zone', sc.time_zone,
            'owner_username', sc.owner_username, 'next_run_at', sc.next_run_at, 'last_fired_at', sc.last_fired_at,
            'updated_at', sc.updated_at, 'updated_by_username', sc.updated_by_username)
          FROM etl.object_group_schedule sc WHERE sc.group_id = g.group_id),
      'events', (SELECT coalesce(jsonb_agg(jsonb_build_object('event_id', e.event_id, 'event', e.event,
            'occurred_at', e.occurred_at, 'planned_at', e.planned_at, 'group_run_id', e.group_run_id,
            'message', e.message) ORDER BY e.event_id DESC), '[]'::jsonb)
          FROM (SELECT * FROM etl.object_group_schedule_event q WHERE q.group_id = g.group_id
                 ORDER BY q.event_id DESC LIMIT 5) e),
      'runs', (SELECT coalesce(jsonb_agg(jsonb_build_object(
            'group_run_id', r.group_run_id, 'status', r.status, 'run_kind', r.run_kind, 'trigger_kind', r.trigger_kind,
            'requested_by', r.requested_by_username, 'started_at', r.started_at, 'finished_at', r.finished_at,
            'stop_requested_at', r.stop_requested_at, 'stop_requested_by', r.stop_requested_by_username,
            'resumed_count', r.resumed_count, 'message', r.message,
            'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                  'item_id', i.item_id, 'source_object_id', i.source_object_id, 'step_no', i.step_no,
                  'position', i.position, 'label', etl.object_group_object_label(i.source_object_id),
                  'status', i.status, 'request_id', i.request_id, 'request_status', q.status,
                  'attempts', i.attempts, 'result_code', i.result_code, 'message', i.message,
                  'started_at', i.started_at, 'finished_at', i.finished_at) ORDER BY i.step_no, i.position), '[]'::jsonb)
                FROM etl.object_group_run_item i
                LEFT JOIN etl.object_run_request q ON q.request_id = i.request_id
               WHERE i.group_run_id = r.group_run_id)) ORDER BY r.group_run_id DESC), '[]'::jsonb)
          FROM (SELECT * FROM etl.object_group_run x WHERE x.group_id = g.group_id
                 ORDER BY x.group_run_id DESC LIMIT 10) r))
    ORDER BY g.group_code), '[]'::jsonb)
    INTO v_groups
    FROM meta.object_group g;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'source_object_id', o.source_object_id, 'source_code', s.code, 'source_type', s.source_type,
      'source_schema', o.source_schema, 'source_object', o.source_object, 'is_active', o.is_active,
      'ready', etl.object_schedule_ready(o.source_object_id),
      'own_schedule_enabled', coalesce((SELECT sc.is_enabled FROM etl.object_schedule sc
                                         WHERE sc.source_object_id = o.source_object_id), false))
      ORDER BY s.code, o.source_schema, o.source_object), '[]'::jsonb)
    INTO v_objects
    FROM meta.source_object o
    JOIN meta.source_system s ON s.source_system_id = o.source_system_id
   WHERE o.is_active
      OR EXISTS (SELECT 1 FROM meta.object_group_member m WHERE m.source_object_id = o.source_object_id);
  RETURN jsonb_build_object('time_zone', 'Asia/Baku', 'now', clock_timestamp(), 'groups', v_groups,
                            'objects', v_objects);
END
$fn$;

-- ------------------------------------------------------------------ dispatcher (dwh_etl)

-- Due group schedules start runs; a group that is still running is skipped (G6), an inactive group or a group with
-- objects that are not ready is skipped; after a pause only one run is made. Returns started runs.
CREATE FUNCTION etl.object_group_schedule_fire(p_worker_name text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'etl', 'meta', 'audit' AS $fn$
DECLARE
  v_worker text := btrim(coalesce(p_worker_name, ''));
  v_now timestamptz := clock_timestamp();
  v_started integer := 0;
  v_id bigint;
  v_not_ready text;
  sc etl.object_group_schedule;
  g meta.object_group;
BEGIN
  IF v_worker = '' OR char_length(v_worker) > 255 THEN RAISE EXCEPTION 'Worker name is required'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('dwh.object_group_schedule_fire')) THEN RETURN 0; END IF;
  PERFORM set_config('dwh.security_source', 'SCHEDULER', true);
  FOR sc IN SELECT * FROM etl.object_group_schedule x WHERE x.is_enabled AND x.next_run_at <= v_now
             ORDER BY x.next_run_at, x.schedule_id FOR UPDATE LOOP
    v_id := NULL;
    SELECT * INTO g FROM meta.object_group x WHERE x.group_id = sc.group_id;
    v_not_ready := CASE
      WHEN NOT g.is_active THEN 'The group is not active'
      WHEN NOT EXISTS (SELECT 1 FROM meta.object_group_member m WHERE m.group_id = g.group_id) THEN 'The group has no objects'
      ELSE 'Objects are not ready: ' || etl.object_group_not_ready(g.group_id) END;
    IF v_not_ready IS NOT NULL THEN
      INSERT INTO etl.object_group_schedule_event(schedule_id, group_id, event, planned_at, message)
      VALUES (sc.schedule_id, sc.group_id, 'SKIPPED_NOT_READY', sc.next_run_at, left(v_not_ready, 1000));
    ELSE
      BEGIN
        v_id := etl.object_group_run_create(g.group_id, sc.run_kind, 'SCHEDULED', sc.schedule_id,
                                            sc.owner_user_id, sc.owner_username);
      EXCEPTION WHEN unique_violation THEN
        v_id := NULL;
      END;
      IF v_id IS NULL THEN
        INSERT INTO etl.object_group_schedule_event(schedule_id, group_id, event, planned_at, message)
        VALUES (sc.schedule_id, sc.group_id, 'SKIPPED_BUSY', sc.next_run_at, 'The group is still running');
      ELSE
        INSERT INTO etl.object_group_schedule_event(schedule_id, group_id, event, planned_at, group_run_id)
        VALUES (sc.schedule_id, sc.group_id, 'STARTED', sc.next_run_at, v_id);
        PERFORM audit.log_security_event('OBJECT_GROUP_RUN_STARTED', 'OBJECT_GROUP', g.group_code, 'CREATE', 'SUCCESS',
          jsonb_build_object('group_id', g.group_id, 'group_run_id', v_id, 'run_kind', sc.run_kind,
            'trigger_kind', 'SCHEDULED', 'schedule_id', sc.schedule_id, 'planned_at', sc.next_run_at,
            'owner', sc.owner_username, 'worker', v_worker));
        v_started := v_started + 1;
      END IF;
    END IF;
    UPDATE etl.object_group_schedule x
       SET last_fired_at = v_now,
           next_run_at = etl.object_schedule_next(x.frequency, x.every_n, x.at_time, x.week_days, v_now)
     WHERE x.schedule_id = sc.schedule_id;
  END LOOP;
  RETURN v_started;
END
$fn$;

-- Moves every running group run forward (I15-02): takes the result of the queued object, stops the run on an error
-- (G3) or on a stop request (G10), finishes it when all objects succeeded, otherwise queues the next object
-- (step, then position) as a GROUP request; a busy object is waited for (G4); an object that is not ready fails
-- the run with OBJECT_NOT_READY. Returns the number of requests created.
CREATE FUNCTION etl.object_group_advance(p_worker_name text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'etl', 'meta', 'audit' AS $fn$
DECLARE
  v_worker text := btrim(coalesce(p_worker_name, ''));
  v_created integer := 0;
  v_code text;
  v_id bigint;
  r etl.object_group_run;
  i etl.object_group_run_item;
  q etl.object_run_request;
  v_failed etl.object_group_run_item;
BEGIN
  IF v_worker = '' OR char_length(v_worker) > 255 THEN RAISE EXCEPTION 'Worker name is required'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('dwh.object_group_advance')) THEN RETURN 0; END IF;
  PERFORM set_config('dwh.security_source', 'SCHEDULER', true);
  FOR r IN SELECT * FROM etl.object_group_run x WHERE x.status = 'RUNNING' ORDER BY x.group_run_id FOR UPDATE LOOP
    SELECT group_code INTO v_code FROM meta.object_group WHERE group_id = r.group_id;
    -- 1. results of the queued objects
    FOR i IN SELECT * FROM etl.object_group_run_item x WHERE x.group_run_id = r.group_run_id AND x.status = 'QUEUED'
              FOR UPDATE LOOP
      SELECT * INTO q FROM etl.object_run_request x WHERE x.request_id = i.request_id;
      CONTINUE WHEN q.status NOT IN ('SUCCESS', 'FAILED', 'CANCELLED');
      UPDATE etl.object_group_run_item x
         SET status = CASE WHEN q.status = 'SUCCESS' THEN 'SUCCESS' ELSE 'FAILED' END,
             result_code = coalesce(q.result_code, CASE WHEN q.status = 'CANCELLED' THEN 'CANCELLED' END),
             message = left(coalesce(q.message, CASE WHEN q.status = 'CANCELLED'
                                                     THEN 'The run request was cancelled' END), 4000),
             finished_at = coalesce(q.finished_at, clock_timestamp())
       WHERE x.item_id = i.item_id;
    END LOOP;
    -- 2. an error stops the run (G3)
    SELECT * INTO v_failed FROM etl.object_group_run_item x
     WHERE x.group_run_id = r.group_run_id AND x.status = 'FAILED' ORDER BY x.step_no, x.position LIMIT 1;
    IF FOUND AND NOT EXISTS (SELECT 1 FROM etl.object_group_run_item x
                              WHERE x.group_run_id = r.group_run_id AND x.status = 'QUEUED') THEN
      UPDATE etl.object_group_run_item x SET status = 'NOT_RUN', message = 'Not run: an earlier object failed'
       WHERE x.group_run_id = r.group_run_id AND x.status IN ('PENDING', 'WAITING');
      UPDATE etl.object_group_run x
         SET status = 'FAILED', finished_at = clock_timestamp(),
             message = left('Object ' || etl.object_group_object_label(v_failed.source_object_id) || ' failed: '
                            || coalesce(v_failed.result_code, 'ERROR')
                            || coalesce(' - ' || v_failed.message, ''), 4000)
       WHERE x.group_run_id = r.group_run_id;
      PERFORM audit.log_security_event('OBJECT_GROUP_RUN_FINISHED', 'OBJECT_GROUP', v_code, 'UPDATE', 'FAILURE',
        jsonb_build_object('group_id', r.group_id, 'group_run_id', r.group_run_id, 'status', 'FAILED',
          'failed_object_id', v_failed.source_object_id, 'result_code', v_failed.result_code, 'worker', v_worker));
      CONTINUE;
    END IF;
    -- 3. still loading
    CONTINUE WHEN EXISTS (SELECT 1 FROM etl.object_group_run_item x
                           WHERE x.group_run_id = r.group_run_id AND x.status = 'QUEUED');
    -- 4. stop requested (G10): the current object has finished
    IF r.stop_requested_at IS NOT NULL THEN
      UPDATE etl.object_group_run_item x SET status = 'NOT_RUN',
             message = 'Stopped by ' || coalesce(r.stop_requested_by_username, 'user')
       WHERE x.group_run_id = r.group_run_id AND x.status IN ('PENDING', 'WAITING');
      UPDATE etl.object_group_run x
         SET status = 'CANCELLED', finished_at = clock_timestamp(),
             message = 'Stopped by ' || coalesce(r.stop_requested_by_username, 'user')
       WHERE x.group_run_id = r.group_run_id;
      PERFORM audit.log_security_event('OBJECT_GROUP_RUN_FINISHED', 'OBJECT_GROUP', v_code, 'UPDATE', 'SUCCESS',
        jsonb_build_object('group_id', r.group_id, 'group_run_id', r.group_run_id, 'status', 'CANCELLED',
          'worker', v_worker));
      CONTINUE;
    END IF;
    -- 5. the next object, or the end of the run
    SELECT * INTO i FROM etl.object_group_run_item x
     WHERE x.group_run_id = r.group_run_id AND x.status IN ('PENDING', 'WAITING')
     ORDER BY x.step_no, x.position LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN
      UPDATE etl.object_group_run x SET status = 'SUCCESS', finished_at = clock_timestamp()
       WHERE x.group_run_id = r.group_run_id;
      PERFORM audit.log_security_event('OBJECT_GROUP_RUN_FINISHED', 'OBJECT_GROUP', v_code, 'UPDATE', 'SUCCESS',
        jsonb_build_object('group_id', r.group_id, 'group_run_id', r.group_run_id, 'status', 'SUCCESS',
          'worker', v_worker));
      CONTINUE;
    END IF;
    IF NOT etl.object_schedule_ready(i.source_object_id) THEN
      UPDATE etl.object_group_run_item x
         SET status = 'FAILED', result_code = 'OBJECT_NOT_READY', finished_at = clock_timestamp(),
             message = 'The object or its source is not active, or the configuration is not READY'
       WHERE x.item_id = i.item_id;
      UPDATE etl.object_group_run_item x SET status = 'NOT_RUN', message = 'Not run: an earlier object failed'
       WHERE x.group_run_id = r.group_run_id AND x.status IN ('PENDING', 'WAITING');
      UPDATE etl.object_group_run x
         SET status = 'FAILED', finished_at = clock_timestamp(),
             message = left('Object ' || etl.object_group_object_label(i.source_object_id) || ' failed: OBJECT_NOT_READY', 4000)
       WHERE x.group_run_id = r.group_run_id;
      PERFORM audit.log_security_event('OBJECT_GROUP_RUN_FINISHED', 'OBJECT_GROUP', v_code, 'UPDATE', 'FAILURE',
        jsonb_build_object('group_id', r.group_id, 'group_run_id', r.group_run_id, 'status', 'FAILED',
          'failed_object_id', i.source_object_id, 'result_code', 'OBJECT_NOT_READY', 'worker', v_worker));
      CONTINUE;
    END IF;
    v_id := NULL;
    BEGIN
      INSERT INTO etl.object_run_request(source_object_id, run_kind, requested_by_user_id, requested_by_username,
                                         trigger_kind, group_run_item_id)
      VALUES (i.source_object_id, r.run_kind, r.requested_by_user_id, r.requested_by_username, 'GROUP', i.item_id)
      RETURNING request_id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      v_id := NULL;
    END;
    IF v_id IS NULL THEN
      -- G4: the object is loaded by another request; wait for it
      IF i.status <> 'WAITING' THEN
        UPDATE etl.object_group_run_item x
           SET status = 'WAITING', message = 'Waiting: the object already has an active run request'
         WHERE x.item_id = i.item_id;
      END IF;
      CONTINUE;
    END IF;
    UPDATE etl.object_group_run_item x
       SET status = 'QUEUED', request_id = v_id, attempts = x.attempts + 1, message = NULL,
           started_at = clock_timestamp()
     WHERE x.item_id = i.item_id;
    PERFORM audit.log_security_event('OBJECT_RUN_REQUEST_CREATED', 'SOURCE_OBJECT', i.source_object_id::text,
      'CREATE', 'SUCCESS', jsonb_build_object('request_id', v_id, 'run_kind', r.run_kind, 'trigger_kind', 'GROUP',
        'group_code', v_code, 'group_run_id', r.group_run_id, 'step_no', i.step_no, 'owner', r.requested_by_username,
        'worker', v_worker));
    v_created := v_created + 1;
  END LOOP;
  RETURN v_created;
END
$fn$;

-- ------------------------------------------------------------------ privileges

REVOKE ALL ON meta.object_group, meta.object_group_member, etl.object_group_schedule, etl.object_group_run,
  etl.object_group_run_item, etl.object_group_schedule_event FROM PUBLIC;
REVOKE ALL ON FUNCTION etl.object_group_object_label(bigint), etl.object_group_not_ready(bigint),
  etl.object_group_run_create(bigint, text, text, bigint, bigint, text),
  app.object_group_save(text, bigint, text, text, text, boolean, jsonb),
  app.object_group_schedule_save(text, bigint, boolean, text, integer, text, integer[], text),
  app.object_group_run_start(text, bigint, text), app.object_group_run_resume(text, bigint),
  app.object_group_run_stop(text, bigint), app.object_group_list(text),
  etl.object_group_schedule_fire(text), etl.object_group_advance(text) FROM PUBLIC;

-- Default privileges of schemas meta/etl/app (rule since 005): remove every grant on the new objects except the owner's.
DO $acl$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT CASE c.relkind WHEN 'S' THEN 'SEQUENCE ' ELSE 'TABLE ' END || c.oid::regclass::text AS obj, x.grantee
      FROM pg_class c, aclexplode(c.relacl) x
     WHERE (c.oid IN ('meta.object_group'::regclass, 'meta.object_group_member'::regclass,
                      'etl.object_group_schedule'::regclass, 'etl.object_group_run'::regclass,
                      'etl.object_group_run_item'::regclass, 'etl.object_group_schedule_event'::regclass)
            OR c.oid IN (SELECT d.objid FROM pg_depend d
                          WHERE d.refobjid IN ('meta.object_group'::regclass, 'meta.object_group_member'::regclass,
                                               'etl.object_group_schedule'::regclass, 'etl.object_group_run'::regclass,
                                               'etl.object_group_run_item'::regclass,
                                               'etl.object_group_schedule_event'::regclass)
                            AND d.classid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')))
       AND x.grantee <> c.relowner
    UNION
    SELECT 'FUNCTION ' || p.oid::regprocedure::text, x.grantee
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, aclexplode(p.proacl) x
     WHERE ((n.nspname = 'etl' AND p.proname IN ('object_group_object_label', 'object_group_not_ready',
                                                 'object_group_run_create', 'object_group_schedule_fire',
                                                 'object_group_advance'))
         OR (n.nspname = 'app' AND p.proname IN ('object_group_save', 'object_group_schedule_save',
                                                 'object_group_run_start', 'object_group_run_resume',
                                                 'object_group_run_stop', 'object_group_list')))
       AND x.grantee <> p.proowner
  LOOP
    EXECUTE format('REVOKE ALL ON %s FROM %s', r.obj,
                   CASE WHEN r.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(r.grantee)) END);
    RAISE NOTICE 'DEFAULT_GRANT_REVOKED % FROM %', r.obj,
                 CASE WHEN r.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(r.grantee) END;
  END LOOP;
END
$acl$;

GRANT EXECUTE ON FUNCTION
  app.object_group_save(text, bigint, text, text, text, boolean, jsonb),
  app.object_group_schedule_save(text, bigint, boolean, text, integer, text, integer[], text),
  app.object_group_run_start(text, bigint, text), app.object_group_run_resume(text, bigint),
  app.object_group_run_stop(text, bigint), app.object_group_list(text)
TO dwh_app;
GRANT EXECUTE ON FUNCTION etl.object_group_schedule_fire(text), etl.object_group_advance(text) TO dwh_etl;

SELECT 'MIGRATION_047_DONE' AS result;
