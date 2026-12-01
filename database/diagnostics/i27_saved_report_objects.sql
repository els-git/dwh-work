-- I27 (01.12.2026): why a saved report is "not available to the role". Read only: report, its objects in the
-- whitelist of the assistant, whether the table still exists. No SQL text of reports is shown.
SELECT r.report_id, r.title, r.created_at::date AS created, i.object_id,
       coalesce(o.schema_name || '.' || o.object_name, '(нет в белом списке)') AS object, o.is_active AS in_whitelist,
       o.required_permission_code AS permission,
       o.object_id IS NOT NULL AND to_regclass(format('%I.%I', o.schema_name, o.object_name)) IS NOT NULL AS table_exists
  FROM app.saved_report r
 CROSS JOIN LATERAL unnest(r.object_ids) i(object_id)
  LEFT JOIN meta.ai_report_object o ON o.object_id = i.object_id
 WHERE r.is_active
 ORDER BY r.report_id, i.object_id;
