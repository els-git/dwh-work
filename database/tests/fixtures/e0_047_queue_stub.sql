-- E0 ONLY (sandbox), after e0_app_audit_stub.sql, e0_015_run_admin_stub.sql and e0_040_source_object_stub.sql, before
-- the real package 032: the run queue of package 015 (columns, checks and indexes as in dwh, inventory of I15,
-- 11.12.2026; the references to etl.object_run / object_ods_run are left out), meta.object_config_current reduced
-- to the columns used by etl.object_schedule_ready, and the default privileges of schemas meta and etl read from
-- dwh. Run as dwh_admin. Never run against dwh or a copy of it.
CREATE SCHEMA IF NOT EXISTS etl;
ALTER DEFAULT PRIVILEGES IN SCHEMA etl GRANT SELECT ON TABLES TO dwh_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA etl GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON TABLES TO dwh_etl;
ALTER DEFAULT PRIVILEGES IN SCHEMA etl GRANT SELECT, UPDATE, USAGE ON SEQUENCES TO dwh_etl;
ALTER DEFAULT PRIVILEGES IN SCHEMA meta GRANT SELECT ON TABLES TO dwh_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA meta GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON TABLES TO dwh_etl;
ALTER DEFAULT PRIVILEGES IN SCHEMA meta GRANT SELECT, UPDATE, USAGE ON SEQUENCES TO dwh_etl;

CREATE TABLE meta.object_config_current (
  source_object_id bigint PRIMARY KEY REFERENCES meta.source_object(source_object_id),
  status text NOT NULL CHECK (status IN ('READY', 'DRIFT')));

CREATE TABLE etl.object_run_request (
  request_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_object_id bigint NOT NULL REFERENCES meta.source_object(source_object_id) ON DELETE RESTRICT,
  run_kind text NOT NULL CHECK (run_kind IN ('RUN', 'CONTINUE_ODS', 'FULL_RERUN')),
  status text NOT NULL DEFAULT 'QUEUED'
    CHECK (status IN ('QUEUED', 'CLAIMED', 'RUNNING', 'SUCCESS', 'FAILED', 'CANCELLED')),
  requested_by_user_id bigint NOT NULL,
  requested_by_username text NOT NULL CHECK (char_length(requested_by_username) BETWEEN 1 AND 255),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  claimed_by text CHECK (char_length(claimed_by) BETWEEN 1 AND 255),
  claimed_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  stg_run_id bigint,
  ods_run_id bigint,
  result_code text CHECK (result_code ~ '^[A-Z][A-Z0-9_]{0,59}$'),
  message text CHECK (char_length(message) <= 4000),
  CONSTRAINT object_run_request_finished CHECK (
    (status IN ('SUCCESS', 'FAILED', 'CANCELLED')) = (finished_at IS NOT NULL)),
  CONSTRAINT object_run_request_claimed CHECK (
    status IN ('QUEUED', 'CANCELLED') OR (claimed_by IS NOT NULL AND claimed_at IS NOT NULL)
    OR (status = 'FAILED' AND claimed_at IS NULL))
);
CREATE UNIQUE INDEX object_run_request_active ON etl.object_run_request (source_object_id)
  WHERE status IN ('QUEUED', 'CLAIMED', 'RUNNING');
CREATE INDEX object_run_request_queue ON etl.object_run_request (status, requested_at, request_id);
CREATE INDEX object_run_request_object ON etl.object_run_request (source_object_id, request_id DESC);
REVOKE ALL ON etl.object_run_request FROM dwh_app, dwh_etl;
