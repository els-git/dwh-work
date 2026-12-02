// Screenshots of the release interface on demo data: serves frontend/dist and answers /api/* from fx*.cjs.
// Usage: node shoot.cjs <scenario.cjs> <out dir>
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const F = require('./fx.cjs'); const X = require('./fx3.cjs'); const X4 = require('./fx4.cjs'); const X5 = require('./fx5.cjs');
const dist = path.resolve(__dirname, '../../../../frontend/dist'); const OUT = path.resolve(process.argv[3] || __dirname + '/out'); fs.mkdirSync(OUT, { recursive: true });
const CSP = (fs.readFileSync(path.resolve(__dirname, '../../../../deploy/nginx/dwh.conf'), 'utf8')
  .match(/Content-Security-Policy "([^"]+)"/) || [])[1] || '';
const srv = http.createServer((req, res) => {
  let p = path.join(dist, decodeURIComponent(req.url.split('?')[0]));
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(dist, 'index.html');
  const type = p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : p.endsWith('.svg') ? 'image/svg+xml' : p.endsWith('.png') ? 'image/png' : 'text/html';
  // The same Content-Security-Policy as nginx of the server (deploy/nginx/dwh.conf, I14-07): the screens are checked
  // under the real restrictions (I26: the SQL editor must work without inline styles).
  res.writeHead(200, { 'Content-Type': type, 'Content-Security-Policy': CSP }); res.end(fs.readFileSync(p));
}).listen(4302);
const routes = Object.assign({
  'GET /api/auth/me': () => F.me,
  'GET /api/health': () => ({ status: 'OK', database_user: 'dwh_app', database_name: 'dwh', transaction_read_only: 'on', integration_objects: 9 }),
  'GET /api/integrations/loads/objects': () => F.objects,
  'GET /api/admin/integrations/object-schedules': () => F.schedules,
  'GET /api/integrations/loads/marts': () => F.marts,
  'GET /api/etl/runs': () => F.runs,
  'GET /api/admin/integrations/history/etl-runs': () => F.runs,
  'GET /api/admin/integrations/history/etl-errors': () => F.errors,
}, X5.routes, X.routes, X4.routes);
const unmatched = new Set();
async function open(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: opts.h || 860 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { localStorage.setItem('dwh.ui.language', 'ru'); } catch (e) {} });
  page.on('pageerror', e => console.log('PAGEERROR', e.message));
  await page.route('**/api/**', async r => {
    const u = new URL(r.request().url()); const key = r.request().method() + ' ' + u.pathname;
    let h = routes[key]; if (!h) for (const k of Object.keys(routes)) if (k.endsWith('*') && key.startsWith(k.slice(0, -1))) { h = routes[k]; break; }
    if (!h) { unmatched.add(key); return r.fulfill({ status: 503, json: { error: 'unavailable', message: 'demo' } }); }
    return r.fulfill({ json: await h(u, r.request()) });
  });
  await page.goto('http://127.0.0.1:4302/'); await page.waitForTimeout(1200);
  return page;
}
const nav = async (page, name) => { await page.locator('.nav-item', { hasText: name }).first().click(); await page.waitForTimeout(700); };
const tab = async (page, name) => { await page.getByRole('button', { name, exact: true }).first().click({ timeout: 8000 }); await page.waitForTimeout(800); };
const shot = async (page, name, opts = {}) => {
  if (opts.fullPage) await page.evaluate(() => { for (const el of document.querySelectorAll('body *')) { const st = getComputedStyle(el); if (st.position === 'fixed' && el.getBoundingClientRect().width < 400) el.style.visibility = 'hidden'; } });
  await page.screenshot(Object.assign({ path: `${OUT}/${name}.png` }, opts)); console.log('SHOT', name); };
module.exports = { open, nav, tab, shot, unmatched, srv, F, OUT };
if (require.main === module) (async () => {
  const scen = require(path.resolve(process.argv[2]));
  const browser = await chromium.launch();
  try { await scen(browser, module.exports); } catch (e) { console.log('ERR', e.message.split('\n')[0]); }
  console.log('UNMATCHED', [...unmatched].join(' | '));
  await browser.close(); srv.close(); process.exit(0);
})();
