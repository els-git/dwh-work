// Demo data for documentation screenshots (synthetic): integration settings panels and access assignments.
const { T } = require('./fx.cjs');
const X2 = require('./fx2.cjs');
const cols = [['client_id', 'bigint', 'bigint', true], ['full_name', 'text', 'text', false], ['birth_date', 'date', 'date', false], ['branch_code', 'character varying(10)', 'varchar', false],
  ['segment', 'character varying(20)', 'varchar', false], ['phone', 'character varying(20)', 'varchar', false], ['created_at', 'timestamp with time zone', 'timestamptz', false], ['updated_at', 'timestamp with time zone', 'timestamptz', false]];
const tgtType = (f) => f.replace('character varying', 'varchar').replace('timestamp with time zone', 'timestamptz');
const typeChoices = ['bigint', 'integer', 'numeric(18,2)', 'text', 'varchar(10)', 'varchar(20)', 'date', 'timestamptz', 'boolean'];
const compat = {};
for (const [, f, t] of cols) for (const c of typeChoices) { const v = tgtType(f) === c ? 'SAME' : (c === 'text' ? 'SAFE' : 'CONDITIONAL'); compat[`${f}|${c}`] = v; compat[`${t}|${c}`] = v; compat[`${tgtType(f)}|${c}`] = v; }
const fields = cols.map(([n, f]) => ({ target_column: n, source_column: n, source_type: f, target_type: tgtType(f), conversion: 'NONE', write_policy: n === 'created_at' ? 'INSERT_ONLY' : 'AUTHORITATIVE', allow_explicit_null: false }));
const strategy = { load_strategy: 'INCREMENTAL', change_column: 'updated_at', overlap_minutes: 10, delete_flag_column: null };
const def = { target_schema: 'stg', target_table: 'app_retail_applicant', fields, key: ['client_id'], strategy };
const config = { config: { object: { source_object_id: 1, source_system_id: 1, source_schema: 'app_retail', source_object: 'applicant', object_type: 'TABLE', is_active: true, legacy: false },
  current: { version_id: 12, version_no: 2, status: 'READY', status_details: {}, published_at: T(4000), definition_hash: 'a1', definition: def },
  draft: { version_id: 13, version_no: 3, draft_revision: 2, definition_hash: 'b2', updated_at: T(20), definition: Object.assign({ target_schema: 'stg', target_table: 'app_retail_applicant', fields, key: ['client_id'] }, strategy),
    last_validation: { ok: true, issues: [], draft_revision: 2, definition_hash: 'b2', created_at: T(19) } }, proposals: [] },
  snapshot: { metadata_capture_id: 41, captured_at: T(4100), columns: cols.map(([name, f, t, pk], i) => ({ name, position: i + 1, formatted_type: f, type: t, nullable: !pk, primary_key: pk })) },
  targets: [{ schema: 'stg', table: 'app_retail_applicant', columns: cols.map(([name, f]) => ({ name, formatted_type: tgtType(f), type: tgtType(f), not_null: name === 'client_id', has_default: false })) }],
  type_choices: typeChoices, compatibility: compat };
const stgCols = cols.map(([name, f]) => ({ name, formatted_type: tgtType(f), type: tgtType(f), not_null: name === 'client_id', has_default: false }));
const odsF = (n, tr, stg, stgT, tgt, param) => ({ target_column: n, transform: tr, stg_column: stg, stg_type: stgT, target_type: tgt, conversion: 'NONE', param: param || null, write_policy: tr.startsWith('LOAD') ? 'INSERT_ONLY' : 'AUTHORITATIVE', allow_explicit_null: false });
const odsDef = { target_schema: 'ods', target_table: 'app_retail_applicant', key: ['client_id'], fields: [
  odsF('client_id', 'COPY', 'client_id', 'bigint', 'bigint'), odsF('full_name', 'TRIM', 'full_name', 'text', 'text'), odsF('birth_date', 'COPY', 'birth_date', 'date', 'date'),
  odsF('branch_code', 'UPPER', 'branch_code', 'varchar(10)', 'varchar(10)'), odsF('segment', 'DEFAULT', 'segment', 'varchar(20)', 'varchar(20)', 'Массовый'), odsF('phone', 'EMPTY_TO_NULL', 'phone', 'varchar(20)', 'varchar(20)'),
  odsF('updated_at', 'COPY', 'updated_at', 'timestamptz', 'timestamptz'), odsF('load_run_id', 'LOAD_RUN_ID', null, null, 'bigint'), odsF('loaded_at', 'LOADED_AT', null, null, 'timestamptz')] };
const ods = { config: { legacy: false, stg: { schema: 'stg', table: 'app_retail_applicant', version_id: 12, version_no: 2, status: 'READY' },
  current: { ods_version_id: 7, version_no: 1, status: 'READY', published_at: T(4000), definition_hash: 'c', definition: odsDef }, draft: null },
  stg_columns: stgCols, targets: [{ schema: 'ods', table: 'app_retail_applicant', columns: odsDef.fields.map(f => ({ name: f.target_column, formatted_type: f.target_type, type: f.target_type, not_null: false, has_default: false })) }],
  type_choices: typeChoices, transforms: ['COPY', 'CAST', 'TRIM', 'UPPER', 'LOWER', 'EMPTY_TO_NULL', 'DEFAULT', 'CONSTANT', 'DATE_FROM_TEXT', 'LOAD_RUN_ID', 'LOADED_AT'],
  date_formats: ['DD.MM.YYYY', 'YYYY-MM-DD', 'DD/MM/YYYY', 'YYYYMMDD'], compatibility: compat };
const apiReq = { url: 'https://dwh.vtbaze.local/pv-api/v1/services', format: 'JSON', records_path: 'data.items', params: [{ name: 'status', value: 'active' }], headers: [{ name: 'Accept', value: 'application/json' }],
  auth: { kind: 'BEARER' }, pagination: { kind: 'CURSOR', size: 50, max_pages: 1000, size_param: 'limit', cursor_param: 'cursor', cursor_path: 'meta.next_cursor' }, increment: { param: 'updated_since' }, timeout_seconds: 60, retries: 3, pause_ms: 0 };
const api = { draft_version_id: 31, draft_request: apiReq, published_version_id: 30, published_request: apiReq, has_credential: true, credential_key_id: 'K2026_04',
  curl: null, allowed_hosts: ['dwh.vtbaze.local:443'] };
const fileCfg = { mask: 'services_*.json', format: 'JSON', records_path: 'data.items', date_path: 'meta.actual_at', mode: 'LATEST', time_zone: 'Asia/Baku', wait_seconds: 60 };
const fileState = { draft_version_id: 41, draft_config: fileCfg, published_version_id: 40, published_config: fileCfg, source_code: 'PV_FILES', folder: '/srv/dwh/files/PV_FILES', folder_exists: true, max_file_mb: 200 };
const reg = (id, name, st, d, rows, msg) => ({ file_id: id, file_name: name, file_size: 48213, sha256: 'x', actual_at: d, status: st, run_id: 500 + id, rows_read: rows, attempts: 1, message: msg, first_seen_at: T(3000 - id * 300), updated_at: T(3000 - id * 300) });
const registry = [reg(5, 'services_2026-11-27.json', 'LOADED', '2026-11-27T06:00:00+04:00', 136, null), reg(4, 'services_2026-11-26b.json', 'NO_DATE', null, null, 'meta.actual_at not found'),
  reg(3, 'services_2026-11-26.json', 'LOADED', '2026-11-26T06:00:00+04:00', 135, null), reg(2, 'services_2026-11-25_copy.json', 'NOT_ACTUAL', '2026-11-25T06:00:00+04:00', null, 'not newer than the last loaded file')];
const conn = (id) => id === 1 ? { connection: { source_system_id: 1, source_kind: 'DATABASE', connection_config: { host: '10.30.58.64', port: 5432, database: 'crm', username: 'dwh_reader', sslmode: 'require' }, status: 'READY', row_version: 4,
    created_at: T(20000), updated_at: T(5000), credential_state: 'ACTIVE', credential_key_id: 'K2026_04', credential_activated_at: T(5000), last_test_at: T(60), last_test_ok: true, last_test_code: 'OK', last_test_server_version: 'PostgreSQL 13.3' } }
  : id === 4 ? { connection: { source_system_id: 4, source_kind: 'FILE', connection_config: { folder: '/srv/dwh/files/PV_FILES', mask: '*.json' }, status: 'READY', row_version: 1, created_at: T(9000), updated_at: T(9000), credential_state: 'NONE', credential_key_id: null, credential_activated_at: null } }
  : { connection: null };
const accessUsers = [['r.aliyev', 'Рашад Алиев', 2], ['l.hasanova', 'Лейла Гасанова', 1], ['audit.user', 'Аудит (просмотр)', 1], ['n.nabiyeva', 'Нармин Набиева', 1]]
  .map(([u, d, c], i) => ({ user_id: i + 2, username: u, display_name: d, email: null, account_level: 'USER', auth_provider: 'LDAP', is_active: true, is_system: false, business_role_count: c, can_manage_roles: true }));
const userRoles = [[1, 'DWH_ADMIN', 'Администратор DWH', false], [2, 'LOADS_OPERATOR', 'Оператор загрузок', true], [3, 'REPORTS_ANALYST', 'Аналитик отчётности', true], [4, 'AUDIT', 'Аудит', false]]
  .map(([id, c, n, a]) => ({ role_id: id, role_code: c, role_name: n, description: null, role_is_active: true, role_is_system: false, is_assigned: a, assigned_at: a ? T(9000) : null }));
const routes = Object.assign({}, X2.routes, {
  'GET /api/admin/integrations/source-systems/*': (u) => conn(Number(u.pathname.split('/')[5])),
  'GET /api/admin/integrations/source-objects/*': (u) => {
    const p = u.pathname;
    if (p.endsWith('/ods-config')) return ods;
    if (p.endsWith('/config')) return config;
    if (p.endsWith('/api-request')) return api;
    if (p.endsWith('/file-config')) return fileState;
    if (p.endsWith('/files')) return registry;
    return {};
  },
  'GET /api/admin/access/users': () => accessUsers,
  'GET /api/admin/access/users/*': () => userRoles,
});
module.exports = { routes };
const sqlText = "SELECT a.client_id,\n       a.full_name,\n       count(p.id) AS applications,\n       sum(p.requested_amount)::numeric(18,2) AS requested_amount\nFROM ods.app_retail_applicant a\nLEFT JOIN ods.app_retail_application p ON p.client_id = a.client_id\nGROUP BY a.client_id, a.full_name";
routes['POST /api/admin/integrations/dm/sql/check'] = () => ({ sql_text: sqlText, tables: ['app_retail_applicant', 'app_retail_application'],
  columns: [{ name: 'client_id', source_type: 'bigint', type: 'bigint', problem: null }, { name: 'full_name', source_type: 'text', type: 'text', problem: null },
    { name: 'applications', source_type: 'bigint', type: 'bigint', problem: null }, { name: 'requested_amount', source_type: 'numeric(18,2)', type: 'numeric(18,2)', problem: null }],
  rows: [[100231, 'Алиев Рашад', 3, 45000], [100248, 'Гасанова Лейла', 1, 12000], [100265, 'Мамедов Эльчин', 2, 38000]].map(([a, b, c, d]) => ({ client_id: a, full_name: b, applications: c, requested_amount: d })), problems: [] });
module.exports.sqlText = sqlText;

