module.exports = async (b, { open, nav, tab, shot }) => {
  const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('STEPFAIL', name, e.message.split('\n')[0]); } };
  const p = await open(b);
  await nav(p, 'Администрирование'); await tab(p, 'Интеграции');
  await step('systems', async () => { await shot(p, 'a08_sources'); });
  await step('source form', async () => { await p.getByRole('button', { name: 'Создать исходную систему' }).click(); await p.waitForTimeout(600); await shot(p, 'a09_source_form', { fullPage: true });
    await p.getByRole('button', { name: 'Отмена' }).first().click().catch(() => {}); await p.waitForTimeout(400); });
  await step('connection', async () => { await p.getByRole('button', { name: 'Подключение' }).first().click(); await p.waitForTimeout(1200); await shot(p, 'a10_connection', { fullPage: true }); });
  await step('objects', async () => { await p.getByRole('button', { name: 'Объекты источника', exact: true }).first().click(); await p.waitForTimeout(900); await shot(p, 'a11_objects', { fullPage: true });
    console.log('BTNS', JSON.stringify((await p.getByRole('button').allInnerTexts()).slice(0, 60))); });
};
