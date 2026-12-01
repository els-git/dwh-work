const { sqlText } = require('./fx3.cjs');
module.exports = async (b, { open, nav, tab, shot }) => {
  const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('STEPFAIL', name, e.message.split('\n')[0]); } };
  let p = await open(b);
  await nav(p, 'Администрирование');
  await step('dm sql', async () => { await tab(p, 'Витрины DM'); await p.getByRole('button', { name: 'Открыть' }).first().click(); await p.waitForTimeout(1500);
    await p.getByText('Готовый SQL-запрос').first().click(); await p.waitForTimeout(600);
    await p.getByRole('button', { name: 'Готовый SQL-запрос' }).last().click(); await p.waitForTimeout(800);
    await p.locator('.dm-sql-editor .cm-content').click(); await p.keyboard.insertText(sqlText); await p.keyboard.press('Escape');
    await p.getByRole('button', { name: 'Проверить запрос' }).click(); await p.waitForTimeout(1200);
    await shot(p, 'a18_dm_sql', { fullPage: true }); });
  p = await open(b); await nav(p, 'Администрирование');
  await step('secret ops', async () => { await tab(p, 'Журналы'); console.log(JSON.stringify((await p.getByRole('button').allInnerTexts()).slice(12, 20)));
    await p.getByText('Операции с паролями', { exact: false }).first().click(); await p.waitForTimeout(1000); await shot(p, 'a20_secret_ops'); });
};
