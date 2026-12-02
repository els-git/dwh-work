// DWH promo video (silent, Russian subtitles): the release interface on demo data, recorded by Playwright with a
// visible cursor, click marks and a spotlight; subtitles (promo.srt) are written from the real scene times.
// Usage: node promo.cjs <out dir>   (needs frontend/dist); then ./build.sh <out dir>
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const SCR = path.resolve(__dirname, '../screens');
const F = require(SCR + '/fx.cjs'); const X = require(SCR + '/fx3.cjs'); const X4 = require(SCR + '/fx4.cjs');
const root = path.resolve(__dirname, '../../../..');
const dist = root + '/frontend/dist'; const OUT = path.resolve(process.argv[2] || __dirname + '/out'); fs.mkdirSync(OUT, { recursive: true });
const LOGO = 'data:image/svg+xml;base64,' + fs.readFileSync(dist + '/asgar-systems-mark.svg').toString('base64');
const W = 1280, H = 720;
const srv = http.createServer((req, res) => {
  let p = path.join(dist, decodeURIComponent(req.url.split('?')[0]));
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(dist, 'index.html');
  const type = p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : p.endsWith('.svg') ? 'image/svg+xml' : p.endsWith('.png') ? 'image/png' : 'text/html';
  // No Content-Security-Policy here: the overlay of the video (cursor, spotlight, cards) is injected stylesheet.
  res.writeHead(200, { 'Content-Type': type }); res.end(fs.readFileSync(p));
}).listen(4310);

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
const martCharts = { mart_id: 11, layout: 'ROW', can_edit: true, updated_at: T(30), panels: [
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
  'GET /api/reports/marts/*': (u) => (u.pathname.endsWith('/charts') ? martCharts : { status: 'OK', fields: [] }),
  'POST /api/reports/marts/views/*': (u, r) => {
    if (u.pathname.endsWith('/charts/1/data')) return barData;
    if (u.pathname.endsWith('/charts/2/data')) { const b = JSON.parse(r.postData() || '{}'); return b.filter ? pie(160000, 1) : pie(2660000, 0); }
    return X.routes['POST /api/reports/marts/*'](u, r);
  },
  'POST /api/admin/integrations/dm/sql/check': (u, r) => sqlCheck(u, r),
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

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: OUT, size: { width: W, height: H } } });
  const t0 = Date.now();
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { localStorage.setItem('dwh.ui.language', 'ru'); } catch (e) {} });
  await page.addInitScript(OVERLAY);
  await page.route('**/api/**', async r => {
    const u = new URL(r.request().url()); const key = r.request().method() + ' ' + u.pathname;
    let h = routes[key]; if (!h) for (const k of Object.keys(routes).reverse()) if (k.endsWith('*') && key.startsWith(k.slice(0, -1))) { h = routes[k]; break; }
    if (!h) return r.fulfill({ status: 503, json: { error: 'unavailable', message: 'demo' } });
    return r.fulfill({ json: await h(u, r.request()) });
  });
  const subs = [];
  const now = () => (Date.now() - t0) / 1000;
  const say = (text, sec) => { subs.push({ from: now(), to: now() + sec, text }); };
  const wait = ms => page.waitForTimeout(ms);
  let mx = W / 2, my = H / 2;
  const moveTo = async (loc, dx = 0.5, dy = 0.5) => {
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    const b = await loc.boundingBox(); const x = b.x + b.width * dx, y = b.y + b.height * dy;
    await page.mouse.move(x, y, { steps: 14 }); mx = x; my = y; await wait(150);
  };
  const click = async (loc, dx, dy) => { await moveTo(loc, dx, dy); await page.mouse.down(); await wait(90); await page.mouse.up(); await wait(350); };
  const spot = async (loc, pad = 8) => {
    const b = loc ? await loc.boundingBox() : null;
    await page.evaluate(([b, pad]) => { const s = document.getElementById('__spot'); if (!s) return;
      if (!b) { s.style.opacity = '0'; return; }
      Object.assign(s.style, { left: (b.x - pad) + 'px', top: (b.y - pad) + 'px', width: (b.width + 2 * pad) + 'px', height: (b.height + 2 * pad) + 'px', opacity: '1' }); }, [b, pad]);
  };
  const card = async (html, visible) => page.evaluate(([html, visible]) => {
    let c = document.getElementById('__card');
    if (!c) { c = document.createElement('div'); c.id = '__card'; document.body.appendChild(c); }
    if (html) c.innerHTML = html;
    c.style.opacity = visible ? '1' : '0'; c.style.pointerEvents = visible ? 'auto' : 'none';
  }, [html, visible]);
  const type = async (text, delay = 28) => { for (const ch of text) { await page.keyboard.type(ch === '\n' ? '' : ch); if (ch === '\n') await page.keyboard.press('Enter'); await wait(delay); } };
  const navTo = async name => { await click(page.locator('.nav-item', { hasText: name }).first()); await wait(700); };
  const tab = async name => { await click(page.getByRole('button', { name, exact: true }).first()); await wait(700); };

  await page.goto('http://127.0.0.1:4310/'); await wait(1200);
  // ---- 0. intro
  await card(`<img src="${LOGO}"><h1>Хранилище данных DWH</h1><p>Все данные компании — в одном окне</p><small>ASGAR SYSTEMS</small>`, true);
  say('Хранилище данных DWH — все данные компании в одном окне.', 3.0);
  await wait(3000);
  await card(null, false); await wait(500);

  // ---- 1. loads: run an object, statuses change
  say('Подключайте базы данных, API и файлы. Загрузка — в один клик или по расписанию.', 5.5);
  const row = page.locator('tr', { hasText: 'applicant' }).first();
  await spot(row, 4); await wait(600);
  await click(row.getByRole('button', { name: 'Запустить' }));
  await wait(400);
  await click(page.getByRole('button', { name: 'Создать заявку' }));
  await wait(900);
  say('Заявка в очереди, затем выполняется — статусы видны сразу.', 4.5);
  runState = { phase: 'RUNNING' };
  await click(page.locator('button.loads-refresh').first()); await wait(1200);
  runState = { phase: 'DONE' };
  await click(page.locator('button.loads-refresh').first()); await wait(400);
  await spot(page.locator('tr', { hasText: 'applicant' }).first(), 4);
  say('Готово: строки прочитаны, новые и изменённые записи — в STG и ODS.', 3.8);
  await wait(2200); await spot(null);

  // ---- 2. mart by SQL
  await navTo('Администрирование');
  await tab('Витрины DM');
  await click(page.getByRole('button', { name: 'Открыть' }).first()); await wait(900);
  say('Витрины — в конструкторе или готовым SQL-запросом.', 3.5);
  await click(page.getByText('Готовый SQL-запрос').first()); await wait(700);
  const confirm = page.getByRole('button', { name: 'Готовый SQL-запрос' }).last();
  if (await confirm.count()) { await click(confirm); await wait(700); }
  const editor = page.locator('.dm-sql-editor .cm-content');
  await editor.scrollIntoViewIfNeeded(); await spot(page.locator('.dm-sql-editor'), 6);
  await click(editor);
  say('Редактор подсказывает таблицы и колонки и проверяет запрос на лету.', 5);
  await type('SELECT a.client_id,\n  a.full_name,\n  count(p.id) AS applications\nFROM ods.app_retail_applicant a\nLEFT JOIN ods.app_retail_application p ON p.client_id = a.client_id\nGROUP BY 1, 2', 7);
  await page.keyboard.press('Escape'); await wait(500); await spot(null);
  await click(page.getByRole('button', { name: 'Проверить запрос' }));
  await wait(800);
  const cols = page.getByText('Колонки витрины').first();
  if (await cols.count()) { await cols.evaluate(e => e.scrollIntoView({ block: 'start', behavior: 'smooth' })); await wait(700);
    await spot(page.locator('table').filter({ hasText: 'client_id' }).first(), 6).catch(() => {}); }
  say('Проверка показывает колонки, типы и первые строки; затем — «Опубликовать».', 4.2);
  await wait(2700); await spot(null);

  // ---- 3. marts with charts
  await navTo('Отч');
  await tab('Витрины');
  await click(page.locator('.saved-folder').first()); await wait(1800);
  say('Отчёты по витринам: фильтры, выгрузка в Excel и PDF, графики.', 4.2);
  const panels = page.locator('.report-chart-panel');
  await panels.first().scrollIntoViewIfNeeded(); await spot(page.locator('.report-chart-panels'), 6); await wait(1500);
  const cv = panels.first().locator('canvas'); const b = await cv.boundingBox();
  if (b) { await page.mouse.move(b.x + b.width * 0.62, b.y + b.height * 0.8, { steps: 28 }); await wait(500);
    say('Нажмите на столбец — вторая панель покажет данные именно за него.', 4.5);
    await page.mouse.down(); await wait(90); await page.mouse.up(); }
  await wait(2800); await spot(null);

  // ---- 4. assistant
  say('Встроенный ИИ-помощник работает внутри вашей сети и учитывает права пользователя.', 5);
  await click(page.locator('.ai-launcher').first()); await wait(900);
  const modeReport = page.locator('.ai-modes button').nth(1);
  if (await modeReport.count()) { await click(modeReport); await wait(400); }
  const input = page.locator('.ai-panel textarea').first();
  await click(input);
  await type('Сколько клиентов и сумма заявок по отделениям?', 18);
  await page.keyboard.press('Enter'); await wait(1600);
  say('Отчёт по описанию: помощник строит запрос, данные остаются у вас.', 4.5);
  await spot(page.locator('.ai-panel').first(), 2); await wait(2800); await spot(null);
  await click(page.locator('.ai-close').first()).catch(() => {}); await wait(500);

  // ---- 5. admin and security
  await navTo('Администрирование');
  say('Роли и права, вход через домен, журнал аудита, лицензия — под контролем администратора.', 4.2);
  await tab('Лицензия'); await wait(2400);

  // ---- 6. outro
  await card(`<img src="${LOGO}"><h1>DWH</h1><p>Источники · STG · ODS · витрины · отчёты · ИИ-помощник</p><small>ASGAR SYSTEMS</small>`, true);
  say('DWH от ASGAR Systems. Ваши данные — под вашим контролем.', 3.6);
  await wait(3800);

  const video = page.video();
  await ctx.close(); await browser.close(); srv.close();
  const fmt = s => { const ms = Math.max(0, Math.round(s * 1000)); const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
    const m = String(Math.floor(ms / 60000) % 60).padStart(2, '0'); const sec = String(Math.floor(ms / 1000) % 60).padStart(2, '0');
    return `${h}:${m}:${sec},${String(ms % 1000).padStart(3, '0')}`; };
  // A caption ends when the next one starts (no overlaps).
  subs.forEach((s, i) => { if (i + 1 < subs.length && subs[i + 1].from < s.to) s.to = subs[i + 1].from - 0.05; });
  fs.writeFileSync(OUT + '/promo.srt', subs.map((s, i) => `${i + 1}\n${fmt(s.from)} --> ${fmt(s.to)}\n${s.text}\n`).join('\n'));
  fs.renameSync(await video.path(), OUT + '/promo_raw.webm');
  console.log('DONE', now().toFixed(1), 's');
})();
