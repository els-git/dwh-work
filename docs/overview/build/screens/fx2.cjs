// Demo data for documentation screenshots (synthetic): reporting, administration, assistant, marts.
const { T } = require('./fx.cjs');
const n = (i, k) => Math.abs(Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1;
const names = ['Алиев Рашад', 'Гасанова Лейла', 'Мамедов Эльчин', 'Исмайлова Нигяр', 'Керимов Турал', 'Гусейнова Айгюн', 'Рзаев Фарид', 'Набиева Севиндж', 'Ахмедов Орхан', 'Велиева Гюнель', 'Сафаров Камран', 'Джафарова Нармин', 'Агаев Ильгар', 'Абдуллаева Сабина'];
const branches = ['Центральный', 'Ясамал', 'Наримановский', 'Хатаинский', 'Сумгайыт', 'Гянджа'];
const segs = ['Массовый', 'Премиум', 'Зарплатный', 'Массовый'];
const rows = names.map((nm, i) => ({ client_id: 100231 + i * 17, full_name: nm, segment: segs[i % 4], branch: branches[i % 6],
  applications: 1 + Math.floor(n(i, 1) * 5), approved: Math.floor(n(i, 2) * 3), requested_amount: Math.round(n(i, 3) * 90 + 5) * 1000,
  last_application: `2026-11-${String(1 + Math.floor(n(i, 4) * 26)).padStart(2, '0')}` }));
const cols = [['client_id', 'bigint', 'number'], ['full_name', 'text', 'text'], ['segment', 'text', 'text'], ['branch', 'text', 'text'], ['applications', 'integer', 'number'],
  ['approved', 'integer', 'number'], ['requested_amount', 'numeric', 'number'], ['last_application', 'date', 'date']].map(([name, type, kind]) => ({ name, type, kind }));
const martItems = [
  { object_id: 11, title: 'Клиенты (единый профиль)', description: 'Профиль клиента из CRM и ProcessViewer: заявки, суммы, отделение', object_name: 'dm.cdp_clients', last_run_status: 'SUCCESS', last_built_at: T(36), published_at: T(5000) },
  { object_id: 12, title: 'Розничные заявки', description: 'Заявки на кредиты со статусами и этапами', object_name: 'dm.retail_applications', last_run_status: 'SUCCESS', last_built_at: T(36), published_at: T(6000) },
  { object_id: 13, title: 'Активность пользователей ProcessViewer', description: 'Действия пользователей по дням', object_name: 'dm.pv_user_activity', last_run_status: 'SUCCESS', last_built_at: T(300), published_at: T(7000) }];
const user = (id, u, dn, lvl, prov, roles, extra) => Object.assign({ user_id: id, username: u, display_name: dn, email: u + '@example.local', account_level: lvl, auth_provider: prov,
  external_subject: prov === 'LDAP' ? 'CN=' + dn : null, is_active: true, is_system: false, must_change_password: false, created_at: T(20000), updated_at: T(3000),
  business_role_count: roles, can_manage: lvl !== 'SUPERADMIN', can_reset_password: prov === 'LOCAL', can_change_auth_provider: true }, extra || {});
const users = [user(1, 'e.asgarov', 'Эльшад Асгаров', 'ADMIN', 'LDAP', 1), user(2, 'r.aliyev', 'Рашад Алиев', 'USER', 'LDAP', 2), user(3, 'l.hasanova', 'Лейла Гасанова', 'USER', 'LDAP', 1),
  user(4, 'audit.user', 'Аудит (просмотр)', 'USER', 'LOCAL', 1), user(5, 'f.rzayev', 'Фарид Рзаев', 'USER', 'LDAP', 1, { is_active: false }), user(6, 'n.nabiyeva', 'Нармин Набиева', 'USER', 'LOCAL', 1, { must_change_password: true })];
const role = (id, code, name, desc, u, p, r) => ({ role_id: id, role_code: code, role_name: name, description: desc, is_active: true, is_system: false, created_at: T(20000), updated_at: T(3000),
  assigned_user_count: u, permission_count: p, resource_count: r, can_manage: true });
const roles = [role(1, 'DWH_ADMIN', 'Администратор DWH', 'Настройка источников, маппинга и витрин', 1, 12, 1), role(2, 'LOADS_OPERATOR', 'Оператор загрузок', 'Запуск объектов и разбор ошибок', 2, 5, 1),
  role(3, 'REPORTS_ANALYST', 'Аналитик отчётности', 'Витрины, отчёты, ИИ-помощник', 3, 4, 1), role(4, 'AUDIT', 'Аудит', 'Только просмотр отчётов и витрин', 1, 3, 1)];
const src = (id, code, name, type, desc, cnt) => ({ source_system_id: id, code, name, source_type: type, description: desc, is_active: true, created_at: T(20000), updated_at: T(3000), object_count: cnt, module_code: 'CDP', module_name: 'Хранилище данных' });
const sources = [src(1, 'CRM_RETAIL', 'CRM розничного бизнеса', 'POSTGRESQL', 'Заявки и клиенты (только чтение)', 19), src(2, 'PROCESS_VIEWER', 'ProcessViewer', 'POSTGRESQL', 'Пользователи и журнал действий', 3),
  src(3, 'PV_API', 'ProcessViewer API', 'API', 'REST-сервис, JSON/XML', 2), src(4, 'PV_FILES', 'Файлы ProcessViewer', 'FILE', 'Файлы JSON/XML в папке сервера', 1)];
const so = (id, sid, code, name, schema, obj, strat, wm, type) => ({ source_object_id: id, source_system_id: sid, source_system_code: code, source_system_name: name, source_schema: schema, source_object: obj,
  object_type: type || 'TABLE', load_strategy: strat, watermark_column: wm, target_schema: 'stg', target_object: schema + '_' + obj, load_order: 10, is_active: true, description: null, created_at: T(20000), updated_at: T(3000) });
const sobjs = [so(1, 1, 'CRM_RETAIL', 'CRM розничного бизнеса', 'app_retail', 'applicant', 'INCREMENTAL', 'updated_at'), so(2, 1, 'CRM_RETAIL', 'CRM розничного бизнеса', 'app_retail', 'application', 'INCREMENTAL', 'updated_at'),
  so(3, 1, 'CRM_RETAIL', 'CRM розничного бизнеса', 'app_retail', 'dir_currency', 'FULL', null), so(24, 2, 'PROCESS_VIEWER', 'ProcessViewer', 'public', 'app_users', 'FULL', null),
  so(25, 2, 'PROCESS_VIEWER', 'ProcessViewer', 'public', 'audit_log', 'INCREMENTAL', 'created_at'), so(26, 2, 'PROCESS_VIEWER', 'ProcessViewer', 'public', 'services', 'FULL', null),
  so(30, 3, 'PV_API', 'ProcessViewer API', 'api', 'services', 'FULL', null, 'API'), so(31, 4, 'PV_FILES', 'Файлы ProcessViewer', 'files', 'services_daily', 'FULL', null, 'FILE')];
const ev = (id, min, actor, type, ent, key, name, action, outcome) => ({ id, occurred_at: T(min), actor_user_id: 1, actor_username: actor, actor_account_level: actor === 'dispatcher' ? null : 'ADMIN', event_type: type,
  entity_type: ent, entity_key: key, entity_name: name, entity_deleted: false, action, outcome, source: actor === 'dispatcher' ? 'ETL' : 'API', request_id: null, details: null });
const events = [ev(901, 2, 'e.asgarov', 'AUTH_SESSION', 'USER', '1', 'e.asgarov', 'LOGIN', 'SUCCESS'), ev(900, 9, 'dispatcher', 'OBJECT_RUN', 'SOURCE_OBJECT', '30', 'PV_API api.services', 'RUN', 'SUCCESS'),
  ev(899, 30, 'dispatcher', 'OBJECT_RUN', 'SOURCE_OBJECT', '26', 'PROCESS_VIEWER public.services', 'RUN', 'FAILURE'), ev(898, 60, 'e.asgarov', 'MART_PUBLISH', 'DM_MART', '1', 'cdp_clients', 'PUBLISH', 'SUCCESS'),
  ev(897, 95, 'e.asgarov', 'SECRET_READ', 'SOURCE_SYSTEM', '1', 'CRM_RETAIL', 'READ', 'SUCCESS'), ev(896, 120, 'e.asgarov', 'USER_UPDATED', 'USER', '5', 'f.rzayev', 'DISABLE', 'SUCCESS'),
  ev(895, 140, 'l.hasanova', 'MART_VIEW', 'DM_MART', '1', 'cdp_clients', 'EXPORT', 'SUCCESS'), ev(894, 180, 'unknown', 'AUTH', 'USER', null, null, 'LOGIN', 'FAILURE')];
const sample = (i) => ({ at: Date.now() / 1000 - (60 - i) * 60, cpu: 18 + 30 * n(i, 5) + (i > 40 && i < 48 ? 45 : 0), iowait: 2 * n(i, 6), steal: 0, cores: Array.from({ length: 16 }, (_, c) => 10 + 60 * n(i, c)),
  memory: { used: (14 + 3 * n(i, 7)) * 2 ** 30, cache: 9 * 2 ** 30, swap_used: 0.4 * 2 ** 30 }, load: [2.1, 1.8, 1.6], disks: { sda: { read: 2e6 * n(i, 8), write: 5e6 * n(i, 9), busy: 8 * n(i, 10) }, sdb: { read: 9e6 * n(i, 11), write: 3e6 * n(i, 12), busy: 20 * n(i, 13) } },
  net: { rx: 4e5 * n(i, 14), tx: 2e5 * n(i, 15) }, services: { 'dwh-api': { running: true, cpu: 2 + 3 * n(i, 16), memory: 310e6 }, 'dwh-dispatcher': { running: true, cpu: 5 * n(i, 17), memory: 180e6 },
  'dwh-llm': { running: true, cpu: i > 40 && i < 48 ? 85 : 1, memory: 17.2 * 2 ** 30 }, 'postgresql@17-main': { running: true, cpu: 6 * n(i, 18), memory: 2.4 * 2 ** 30 }, nginx: { running: true, cpu: 0.2, memory: 20e6 } },
  postgres: { dwh_app: 3, dwh_etl: 2, dwh_ai_ro: 0 } });
const samples = Array.from({ length: 60 }, (_, i) => sample(i));
const load = (u) => ({ interval_seconds: 2, history_seconds: 3600, sampling: true, cores: 16, memory_total: 31 * 2 ** 30, swap_total: 11 * 2 ** 30, current: samples[59],
  file_systems: [{ path: '/', total: 190e9, free: 141e9, used_percent: 26 }, { path: '/var/lib/postgresql', total: 492e9, free: 455e9, used_percent: 8 }, { path: '/backup', total: 190e9, free: 141e9, used_percent: 26 }],
  postgres_at: Date.now() / 1000, samples: u.searchParams.has('since') ? samples : null });
const aiStatus = { model_ready: true, report_configured: true, can_help: true, can_report: true, can_admin: true, average_answer_seconds: 95, can_save_reports: true, can_diagnose: true, average_answer_count: 10 };
const dmEnt = [{ entity_id: 1, entity_code: 'CLIENT', title: 'Клиент', is_active: true, keys: [
  { entity_key_id: 1, entity_id: 1, table_name: 'app_retail_applicant', column_name: 'client_id', type_family: 'integer', is_active: true },
  { entity_key_id: 2, entity_id: 1, table_name: 'public_app_users', column_name: 'crm_client_id', type_family: 'integer', is_active: true },
  { entity_key_id: 4, entity_id: 1, table_name: 'app_retail_application', column_name: 'client_id', type_family: 'integer', is_active: true }] },
  { entity_id: 2, entity_code: 'APPLICATION', title: 'Заявка', is_active: true, keys: [{ entity_key_id: 3, entity_id: 2, table_name: 'app_retail_application', column_name: 'id', type_family: 'integer', is_active: true }] }];
const ver = (id, mid, no, st) => ({ version_id: id, mart_id: mid, version_no: no, status: st, grain_entity_id: 1, ddl_status: 'APPLIED', build_status: 'NONE', build_message: null, updated_at: T(5000), published_at: st === 'DRAFT' ? null : T(5000) });
const dmMarts = [{ mart_id: 1, mart_code: 'cdp_clients', title: 'Клиенты (единый профиль)', description: 'Профиль клиента', required_permission_code: 'REPORT_VIEW', ai_enabled: true, auto_after_ods: true, is_active: true, versions: [ver(13, 1, 3, 'PUBLISHED'), ver(12, 1, 2, 'SUPERSEDED')] },
  { mart_id: 2, mart_code: 'crm_applicants_sql', title: 'Заявители CRM (SQL)', description: null, required_permission_code: 'REPORT_VIEW', ai_enabled: true, auto_after_ods: true, is_active: true, versions: [ver(21, 2, 1, 'PUBLISHED')] },
  { mart_id: 3, mart_code: 'retail_applications', title: 'Розничные заявки', description: null, required_permission_code: 'REPORT_VIEW', ai_enabled: true, auto_after_ods: true, is_active: true, versions: [ver(31, 3, 2, 'PUBLISHED')] }];
const odsTables = [['app_retail_applicant', 44300, [['client_id', 'bigint'], ['full_name', 'text'], ['birth_date', 'date'], ['branch_code', 'text'], ['segment', 'text']]],
  ['app_retail_application', 61250, [['id', 'bigint'], ['client_id', 'bigint'], ['requested_amount', 'numeric(18,2)'], ['status', 'text'], ['created_at', 'timestamptz']]],
  ['app_retail_dir_branch', 48, [['code', 'text'], ['name_ru', 'text']]], ['public_app_users', 136, [['id', 'bigint'], ['crm_client_id', 'bigint'], ['login', 'text']]]]
  .map(([t, r, c]) => ({ table_name: t, estimated_rows: r, columns: c.map(([name, type]) => ({ name, type })) }));
const detail = { version: Object.assign(ver(14, 1, 4, 'DRAFT'), { mart_code: 'cdp_clients', ddl_text: null, ddl_sha256: null, version_kind: 'BUILDER', sql_text: null, sql_tables: null }),
  definition: { grain_entity_id: 1, sources: [
    { alias: 'a', table: 'app_retail_applicant', kind: 'GRAIN', key_column: 'client_id' },
    { alias: 'u', table: 'public_app_users', kind: 'SAME_KEY', key_column: 'crm_client_id' },
    { alias: 'p', table: 'app_retail_application', kind: 'CHILD', key_column: 'client_id' },
    { alias: 'b', table: 'app_retail_dir_branch', kind: 'LOOKUP', ref_alias: 'a', ref_column: 'branch_code', lookup_column: 'code' }],
  fields: [{ name: 'client_id', title: 'Клиент', type: 'bigint', is_key: true, sources: [{ alias: 'a', column: 'client_id', aggregate: 'NONE' }] },
    { name: 'full_name', title: 'ФИО', type: 'text', is_key: false, sources: [{ alias: 'a', column: 'full_name', aggregate: 'NONE' }] },
    { name: 'branch', title: 'Отделение', type: 'text', is_key: false, sources: [{ alias: 'b', column: 'name_ru', aggregate: 'NONE' }] },
    { name: 'pv_login', title: 'Логин ProcessViewer', type: 'text', is_key: false, sources: [{ alias: 'u', column: 'login', aggregate: 'NONE' }] },
    { name: 'applications', title: 'Заявок', type: 'integer', is_key: false, sources: [{ alias: 'p', column: 'id', aggregate: 'COUNT' }] },
    { name: 'requested_amount', title: 'Сумма заявок', type: 'numeric(18,2)', is_key: false, sources: [{ alias: 'p', column: 'requested_amount', aggregate: 'SUM' }] }],
  filters: [{ alias: 'p', column: 'status', operator: '<>', value: 'DRAFT' }] }, fill_sql: null, fill_sql_error: null, missing: [] };
const reportAnswer = { request_id: 77, status: 'OK', sql: "SELECT branch, count(*) AS clients, sum(requested_amount) AS requested\nFROM dm.cdp_clients\nGROUP BY branch\nORDER BY requested DESC",
  columns: ['branch', 'clients', 'requested'], rows: branches.map((b, i) => ({ branch: b, clients: 9100 - i * 1300, requested: (41.2 - i * 5.3).toFixed(1) + ' млн' })), truncated: false };
const permRows = [['REPORT_VIEW', 'Просмотр отчётов и витрин', 'REPORT'], ['NAV_REPORTING_VIEW', 'Раздел «Отчёты»', 'NAV'], ['AI_ASSISTANT_USE', 'ИИ-помощник', 'AI'], ['AI_REPORT_RUN', 'Отчёт по описанию', 'AI'],
  ['ETL_VIEW', 'Просмотр загрузок', 'ETL'], ['NAV_ETL_VIEW', 'Раздел «Загрузки»', 'NAV'], ['ADMIN_INTEGRATION_MANAGE', 'Настройка интеграций', 'ADMIN']]
  .map(([c, nm, g], i) => ({ permission_id: i + 1, permission_code: c, permission_name: nm, permission_group: g, is_active: true, is_assignable: true, is_assigned: i < 4, assigned_at: i < 4 ? T(9000) : null }));
const routes = {
  'GET /api/admin/server/load': (u) => load(u),
  'GET /api/reports/saved/folders': () => [{ folder_id: 1, folder_name: 'Ежедневные', visibility: 'SHARED', owner_username: 'e.asgarov', is_own: true, can_edit: true, report_count: 3 },
    { folder_id: 2, folder_name: 'Мои черновики', visibility: 'PERSONAL', owner_username: 'e.asgarov', is_own: true, can_edit: true, report_count: 2 }],
  'GET /api/reports/saved/reports': () => [['Заявки по отделениям', 'Сколько клиентов и сумма заявок по отделениям'], ['Одобренные за неделю', 'Одобренные заявки за последние 7 дней по сегментам'], ['Топ-10 клиентов по сумме', 'Десять клиентов с наибольшей суммой заявок']]
    .map(([t, q], i) => ({ report_id: i + 1, folder_id: 1, title: t, question: q, owner_username: 'e.asgarov', is_own: true, can_edit: true, is_allowed: true, sql_text: reportAnswer.sql, created_at: T(3000 - i * 100), updated_at: T(2000) })),
  'GET /api/reports/marts': () => martItems,
  'POST /api/reports/marts/*': () => ({ view_id: 5, page: 1, page_size: 50, total: 44300, columns: cols, rows, filters: [], sort: null, export_limits: { CSV: 1000000, XLSX: 200000, PDF: 2000 } }),
  'GET /api/admin/modules': () => [{ resource_id: 1, module_code: 'CDP', module_name: 'Хранилище данных (CDP)', description: 'Загрузки, витрины, отчётность', is_active: true, is_system: true, created_at: T(30000), updated_at: T(30000) }],
  'GET /api/admin/users': () => users, 'GET /api/admin/roles': () => roles,
  'GET /api/admin/access/roles': () => roles.map(r => ({ role_id: r.role_id, role_code: r.role_code, role_name: r.role_name, description: r.description, is_active: true, is_system: false, permission_count: r.permission_count, resource_count: 1, can_manage: true })),
  'GET /api/admin/access/roles/*': (u) => u.pathname.endsWith('/permissions') ? permRows
    : [{ resource_id: 1, resource_type: 'MODULE', resource_code: 'CDP', resource_name: 'Хранилище данных (CDP)', description: null, is_active: true, is_system: true, is_assigned: true, assigned_at: T(9000) }],
  'GET /api/admin/integrations/source-systems': () => sources, 'GET /api/admin/integrations/module-options': () => [{ module_code: 'CDP', module_name: 'Хранилище данных' }, { module_code: 'HR', module_name: 'Кадры' }], 'GET /api/admin/integrations/source-objects': () => sobjs,
  'GET /api/admin/audit/filters': () => ({ event_types: ['AUTH', 'AUTH_SESSION', 'OBJECT_RUN', 'MART_PUBLISH', 'MART_VIEW', 'SECRET_READ', 'USER_UPDATED'], outcomes: ['SUCCESS', 'FAILURE'], entity_types: ['USER', 'SOURCE_OBJECT', 'DM_MART', 'SOURCE_SYSTEM'] }),
  'GET /api/admin/audit/events': () => ({ rows: events, has_more: true, next_before_id: 894 }),
  'GET /api/admin/audit/secret-operations': () => ({ rows: [['CREATE', 'ATTEMPT', 'PERMITTED_ATTEMPT', 'DWH_USER', 'e.asgarov', 9000], ['CREATE', 'OUTCOME', 'SUCCEEDED', 'DWH_USER', 'e.asgarov', 8999], ['READ', 'OUTCOME', 'SUCCEEDED', 'SERVICE', 'request #141', 40], ['READ', 'OUTCOME', 'SUCCEEDED', 'DWH_USER', 'e.asgarov', 60]]
    .map(([op, ph, code, kind, ref, min], i) => ({ event_id: 50 - i, occurred_at: T(min), source_system_id: 1, source_code: 'CRM_RETAIL', source_name: 'CRM розничного бизнеса', operation_type: op, phase: ph, code, actor_kind: kind, actor_ref: ref, operation_id: 'op-' + i })), has_more: false, next_before_id: null }),
  'GET /api/ai/status': () => aiStatus,
  'POST /api/ai/report': () => reportAnswer,
  'POST /api/ai/help': () => ({ request_id: 78, status: 'OK', mode: 'SCRIPT', ai_may_help: true, sections: [{ number: '2.10', title: 'Вкладка «Расписания»' }],
    answer: '**Загрузки → Расписания** — у каждого объекта своё расписание.\n\n1. Нажмите «Создать расписание» у объекта.\n2. Выберите частоту: каждые N минут, каждые N часов, ежедневно или по дням недели, время — ЧЧ:ММ (пояс Asia/Baku).\n3. Укажите повторы при ошибке (число и пауза).\n4. Сохраните — диспетчер сам создаёт заявки на загрузку.\n\nГде: «Загрузки» → вкладка «Расписания».' }),
  'GET /api/ai/admin/config': () => ({
    report_objects: [{ object_id: 11, schema_name: 'dm', object_name: 'cdp_clients', title: 'Клиенты (единый профиль)', description: 'Одна строка — клиент: отделение, сегмент, число заявок и их сумма', required_permission_code: 'REPORT_VIEW', is_active: true },
      { object_id: 12, schema_name: 'dm', object_name: 'retail_applications', title: 'Розничные заявки', description: 'Одна строка — заявка: статус, этап, канал продаж, сумма', required_permission_code: 'REPORT_VIEW', is_active: true }],
    value_columns: [{ value_column_id: 1, object_id: 12, column_name: 'channel', max_values: 50, is_active: true }, { value_column_id: 2, object_id: 11, column_name: 'branch', max_values: 50, is_active: true }],
    glossary: [{ term_id: 1, term: 'ИБ', meaning: "Интернет-банк: channel = 'Интернет-банк'", object_id: 12, is_active: true }, { term_id: 2, term: 'одобренная заявка', meaning: "status = 'APPROVED'", object_id: 12, is_active: true }],
    examples: [{ example_id: 1, object_id: 11, question: 'Сколько клиентов по отделениям', sql_text: 'SELECT branch, count(*) AS clients FROM dm.cdp_clients GROUP BY branch ORDER BY clients DESC', is_active: true }] }),
  'GET /api/ai/admin/requests': () => [['REPORT', 'Сколько клиентов по отделениям', 'OK', null, 6], ['HELP', 'Как настроить расписание загрузки?', 'OK', null, null], ['REPORT', 'Заявки через ИБ за ноябрь', 'OK', 'AI_REPORT_REPAIRED', 1], ['REPORT', 'Зарплаты сотрудников', 'DENIED', 'AI_OBJECT_NOT_ALLOWED', null]]
    .map(([k, q, s, c, r], i) => ({ request_id: 80 - i, username: i === 3 ? 'audit.user' : 'l.hasanova', request_kind: k, question: q, image_attached: false, status: s, result_code: c, sql_text: k === 'REPORT' && s === 'OK' ? reportAnswer.sql : null, row_count: r, message: null, started_at: T(10 + i * 30), finished_at: T(9 + i * 30) })),
  'GET /api/admin/integrations/dm/catalog': () => ({ entities: dmEnt, ods_tables: odsTables, field_types: ['text', 'integer', 'bigint', 'numeric(18,2)', 'date', 'timestamptz', 'boolean'], aggregates: ['NONE', 'SUM', 'COUNT', 'COUNT_DISTINCT', 'MIN', 'MAX', 'AVG'], operators: ['=', '<>', '>', '>=', '<', '<=', 'IN', 'IS NULL', 'IS NOT NULL', 'LIKE'] }),
  'GET /api/admin/integrations/dm/marts': () => dmMarts,
  'GET /api/admin/integrations/dm/versions/*': (u) => u.pathname.endsWith('/preview') ? { needs_build: true, table_exists: true,
    ddl_text: 'CREATE TABLE dm.cdp_clients__next (\n  client_id bigint NOT NULL,\n  full_name text,\n  branch text,\n  pv_login text,\n  applications integer,\n  requested_amount numeric(18,2),\n  PRIMARY KEY (client_id)\n);',
    changes: [], impact: { reports: [], examples: [], value_columns: [] }, problems: [] } : detail,
};
module.exports = { routes, detail };
