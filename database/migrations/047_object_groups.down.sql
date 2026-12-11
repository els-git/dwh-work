-- Rollback of 047 (I15): removes groups, their runs and schedules, and the GROUP kind of the run queue. It refuses
-- when groups or group requests exist (they would be lost); then restore from the copy pre-047.
-- Run as dwh_admin:  psql -1 -v ON_ERROR_STOP=1 -f 047_object_groups.down.sql
DO $pre$
BEGIN
  IF to_regclass('meta.object_group') IS NULL THEN
    RAISE EXCEPTION 'STOP: 047 is not applied';
  END IF;
  IF EXISTS (SELECT 1 FROM meta.object_group)
     OR EXISTS (SELECT 1 FROM etl.object_run_request WHERE trigger_kind = 'GROUP') THEN
    RAISE EXCEPTION 'STOP: groups or group run requests exist; restore from the copy pre-047';
  END IF;
END
$pre$;
DROP FUNCTION etl.object_group_advance(text);
DROP FUNCTION etl.object_group_schedule_fire(text);
DROP FUNCTION app.object_group_list(text);
DROP FUNCTION app.object_group_run_stop(text, bigint);
DROP FUNCTION app.object_group_run_resume(text, bigint);
DROP FUNCTION app.object_group_run_start(text, bigint, text);
DROP FUNCTION app.object_group_schedule_save(text, bigint, boolean, text, integer, text, integer[], text);
DROP FUNCTION app.object_group_save(text, bigint, text, text, text, boolean, jsonb);
DROP FUNCTION etl.object_group_run_create(bigint, text, text, bigint, bigint, text);
DROP FUNCTION etl.object_group_not_ready(bigint);
DROP FUNCTION etl.object_group_object_label(bigint);
ALTER TABLE etl.object_run_request
  DROP CONSTRAINT object_run_request_trigger,
  DROP CONSTRAINT object_run_request_trigger_kind_check,
  DROP COLUMN group_run_item_id,
  ADD CONSTRAINT object_run_request_trigger_kind_check CHECK (trigger_kind IN ('MANUAL', 'SCHEDULED', 'RETRY')),
  ADD CONSTRAINT object_run_request_trigger CHECK (
    (trigger_kind = 'MANUAL') = (schedule_id IS NULL)
    AND (trigger_kind = 'RETRY') = (retry_of_request_id IS NOT NULL)
    AND (trigger_kind = 'RETRY') = (attempt > 1));
DROP TABLE etl.object_group_schedule_event;
DROP TABLE etl.object_group_run_item;
DROP TABLE etl.object_group_run;
DROP TABLE etl.object_group_schedule;
DROP TABLE meta.object_group_member;
DROP TABLE meta.object_group;
SELECT 'ROLLBACK_047_DONE' AS result;
