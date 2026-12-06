// Renders the opening and closing cards of the DWH demo video (1920x1080 PNG). Usage: node cards.cjs <out dir>
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
const OUT = path.resolve(process.argv[2]); fs.mkdirSync(OUT, { recursive: true });
const files = { '/cards.html': path.join(__dirname, 'cards.html'), '/logo.svg': path.resolve(__dirname, '../../../../frontend/dist/asgar-systems-mark.svg') };
const srv = http.createServer((q, r) => { const p = files[q.url.split('?')[0]]; if (!p) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': p.endsWith('.svg') ? 'image/svg+xml' : 'text/html; charset=utf-8' }); r.end(fs.readFileSync(p)); }).listen(0, '127.0.0.1');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  for (const [card, scene] of [['intro', 'S01'], ['outro', 'S12']]) {
    await p.goto(`http://127.0.0.1:${srv.address().port}/cards.html?card=${card}`); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(300);
    await p.screenshot({ path: `${OUT}/${scene}.png` }); console.log('CARD', scene);
  }
  await b.close(); srv.close();
})();
