// Demo data for documentation screenshots (synthetic, no real data): license screen, SQL editor check, charts of a saved report.
const { T } = require('./fx.cjs');
const license = { stage: 'OK', licensed: true, config_locked: false, loads_stopped: false, valid_until: '2027-12-31', days_left: 395,
  next_stage: 'GRACE', next_stage_date: '2028-01-01', problem: null, license_no: 'DWH-DEMO-001', customer: 'Демонстрационная организация',
  max_users: 50, counted_users: 12, installed_at: T(1500), first_started_at: T(3000), server_fingerprint: 'a3f9c2e1d4b7a6058e1f2c3d4b5a69788f0e1d2c3b4a59687f6e5d4c3b2a1908',
  public_key_present: true, package_present: true };
const months = ['2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01'];
const channels = ['Отделение', 'Онлайн', 'Партнёр'];
const sums = [[410, 520, 470, 610, 580, 640], [220, 260, 300, 350, 390, 450], [90, 110, 120, 105, 140, 160]].map(r => r.map(v => v * 1000));
const branches = ['Филиал Центр', 'Филиал Север', 'Филиал Юг', 'Филиал Запад', 'Филиал Восток'];
const share = [0.31, 0.22, 0.19, 0.16, 0.12];
const total = sums.flat().reduce((a, b) => a + b, 0);
const charts = { report_id: 1, layout: 'ROW', can_edit: true, updated_at: T(30), panels: [
  { type: 'BAR', title: 'Выдача по месяцам и каналам', x: 'issue_date', date_step: 'MONTH', series: 'channel', stacked: true, agg: 'SUM', measure: 'credit_amount' },
  { type: 'DONUT', title: 'Доли филиалов', x: 'branch', agg: 'SUM', measure: 'credit_amount', link: true }] };
const fields = [{ name: 'issue_date', kind: 'date' }, { name: 'channel', kind: 'text' }, { name: 'branch', kind: 'text' }, { name: 'credit_amount', kind: 'number' }];
const bar = { status: 'OK', data: { type: 'BAR', x_kind: 'date', date_step: 'MONTH', categories: months, series: channels.map((c, i) => ({ name: c, values: sums[i] })), truncated: false, others: 0 } };
const pie = (k) => ({ status: 'OK', data: { type: 'DONUT', x_kind: 'text', categories: branches, series: [{ name: null, values: share.map(s => Math.round(s * k)) }], truncated: false, others: 0 } });
const rows = [];
for (let m = 0; m < 6; m++) for (let c = 0; c < 3; c++) for (let b = 0; b < 2; b++)
  rows.push({ issue_date: months[m].replace('-01', '-1' + (c + b)), channel: channels[c], branch: branches[(m + c + b) % 5], credit_amount: Math.round(sums[c][m] / 2) });
const routes = {
  'GET /api/license/status': () => license,
  'GET /api/admin/license': () => license,
  'POST /api/admin/integrations/dm/sql/parse': () => ({ ok: true, code: null, message: null, position: null, tables: ['app_retail_applicant', 'app_retail_application'] }),
  'GET /api/reports/saved/reports/*': (u) => (u.pathname.endsWith('/chart-fields') ? { status: 'OK', fields } : charts),
  'POST /api/reports/saved/reports/*': (u, r) => {
    if (u.pathname.endsWith('/run')) return { request_id: 9, status: 'OK', sql: 'SELECT issue_date, channel, branch, credit_amount FROM dm.credit_issue', columns: ['issue_date', 'channel', 'branch', 'credit_amount'], rows, truncated: false };
    if (u.pathname.endsWith('/charts/1/data')) return bar;
    if (u.pathname.endsWith('/charts/2/data')) { const body = JSON.parse(r.postData() || '{}'); return pie(body.filter ? 520000 : total); }
    if (u.pathname.endsWith('/chart-preview')) { const p = JSON.parse(r.postData() || '{}').panel || {}; return p.type === 'BAR' ? bar : pie(total); }
    return {};
  },
};
module.exports = { routes };
