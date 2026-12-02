// Guide 1.6: charts of a mart (settings dialog of the administrator and the opened mart with values on the chart).
module.exports = async (b, { open, nav, tab, shot }) => {
  const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('STEPFAIL', name, e.message.split('\n')[0]); } };
  const p = await open(b, { h: 880 });
  try { await p.evaluate(() => localStorage.removeItem('dwh.charts.values')); } catch (e) { /* no storage */ }
  await nav(p, 'Отч'); await tab(p, 'Витрины');
  await step('mart', async () => { await p.locator('.saved-folder').first().click(); await p.waitForTimeout(3000); });
  await step('dialog', async () => {
    await p.getByRole('button', { name: 'Настроить графики' }).click(); await p.waitForTimeout(2500);
    await p.screenshot({ path: process.argv[3] + '/a30_mart_chart_dialog.png' }); console.log('SHOT a30_mart_chart_dialog');
    await p.getByRole('button', { name: 'Отмена' }).click(); await p.waitForTimeout(500); });
  await step('values', async () => {
    const first = p.locator('.report-chart-panel').first();
    await first.getByRole('button', { name: 'Значения' }).click(); await p.waitForTimeout(1500);
    await first.scrollIntoViewIfNeeded();
    await p.evaluate(() => window.scrollTo(0, 0));
    await shot(p, 'a31_mart_charts'); });
};
