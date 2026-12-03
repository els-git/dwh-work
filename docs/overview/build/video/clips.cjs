// DWH promo v2, part 1: short clips of the release interface on demo data (one file per scene, visible cursor and
// click marks). Part 2 (stage.html) composes them into the advertising video.
// Usage: [PROMO_LANG=ru|en|az] node clips.cjs <out dir>   (needs frontend/dist; PROMO_LANG — language of the interface)
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const SCR = path.resolve(__dirname, '../screens');
const F = require(SCR + '/fx.cjs'); const X = require(SCR + '/fx3.cjs'); const X4 = require(SCR + '/fx4.cjs');
const root = path.resolve(__dirname, '../../../..');
const dist = root + '/frontend/dist'; const OUT = path.resolve(process.argv[2] || __dirname + '/out'); fs.mkdirSync(OUT, { recursive: true });
const LOGO = 'data:image/svg+xml;base64,' + fs.readFileSync(dist + '/asgar-systems-mark.svg').toString('base64');
const W = 1280, H = 720;
const LANG = process.env.PROMO_LANG || 'ru';
const UI = require('./uitext.cjs')(LANG);
const srv = http.createServer((req, res) => {
  let p = path.join(dist, decodeURIComponent(req.url.split('?')[0]));
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(dist, 'index.html');
  const type = p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : p.endsWith('.svg') ? 'image/svg+xml' : p.endsWith('.png') ? 'image/png' : 'text/html';
  // No Content-Security-Policy here: the overlay of the video (cursor, spotlight, cards) is injected stylesheet.
  res.writeHead(200, { 'Content-Type': type }); res.end(fs.readFileSync(p));
}).listen(4311);

// ------------------------------------------------------------------ demo data of the scenes
const T = F.T;
let runState = { phase: 'IDLE', at: 0 };
const objects = () => F.objects.map(o => {
  if (o.source_object_id !== 1) return o;
  const p = runState.phase;
  if (p === 'IDLE') return o;
  if (p === 'QUEUED') return { ...o, has_active_request: true, last_request_id: 901, last_request_kind: 'RUN', last_request_status: 'QUEUED', last_request_result: null, last_request_at: T(0), last_request_finished_at: null };
  if (p === 'RUNNING') return { ...o, has_active_request: true, last_request_id: 901, last_request_status: 'RUNNING', last_request_result: null, last_request_at: T(0), last_request_finished_at: null, stg_run_status: 'RUNNING', stg_started_at: T(0) };
  return { ...o, last_request_id: 901, last_request_status: 'SUCCESS', last_request_result: 'SUCCESS', last_request_at: T(0), last_request_finished_at: T(0),
           stg_run_status: 'SUCCESS', stg_started_at: T(0), stg_finished_at: T(0), stg_rows_read: 44512, stg_rows_inserted: 212, stg_rows_updated: 96,
           ods_run_status: 'SUCCESS', ods_started_at: T(0), ods_finished_at: T(0), ods_rows_read: 44512, ods_rows_inserted: 212, ods_rows_updated: 96 };
});
const branches = ['Центральный', 'Насими', 'Ясамал', 'Хатаи', 'Сумгаит', 'Гянджа'];
const segs = ['Массовый', 'Премиум', 'Зарплатный'];
const months = ['2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01'];
const vals = [[410, 450, 470, 520, 560, 610], [180, 190, 230, 260, 300, 340], [120, 140, 150, 150, 180, 210]];
let martCharts = { mart_id: 11, layout: null, panels: null, can_edit: true, updated_at: null };
const savedCharts = { mart_id: 11, layout: 'ROW', can_edit: true, updated_at: T(30), panels: [
  { type: 'BAR', title: 'Заявки по месяцам и сегментам', x: 'last_application', date_step: 'MONTH', series: 'segment', stacked: true, agg: 'SUM', measure: 'requested_amount' },
  { type: 'DONUT', title: 'Доли отделений', x: 'branch', agg: 'SUM', measure: 'requested_amount', link: true }] };
const share = [0.27, 0.21, 0.17, 0.14, 0.12, 0.09];
const barData = { status: 'OK', data: { type: 'BAR', x_kind: 'date', date_step: 'MONTH', categories: months, series: segs.map((s, i) => ({ name: s, values: vals[i].map(v => v * 1000) })), truncated: false, others: 0 } };
const pie = (k, rot) => ({ status: 'OK', data: { type: 'DONUT', x_kind: 'text', categories: branches, series: [{ name: null, values: share.map((s, i) => Math.round(s * k * (1 + ((i + rot) % 3 - 1) * 0.25))) }], truncated: false, others: 0 } });
const sqlCheck = X.routes['POST /api/admin/integrations/dm/sql/check'];
const routes = Object.assign({
  'GET /api/auth/me': () => F.me,
  'GET /api/health': () => ({ status: 'OK', database_user: 'dwh_app', database_name: 'dwh', transaction_read_only: 'on', integration_objects: 9 }),
  'GET /api/integrations/loads/objects': () => objects(),
  'GET /api/admin/integrations/object-schedules': () => F.schedules,
  'GET /api/integrations/loads/marts': () => F.marts,
  'GET /api/etl/runs': () => F.runs,
  'GET /api/admin/integrations/history/etl-runs': () => F.runs,
  'GET /api/admin/integrations/history/etl-errors': () => F.errors,
}, X.routes, X4.routes, {
  'GET /api/reports/marts': () => X.routes['GET /api/reports/marts']().map(m => ({ ...m, object_name: m.object_name.replace(/^dm\./, '') })),
  'POST /api/admin/integrations/object-run-requests': () => { runState = { phase: 'QUEUED' }; return { request_id: 901 }; },
  'GET /api/reports/marts/*': (u) => (u.pathname.endsWith('/charts') ? martCharts
    : { status: 'OK', fields: [['segment', 'text'], ['branch', 'text'], ['last_application', 'date'], ['applications', 'number'], ['requested_amount', 'number']].map(([name, kind]) => ({ name, kind })) }),
  'POST /api/reports/marts/views/*': (u, r) => {
    if (u.pathname.endsWith('/chart-preview')) { const p = JSON.parse(r.postData() || '{}').panel || {}; return p.type === 'BAR' ? barData : pie(2660000, 0); }
    if (u.pathname.endsWith('/charts/1/data')) return barData;
    if (u.pathname.endsWith('/charts/2/data')) { const b = JSON.parse(r.postData() || '{}'); return b.filter ? pie(160000, 1) : pie(2660000, 0); }
    return X.routes['POST /api/reports/marts/*'](u, r);
  },
  'POST /api/admin/integrations/dm/sql/check': (u, r) => sqlCheck(u, r),
  'POST /api/reports/marts/11/charts': (u, r) => { const b = JSON.parse(r.postData() || '{}');
    martCharts = { ...savedCharts, layout: b.layout || 'ROW', panels: savedCharts.panels }; return martCharts; },
});

// ------------------------------------------------------------------ helpers: cursor, click mark, spotlight, cards
const OVERLAY = `(() => {
  const css = '#__cur{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transition:transform .05s linear}'
    + '#__cur svg{filter:drop-shadow(0 2px 3px rgba(0,0,0,.6))}'
    + '.__ring{position:fixed;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;border:3px solid #ff971c;z-index:2147483646;pointer-events:none;animation:__r .55s ease-out forwards}'
    + '@keyframes __r{from{transform:scale(.2);opacity:1}to{transform:scale(1.4);opacity:0}}'
    + '#__spot{position:fixed;z-index:2147483640;pointer-events:none;border-radius:10px;border:2px solid #ff971c;box-shadow:0 0 0 9999px rgba(2,10,18,.55);transition:all .45s ease;opacity:0}'
    + '#__card{position:fixed;inset:0;z-index:2147483645;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;background:radial-gradient(circle at 50% 40%,#123a5a,#061523 70%);color:#fff;font-family:Inter,Segoe UI,Arial,sans-serif;transition:opacity .6s ease}'
    + '#__card img{width:150px;height:150px}#__card h1{margin:0;font-size:64px;letter-spacing:.02em}#__card p{margin:0;font-size:28px;color:#b8c8d8}#__card small{font-size:20px;color:#ff971c;letter-spacing:.2em}';
  const add = () => {
    if (document.getElementById('__cur')) return;
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    const c = document.createElement('div'); c.id = '__cur';
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M3 2l7 19 2.6-7.4L20 11z" fill="#fff" stroke="#111" stroke-width="1.4"/></svg>';
    document.body.appendChild(c);
    const s = document.createElement('div'); s.id = '__spot'; document.body.appendChild(s);
    window.addEventListener('mousemove', e => { c.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 2) + 'px)'; }, true);
    window.addEventListener('mousedown', e => { const r = document.createElement('div'); r.className = '__ring'; r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; document.body.appendChild(r); setTimeout(() => r.remove(), 700); }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add); else add();
})();`;


const QUESTION = { ru: 'Сколько клиентов и сумма заявок по отделениям?', en: 'How many clients and what amount of applications by branch?',
  az: 'Filiallar üzrə müştərilərin sayı və müraciətlərin məbləği nə qədərdir?' };
const SPOT_OFF = 'document.getElementById("__spot") && document.getElementById("__spot").remove()';
// Records one scene into its own file; `start` is the second where the action begins (page already drawn).
async function scene(browser, name, fn) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: OUT, size: { width: W, height: H } } });
  const t0 = Date.now();
  const page = await ctx.newPage();
  await page.addInitScript(l => { try { localStorage.setItem('dwh.ui.language', l); } catch (e) {} }, LANG);
  await page.addInitScript(OVERLAY);
  await page.route('**/api/**', async r => {
    const u = new URL(r.request().url()); const key = r.request().method() + ' ' + u.pathname;
    let h = routes[key]; if (!h) for (const k of Object.keys(routes).reverse()) if (k.endsWith('*') && key.startsWith(k.slice(0, -1))) { h = routes[k]; break; }
    if (!h) return r.fulfill({ status: 503, json: { error: 'unavailable', message: 'demo' } });
    return r.fulfill({ json: await h(u, r.request()) });
  });
  const wait = ms => page.waitForTimeout(ms);
  const moveTo = async (loc, dx = 0.5, dy = 0.5) => {
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    const b = await loc.boundingBox(); await page.mouse.move(b.x + b.width * dx, b.y + b.height * dy, { steps: 12 }); await wait(120);
  };
  const click = async (loc, dx, dy) => { await moveTo(loc, dx, dy); await page.mouse.down(); await wait(80); await page.mouse.up(); await wait(300); };
  const type = async (text, delay = 25) => { for (const ch of text) { if (ch === '\n') await page.keyboard.press('Enter'); else await page.keyboard.type(ch); await wait(delay); } };
  const navTo = async nm => { await page.locator('.nav-item', { hasText: nm }).first().click(); await wait(700); };
  const tab = async nm => { await page.getByRole('button', { name: nm, exact: true }).first().click(); await wait(700); };
  const marks = {};
  const mark = k => { marks[k] = +((Date.now() - t0) / 1000).toFixed(2); };
  await page.goto('http://127.0.0.1:4311/'); await wait(900); await page.evaluate(SPOT_OFF);
  await fn({ page, wait, moveTo, click, type, navTo, tab, mark });
  mark('end');
  const video = page.video(); await ctx.close();
  fs.renameSync(await video.path(), `${OUT}/${name}.webm`);
  console.log(name, JSON.stringify(marks));
  return marks;
}

(async () => {
  const browser = await chromium.launch();
  const meta = {};
  meta.loads = await scene(browser, 'loads', async ({ page, wait, click, mark }) => {
    runState = { phase: 'IDLE' };
    await wait(300); mark('start');
    const row = page.locator('tr', { hasText: 'applicant' }).first();
    await click(row.getByRole('button', { name: UI('Запустить'), exact: true })); await wait(250);
    await click(page.getByRole('button', { name: UI('Создать заявку'), exact: true })); await wait(700); mark('queued');
    runState = { phase: 'RUNNING' };
    await click(page.locator('button.loads-refresh').first()); await wait(1100); mark('running');
    runState = { phase: 'DONE' };
    await click(page.locator('button.loads-refresh').first()); await wait(300); mark('done');
    await page.mouse.move(1000, 600, { steps: 10 }); await wait(1600);
  });
  meta.sql = await scene(browser, 'sql', async ({ page, wait, click, type, navTo, tab, mark }) => {
    await navTo(UI('Администрирование')); await tab(UI('Витрины DM'));
    await page.getByRole('button', { name: UI('Открыть'), exact: true }).first().click(); await wait(700);
    await page.getByText(UI('Готовый SQL-запрос')).first().click(); await wait(500);
    const confirm = page.getByRole('button', { name: UI('Готовый SQL-запрос') }).last();
    if (await confirm.count()) { await confirm.click(); await wait(500); }
    const editor = page.locator('.dm-sql-editor .cm-content');
    await editor.evaluate(e => e.scrollIntoView({ block: 'center' })); await wait(300);
    mark('start');
    await click(editor);
    await type('SELECT a.client_id, a.full_name,\n  count(p.id) AS applications\nFROM ods.app_retail_applicant a\nLEFT JOIN ods.app_retail_application p\n  ON p.client_id = a.client_id\nGROUP BY 1, 2', 18);
    await page.keyboard.press('Escape'); await wait(300); mark('typed');
    await click(page.getByRole('button', { name: UI('dm.version.sql.check') })); await wait(700); mark('checked');
    const cols = page.getByText(UI('Колонки витрины')).first();
    if (await cols.count()) await cols.evaluate(e => e.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    await wait(2400);
  });
  meta.charts = await scene(browser, 'charts', async ({ page, wait, click, navTo, tab, mark }) => {
    await navTo(UI('Отчёты')); await tab(UI('Витрины'));
    await page.locator('.saved-folder').first().click(); await wait(1200);
    mark('start');
    await click(page.getByRole('button', { name: UI('График'), exact: true })); await wait(1400); mark('dialog');
    const dlg = page.locator('.report-chart-dialog');
    const card1 = dlg.locator('.report-chart-card').nth(0);
    const x = card1.locator('label', { hasText: UI('По оси') }).locator('select').first();
    await click(x); await x.selectOption('last_application'); await wait(400);
    const step = card1.locator('label', { hasText: UI('По оси') }).locator('select').nth(1);
    if (await step.count()) await step.selectOption('MONTH').catch(() => {});
    const ser = card1.locator('label', { hasText: UI('Разбивка') }).locator('select');
    await click(ser); await ser.selectOption('segment'); await wait(1300); mark('panel1');
    await click(dlg.getByRole('button', { name: '+ ' + UI('charts.addPanel') })); await wait(300);
    const card2 = dlg.locator('.report-chart-card').nth(1);
    const x2 = card2.locator('label', { hasText: UI('По оси') }).locator('select').first();
    await x2.selectOption('branch').catch(() => {});
    await click(card2.getByText(UI('Связать с кликом по панели 1')));
    await click(dlg.getByRole('button', { name: UI('Рядом'), exact: true })); await wait(1300); mark('panel2');
    await click(dlg.getByRole('button', { name: UI('charts.save'), exact: true })); await wait(1800); mark('saved');
    const panels = page.locator('.report-chart-panel');
    await panels.first().evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'smooth' })); await wait(700);
    await click(panels.first().getByRole('button', { name: UI('Значения'), exact: true })); await wait(1200); mark('values');
    const b = await panels.first().locator('canvas').boundingBox();
    await page.mouse.move(b.x + b.width * 0.7, b.y + b.height * 0.75, { steps: 16 }); await wait(300);
    await page.mouse.down(); await wait(80); await page.mouse.up(); await wait(300); mark('linked');
    await wait(2200);
  });
  meta.sources = await scene(browser, 'sources', async ({ page, wait, navTo, tab, mark }) => {
    await navTo(UI('Администрирование')); await tab(UI('Интеграции')); await wait(500);
    mark('start');
    await page.mouse.move(300, 330, { steps: 20 }); await wait(900);
    await page.mouse.move(900, 380, { steps: 60 }); await wait(4200);
  });
  meta.audit = await scene(browser, 'audit', async ({ page, wait, navTo, tab, mark }) => {
    await navTo(UI('Администрирование')); await tab(UI('Журналы')); await wait(800);
    mark('start');
    await page.mouse.move(500, 420, { steps: 20 }); await wait(900);
    await page.mouse.move(900, 520, { steps: 60 }); await wait(4200);
  });
  meta.ai = await scene(browser, 'ai', async ({ page, wait, click, type, mark }) => {
    await wait(200); mark('start');
    await click(page.locator('.ai-launcher').first()); await wait(700);
    const modeReport = page.locator('.ai-modes button').nth(1);
    if (await modeReport.count()) { await click(modeReport); await wait(300); }
    await click(page.locator('.ai-panel textarea').first());
    await type(QUESTION[LANG], 30); mark('typed');
    await page.keyboard.press('Enter'); await wait(1200); mark('answer');
    await wait(3000);
  });
  await browser.close(); srv.close();
  fs.writeFileSync(OUT + '/clips.json', JSON.stringify(meta, null, 1));
  console.log('CLIPS_DONE');
})();
