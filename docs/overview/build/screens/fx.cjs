// Demo data for documentation screenshots (synthetic, no real data): loads screens.
const T = (minAgo) => new Date(Date.now() - minAgo * 60e3).toISOString();
const perms = ['ADMIN_ACCESS_MANAGE','ADMIN_INTEGRATION_MANAGE','ADMIN_MODULE_MANAGE','ADMIN_ROLE_MANAGE','ADMIN_USER_MANAGE','AI_ADMIN_MANAGE','AI_ASSISTANT_USE','AI_REPORT_RUN','INTEGRATION_VIEW','NAV_DQ_VIEW','NAV_ETL_VIEW','NAV_INTEGRATION_VIEW','NAV_REPORTING_VIEW','REPORT_VIEW','ETL_VIEW','DQ_VIEW'];
const me = { authenticated: true, user: { user_id: 1, username: 'e.asgarov', display_name: 'Эльшад Асгаров', email: null, account_level: 'ADMIN', auth_provider: 'LDAP', is_system: false, must_change_password: false, session_id: 1, session_created_at: T(30), session_expires_at: T(-420) }, roles: [{ role_code: 'DWH_ADMIN', role_name: 'Администратор DWH' }], permissions: perms.map(x => ({ permission_code: x, permission_name: x, permission_group: 'X' })), resources: [{ resource_type: 'MODULE', resource_code: 'CDP' }] };
const base = (id, src, schema, name) => ({ source_object_id: id, source_system_code: src, source_schema: schema, source_object: name, is_active: true, is_legacy: false,
  load_version_no: 2, load_status: 'READY', load_strategy: 'FULL', stg_schema: 'stg', stg_table: (schema + '_' + name).toLowerCase(), ods_version_no: 1, ods_status: 'READY', ods_table: (schema + '_' + name).toLowerCase(),
  stg_run_id: id * 10, stg_batch_run_id: id * 10, stg_run_status: 'SUCCESS', stg_started_at: T(40), stg_finished_at: T(39), stg_rows_read: 0, stg_rows_inserted: 0,
  stg_rows_updated: 0, stg_error_code: null, stg_error_message: null, ods_run_id: id * 10 + 1, ods_batch_run_id: id * 10 + 1, ods_run_status: 'SUCCESS', ods_from_stg_run_id: id * 10,
  ods_started_at: T(39), ods_finished_at: T(38), ods_rows_read: 0, ods_rows_inserted: 0, ods_rows_updated: 0, ods_error_code: null, ods_error_message: null,
  can_continue_ods: false, last_request_id: id * 7, last_request_kind: 'RUN', last_request_status: 'SUCCESS', last_request_by: 'e.asgarov', last_request_at: T(41),
  last_request_finished_at: T(38), last_request_result: 'SUCCESS', last_request_message: null, has_active_request: false, file_errors: 0 });
const O = (id, src, schema, name, rows, extra) => Object.assign(base(id, src, schema, name), { stg_rows_read: rows, stg_rows_inserted: Math.round(rows * 0.02), stg_rows_updated: Math.round(rows * 0.01), ods_rows_read: rows, ods_rows_inserted: Math.round(rows * 0.02), ods_rows_updated: Math.round(rows * 0.01) }, extra || {});
const objects = [
  O(1, 'CRM_RETAIL', 'app_retail', 'applicant', 44300, { load_strategy: 'INCREMENTAL' }),
  O(2, 'CRM_RETAIL', 'app_retail', 'application', 61250, { load_strategy: 'INCREMENTAL' }),
  O(3, 'CRM_RETAIL', 'app_retail', 'dir_currency', 12),
  O(4, 'CRM_RETAIL', 'app_retail', 'dir_branch', 48),
  O(24, 'PROCESS_VIEWER', 'public', 'app_users', 136),
  O(25, 'PROCESS_VIEWER', 'public', 'audit_log', 128450, { load_strategy: 'INCREMENTAL' }),
  O(26, 'PROCESS_VIEWER', 'public', 'services', 136, { stg_run_status: 'FAILED', ods_run_status: null, stg_error_code: 'TYPE_CONVERSION', stg_error_message: '4 of 136 rows invalid in "created_at"; values: \'31.02.2026\' x4', last_request_status: 'FAILED', last_request_result: 'FAILED' }),
  O(30, 'PV_API', 'api', 'services', 136, { has_active_request: true, last_request_status: 'RUNNING', last_request_result: null, last_request_finished_at: null }),
  O(31, 'PV_FILES', 'files', 'services_daily', 136, { file_errors: 1 }),
];
const sched = (id, src, schema, name, s) => ({ source_object_id: id, source_code: src, source_schema: schema, source_object: name, is_active: true, ready: true, schedule: s,
  requests: s ? [{ request_id: id * 7, trigger_kind: 'SCHEDULED', attempt: 1, run_kind: 'RUN', status: 'SUCCESS', result_code: null, requested_by: 'e.asgarov', requested_at: T(41), finished_at: T(38) }] : [], events: [] });
const S = (freq, n, at, days) => ({ schedule_id: 1, enabled: true, frequency: freq, every_n: n, at_time: at, week_days: days, run_kind: 'RUN', retry_count: 2, retry_delay_minutes: 10, time_zone: 'Asia/Baku', owner_username: 'e.asgarov', next_run_at: T(-25), last_fired_at: T(35), updated_at: T(3000), updated_by_username: 'e.asgarov' });
const schedules = { time_zone: 'Asia/Baku', now: T(0), objects: [
  sched(1, 'CRM_RETAIL', 'app_retail', 'applicant', S('DAILY', null, '06:30', null)),
  sched(2, 'CRM_RETAIL', 'app_retail', 'application', S('DAILY', null, '06:45', null)),
  sched(24, 'PROCESS_VIEWER', 'public', 'app_users', S('EVERY_MINUTES', 15, null, null)),
  sched(25, 'PROCESS_VIEWER', 'public', 'audit_log', S('EVERY_HOURS', 1, null, null)),
  sched(30, 'PV_API', 'api', 'services', S('WEEKLY', null, '07:00', [1, 3, 5])),
  sched(31, 'PV_FILES', 'files', 'services_daily', null)] };
const mart = (id, code, title, rows, extra) => Object.assign({ mart_id: id, mart_code: code, title, description: null, ai_enabled: true, auto_after_ods: true, is_active: true,
  published_version_id: id, published_version_no: 3, published_at: T(5000), draft_version_no: null, draft_ddl_status: null, table_exists: true, last_run_id: id * 3,
  last_run_status: 'SUCCESS', last_run_started_at: T(37), last_run_finished_at: T(36), last_run_rows: rows, last_run_error_code: null, last_run_error_message: null,
  last_run_diagnostic: null, last_request_id: id * 3, last_request_trigger: 'AFTER_ODS', last_request_status: 'SUCCESS', last_request_by: 'dispatcher', last_request_at: T(37),
  last_request_result: 'SUCCESS', has_active_request: false, draft_build_status: 'NONE', draft_build_message: null, is_deleted: false }, extra || {});
const marts = [mart(1, 'cdp_clients', 'Клиенты (единый профиль)', 44300), mart(2, 'crm_applicants_sql', 'Заявители CRM (SQL)', 44300),
  mart(3, 'retail_applications', 'Розничные заявки', 61250), mart(4, 'pv_user_activity', 'Активность пользователей ProcessViewer', 2150, { auto_after_ods: false, last_request_trigger: 'MANUAL' })];
const run = (id, code, status, min, msg) => ({ batch_run_id: id, source_batch_run_id: id, pipeline_code: code, run_mode: 'FULL', root_batch_run_id: id, resume_from_batch_run_id: null, attempt_no: 1,
  preflight_batch_run_id: null, business_date: null, trigger_type: 'SCHEDULED', status, started_at: T(min), finished_at: T(min - 1), created_by: 'dispatcher', message: msg,
  contract_versions: 0, mapping_versions: 1, jobs_success: status === 'SUCCESS' ? 1 : 0, jobs_failed: status === 'FAILED' ? 1 : 0, jobs_skipped: 0, jobs_pending: 0 });
const runs = [run(512, 'OBJECT_STG_1', 'SUCCESS', 40, 'app_retail.applicant: 44 300 read, 886 inserted, 443 updated'), run(513, 'OBJECT_ODS_1', 'SUCCESS', 39, 'ods: 886 inserted'),
  run(514, 'OBJECT_STG_26', 'FAILED', 30, 'TYPE_CONVERSION: 4 of 136 rows invalid'), run(515, 'OBJECT_STG_24', 'SUCCESS', 15, '136 read, 2 updated'), run(516, 'OBJECT_ODS_24', 'SUCCESS', 14, '2 updated'),
  run(517, 'OBJECT_STG_30', 'SUCCESS', 9, 'api.services: 3 pages, 136 records'), run(518, 'OBJECT_STG_31', 'SUCCESS', 5, 'files: 1 new file, 136 records; 1 file rejected')];
const err = (id, obj, stage, code, group, msg, col, bad, min) => ({ error_id: id, batch_run_id: 514, job_run_id: 514, job_id: 26, source_object_id: obj, source_system_code: obj === 31 ? 'PV_FILES' : 'PROCESS_VIEWER',
  source_system_name: obj === 31 ? 'Файлы ProcessViewer' : 'ProcessViewer', source_schema: obj === 31 ? 'files' : 'public', source_object: obj === 31 ? 'services_daily' : 'services', error_stage: stage, error_code: code, error_group: group,
  error_message: msg, error_detail: null, record_key: null, source_pk: null, application_id: null, applicant_id: null, column_name: col, bad_value: bad, expected_value: null,
  sql_state: null, exception_type: null, diagnostic_context: null, occurred_at: T(min) });
const errors = [err(91, 26, 'STG', 'TYPE_CONVERSION', 'FIELD', '4 of 136 rows invalid in "created_at" (date DD.MM.YYYY); values: \'31.02.2026\' x4; keys: id=17, id=42, id=88, id=101', 'created_at', '31.02.2026', 30),
  err(92, 31, 'FILE', 'FILE_CHECK', 'FILE', 'services_2026-11-26.json rejected: actuality date not found at path "meta.as_of"', null, null, 5),
  err(90, 26, 'STG', 'SOURCE_NO_RESPONSE', 'CONNECTION', 'source did not answer for 300 s; connection closed', null, null, 1500)];
module.exports = { T, me, objects, schedules, marts, runs, errors, perms };
