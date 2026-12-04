// Demo data of the DWH demo video: Demo Bank — fictional people, sources and loans (no real data).
// A small stateful mock of the DWH API: what the scenes create (a user, a source, objects, a mart, charts, a report)
// is kept in STATE and returned by the next requests, so the screens behave like the real application.
const T = (minAgo) => new Date(Date.now() - minAgo * 60e3).toISOString();
const perms = ['ADMIN_ACCESS_MANAGE', 'ADMIN_INTEGRATION_MANAGE', 'ADMIN_MODULE_MANAGE', 'ADMIN_ROLE_MANAGE', 'ADMIN_USER_MANAGE', 'AI_ADMIN_MANAGE',
  'AI_ASSISTANT_USE', 'AI_REPORT_RUN', 'INTEGRATION_VIEW', 'NAV_ETL_VIEW', 'NAV_INTEGRATION_VIEW', 'NAV_REPORTING_VIEW', 'REPORT_VIEW', 'ETL_VIEW'];
const ADMIN = { user_id: 1, username: 'a.morgan', display_name: 'Alex Morgan', email: 'a.morgan@demobank.example', account_level: 'ADMIN',
  auth_provider: 'LDAP', is_system: false, must_change_password: false, session_id: 1, session_created_at: T(30), session_expires_at: T(-420) };
const ANALYST = ['AI_ASSISTANT_USE', 'AI_REPORT_RUN', 'NAV_REPORTING_VIEW', 'REPORT_VIEW'];
const authOf = (user, roleName, list) => ({ authenticated: true, user, roles: [{ role_code: 'R', role_name: roleName }],
  permissions: (list || perms).map(x => ({ permission_code: x, permission_name: x, permission_group: 'X' })), resources: [{ resource_type: 'MODULE', resource_code: 'CDP', resource_name: 'Data warehouse' }] });

const user = (id, u, dn, lvl, prov, roles, extra) => Object.assign({ user_id: id, username: u, display_name: dn, email: u + '@demobank.example', account_level: lvl, auth_provider: prov,
  external_subject: prov === 'LDAP' ? u + '@demobank.example' : null, is_active: true, is_system: false, must_change_password: false, created_at: T(20000), updated_at: T(3000),
  business_role_count: roles, can_manage: lvl !== 'SUPERADMIN', can_reset_password: prov === 'LOCAL', can_change_auth_provider: true }, extra || {});
const role = (id, code, name, desc, u, p) => ({ role_id: id, role_code: code, role_name: name, description: desc, is_active: true, is_system: false, created_at: T(20000), updated_at: T(3000),
  assigned_user_count: u, permission_count: p, resource_count: 1, can_manage: true });
const ROLES = [role(1, 'DWH_ADMIN', 'DWH administrator', 'Sources, mapping and data marts', 1, 12), role(2, 'LOADS_OPERATOR', 'Loads operator', 'Runs loads and reviews errors', 2, 5),
  role(3, 'REPORTS_ANALYST', 'Reports analyst', 'Marts, reports and the AI assistant', 3, 4), role(4, 'AUDIT', 'Audit (read-only)', 'Read-only access to reports and marts', 1, 3)];

const LICENSE = { stage: 'OK', licensed: true, config_locked: false, loads_stopped: false, valid_until: '2027-12-31', days_left: 392, next_stage: 'GRACE', next_stage_date: '2028-01-01',
  problem: null, license_no: 'DWH-DEMO-001', customer: 'Demo Bank', max_users: 50, counted_users: 6, installed_at: T(1500), first_started_at: T(3000), server_fingerprint: 'a3f9c2e1d4b7', public_key_present: true, package_present: true };
const n = (i, k) => Math.abs(Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1;
const sample = (i) => ({ at: Date.now() / 1000 - (60 - i) * 60, cpu: 14 + 20 * n(i, 5), iowait: 1, steal: 0, cores: Array.from({ length: 16 }, (_, c) => 8 + 40 * n(i, c)),
  memory: { used: 12 * 2 ** 30, cache: 9 * 2 ** 30, swap_used: 0 }, load: [1.2, 1.1, 1.0], disks: {}, net: { rx: 2e5, tx: 1e5 }, services: {}, postgres: { dwh_app: 3, dwh_etl: 1, dwh_ai_ro: 0 } });
const SAMPLES = Array.from({ length: 60 }, (_, i) => sample(i));
const LOAD = (u) => ({ interval_seconds: 2, history_seconds: 3600, sampling: true, cores: 16, memory_total: 31 * 2 ** 30, swap_total: 8 * 2 ** 30, current: SAMPLES[59],
  file_systems: [{ path: '/', total: 190e9, free: 141e9, used_percent: 26 }], postgres_at: Date.now() / 1000, samples: u.searchParams.has('since') ? SAMPLES : null });
// ---- sources, objects, mapping
const SRC = (id, code, name, type, desc, cnt, at) => ({ source_system_id: id, code, name, source_type: type, description: desc, is_active: true, created_at: T(at || 20000), updated_at: T(at || 3000),
  object_count: cnt, module_code: 'CDP', module_name: 'Data warehouse' });
const OBJ = (id, sid, code, name, schema, obj, strat, wm, at) => ({ source_object_id: id, source_system_id: sid, source_system_code: code, source_system_name: name, source_schema: schema, source_object: obj,
  object_type: 'TABLE', load_strategy: strat, watermark_column: wm, target_schema: 'stg', target_object: schema + '_' + obj, load_order: 10, is_active: true, description: null, created_at: T(at || 20000), updated_at: T(at || 3000) });
const COLS = {
  customers: [['customer_id', 'bigint', true], ['full_name', 'text'], ['birth_date', 'date'], ['phone', 'character varying(20)'], ['email', 'text'], ['segment', 'character varying(20)'], ['created_at', 'timestamp with time zone'], ['updated_at', 'timestamp with time zone']],
  loans: [['contract_id', 'bigint', true], ['customer_id', 'bigint'], ['product', 'character varying(30)'], ['contract_date', 'date'], ['amount', 'numeric(18,2)'], ['currency', 'character(3)'], ['status', 'character varying(20)'], ['updated_at', 'timestamp with time zone']],
};
const tgt = (f) => f.replace('character varying', 'varchar').replace('timestamp with time zone', 'timestamptz').replace('character(3)', 'char(3)');
const TYPES = ['bigint', 'integer', 'numeric(18,2)', 'text', 'varchar(20)', 'varchar(30)', 'char(3)', 'date', 'timestamptz', 'boolean'];
const COMPAT = {}; for (const c of TYPES) for (const t of TYPES) COMPAT[`${t}|${c}`] = t === c ? 'SAME' : (c === 'text' ? 'SAFE' : 'CONDITIONAL');
for (const list of Object.values(COLS)) for (const [, f] of list) for (const c of TYPES) COMPAT[`${f}|${c}`] = tgt(f) === c ? 'SAME' : (c === 'text' ? 'SAFE' : 'CONDITIONAL');
const fieldsOf = (obj) => COLS[obj].map(([n, f]) => ({ target_column: n, source_column: n, source_type: f, target_type: tgt(f), conversion: 'NONE', write_policy: n === 'created_at' ? 'INSERT_ONLY' : 'AUTHORITATIVE', allow_explicit_null: false }));
const keyOf = (obj) => [COLS[obj].find(c => c[2])[0]];

const snapCols = (obj) => COLS[obj].map(([name, f, pk], i) => ({ name, position: i + 1, formatted_type: f, type: tgt(f), nullable: !pk, primary_key: !!pk }));
const strategyOf = (obj) => obj === 'loans' ? { load_strategy: 'INCREMENTAL', change_column: 'updated_at', overlap_minutes: 10, delete_flag_column: null }
  : { load_strategy: 'FULL', change_column: null, overlap_minutes: 10, delete_flag_column: null };
function cfgOf(o) {   // mapping state of a source object (created on first open: a draft with all fields of the snapshot)
  const k = o.source_object_id;
  if (!S.cfg[k]) {
    const def = Object.assign({ target_schema: 'stg', target_table: o.source_schema + '_' + o.source_object, fields: fieldsOf(o.source_object), key: keyOf(o.source_object) }, strategyOf(o.source_object));
    S.cfg[k] = { revision: 1, def, validated: null, current: null, ods: { revision: 1, validated: null, current: null } };
  }
  return S.cfg[k];
}
const odsFields = (obj) => COLS[obj].map(([n, f]) => ({ target_column: n, transform: n === 'full_name' ? 'TRIM' : n === 'email' ? 'LOWER' : 'COPY', stg_column: n, stg_type: tgt(f), target_type: tgt(f),
  conversion: 'NONE', param: null, write_policy: 'AUTHORITATIVE', allow_explicit_null: false })).concat([
  { target_column: 'load_run_id', transform: 'LOAD_RUN_ID', stg_column: null, stg_type: null, target_type: 'bigint', conversion: 'NONE', param: null, write_policy: 'INSERT_ONLY', allow_explicit_null: false },
  { target_column: 'loaded_at', transform: 'LOADED_AT', stg_column: null, stg_type: null, target_type: 'timestamptz', conversion: 'NONE', param: null, write_policy: 'INSERT_ONLY', allow_explicit_null: false }]);
const planOf = (schema, table, fields, key) => ({ target_schema: schema, target_table: table, table_exists: false, needs_confirm: false, problems: [], impact: { ods_configs: [], marts: [] },
  changes: [{ change: 'CREATE_TABLE' }].concat(fields.map(f => ({ change: 'ADDED', column: f.target_column, new_type: f.target_type }))),
  ddl_text: `CREATE TABLE ${schema}.${table} (\n` + fields.map(f => `  ${f.target_column} ${f.target_type}` + (key.includes(f.target_column) ? ' NOT NULL' : '')).join(',\n') + `,\n  PRIMARY KEY (${key.join(', ')})\n);` });

// ---- loads: status of each object (etl.v_object_load_status), runs, schedules, errors
const LS = (o, rows, extra) => Object.assign({ source_object_id: o.source_object_id, source_system_code: o.source_system_code, source_schema: o.source_schema, source_object: o.source_object,
  is_active: true, is_legacy: false, load_version_no: 1, load_status: 'READY', load_strategy: o.load_strategy, stg_schema: 'stg', stg_table: o.source_schema + '_' + o.source_object,
  ods_version_no: 1, ods_status: 'READY', ods_table: o.source_schema + '_' + o.source_object,
  stg_run_id: o.source_object_id * 10, stg_batch_run_id: o.source_object_id * 10, stg_run_status: 'SUCCESS', stg_started_at: T(40), stg_finished_at: T(39), stg_rows_read: rows,
  stg_rows_inserted: Math.round(rows * 0.02), stg_rows_updated: Math.round(rows * 0.01), stg_error_code: null, stg_error_message: null,
  ods_run_id: o.source_object_id * 10 + 1, ods_batch_run_id: o.source_object_id * 10 + 1, ods_run_status: 'SUCCESS', ods_from_stg_run_id: o.source_object_id * 10,
  ods_started_at: T(39), ods_finished_at: T(38), ods_rows_read: rows, ods_rows_inserted: Math.round(rows * 0.02), ods_rows_updated: Math.round(rows * 0.01), ods_error_code: null, ods_error_message: null,
  can_continue_ods: false, last_request_id: o.source_object_id * 7, last_request_kind: 'RUN', last_request_status: 'SUCCESS', last_request_by: 'dispatcher', last_request_at: T(41),
  last_request_finished_at: T(38), last_request_result: 'SUCCESS', last_request_message: null, has_active_request: false, file_errors: 0 }, extra || {});
const ROWS = { leads: 18240, accounts: 9420, opportunities: 6315, activities: 152800, transactions: 284500, customers: 12480, loans: 18965 };
function loadStatus() {
  return S.objects.filter(o => S.loadsVisible || o.source_system_id !== 3 || S.cfg[o.source_object_id]).map(o => {
    const base = LS(o, ROWS[o.source_object] || 1000);
    if (o.source_system_id !== 3) return base;
    const r = S.runs[o.source_object_id];
    if (!r) return Object.assign(base, { stg_run_id: null, stg_run_status: null, stg_started_at: null, stg_finished_at: null, stg_rows_read: null, stg_rows_inserted: null, stg_rows_updated: null,
      ods_run_id: null, ods_run_status: null, ods_started_at: null, ods_finished_at: null, ods_rows_read: null, ods_rows_inserted: null, ods_rows_updated: null,
      last_request_id: null, last_request_kind: null, last_request_status: null, last_request_by: null, last_request_at: null, last_request_finished_at: null, last_request_result: null });
    return Object.assign(base, r.view());
  });
}
function startRun(id, by) {   // a run request: QUEUED -> RUNNING -> SUCCESS, one step on each refresh of the screen
  const rows = ROWS[S.objects.find(o => o.source_object_id === id).source_object];
  const run = { id: 900 + id, phase: 0, at: T(0), view() {
    const q = { last_request_id: this.id, last_request_kind: 'RUN', last_request_by: by, last_request_at: this.at };
    if (this.phase === 0) return Object.assign(q, { last_request_status: 'QUEUED', last_request_result: null, last_request_finished_at: null, has_active_request: true,
      stg_run_status: null, stg_rows_read: null, stg_rows_inserted: null, stg_rows_updated: null, stg_started_at: null, stg_finished_at: null, ods_run_status: null, ods_rows_read: null, ods_rows_inserted: null, ods_rows_updated: null, ods_started_at: null, ods_finished_at: null });
    if (this.phase === 1) return Object.assign(q, { last_request_status: 'RUNNING', last_request_result: null, last_request_finished_at: null, has_active_request: true,
      stg_run_status: 'RUNNING', stg_started_at: T(0), stg_finished_at: null, stg_rows_read: null, stg_rows_inserted: null, stg_rows_updated: null, ods_run_status: null, ods_rows_read: null, ods_rows_inserted: null, ods_rows_updated: null, ods_started_at: null, ods_finished_at: null });
    return Object.assign(q, { last_request_status: 'SUCCESS', last_request_result: 'SUCCESS', last_request_finished_at: T(0), has_active_request: false,
      stg_run_status: 'SUCCESS', stg_started_at: T(0), stg_finished_at: T(0), stg_rows_read: rows, stg_rows_inserted: rows, stg_rows_updated: 0,
      ods_run_status: 'SUCCESS', ods_started_at: T(0), ods_finished_at: T(0), ods_rows_read: rows, ods_rows_inserted: rows, ods_rows_updated: 0 }); } };
  S.runs[id] = run; return run;
}
const SCHED = (o, sch) => ({ source_object_id: o.source_object_id, source_code: o.source_system_code, source_schema: o.source_schema, source_object: o.source_object, is_active: true, ready: true,
  schedule: sch, requests: [], events: [] });
const SC = (freq, n, at, days) => ({ schedule_id: 1, enabled: true, frequency: freq, every_n: n, at_time: at, week_days: days, run_kind: 'RUN', retry_count: 2, retry_delay_minutes: 10,
  time_zone: 'Europe/London', owner_username: 'a.morgan', next_run_at: T(-25), last_fired_at: T(35), updated_at: T(3000), updated_by_username: 'a.morgan' });
const ERR = (id, o, stage, code, group, msg, col, bad, min) => ({ error_id: id, batch_run_id: 700 + id, job_run_id: 700 + id, job_id: o.source_object_id, source_object_id: o.source_object_id,
  source_system_code: o.source_system_code, source_system_name: o.source_system_name, source_schema: o.source_schema, source_object: o.source_object, error_stage: stage, error_code: code,
  error_group: group, error_message: msg, error_detail: null, record_key: null, source_pk: null, application_id: null, applicant_id: null, column_name: col, bad_value: bad, expected_value: null,
  sql_state: null, exception_type: null, diagnostic_context: null, occurred_at: T(min) });

// ---- data marts (DM): catalog of ODS tables for the SQL editor, the loan_contracts mart built from a ready query
const ODS_TABLES = [['public_customers', 12480, COLS.customers], ['public_loans', 18965, COLS.loans],
  ['public_leads', 18240, [['lead_id', 'bigint'], ['company', 'text'], ['owner', 'text'], ['created_at', 'timestamp with time zone']]],
  ['public_accounts', 9420, [['account_id', 'bigint'], ['name', 'text'], ['industry', 'text']]],
  ['api_transactions', 284500, [['transaction_id', 'bigint'], ['account_id', 'bigint'], ['amount', 'numeric(18,2)'], ['booked_at', 'timestamp with time zone']]]]
  .map(([t, r, c]) => ({ table_name: t, estimated_rows: r, columns: c.map(([name, type]) => ({ name, type })) }));
const MART_COLS = [['contract_id', 'bigint'], ['customer_id', 'bigint'], ['customer_name', 'text'], ['product', 'character varying(30)'], ['contract_date', 'date'],
  ['amount', 'numeric(18,2)'], ['status', 'character varying(20)']];
const PEOPLE = ['John Smith', 'Emily Johnson', 'Michael Brown', 'Olivia Davis', 'James Wilson', 'Sophia Martinez', 'William Anderson', 'Ava Thomas', 'Benjamin Taylor', 'Mia Moore',
  'Lucas Jackson', 'Charlotte White', 'Henry Harris', 'Amelia Martin', 'Daniel Thompson', 'Harper Garcia', 'Matthew Clark', 'Ella Lewis', 'David Walker', 'Grace Hall'];
const PRODUCTS = ['Mortgage', 'Car loan', 'Personal loan', 'Credit card'];
const STATUSES = ['ACTIVE', 'ACTIVE', 'ACTIVE', 'CLOSED', 'OVERDUE'];
const SQL_ROWS = Array.from({ length: 10 }, (_, i) => ({ contract_id: 50812 + i * 37, customer_id: 10017 + i * 53, customer_name: PEOPLE[i], product: PRODUCTS[i % 4],
  contract_date: `2026-${String(1 + (i * 5) % 11).padStart(2, '0')}-${String(3 + (i * 7) % 25).padStart(2, '0')}`, amount: [245000, 18500, 7200, 3000, 312000, 22900, 9800, 5000, 189000, 15400][i],
  status: STATUSES[i % 5] }));
const DM_VER = (id, mid, no, st, kind) => ({ version_id: id, mart_id: mid, version_no: no, status: st, grain_entity_id: null, ddl_status: st === 'DRAFT' ? 'NONE' : 'APPLIED', build_status: 'NONE',
  build_message: null, updated_at: T(st === 'DRAFT' ? 0 : 5000), published_at: st === 'DRAFT' ? null : T(5000) });
const KNOWN_COLS = new Set(ODS_TABLES.flatMap(t => t.columns.map(c => c.name)));

// rows of dm.loan_contracts: 2025-2026 by month (growing), plus John Smith's six contracts over two years
const MONTHS = ['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12',
  '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
const PER_MONTH = [96, 101, 108, 112, 109, 118, 121, 125, 131, 134, 140, 145, 148, 162, 171, 185, 179, 204, 216, 223, 238, 251, 266];
const MART_ROWS = [];
MONTHS.forEach((m, mi) => { for (let k = 0; k < PER_MONTH[mi]; k++) { const i = MART_ROWS.length;
  MART_ROWS.push({ contract_id: 60000 + i, customer_id: 10017 + (i * 37) % 9000, customer_name: PEOPLE[1 + (i * 7) % (PEOPLE.length - 1)], product: PRODUCTS[(i * 3 + Math.floor(i / 4) + mi) % 4],
    contract_date: `${m}-${String(1 + (k * 7) % 28).padStart(2, '0')}`, amount: [245000, 18500, 7200, 3000][(i * 3 + Math.floor(i / 4) + mi) % 4] + (i % 13) * 500, status: STATUSES[i % 5] }); } });
const JOHN = [['2025-03-14', 'Car loan', 21500, 'CLOSED'], ['2025-08-02', 'Credit card', 3000, 'ACTIVE'], ['2025-12-19', 'Personal loan', 9600, 'ACTIVE'],
  ['2026-02-07', 'Mortgage', 286000, 'ACTIVE'], ['2026-06-23', 'Credit card', 5000, 'ACTIVE'], ['2026-10-11', 'Personal loan', 12400, 'OVERDUE']]
  .map(([d, p, a, st], i) => ({ contract_id: 50812 + i * 1137, customer_id: 10017, customer_name: 'John Smith', product: p, contract_date: d, amount: a, status: st }));
const ALL_MART_ROWS = JOHN.concat(MART_ROWS).sort((a, b) => b.contract_date.localeCompare(a.contract_date));
const MART_COLUMNS = MART_COLS.map(([n, t]) => ({ name: n, title: null, type: t, kind: /bigint|numeric/.test(t) ? 'number' : t === 'date' ? 'date' : 'text' }));
const CHART_FIELDS = MART_COLUMNS.map(c => ({ name: c.name, kind: c.kind }));
function chartData(panel, rows, filter) {   // the server's calculation of a chart panel (count / sum by a field, by month for dates)
  let list = rows;
  if (filter && filter.x) list = list.filter(r => (panel.date_step === 'MONTH' ? r[panel.x].slice(0, 7) + '-01' : r[panel.x]) === filter.x);
  const keyOf = r => (panel.date_step === 'MONTH' ? String(r[panel.x]).slice(0, 7) + '-01' : String(r[panel.x]));
  const val = r => (panel.agg === 'SUM' && panel.measure ? Number(r[panel.measure]) : 1);
  const groups = new Map(); for (const r of list) groups.set(keyOf(r), (groups.get(keyOf(r)) || 0) + val(r));
  if (panel.type === 'KPI') return { status: 'OK', data: { type: 'KPI', value: [...groups.values()].reduce((a, b) => a + b, 0) } };
  let cats = [...groups.keys()].sort(); if (panel.date_step !== 'MONTH') cats.sort((a, b) => groups.get(b) - groups.get(a));
  return { status: 'OK', data: { type: panel.type, x_kind: panel.date_step === 'MONTH' ? 'date' : 'text', date_step: panel.date_step || null, categories: cats,
    series: [{ name: null, values: cats.map(c => groups.get(c)) }], truncated: false, others: 0 } };
}

// the assistant's answer: John Smith's contracts for the last two years
const JOHN_SQL = "SELECT contract_id, product, contract_date, amount, status\nFROM dm.loan_contracts\nWHERE upper(customer_name) = upper('John Smith')\n  AND contract_date >= current_date - interval '2 years'\nORDER BY contract_date DESC";
const JOHN_ROWS = JOHN.slice().reverse().map(r => ({ contract_id: r.contract_id, product: r.product, contract_date: r.contract_date, amount: r.amount, status: r.status }));
const JOHN_COLS = ['contract_id', 'product', 'contract_date', 'amount', 'status'];
const JOHN_FIELDS = [['contract_id', 'number'], ['product', 'text'], ['contract_date', 'date'], ['amount', 'number'], ['status', 'text']].map(([name, kind]) => ({ name, kind }));

// the audit journal of the demo: every action of the scenes, newest first
const AEV = (id, min, actor, lvl, type, ent, key, name, action, outcome, src) => ({ id, occurred_at: T(min), actor_user_id: 1, actor_username: actor, actor_account_level: lvl, event_type: type,
  entity_type: ent, entity_key: key, entity_name: name, entity_deleted: false, action, outcome, source: src || 'API', request_id: null, details: null });
const AUDIT = [
  AEV(1020, 1, 'j.miller', 'USER', 'REPORT_CHART_SAVED', 'SAVED_REPORT', '4', 'John Smith — contracts, 2 years', 'SAVE', 'SUCCESS'),
  AEV(1019, 2, 'j.miller', 'USER', 'SAVED_REPORT', 'SAVED_REPORT', '4', 'John Smith — contracts, 2 years', 'CREATE', 'SUCCESS'),
  AEV(1018, 3, 'j.miller', 'USER', 'AI_REPORT', 'DM_MART', '3', 'loan_contracts', 'RUN', 'SUCCESS'),
  AEV(1017, 6, 'a.morgan', 'ADMIN', 'MART_CHART_SAVED', 'DM_MART', '3', 'loan_contracts', 'SAVE', 'SUCCESS'),
  AEV(1016, 7, 'a.morgan', 'ADMIN', 'MART_VIEW', 'DM_MART', '3', 'loan_contracts', 'VIEW', 'SUCCESS'),
  AEV(1015, 9, 'dispatcher', null, 'MART_RUN', 'DM_MART', '3', 'loan_contracts', 'PUBLISH', 'SUCCESS', 'ETL'),
  AEV(1014, 10, 'a.morgan', 'ADMIN', 'MART_PUBLISH', 'DM_MART', '3', 'loan_contracts', 'PUBLISH', 'SUCCESS'),
  AEV(1013, 12, 'dispatcher', null, 'OBJECT_RUN', 'SOURCE_OBJECT', '12', 'CORE_BANKING · public.loans', 'RUN', 'SUCCESS', 'ETL'),
  AEV(1012, 12, 'dispatcher', null, 'SECRET_READ', 'SOURCE_SYSTEM', '3', 'CORE_BANKING', 'READ', 'SUCCESS', 'ETL'),
  AEV(1011, 13, 'a.morgan', 'ADMIN', 'OBJECT_RUN_REQUEST', 'SOURCE_OBJECT', '12', 'CORE_BANKING · public.loans', 'CREATE', 'SUCCESS'),
  AEV(1010, 15, 'a.morgan', 'ADMIN', 'OBJECT_CONFIG_PUBLISH', 'SOURCE_OBJECT', '12', 'CORE_BANKING · public.loans', 'PUBLISH', 'SUCCESS'),
  AEV(1009, 17, 'a.morgan', 'ADMIN', 'SOURCE_SNAPSHOT', 'SOURCE_SYSTEM', '3', 'CORE_BANKING', 'CAPTURE', 'SUCCESS'),
  AEV(1008, 18, 'a.morgan', 'ADMIN', 'SECRET_CREATE', 'SOURCE_SYSTEM', '3', 'CORE_BANKING', 'CREATE', 'SUCCESS'),
  AEV(1007, 19, 'a.morgan', 'ADMIN', 'SOURCE_SYSTEM_CREATED', 'SOURCE_SYSTEM', '3', 'CORE_BANKING', 'CREATE', 'SUCCESS'),
  AEV(1006, 21, 'j.miller', 'USER', 'PASSWORD_CHANGED', 'USER', '6', 'j.miller', 'CHANGE_PASSWORD', 'SUCCESS'),
  AEV(1005, 21, 'j.miller', 'USER', 'AUTH_SESSION', 'USER', '6', 'j.miller', 'LOGIN', 'SUCCESS'),
  AEV(1004, 23, 'a.morgan', 'ADMIN', 'ROLE_GRANTED', 'USER', '6', 'j.miller', 'GRANT', 'SUCCESS'),
  AEV(1003, 24, 'a.morgan', 'ADMIN', 'USER_CREATED', 'USER', '6', 'j.miller', 'CREATE', 'SUCCESS'),
  AEV(1002, 30, 'a.morgan', 'ADMIN', 'AUTH_SESSION', 'USER', '1', 'a.morgan', 'LOGIN', 'SUCCESS'),
  AEV(1001, 95, 'unknown', null, 'AUTH', 'USER', null, null, 'LOGIN', 'FAILURE')];

let S = null;  // state of one scene recording
function reset(state) {
  S = Object.assign({
    auth: authOf(ADMIN, 'DWH administrator'),
    users: [user(1, 'a.morgan', 'Alex Morgan', 'ADMIN', 'LDAP', 1), user(2, 'd.chen', 'David Chen', 'USER', 'LDAP', 2), user(3, 's.patel', 'Sarah Patel', 'USER', 'LDAP', 1),
      user(4, 'r.garcia', 'Robert Garcia', 'USER', 'LDAP', 1), user(5, 'audit.viewer', 'Audit viewer', 'USER', 'LOCAL', 1)],
    userRoles: {},
    nextUser: 6,
    folders: [{ folder_id: 1, folder_name: 'Client reviews', visibility: 'SHARED', owner_username: 'a.morgan', is_own: false, can_edit: true, report_count: 2 },
      { folder_id: 2, folder_name: 'Monthly reporting', visibility: 'SHARED', owner_username: 'a.morgan', is_own: false, can_edit: true, report_count: 1 }],
    reports: [
      { report_id: 1, folder_id: 1, title: 'Top borrowers by amount', question: 'Ten customers with the largest total loan amount', owner_username: 'd.chen', is_own: false, can_edit: true, is_allowed: true,
        sql_text: 'SELECT customer_name, sum(amount) AS total\nFROM dm.loan_contracts\nGROUP BY customer_name\nORDER BY total DESC\nLIMIT 10', created_at: T(9000), updated_at: T(9000) },
      { report_id: 2, folder_id: 1, title: 'Overdue contracts', question: 'Contracts with status OVERDUE by product', owner_username: 's.patel', is_own: false, can_edit: true, is_allowed: true,
        sql_text: "SELECT product, count(*) AS contracts\nFROM dm.loan_contracts\nWHERE status = 'OVERDUE'\nGROUP BY product", created_at: T(7000), updated_at: T(7000) },
      { report_id: 3, folder_id: 2, title: 'New contracts this month', question: 'Contracts signed this month by product', owner_username: 'a.morgan', is_own: false, can_edit: true, is_allowed: true,
        sql_text: "SELECT product, count(*) AS contracts\nFROM dm.loan_contracts\nWHERE contract_date >= date_trunc('month', current_date)\nGROUP BY product", created_at: T(5000), updated_at: T(5000) }],
    nextReport: 4,
    sources: [SRC(1, 'CRM_SALES', 'Sales CRM', 'POSTGRESQL', 'Leads and accounts (read-only)', 4), SRC(2, 'PAYMENTS_API', 'Payments API', 'API', 'REST service, JSON', 1)],
    nextSource: 3,
    conn: {},
    objects: [OBJ(1, 1, 'CRM_SALES', 'Sales CRM', 'public', 'leads', 'INCREMENTAL', 'updated_at'), OBJ(2, 1, 'CRM_SALES', 'Sales CRM', 'public', 'accounts', 'FULL', null),
      OBJ(3, 1, 'CRM_SALES', 'Sales CRM', 'public', 'opportunities', 'INCREMENTAL', 'updated_at'), OBJ(4, 1, 'CRM_SALES', 'Sales CRM', 'public', 'activities', 'INCREMENTAL', 'updated_at'),
      OBJ(5, 2, 'PAYMENTS_API', 'Payments API', 'api', 'transactions', 'INCREMENTAL', null)],
    nextObject: 11,
    cfg: {},
    runs: {},
    marts: [{ mart_id: 1, mart_code: 'sales_pipeline', title: 'Sales pipeline', description: 'Leads and opportunities by owner', required_permission_code: 'REPORT_VIEW', ai_enabled: true, auto_after_ods: true, is_active: true, versions: [DM_VER(11, 1, 2, 'PUBLISHED')] },
      { mart_id: 2, mart_code: 'payments_daily', title: 'Payments by day', description: null, required_permission_code: 'REPORT_VIEW', ai_enabled: true, auto_after_ods: true, is_active: true, versions: [DM_VER(21, 2, 1, 'PUBLISHED')] }],
    nextMart: 3, versions: {},
    martCharts: { 3: null }, views: {}, reportCharts: {},
    loadsVisible: false,
  }, state);
  if (S.coreBanking) {   // after S04: the source exists with a tested connection
    S.sources.push(SRC(3, 'CORE_BANKING', 'Core Banking', 'POSTGRESQL', 'Customers and loan contracts', 0, 5)); S.nextSource = 4;
    S.conn[3] = { source_system_id: 3, source_kind: 'DATABASE', connection_config: { host: 'core-db.demo.local', port: 5432, database: 'core', username: 'dwh_reader', sslmode: 'require' },
      status: 'READY', row_version: 4, created_at: T(5), updated_at: T(4), credential_state: 'ACTIVE', credential_key_id: 'K2026_04', credential_activated_at: T(4),
      last_test_at: T(3), last_test_ok: true, last_test_code: 'OK', last_test_server_version: 'PostgreSQL 16.4' };
  }
  if (S.customersObject) { S.objects.push(OBJ(11, 3, 'CORE_BANKING', 'Core Banking', 'public', 'customers', 'FULL', null, 1)); S.nextObject = 12; }
  if (S.loansObject) { S.objects.push(OBJ(12, 3, 'CORE_BANKING', 'Core Banking', 'public', 'loans', 'INCREMENTAL', 'updated_at', 1)); S.nextObject = 13; }
  if (S.published) {   // after S05: both objects are mapped and published
    for (const o of S.objects.filter(x => x.source_system_id === 3)) { const c = cfgOf(o); c.current = { version_id: 100 + o.source_object_id, version_no: 1, status: 'READY', status_details: {}, published_at: T(2), definition_hash: 'h', definition: c.def };
      c.ods.current = { ods_version_id: 200 + o.source_object_id, version_no: 1, status: 'READY', published_at: T(2), definition_hash: 'o', definition: { target_schema: 'ods', target_table: o.source_schema + '_' + o.source_object, fields: odsFields(o.source_object), key: keyOf(o.source_object) } }; }
  }
  if (S.customersFailed) {   // an earlier run of customers stopped on wrong dates in the source
    const cust = S.objects.find(o => o.source_object === 'customers');
    S.runs[cust.source_object_id] = { id: 811, view: () => ({ last_request_id: 811, last_request_kind: 'RUN', last_request_by: 'dispatcher', last_request_at: T(95), last_request_status: 'FAILED',
      last_request_result: 'FAILED', last_request_finished_at: T(94), has_active_request: false, stg_run_status: 'FAILED', stg_started_at: T(95), stg_finished_at: T(94), stg_rows_read: 12480,
      stg_rows_inserted: 0, stg_rows_updated: 0, stg_error_code: 'TYPE_CONVERSION', stg_error_message: '3 of 12480 rows invalid in "birth_date" (date); values: \'31.02.1985\' x3',
      ods_run_status: null, ods_rows_read: null, ods_rows_inserted: null, ods_rows_updated: null, ods_started_at: null, ods_finished_at: null }) };
    S.errors = [ERR(61, cust, 'OBJECT_LOAD', 'TYPE_CONVERSION', 'FIELD', '3 of 12480 rows invalid in "birth_date" (date); values: \'31.02.1985\' x3; keys: customer_id=10442, customer_id=10871, customer_id=11305', 'birth_date', '31.02.1985', 94),
      ERR(60, S.objects.find(o => o.source_object === 'transactions'), 'OBJECT_LOAD', 'SOURCE_NO_RESPONSE', 'CONNECTION', 'source did not answer for 300 s; connection closed', null, null, 1500)];
  }
  if (S.asAnalyst) {   // the business user of S03 is signed in
    S.users.push(NEW_USER()); S.users[S.users.length - 1].must_change_password = false; S.userRoles[6] = [3];
    S.auth = authOf({ user_id: 6, username: 'j.miller', display_name: 'Jessica Miller', email: 'j.miller@demobank.example', account_level: 'USER', auth_provider: 'LOCAL', is_system: false,
      must_change_password: false, session_id: 8, session_created_at: T(1), session_expires_at: T(-480) }, 'Reports analyst', ANALYST);
  }
  if (S.martChartsSaved) S.martCharts[3] = { mart_id: 3, layout: 'ROW', can_edit: false, updated_at: T(10), panels: [
    { type: 'BAR', title: 'Contracts by month', x: 'contract_date', date_step: 'MONTH', agg: 'COUNT' }, { type: 'PIE', title: 'Share by month', x: 'contract_date', date_step: 'MONTH', agg: 'COUNT' }] };
  if (S.johnSaved) S.reports.push({ report_id: 4, folder_id: 1, title: 'John Smith — contracts, 2 years', question: "Show me John Smith's loan contracts for the last two years", owner_username: 'j.miller',
    is_own: true, can_edit: true, is_allowed: true, sql_text: JOHN_SQL, created_at: T(1), updated_at: T(1) }), S.nextReport = 5;
  if (S.signedOut) { S.auth = SIGNED_OUT; S.users.push(NEW_USER()); S.userRoles[6] = [3]; S.nextUser = 7; }
  return S;
}
reset({});

const body = (r) => { try { return JSON.parse(r.postData() || '{}'); } catch (e) { return {}; } };
const accessUser = (u) => ({ user_id: u.user_id, username: u.username, display_name: u.display_name, email: u.email, account_level: u.account_level, auth_provider: u.auth_provider,
  is_active: u.is_active, is_system: false, business_role_count: (S.userRoles[u.user_id] || []).length || u.business_role_count, can_manage_roles: true });

const ROUTES = {
  'GET /api/auth/me': () => S.auth,
  'POST /api/auth/login': (u, r) => {
    const b = body(r); const found = S.users.find(x => x.username === b.username);
    if (!found) return { __status: 401, body: { message: 'Invalid user name or password' } };
    S.auth = authOf({ user_id: found.user_id, username: found.username, display_name: found.display_name, email: found.email, account_level: found.account_level,
      auth_provider: found.auth_provider, is_system: false, must_change_password: found.must_change_password, session_id: 7, session_created_at: T(0), session_expires_at: T(-480) },
      found.account_level === 'ADMIN' ? 'DWH administrator' : 'Reports analyst', found.account_level === 'ADMIN' ? null : ANALYST);
    return S.auth;
  },
  'POST /api/auth/change-password': () => { S.auth = Object.assign({}, S.auth, { user: Object.assign({}, S.auth.user, { must_change_password: false }) }); return { changed: true, auth: S.auth }; },
  'POST /api/auth/logout': () => { S.auth = { authenticated: false, user: null, roles: [], permissions: [], resources: [] }; return { logged_out: true }; },
  'GET /api/health': () => ({ status: 'OK', database_user: 'dwh_app', database_name: 'dwh', transaction_read_only: 'on', integration_objects: 9 }),
  'GET /api/license/status': () => LICENSE, 'GET /api/admin/license': () => LICENSE,
  'GET /api/admin/server/load': (u) => LOAD(u),
  'GET /api/admin/users': () => S.users,
  'POST /api/admin/users': (u, r) => {
    const b = body(r); const nu = user(S.nextUser++, b.username, b.display_name, b.account_level, b.auth_provider, 0,
      { email: b.email, must_change_password: !!b.must_change_password, created_at: T(0), updated_at: T(0), external_subject: b.external_subject || null });
    S.users.push(nu); return nu;
  },
  'GET /api/admin/roles': () => ROLES,
  'GET /api/ai/status': () => ({ model_ready: true, report_configured: true, can_help: true, can_report: true, can_admin: true, average_answer_seconds: 40, can_save_reports: true, can_diagnose: true, average_answer_count: 10 }),
  'GET /api/admin/integrations/module-options': () => [{ module_code: 'CDP', module_name: 'Data warehouse' }],
  'GET /api/admin/integrations/source-systems': () => S.sources.map(x => Object.assign({}, x, { object_count: S.objects.filter(o => o.source_system_id === x.source_system_id).length })),
  'POST /api/admin/integrations/source-systems': (u, r) => { const b = body(r);
    const x = SRC(S.nextSource++, b.code, b.name, b.source_type, b.description, 0, 0); x.module_code = b.module_code; S.sources.push(x); return x; },
  'GET /api/admin/integrations/source-systems/*': (u) => { const id = Number(u.pathname.split('/')[5]); const p = u.pathname;
    if (p.endsWith('/objects')) return { objects: [['public', 'customers'], ['public', 'loans'], ['public', 'branches'], ['public', 'payments'], ['public', 'products'], ['audit', 'events']]
      .map(([sc, nm]) => ({ schema_name: sc, name: nm, object_type: 'TABLE' })), truncated: false };
    return { connection: S.conn[id] || null }; },
  'PUT /api/admin/integrations/source-systems/*': (u, r) => { const id = Number(u.pathname.split('/')[5]); const b = body(r); const p = u.pathname;
    if (p.endsWith('/credential')) { S.conn[id] = Object.assign(S.conn[id], { credential_state: 'ACTIVE', credential_key_id: 'K2026_04', credential_activated_at: T(0), row_version: S.conn[id].row_version + 1 });
      return { credential_state: 'ACTIVE', credential_key_id: 'K2026_04' }; }
    const prev = S.conn[id];
    S.conn[id] = Object.assign({ source_system_id: id, credential_state: 'NONE', credential_key_id: null, credential_activated_at: null, created_at: T(0) }, prev || {},
      { source_kind: b.source_kind, connection_config: b.connection_config, status: 'DRAFT', row_version: (prev ? prev.row_version : 0) + 1, updated_at: T(0) });
    return { row_version: S.conn[id].row_version }; },
  'POST /api/admin/integrations/source-systems/*': (u) => { const id = Number(u.pathname.split('/')[5]); const p = u.pathname; const c = S.conn[id];
    if (p.endsWith('/test')) { Object.assign(c, { status: 'READY', row_version: c.row_version + 1, last_test_at: T(0), last_test_ok: true, last_test_code: 'OK', last_test_server_version: 'PostgreSQL 16.4' });
      return { ok: true, code: 'OK', message: 'Connection OK', status: 'READY', row_version: c.row_version, server_version: 'PostgreSQL 16.4' }; }
    if (p.endsWith('/snapshot')) { S.snapshot = true; return { metadata_capture_id: 57, objects_captured: 6, columns_captured: 48, server_version: 'PostgreSQL 16.4', objects_with_drift: 0 }; }
    return { ok: true }; },
  'GET /api/admin/integrations/source-objects': () => S.objects,
  'GET /api/integrations/loads/objects': () => { const out = loadStatus();   // a running request moves one step on every refresh
    for (const r of Object.values(S.runs)) if (r.phase !== undefined && r.phase < 2) { if (r.seen) r.phase++; r.seen = true; } return out; },
  'POST /api/admin/integrations/object-run-requests': (u, r) => { const b = body(r); const run = startRun(Number(b.source_object_id), S.auth.user.username); return { request_id: run.id }; },
  'GET /api/admin/integrations/object-schedules': () => ({ time_zone: 'Europe/London', now: T(0), objects: S.objects.map(o => SCHED(o,
      o.source_object === 'leads' ? SC('EVERY_HOURS', 1, null, null) : o.source_object === 'transactions' ? SC('EVERY_MINUTES', 15, null, null)
      : o.source_object === 'loans' && S.loansScheduled ? SC('DAILY', null, '06:30', null) : o.source_object === 'accounts' ? SC('DAILY', null, '05:45', null) : null)) }),
  'GET /api/admin/integrations/history/etl-errors': () => (S.errors || []),
  'GET /api/admin/integrations/history/etl-runs': () => [],
  'GET /api/admin/audit/filters': () => ({ event_types: [...new Set(AUDIT.map(e => e.event_type))].sort(), outcomes: ['SUCCESS', 'FAILURE'], entity_types: ['USER', 'SOURCE_SYSTEM', 'SOURCE_OBJECT', 'DM_MART', 'SAVED_REPORT'] }),
  'GET /api/admin/audit/events': () => ({ rows: AUDIT, has_more: false, next_before_id: null }),
  'GET /api/admin/audit/secret-operations': () => ({ rows: [['READ', 'OUTCOME', 'SUCCEEDED', 'SERVICE', 'request #912', 12], ['CREATE', 'OUTCOME', 'SUCCEEDED', 'DWH_USER', 'a.morgan', 18], ['CREATE', 'ATTEMPT', 'PERMITTED_ATTEMPT', 'DWH_USER', 'a.morgan', 18]]
    .map(([op, ph, code, kind, ref, min], i) => ({ event_id: 30 - i, occurred_at: T(min), source_system_id: 3, source_code: 'CORE_BANKING', source_name: 'Core Banking', operation_type: op, phase: ph, code, actor_kind: kind, actor_ref: ref, operation_id: 'op-' + i })), has_more: false, next_before_id: null }),
  'GET /api/reports/marts': () => [{ object_id: 3, title: 'Loan contracts', description: 'One row per loan contract: customer, product, contract date, amount and status', object_name: 'loan_contracts', last_run_status: 'SUCCESS', last_built_at: T(20), published_at: T(25) },
    { object_id: 1, title: 'Sales pipeline', description: 'Leads and opportunities by owner', object_name: 'sales_pipeline', last_run_status: 'SUCCESS', last_built_at: T(60), published_at: T(5000) },
    { object_id: 2, title: 'Payments by day', description: null, object_name: 'payments_daily', last_run_status: 'SUCCESS', last_built_at: T(15), published_at: T(5000) }],
  'GET /api/reports/marts/*': (u) => { const id = Number(u.pathname.split('/')[4]);
    if (u.pathname.endsWith('/charts')) { const c = S.martCharts[id]; return Object.assign({ mart_id: id, layout: null, panels: null, can_edit: S.auth.user.account_level !== 'USER', updated_at: null }, c || {}); }
    if (u.pathname.endsWith('/chart-fields')) return { status: 'OK', fields: CHART_FIELDS };
    return { status: 'OK', fields: CHART_FIELDS }; },
  'POST /api/reports/marts/*': (u, r) => { const b = body(r); const p = u.pathname;
    if (p.includes('/views/')) { const view = S.views[Number(p.split('/')[5])] || { rows: ALL_MART_ROWS };
      if (p.endsWith('/chart-preview')) return chartData(b.panel, view.rows, null);
      const m = p.match(/charts\/(\d)\/data$/); if (m) { const c = S.martCharts[3]; return chartData(c.panels[Number(m[1]) - 1], view.rows, b.filter); }
      if (p.endsWith('/page')) return Object.assign({}, view.page, { page: b.page, rows: view.rows.slice((b.page - 1) * 50, b.page * 50) });
      return { ok: true }; }
    const id = Number(p.split('/')[4]);
    if (p.endsWith('/charts')) { S.martCharts[id] = { mart_id: id, layout: b.layout, panels: b.panels, can_edit: true, updated_at: T(0) }; return S.martCharts[id]; }
    if (p.endsWith('/charts/delete')) { S.martCharts[id] = null; return { deleted: true }; }
    if (p.endsWith('/view')) { let rows = ALL_MART_ROWS;
      for (const f of b.filters || []) rows = rows.filter(x => f.op === 'eq' ? String(x[f.column]) === f.value : f.op === 'contains' ? String(x[f.column]).toLowerCase().includes(String(f.value).toLowerCase())
        : f.op === 'gte' ? String(x[f.column]) >= f.value : f.op === 'lte' ? String(x[f.column]) <= f.value : true);
      const vid = 40 + Object.keys(S.views).length; const page = { view_id: vid, page: 1, page_size: 50, total: rows.length, columns: MART_COLUMNS, rows: rows.slice(0, 50), filters: b.filters || [], sort: b.sort || null,
        export_limits: { CSV: 1000000, XLSX: 200000, PDF: 2000 } };
      S.views[vid] = { rows, page }; return page; }
    return { ok: true }; },
  'GET /api/admin/integrations/dm/catalog': () => ({ entities: [], ods_tables: ODS_TABLES, field_types: ['text', 'integer', 'bigint', 'numeric(18,2)', 'date', 'timestamptz', 'boolean'],
    aggregates: ['NONE', 'SUM', 'COUNT', 'COUNT_DISTINCT', 'MIN', 'MAX', 'AVG'], operators: ['=', '<>', '>', '>=', '<', '<=', 'IN', 'IS NULL', 'IS NOT NULL', 'LIKE'] }),
  'GET /api/admin/integrations/dm/marts': () => S.marts,
  'POST /api/admin/integrations/dm/marts': (u, r) => { const b = body(r);
    const m = { mart_id: S.nextMart++, mart_code: b.mart_code, title: b.title, description: b.description, required_permission_code: b.required_permission_code, ai_enabled: b.ai_enabled,
      auto_after_ods: b.auto_after_ods, is_active: true, versions: [] }; S.marts.push(m); return { mart_id: m.mart_id }; },
  'POST /api/admin/integrations/dm/marts/*': (u) => { const id = Number(u.pathname.split('/')[6]); const m = S.marts.find(x => x.mart_id === id);
    const v = DM_VER(100 + id, id, m.versions.length + 1, 'DRAFT'); m.versions.unshift(v); S.versions[v.version_id] = { kind: 'BUILDER', sql: null }; return { version_id: v.version_id }; },
  'GET /api/admin/integrations/dm/versions/*': (u) => { const id = Number(u.pathname.split('/')[6]); const m = S.marts.find(x => x.versions.some(v => v.version_id === id));
    const v = m.versions.find(x => x.version_id === id); const st = S.versions[id] || { kind: 'BUILDER', sql: null };
    if (u.pathname.endsWith('/preview')) return { needs_build: true, table_exists: false, ddl_text: 'CREATE TABLE dm.' + m.mart_code + '__next (\n' + MART_COLS.map(([n, t]) => '  ' + n + ' ' + t).join(',\n') + ',\n  PRIMARY KEY (contract_id)\n);', changes: [], impact: { reports: [], examples: [], value_columns: [] }, problems: [] };
    return { version: Object.assign({}, v, { mart_code: m.mart_code, ddl_text: null, ddl_sha256: null, version_kind: st.kind, sql_text: st.sql, sql_tables: st.sql ? ['public_loans', 'public_customers'] : null }),
      definition: { grain_entity_id: null, sources: [], fields: st.sql ? MART_COLS.map(([n, t]) => ({ name: n, title: st.titles && st.titles[n] || n, type: t.replace('character varying', 'varchar'), is_key: n === st.key, sources: [] })) : [], filters: [] },
      fill_sql: null, fill_sql_error: null, missing: [] }; },
  'POST /api/admin/integrations/dm/versions/*': (u, r) => { const id = Number(u.pathname.split('/')[6]); const b = body(r); const m = S.marts.find(x => x.versions.some(v => v.version_id === id));
    if (u.pathname.endsWith('/sql')) { S.versions[id] = { kind: 'SQL', sql: b.sql_text, key: b.key, titles: b.titles }; return { version_id: id, tables: ['public_loans', 'public_customers'], problems: [] }; }
    if (u.pathname.endsWith('/publish')) { const v = m.versions.find(x => x.version_id === id); v.status = 'PUBLISHED'; v.published_at = T(0); v.build_status = 'BUILDING';
      S.martBuilt = m.mart_code; return { status: 'BUILDING', request_id: 77, needs_build: true, table_exists: false, ddl_text: '', changes: [], impact: { reports: [], examples: [], value_columns: [] }, problems: [] }; }
    return { version_id: id, problems: [] }; },
  'POST /api/admin/integrations/dm/sql/parse': (u, r) => { const sql = body(r).sql_text || '';
    const bad = [...sql.matchAll(/\b[a-z]\.([a-z_]+)/g)].find(m => !KNOWN_COLS.has(m[1]));
    if (bad) return { ok: false, code: '42703', message: `column ${bad[0]} does not exist`, position: bad.index, tables: [] };
    return { ok: true, code: null, message: null, position: null, tables: ['public_loans', 'public_customers'].filter(t => sql.includes(t)) }; },
  'POST /api/admin/integrations/dm/sql/check': (u, r) => { const sql = body(r).sql_text || '';
    return { sql_text: sql, tables: ['public_loans', 'public_customers'], columns: MART_COLS.map(([n, t]) => ({ name: n, source_type: t, type: t.replace('character varying', 'varchar'), problem: null })),
      rows: SQL_ROWS, problems: [] }; },
  'GET /api/admin/integrations/source-objects/*': (u) => { const parts = u.pathname.split('/'); const o = S.objects.find(x => x.source_object_id === Number(parts[5])); const c = cfgOf(o);
    const table = o.source_schema + '_' + o.source_object; const p = u.pathname;
    if (p.endsWith('/ods-config/table-plan')) { const def = { fields: odsFields(o.source_object), key: keyOf(o.source_object) }; return planOf('ods', table, def.fields, def.key); }
    if (p.endsWith('/config/table-plan')) return planOf('stg', table, c.def.fields, c.def.key);
    if (p.endsWith('/ods-config')) { const def = { target_schema: 'ods', target_table: table, fields: odsFields(o.source_object), key: keyOf(o.source_object) };
      const stgCols = c.def.fields.map(f => ({ name: f.target_column, formatted_type: f.target_type, type: f.target_type, not_null: c.def.key.includes(f.target_column), has_default: false }));
      return { config: { legacy: false, stg: c.current ? { schema: 'stg', table, version_id: 100 + o.source_object_id, version_no: 1, status: 'READY' } : null,
        current: c.ods.current, draft: c.ods.current ? null : { ods_version_id: 200 + o.source_object_id, version_no: 1, draft_revision: c.ods.revision, definition_hash: 'o' + c.ods.revision, updated_at: T(0), definition: def,
          last_validation: c.ods.validated } }, stg_columns: stgCols, targets: c.ods.current ? [{ schema: 'ods', table, columns: def.fields.map(f => ({ name: f.target_column, formatted_type: f.target_type, type: f.target_type, not_null: false, has_default: false })) }] : [],
        type_choices: TYPES, transforms: ['COPY', 'CAST', 'TRIM', 'UPPER', 'LOWER', 'EMPTY_TO_NULL', 'DEFAULT', 'CONSTANT', 'DATE_FROM_TEXT', 'LOAD_RUN_ID', 'LOADED_AT'],
        date_formats: ['DD.MM.YYYY', 'YYYY-MM-DD', 'DD/MM/YYYY', 'YYYYMMDD'], compatibility: COMPAT }; }
    if (p.endsWith('/config')) return { config: { object: { source_object_id: o.source_object_id, source_system_id: o.source_system_id, source_schema: o.source_schema, source_object: o.source_object, object_type: 'TABLE', is_active: true, legacy: false },
        current: c.current, draft: c.current ? null : { version_id: 100 + o.source_object_id, version_no: 1, draft_revision: c.revision, definition_hash: 'h' + c.revision, updated_at: T(0), definition: c.def, last_validation: c.validated }, proposals: [] },
      snapshot: COLS[o.source_object] ? { metadata_capture_id: 57, captured_at: T(2), columns: snapCols(o.source_object) } : null,
      targets: c.current ? [{ schema: 'stg', table, columns: c.def.fields.map(f => ({ name: f.target_column, formatted_type: f.target_type, type: f.target_type, not_null: false, has_default: false })) }] : [],
      type_choices: TYPES, compatibility: COMPAT };
    if (p.endsWith('/usage')) return { mappings: 0, runs: 0, marts: [] };
    return {}; },
  'PUT /api/admin/integrations/source-objects/*': (u, r) => { const parts = u.pathname.split('/'); const o = S.objects.find(x => x.source_object_id === Number(parts[5])); const c = cfgOf(o); const b = body(r);
    if (u.pathname.includes('/ods-config/')) { c.ods.revision++; c.ods.validated = null; return { draft_revision: c.ods.revision }; }
    if (b.config) c.def = b.config; c.revision++; c.validated = null; return { draft_revision: c.revision }; },
  'POST /api/admin/integrations/source-objects/*': (u) => { const parts = u.pathname.split('/'); const o = S.objects.find(x => x.source_object_id === Number(parts[5])); const c = cfgOf(o); const p = u.pathname;
    const table = o.source_schema + '_' + o.source_object;
    if (p.endsWith('/ods-config/validate')) { c.ods.validated = { ok: true, issues: [], draft_revision: c.ods.revision, definition_hash: 'o' + c.ods.revision, created_at: T(0) }; return { ok: true, issues: [], draft_revision: c.ods.revision }; }
    if (p.endsWith('/ods-config/publish')) { const def = { target_schema: 'ods', target_table: table, fields: odsFields(o.source_object), key: keyOf(o.source_object) };
      c.ods.current = { ods_version_id: 200 + o.source_object_id, version_no: 1, status: 'READY', published_at: T(0), definition_hash: 'o', definition: def };
      return { version_no: 1, status: 'READY', table_plan: planOf('ods', table, def.fields, def.key) }; }
    if (p.endsWith('/config/validate')) { c.validated = { ok: true, issues: [], draft_revision: c.revision, definition_hash: 'h' + c.revision, created_at: T(0) }; return { ok: true, issues: [], draft_revision: c.revision }; }
    if (p.endsWith('/config/publish')) { c.current = { version_id: 100 + o.source_object_id, version_no: 1, status: 'READY', status_details: {}, published_at: T(0), definition_hash: 'h', definition: c.def };
      return { version_no: 1, status: 'READY', table_plan: planOf('stg', table, c.def.fields, c.def.key) }; }
    return { ok: true }; },
  'POST /api/admin/integrations/source-objects': (u, r) => { const b = body(r); const src = S.sources.find(x => x.source_system_id === Number(b.source_system_id));
    const o = OBJ(S.nextObject++, src.source_system_id, src.code, src.name, b.source_schema, b.source_object, b.load_strategy, b.watermark_column, 0);
    Object.assign(o, { target_schema: b.target_schema, target_object: b.target_object, object_type: b.object_type, description: b.description }); S.objects.push(o); return o; },
  'GET /api/reports/saved/folders': () => S.folders.map(f => Object.assign({}, f, { report_count: S.reports.filter(r => r.folder_id === f.folder_id).length })),
  'GET /api/reports/saved/reports': () => S.reports,
  'POST /api/ai/report': async () => { await new Promise(res => setTimeout(res, 6500)); return { request_id: 301, status: 'OK', sql: JOHN_SQL, columns: JOHN_COLS, rows: JOHN_ROWS, truncated: false }; },
  'POST /api/reports/saved/reports': (u, r) => { const b = body(r);
    const rep = { report_id: S.nextReport++, folder_id: b.folder_id, title: b.title, question: "Show me John Smith's loan contracts for the last two years", owner_username: S.auth.user.username,
      is_own: true, can_edit: true, is_allowed: true, sql_text: JOHN_SQL, created_at: T(0), updated_at: T(0) }; S.reports.push(rep); return { report_id: rep.report_id }; },
  'GET /api/reports/saved/reports/*': (u) => { const id = Number(u.pathname.split('/')[5]);
    if (u.pathname.endsWith('/chart-fields')) return { status: 'OK', fields: JOHN_FIELDS };
    if (u.pathname.endsWith('/charts')) return Object.assign({ report_id: id, layout: null, panels: null, can_edit: true, updated_at: null }, S.reportCharts[id] || {});
    return {}; },
  'POST /api/reports/saved/reports/*': (u, r) => { const parts = u.pathname.split('/'); const id = Number(parts[5]); const b = body(r); const p = u.pathname;
    if (p.endsWith('/run')) return { request_id: 302, status: 'OK', sql: JOHN_SQL, columns: JOHN_COLS, rows: JOHN_ROWS, truncated: false };
    if (p.endsWith('/chart-preview')) return chartData(b.panel, JOHN_ROWS, null);
    const m = p.match(/charts\/(\d)\/data$/); if (m) return chartData(S.reportCharts[id].panels[Number(m[1]) - 1], JOHN_ROWS, b.filter);
    if (p.endsWith('/charts')) { S.reportCharts[id] = { report_id: id, layout: b.layout, panels: b.panels, can_edit: true, updated_at: T(0) }; return S.reportCharts[id]; }
    if (p.endsWith('/delete')) { S.reports = S.reports.filter(x => x.report_id !== id); return { deleted: true }; }
    return { ok: true }; },
  'GET /api/admin/modules': () => [{ resource_id: 1, module_code: 'CDP', module_name: 'Data warehouse', description: 'Loads, marts and reporting', is_active: true, is_system: true, created_at: T(30000), updated_at: T(30000) }],
  'GET /api/admin/access/roles': () => ROLES.map(r => ({ role_id: r.role_id, role_code: r.role_code, role_name: r.role_name, description: r.description, is_active: true, is_system: false, permission_count: r.permission_count, resource_count: 1, can_manage: true })),
  'GET /api/admin/access/users': () => S.users.filter(u => u.account_level === 'USER').map(accessUser),
  'GET /api/admin/access/users/*': (u) => {
    const id = Number(u.pathname.split('/')[5]); const own = S.userRoles[id] || [];
    return ROLES.map(r => ({ role_id: r.role_id, role_code: r.role_code, role_name: r.role_name, description: r.description, role_is_active: true, role_is_system: false,
      is_assigned: own.includes(r.role_id), assigned_at: own.includes(r.role_id) ? T(0) : null }));
  },
  'POST /api/admin/access/users/*': (u) => {
    const parts = u.pathname.split('/'); const id = Number(parts[5]); const roleId = Number(parts[7]); const grant = parts[8] === 'grant';
    const own = S.userRoles[id] || (S.userRoles[id] = []);
    if (!grant) S.userRoles[id] = own.filter(x => x !== roleId); else if (!own.includes(roleId)) own.push(roleId);
    const r = ROLES.find(x => x.role_id === roleId);
    return { role_id: r.role_id, role_code: r.role_code, role_name: r.role_name, description: r.description, role_is_active: true, role_is_system: false, is_assigned: grant, assigned_at: grant ? T(0) : null };
  },
};

function handle(key, u, r) {
  let h = ROUTES[key];
  if (!h) for (const k of Object.keys(ROUTES)) if (k.endsWith('*') && key.startsWith(k.slice(0, -1))) { h = ROUTES[k]; break; }
  return h ? h(u, r) : undefined;
}
const SIGNED_OUT = { authenticated: false, user: null, roles: [], permissions: [], resources: [] };
const NEW_USER = () => user(6, 'j.miller', 'Jessica Miller', 'USER', 'LOCAL', 1, { must_change_password: true, created_at: T(3), updated_at: T(3) });
module.exports = { reset, handle, T, ROUTES, SIGNED_OUT, NEW_USER, get S() { return S; } };
