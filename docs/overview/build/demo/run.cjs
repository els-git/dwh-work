// DWH demo video (English): records the scenes of scenes.cjs on the release interface (frontend/dist) with the demo
// data of data.cjs (Demo Bank, fictional). Each narration line of a scene has a start second (timings.json, from the
// recorded voice; estimated from the text until then); the actions of the line start at that second.
// Usage: node run.cjs <out dir> [scene ids...]      node run.cjs <out dir> --probe S02   (screenshots after each line)
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../../../..');
const dist = root + '/frontend/dist';
const OUT = path.resolve(process.argv[2] || __dirname + '/out'); fs.mkdirSync(OUT, { recursive: true });
const args = process.argv.slice(3); const PROBE = args[0] === '--probe'; const ONLY = args.filter(a => a !== '--probe');
const W = 1600, H = 900;
const D = require('./data.cjs');
const SC = require('./scenes.cjs');
const srv = http.createServer((req, res) => {
  let p = path.join(dist, decodeURIComponent(req.url.split('?')[0]));
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(dist, 'index.html');
  const type = p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : p.endsWith('.svg') ? 'image/svg+xml' : p.endsWith('.png') ? 'image/png' : 'text/html';
  res.writeHead(200, { 'Content-Type': type }); res.end(fs.readFileSync(p));
}).listen(0, '127.0.0.1');
const unmatched = new Set();

// visible cursor, click marks and a soft highlight of the element being described
const OVERLAY = `(() => {
  const css = '#__cur{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none}'
    + '#__cur svg{filter:drop-shadow(0 2px 3px rgba(0,0,0,.6))}'
    + '.__ring{position:fixed;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid #ff971c;z-index:2147483646;pointer-events:none;animation:__r .55s ease-out forwards}'
    + '@keyframes __r{from{transform:scale(.2);opacity:1}to{transform:scale(1.4);opacity:0}}'
    + '#__hl{position:fixed;z-index:2147483640;pointer-events:none;border-radius:10px;border:3px solid #ff971c;box-shadow:0 0 0 4px rgba(255,151,28,.18);transition:all .35s ease;opacity:0}';
  const add = () => {
    if (document.getElementById('__cur')) return;
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    const c = document.createElement('div'); c.id = '__cur';
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M3 2l7 19 2.6-7.4L20 11z" fill="#fff" stroke="#111" stroke-width="1.4"/></svg>';
    document.body.appendChild(c);
    const h = document.createElement('div'); h.id = '__hl'; document.body.appendChild(h);
    const x = Number(sessionStorage.getItem('__cx') || ${W / 2}), y = Number(sessionStorage.getItem('__cy') || ${H / 2});
    c.style.transform = 'translate(' + (x - 3) + 'px,' + (y - 2) + 'px)';
    window.addEventListener('mousemove', e => { c.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 2) + 'px)';
      try { sessionStorage.setItem('__cx', e.clientX); sessionStorage.setItem('__cy', e.clientY); } catch (er) {} }, true);
    window.addEventListener('mousedown', e => { const r = document.createElement('div'); r.className = '__ring'; r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; document.body.appendChild(r); setTimeout(() => r.remove(), 700); }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add); else add();
})();`;

function estimate(lines) {  // seconds per line until the voice is recorded: ~2.6 words/s + a pause
  let t = 0.6; return lines.map(l => { const s = t; t += l.split(/\s+/).length / 2.6 + 0.5; return s; }).concat([t]);
}
const TIMINGS = fs.existsSync(__dirname + '/timings.json') ? JSON.parse(fs.readFileSync(__dirname + '/timings.json', 'utf8')) : {};

async function record(browser, scene) {
  const port = srv.address().port;
  D.reset(scene.state || {});
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, ...(PROBE ? {} : { recordVideo: { dir: OUT, size: { width: W, height: H } } }) });
  const t0 = Date.now();
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { localStorage.setItem('dwh.ui.language', 'en'); } catch (e) {} });
  await page.addInitScript(OVERLAY);
  await page.route('**/api/**', async r => {
    const u = new URL(r.request().url()); const key = r.request().method() + ' ' + u.pathname;
    const res = await D.handle(key, u, r.request());
    if (res === undefined) { unmatched.add(key); return r.fulfill({ status: 503, json: { error: 'unavailable', message: 'demo' } }); }
    if (res && res.__status) return r.fulfill({ status: res.__status, json: res.body });
    return r.fulfill({ json: res });
  });
  const wait = ms => page.waitForTimeout(ms);
  const moveTo = async (loc, dx = 0.5, dy = 0.5, steps = 12) => {
    // keep the target well inside the screen: not under the floating Assistant button, not at an edge
    await loc.evaluate(e => { const r = e.getBoundingClientRect(); let p = e.parentElement;   // inside scrolled panels (chat, dialogs)
      while (p && p !== document.body) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowY) && p.scrollHeight > p.clientHeight) {
        const pr = p.getBoundingClientRect(); if (r.bottom > pr.bottom - 8 || r.top < pr.top + 8) e.scrollIntoView({ block: 'nearest' }); break; } p = p.parentElement; } }).catch(() => {});
    let b = await loc.boundingBox().catch(() => null);
    if (!b || b.y < 70 || b.y + b.height > H - 120) { await loc.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'smooth' })).catch(() => {}); await wait(450); b = await loc.boundingBox(); } await page.mouse.move(b.x + b.width * dx, b.y + b.height * dy, { steps }); await wait(80);
  };
  const click = async (loc, dx, dy) => { await moveTo(loc, dx, dy); await page.mouse.down(); await wait(80); await page.mouse.up(); await wait(250); };
  // choose in a <select> without opening the native list (it would stay drawn in the video): move, click mark, set
  const pick = async (loc, option) => { await moveTo(loc); const b = await loc.boundingBox();
    await page.evaluate(([x, y]) => { const r = document.createElement('div'); r.className = '__ring'; r.style.left = x + 'px'; r.style.top = y + 'px'; document.body.appendChild(r); setTimeout(() => r.remove(), 700); }, [b.x + b.width / 2, b.y + b.height / 2]);
    await wait(150); await loc.selectOption(option); await wait(250); };
  const type = async (loc, text, delay = 24) => { await click(loc); for (const ch of text) { if (ch === '\n') await page.keyboard.press('Enter'); else await page.keyboard.type(ch); await wait(delay); } };
  const hl = async (loc, pad = 6) => { const b = loc ? await loc.boundingBox().catch(() => null) : null;
    await page.evaluate(([b, pad]) => { const s = document.getElementById('__hl'); if (!s) return; if (!b) { s.style.opacity = '0'; return; }
      Object.assign(s.style, { left: (b.x - pad) + 'px', top: (b.y - pad) + 'px', width: (b.width + 2 * pad) + 'px', height: (b.height + 2 * pad) + 'px', opacity: '1' }); }, [b, pad]); };
  const nav = async name => { await click(page.locator('.nav-item', { hasText: name }).first()); await wait(600); };
  const tab = async name => { await click(page.getByRole('button', { name, exact: true }).first()); await wait(600); };
  const btn = (name, exact = true) => page.getByRole('button', { name, exact });
  // the input of a <label> whose text starts with the given caption (labels also contain the option texts of a select)
  const field = (label) => page.locator('label').filter({ hasText: new RegExp('^\\s*' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
    .locator('input, select, textarea').first();
  await page.goto(`http://127.0.0.1:${port}/${scene.path || ''}`); await wait(1000);
  if (scene.setup) await scene.setup({ page, wait, click, pick, type, hl, nav, tab, btn, field, moveTo, D });
  const lines = SC.TEXT[scene.id]; const times = TIMINGS[scene.id] || estimate(lines);
  const begin = (Date.now() - t0) / 1000; const marks = [];
  for (let i = 0; i < lines.length; i++) {
    // a line starts at its time in the voice, but never before the previous line has been heard to the end
    const due = Math.max(begin + times[i], i ? marks[i - 1] + (times[i] - times[i - 1]) : 0); const now = (Date.now() - t0) / 1000;
    if (now < due) await wait((due - now) * 1000); else if (now - due > 0.3) console.log(`  ${scene.id} line ${i + 1}: late by ${(now - due).toFixed(1)} s`);
    marks.push(+((Date.now() - t0) / 1000).toFixed(2));
    const fn = scene.lines[i]; if (fn) await fn({ page, wait, click, pick, type, hl, nav, tab, btn, field, moveTo, D });
    if (PROBE) { await page.screenshot({ path: `${OUT}/${scene.id}_${i + 1}.png` }); }
  }
  // the last line is heard from its real start: keep recording for its whole length
  const lastLen = times[lines.length] - times[lines.length - 1];
  const end = Math.max(begin + times[lines.length], marks[marks.length - 1] + lastLen + 0.3); const now = (Date.now() - t0) / 1000;
  if (now < end) await wait((end - now) * 1000); else if (now - end > 0.3) console.log(`  ${scene.id} end: late by ${(now - end).toFixed(1)} s`);
  const video = page.video(); await ctx.close();
  if (video) fs.renameSync(await video.path(), `${OUT}/${scene.id}.webm`);
  return { begin: +begin.toFixed(2), end: +end.toFixed(2), marks };
}

(async () => {
  const browser = await chromium.launch();
  const meta = fs.existsSync(OUT + '/scenes.json') ? JSON.parse(fs.readFileSync(OUT + '/scenes.json', 'utf8')) : {};
  for (const scene of SC.SCENES) {
    if (ONLY.length && !ONLY.includes(scene.id)) continue;
    if (scene.card) continue;
    try { meta[scene.id] = await record(browser, scene); console.log(scene.id, JSON.stringify(meta[scene.id])); }
    catch (e) { console.log('ERR', scene.id, e.message.split('\n')[0]); }
  }
  await browser.close(); srv.close();
  fs.writeFileSync(OUT + '/scenes.json', JSON.stringify(meta, null, 1));
  console.log('UNMATCHED', [...unmatched].join(' | '));
})();
