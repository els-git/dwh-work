// Guide 1.7: Oracle source (connection, object search, object form), start value of INCREMENTAL, jobs of a run.
// Demo data only (fictional host and names); routes added here take precedence over shoot.cjs routes.
const { T } = require('./fx.cjs');
const ORA = { source_system_id: 5, code: 'CFT_X', name: 'АБС (тестовая среда)', source_type: 'ORACLE', description: 'Oracle, учётная запись только на чтение', is_active: true,
  created_at: T(9000), updated_at: T(3000), object_count: 2, module_code: 'CDP', module_name: 'Хранилище данных' };
const oraConn = { connection: { source_system_id: 5, source_kind: 'DATABASE', connection_config: { host: 'abs-test.vtbaze.local', port: 1521, service_name: 'ABSTEST', username: 'DWH_READER' },
  status: 'READY', row_version: 3, created_at: T(9000), updated_at: T(4000), credential_state: 'ACTIVE', credential_key_id: 'K2026_04', credential_activated_at: T(4000),
  last_test_at: T(30), last_test_ok: true, last_test_code: 'OK', last_test_server_version: 'Oracle Database 19c Enterprise Edition 19.0.0.0.0' } };
const oraObjects = { truncated: false, objects: ['Z#CLIENT', 'Z#CLIENT_ADDR', 'Z#CLIENT_DOC', 'Z#CLIENT_PHONE', 'Z#CLIENT_SEGMENT'].map(n => ({ schema_name: 'ABS', name: n, object_type: 'TABLE' })) };
const job = (id, code, schema, obj, read, ins, upd) => ({ batch_run_id: 512, source_batch_run_id: 512, root_batch_run_id: 512, attempt_no: 1, run_mode: 'FULL', batch_status: 'SUCCESS',
  job_id: id, job_code: code, execution_order: 10, target_schema: schema, target_object: obj, job_run_id: 9000 + id, job_status: 'SUCCESS', reused_from_job_run_id: null, skip_reason: null,
  rows_read: read, rows_inserted: ins, rows_updated: upd, rows_rejected: 0, error_count: 0, started_at: T(40), finished_at: T(39) });
async function extra(p) {
  await p.route('**/api/admin/integrations/source-systems', async r => {
    if (r.request().method() !== 'GET') return r.fallback();
    const list = require('./fx2.cjs').routes['GET /api/admin/integrations/source-systems']();
    return r.fulfill({ json: [...list.filter(x => x.source_system_id !== 5), ORA] });
  });
  await p.route('**/api/admin/integrations/source-systems/5/connection/objects**', r => r.fulfill({ json: oraObjects }));
  await p.route('**/api/admin/integrations/source-systems/5', r => r.fulfill({ json: oraConn }));
  await p.route('**/api/admin/integrations/source-systems/5/connection', r => r.fulfill({ json: oraConn }));
  await p.route('**/api/etl/runs/*/jobs', r => r.fulfill({ json: [job(1, 'OBJECT_STG_1', 'stg', 'app_retail_applicant', 44300, 886, 443)] }));
  await p.reload(); await p.waitForTimeout(1200);
}
const hideFloating = (p) => p.evaluate(() => { for (const el of document.querySelectorAll('body *')) { const st = getComputedStyle(el); if (st.position === 'fixed' && el.getBoundingClientRect().width < 400) el.style.visibility = 'hidden'; } });
const clip = async (p, locator, name, pad = 16, OUT) => {
  await hideFloating(p);
  const box = await locator.boundingBox(); if (!box) throw new Error('no box ' + name);
  await p.screenshot({ path: `${OUT}/${name}.png`, clip: { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), width: box.width + 2 * pad, height: box.height + 2 * pad } });
  console.log('SHOT', name);
};
module.exports = async (b, { open, nav, tab, shot, OUT }) => {
  const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('STEPFAIL', name, e.message.split('\n')[0]); } };
  let p = await open(b); await extra(p);
  await nav(p, 'Администрирование'); await tab(p, 'Интеграции');
  await step('oracle connection', async () => {
    await p.locator('tr', { hasText: 'CFT_X' }).getByRole('button', { name: 'Подключение' }).click(); await p.waitForTimeout(1200);
    await shot(p, 'a10b_connection_oracle', { fullPage: true });
    const schema = p.getByLabel('Схема (точно, необязательно)'); if (await schema.count()) await schema.fill('ABS');
    const part = p.getByLabel('Часть имени объекта (необязательно)'); if (await part.count()) await part.fill('CLIENT');
    await p.getByRole('button', { name: 'Показать объекты источника' }).click(); await p.waitForTimeout(1000);
    await shot(p, 'a10c_oracle_objects', { fullPage: true });
  });
  p = await open(b); await extra(p);
  await nav(p, 'Администрирование'); await tab(p, 'Интеграции');
  await step('oracle object form', async () => {
    await p.getByRole('button', { name: 'Объекты источника', exact: true }).first().click(); await p.waitForTimeout(800);
    await p.getByRole('button', { name: 'Создать объект источника' }).click(); await p.waitForTimeout(600);
    const sel = p.locator('form select, .admin-integrations-form select').first(); const opts = await sel.locator('option').allInnerTexts();
    const o = opts.find(x => x.includes('CFT_X')); if (o) await sel.selectOption({ label: o }); await p.waitForTimeout(500);
    await shot(p, 'a11b_object_oracle', { fullPage: true });
  });
  p = await open(b);
  await nav(p, 'Администрирование'); await tab(p, 'Интеграции');
  await step('start value', async () => {
    await p.getByRole('button', { name: 'Объекты источника', exact: true }).first().click(); await p.waitForTimeout(800);
    await p.getByRole('button', { name: 'Маппинг' }).first().click(); await p.waitForTimeout(1500);
    const input = p.getByLabel(/Начальное значение/); await input.fill('2026-01-01 00:00+04:00'); await p.waitForTimeout(300);
    const box = p.locator('label', { hasText: 'Начальное значение' }).locator('xpath=..');
    await box.scrollIntoViewIfNeeded(); await clip(p, box, 'a12c_start_value', 16, OUT);
  });
  p = await open(b); await extra(p);
  await step('runs jobs', async () => {
    await nav(p, 'Загрузки'); await tab(p, 'Ошибки и история');
    await p.getByRole('button', { name: /Запуски ETL/ }).first().click().catch(() => {}); await p.waitForTimeout(800);
    await p.getByRole('button', { name: 'Задания' }).first().click(); await p.waitForTimeout(800);
    await hideFloating(p); await clip(p, p.locator('table').first(), 'a25b_runs_jobs', 16, OUT);
  });
};
