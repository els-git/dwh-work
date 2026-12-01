// Guide 1.5: license screen, charts of a saved report (settings dialog and the opened report).
module.exports = async (b, { open, nav, tab, shot }) => {
  const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('STEPFAIL', name, e.message.split('\n')[0]); } };
  let p = await open(b);
  await nav(p, 'Администрирование');
  await step('license', async () => { await tab(p, 'Лицензия'); await p.waitForTimeout(800); await shot(p, 'a27_license'); });
  p = await open(b, { h: 1000 }); await nav(p, 'Отч');
  await step('charts dialog', async () => {
    await p.locator('.saved-folder', { hasText: 'Ежедневные' }).click(); await p.waitForTimeout(600);
    await p.locator('tr', { hasText: 'Заявки по отделениям' }).getByRole('button', { name: 'График' }).click(); await p.waitForTimeout(2500);
    await p.screenshot({ path: process.argv[3] + '/a28_chart_dialog.png' }); console.log('SHOT a28_chart_dialog');
    await p.getByRole('button', { name: 'Отмена' }).click(); await p.waitForTimeout(400); });
  await step('charts open', async () => {
    await p.locator('tr', { hasText: 'Заявки по отделениям' }).getByRole('button', { name: 'Открыть' }).click(); await p.waitForTimeout(3000);
    const c = p.locator('.report-chart-panel').first().locator('canvas'); const bx = await c.boundingBox();
    await p.mouse.click(bx.x + bx.width * 0.55, bx.y + bx.height * 0.75); await p.waitForTimeout(2000);
    await p.locator('.report-chart-panel').first().scrollIntoViewIfNeeded();
    await shot(p, 'a29_report_charts'); });
};
