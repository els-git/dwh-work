// I27 browser check: real API of saved reports and charts (sandbox DB e0043) behind the CSP of the server.
const proxy = async (u, req) => {
  const r = await fetch('http://127.0.0.1:8780' + u.pathname + u.search, {
    method: req.method(), headers: { 'Content-Type': 'application/json', Cookie: 'dwh_session=sandbox-token-043' },
    body: req.method() === 'POST' ? (req.postData() || '{}') : undefined });
  return r.json();
};
module.exports = async (browser, S) => {
  const OUT = process.argv[3];
  const page = await S.open(browser, { h: 1000 });
  await page.route('**/api/reports/saved/**', async r => r.fulfill({ json: await proxy(new URL(r.request().url()), r.request()) }));
  const csp = [];
  page.on('console', m => { if (/Content Security Policy|Refused/.test(m.text())) csp.push(m.text()); });
  let ok = 0, fail = 0;
  const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); cond ? ok++ : fail++; };
  await S.nav(page, 'Отчёты');
  await page.locator('.saved-folder', { hasText: 'Кредиты' }).click(); await page.waitForTimeout(600);
  const btn = page.locator('tr', { hasText: 'Сумма выданных кредитов' }).getByRole('button', { name: 'График' });
  check('U01 «График» button in the row', await btn.count() === 1);
  await btn.click(); await page.waitForTimeout(1500);
  const dlg = page.locator('.report-chart-dialog');
  check('U02 dialog styled (panel background from CSS)', await dlg.evaluate(e => getComputedStyle(e).backgroundColor) === 'rgb(13, 38, 61)');
  check('U03 fields of the report listed', (await dlg.textContent()).includes('credit_amount'));
  // panel 1: bars by month (step month), breakdown channel, stacked, sum of credit_amount
  const card1 = dlg.locator('.report-chart-card').nth(0);
  await card1.locator('label', { hasText: 'Заголовок' }).locator('input').fill('Выдача по месяцам и каналам');
  await card1.locator('label', { hasText: 'По оси' }).locator('select').first().selectOption('month');
  await card1.locator('label', { hasText: 'По оси' }).locator('select').nth(1).selectOption('MONTH');
  await card1.locator('label', { hasText: 'Разбивка' }).locator('select').selectOption('channel');
  await card1.getByText('с накоплением').click();
  await page.waitForTimeout(2500);
  check('U04 preview of panel 1 drawn (canvas)', await card1.locator('.report-chart-canvas canvas').count() === 1);
  await dlg.getByRole('button', { name: '+ Вторая панель' }).click(); await page.waitForTimeout(300);
  const card2 = dlg.locator('.report-chart-card').nth(1);
  await card2.locator('label', { hasText: 'Заголовок' }).locator('input').fill('Доли филиалов');
  await card2.locator('label', { hasText: 'По оси' }).locator('select').first().selectOption('branch');
  await card2.getByText('Связать с кликом по панели 1').click();
  await page.waitForTimeout(2500);
  check('U05 preview of panel 2 drawn', await card2.locator('.report-chart-canvas canvas').count() === 1);
  await page.screenshot({ path: OUT + '/i27_dialog.png' });
  await dlg.getByRole('button', { name: 'Сохранить', exact: true }).click(); await page.waitForTimeout(1200);
  check('U06 saved, dialog closed', await page.locator('.report-chart-dialog').count() === 0 && (await page.textContent('body')).includes('Графики сохранены'));
  await page.locator('tr', { hasText: 'Сумма выданных кредитов' }).getByRole('button', { name: 'Открыть' }).click();
  await page.waitForTimeout(4000);
  const panels = page.locator('.report-chart-panel');
  check('U07 two panels over the table', await panels.count() === 2 && await panels.locator('canvas').count() === 2);
  // click a bar of panel 1 (middle of the chart, lower part = first series)
  const box = await panels.nth(0).locator('canvas').boundingBox();
  await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.85); await page.waitForTimeout(2500);
  const chip = panels.nth(1).locator('.report-chart-chip');
  check('U08 click on a bar: panel 2 shows the chosen bar (chip)', await chip.count() === 1);
  await page.screenshot({ path: OUT + '/i27_open_stack.png', fullPage: true });
  if (await chip.count()) { await chip.click(); await page.waitForTimeout(2000); }
  check('U09 chip removed: all data again', await panels.nth(1).locator('.report-chart-chip').count() === 0);
  check('U10 PNG enabled', await panels.nth(0).getByRole('button', { name: 'PNG' }).isEnabled());
  const dl = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await panels.nth(0).getByRole('button', { name: 'PNG' }).click();
  const file = await dl; console.log('DL', file ? await file.suggestedFilename() : null); check('U11 PNG downloaded', !!file && (await file.suggestedFilename()).endsWith('_chart_1.png'));
  // side by side
  await page.getByRole('button', { name: 'Настроить графики' }).click(); await page.waitForTimeout(1500);
  await page.locator('.report-chart-seg').getByRole('button', { name: 'Рядом' }).click();
  const c1 = page.locator('.report-chart-card').nth(0);
  await c1.getByRole('button', { name: 'Кольцо' }).click();
  await c1.locator('label', { hasText: 'По оси' }).locator('select').first().selectOption('channel');
  await c1.locator('label', { hasText: 'Заголовок' }).locator('input').fill('Доли каналов за год');
  const c2 = page.locator('.report-chart-card').nth(1);
  await c2.locator('label', { hasText: 'Заголовок' }).locator('input').fill('Доли филиалов за год');
  await page.waitForTimeout(500);
  await page.locator('.report-chart-dialog').getByRole('button', { name: 'Сохранить', exact: true }).click(); await page.waitForTimeout(4000);
  const row = page.locator('.report-chart-panels.row');
  check('U12 side by side after save', await row.count() === 1 && await row.locator('canvas').count() === 2);
  await page.screenshot({ path: OUT + '/i27_open_row.png' });
  check('U13 no Content-Security-Policy violations', csp.length === 0);
  if (csp.length) console.log(csp.slice(0, 3).join('\n'));
  console.log(`RESULT ${ok}/${ok + fail}`);
};
