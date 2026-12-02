// Demo data for documentation screenshots (synthetic): charts of a mart in «Отчёты» → «Витрины» (I28).
const { T } = require('./fx.cjs');
const segs = ['Массовый', 'Премиум', 'Зарплатный'];
const months = ['2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01'];
const vals = [[410, 450, 470, 520, 560, 610], [180, 190, 230, 260, 300, 340], [120, 140, 150, 150, 180, 210]];
const branches = ['Центральный', 'Ясамал', 'Наримановский', 'Хатаинский', 'Сумгайыт', 'Гянджа'];
const share = [0.27, 0.21, 0.17, 0.14, 0.12, 0.09];
const settings = { mart_id: 11, layout: 'ROW', can_edit: true, updated_at: T(30), panels: [
  { type: 'BAR', title: 'Заявки по месяцам и сегментам', x: 'last_application', date_step: 'MONTH', series: 'segment', stacked: true, agg: 'SUM', measure: 'requested_amount' },
  { type: 'DONUT', title: 'Доли отделений', x: 'branch', agg: 'SUM', measure: 'requested_amount', link: true }] };
const bar = { status: 'OK', data: { type: 'BAR', x_kind: 'date', date_step: 'MONTH', categories: months, series: segs.map((s, i) => ({ name: s, values: vals[i].map(v => v * 1000) })), truncated: false, others: 0 } };
const pie = k => ({ status: 'OK', data: { type: 'DONUT', x_kind: 'text', categories: branches, series: [{ name: null, values: share.map(s => Math.round(s * k)) }], truncated: false, others: 0 } });
const fields = [['segment', 'text'], ['branch', 'text'], ['last_application', 'date'], ['applications', 'number'], ['requested_amount', 'number']].map(([name, kind]) => ({ name, kind }));
const routes = {
  'GET /api/reports/marts/*': (u) => (u.pathname.endsWith('/charts') ? settings : { status: 'OK', fields }),
  'POST /api/reports/marts/views/*': (u, r) => {
    if (u.pathname.endsWith('/chart-preview')) { const p = JSON.parse(r.postData() || '{}').panel || {}; return p.type === 'BAR' ? bar : pie(2660000); }
    if (u.pathname.endsWith('/charts/1/data')) return bar;
    return JSON.parse(r.postData() || '{}').filter ? pie(160000) : pie(2660000);
  },
};
module.exports = { routes };
