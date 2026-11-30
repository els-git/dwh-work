-- Rollback of 039: removes the functions, triggers and the column module_resource_id.
-- Refuses when a source system is in another module than CDP: the choice would be lost (restore from pre-039 or
-- move the sources back to CDP in the interface first). Audit events of module changes remain.
DO $pre$
DECLARE
  v_moved text;
BEGIN
  SELECT string_agg(s.code::text, ', ') INTO v_moved
    FROM meta.source_system s JOIN app.resource r ON r.resource_id = s.module_resource_id
   WHERE r.resource_code <> 'CDP';
  IF v_moved IS NOT NULL THEN
    RAISE EXCEPTION 'STOP: source systems outside module CDP would lose their module: %', v_moved;
  END IF;
END
$pre$;
DROP FUNCTION app.integration_module_options(text);
DROP FUNCTION app.integration_source_system_modules(text);
DROP FUNCTION app.integration_source_system_set_module(text, bigint, text);
DROP TRIGGER trg_resource_module_in_use ON app.resource;
DROP FUNCTION app.resource_module_in_use_guard();
DROP TRIGGER trg_source_system_module_check ON meta.source_system;
DROP FUNCTION meta.source_system_module_check();
ALTER TABLE meta.source_system DROP COLUMN module_resource_id;
SELECT 'ROLLBACK_039_DONE' AS result;
