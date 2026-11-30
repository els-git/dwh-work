-- E0 ONLY (sandbox), after e0_app_audit_stub.sql: meta.source_object with the required columns of dwh
-- (inventory of I03-05, 20.11.2026) and object types up to 034 (FILE). Never run against dwh or a copy of it.
CREATE TABLE meta.source_object (
  source_object_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_system_id bigint NOT NULL REFERENCES meta.source_system (source_system_id),
  source_schema varchar(128) NOT NULL,
  source_object varchar(128) NOT NULL,
  object_type varchar(30) NOT NULL CHECK (object_type IN ('TABLE', 'VIEW', 'API', 'FILE')),
  load_strategy varchar(30) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_system_id, source_schema, source_object));
