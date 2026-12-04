// DWH promo v2, part 2: renders stage.html (1920x1080) frame by frame with the clips of part 1 into stage_raw.mp4
// (30 fps, every transition complete — a live screen recording drops frames without a GPU) and writes the subtitles.
// Usage: [PROMO_LANG=ru|en|az] node stage.cjs <clips dir> <out dir>   then ./build.sh <out dir>
// The clips must be recorded in the same language (PROMO_LANG=… node clips.cjs).
const { chromium } = require('playwright');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../../../..');
const CLIPS = path.resolve(process.argv[2]); const OUT = path.resolve(process.argv[3]); fs.mkdirSync(OUT, { recursive: true });
const files = {
  '/stage.html': path.join(__dirname, 'stage.html'),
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
}).listen(0, '127.0.0.1');  // a free port: several languages can be rendered at the same time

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
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(`http://127.0.0.1:${srv.address().port}/stage.html?lang=` + (process.env.PROMO_LANG || 'ru'));
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(async () => Promise.all([...document.querySelectorAll('video')].map(v => v.readyState >= 2 ? 0
    : new Promise(r => { v.addEventListener('loadeddata', r, { once: true }); v.load(); }))));
  await page.evaluate(c => window.stageInit(c), clips);
  // Frame by frame at FPS: every frame is drawn completely, then captured (CDP screenshot) and piped to ffmpeg.
  const FPS = 30; const len = await page.evaluate(() => window.STAGE.LEN);
  const enc = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-pix_fmt', 'yuv420p', path.join(OUT, 'stage_raw.mp4')], { stdio: ['pipe', 'inherit', 'inherit'] });
  const cdp = await page.context().newCDPSession(page);
  const frames = Math.round(len * FPS);
  for (let i = 0; i < frames; i++) {
    await page.evaluate(t => window.stageFrame(t), i / FPS);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 95 });
    if (!enc.stdin.write(Buffer.from(data, 'base64'))) await new Promise(r => enc.stdin.once('drain', r));
    if (i % 300 === 0) console.log('frame', i, '/', frames);
  }
  enc.stdin.end(); await new Promise(r => enc.on('close', r));
  await browser.close(); srv.close();
  fs.rmSync(path.join(OUT, 'stage_raw.webm'), { force: true });
  fs.writeFileSync(path.join(OUT, 'offset.txt'), '0');
  const fmt = s => { const ms = Math.round(s * 1000); const p = (n, w = 2) => String(n).padStart(w, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
  fs.writeFileSync(path.join(OUT, 'promo.srt'), NARRATION.map(([a, d, t], i) => `${i + 1}\n${fmt(a)} --> ${fmt(a + d)}\n${t}\n`).join('\n'));
  console.log('STAGE_DONE frames', frames);
})();
