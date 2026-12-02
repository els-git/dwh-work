// DWH promo v2, part 2: records stage.html (1920x1080) with the clips of part 1 and writes the narration subtitles.
// Usage: node stage.cjs <clips dir> <out dir>   then ./build.sh <out dir>
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../../../..');
const CLIPS = path.resolve(process.argv[2]); const OUT = path.resolve(process.argv[3]); fs.mkdirSync(OUT, { recursive: true });
const files = {
  '/stage.html': path.join(__dirname, 'stage.html'),
  '/img/13_integrations.jpg': path.join(root, 'docs/overview/img/13_integrations.jpg'),
  '/img/16_audit.jpg': path.join(root, 'docs/overview/img/16_audit.jpg'),
  '/img/logo.svg': path.join(root, 'frontend/dist/asgar-systems-mark.svg'),
};
for (const f of fs.readdirSync(CLIPS)) if (f.endsWith('.webm')) files['/clips/' + f] = path.join(CLIPS, f);
const TYPES = { html: 'text/html; charset=utf-8', jpg: 'image/jpeg', svg: 'image/svg+xml', webm: 'video/webm' };
// Range requests: the browser seeks inside the clips.
const srv = http.createServer((req, res) => {
  const p = files[req.url.split('?')[0]]; if (!p) { res.writeHead(404); return res.end(); }
  const size = fs.statSync(p).size; const type = TYPES[p.split('.').pop()];
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  if (m) { const a = +m[1], b = m[2] ? +m[2] : size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${a}-${b}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1 });
    return fs.createReadStream(p, { start: a, end: b }).pipe(res); }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes' }); fs.createReadStream(p).pipe(res);
}).listen(4312);

// Narration (shown as subtitles until the voice is recorded): [second, seconds shown, text].
const NARRATION = [
  [0.3, 4.0, 'Данные компании разбросаны по системам? Соберите их в одном месте.'],
  [4.75, 4.7, 'DWH подключается к базам данных, API и файлам за минуты.'],
  [10.1, 6.5, 'Загрузка — в один клик или по расписанию. Статусы видны сразу.'],
  [17.2, 6.5, 'Витрина из готового SQL: подсказки, проверка, публикация.'],
  [24.3, 11.8, 'Просмотр витрин и графики — быстро и удобно. Настроили, нажали — увидели.'],
  [36.75, 6.5, 'Спросите обычными словами — ИИ-помощник соберёт отчёт. Данные остаются в вашей сети.'],
  [43.85, 4.7, 'Роли, вход через домен, журнал аудита и шифрование — по умолчанию.'],
  [49.2, 5.5, 'DWH от ASGAR Systems. Ваши данные — под вашим контролем.'],
];

(async () => {
  const clips = JSON.parse(fs.readFileSync(path.join(CLIPS, 'clips.json'), 'utf8'));
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: OUT, size: { width: 1920, height: 1080 } } });
  const c0 = Date.now();
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:4312/stage.html');
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(async () => Promise.all([...document.querySelectorAll('video')].map(v => v.readyState >= 3 ? 0
    : new Promise(r => { v.addEventListener('canplaythrough', r, { once: true }); v.load(); }))));
  await page.evaluate(c => window.startStage(c), clips);
  await page.waitForFunction(() => window.STAGE.done, null, { timeout: 120000, polling: 200 });
  await page.waitForTimeout(300);
  const started = await page.evaluate(() => window.STAGE.started);
  const video = page.video(); await ctx.close(); await browser.close(); srv.close();
  fs.renameSync(await video.path(), path.join(OUT, 'stage_raw.webm'));
  const offset = (started - c0) / 1000;
  fs.writeFileSync(path.join(OUT, 'offset.txt'), offset.toFixed(3));
  const fmt = s => { const ms = Math.round(s * 1000); const p = (n, w = 2) => String(n).padStart(w, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
  fs.writeFileSync(path.join(OUT, 'promo.srt'), NARRATION.map(([a, d, t], i) => `${i + 1}\n${fmt(a)} --> ${fmt(a + d)}\n${t}\n`).join('\n'));
  console.log('STAGE_DONE offset', offset.toFixed(2));
})();
