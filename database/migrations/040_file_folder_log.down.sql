-- Rollback of 040: removes the function. Events already written stay in the audit journal; folders stay on disk.
DROP FUNCTION app.integration_file_folder_log(text, bigint, text, text);
SELECT 'ROLLBACK_040_DONE' AS result;
