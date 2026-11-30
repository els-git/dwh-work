-- E0 ONLY (sandbox): columns and schema that package 041 needs on top of e0_app_audit_stub.sql, as in dwh
-- (inventory of 30.11.2026, plan I25 section 8). Never run against dwh or a copy of it.
ALTER TABLE app.user_account ADD COLUMN is_system boolean NOT NULL DEFAULT false;
CREATE SCHEMA IF NOT EXISTS etl;
INSERT INTO app.user_account (user_id, username, account_level, is_active, is_system) VALUES
  (3, 'admin2', 'ADMIN', true, false), (4, 'user3', 'USER', true, false), (5, 'user4', 'USER', false, false),
  (6, 'svc', 'USER', true, true);
