module.exports = async (b, { open, nav, tab, shot }) => {
  const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('STEPFAIL', name, e.message.split('\n')[0]); } };
  let p = await open(b);
  await nav(p, 'Администрирование');
  await step('ai admin', async () => { await tab(p, 'ИИ-помощник'); await p.waitForTimeout(800); await shot(p, 'a16_ai_admin', { fullPage: true }); });
  await step('dm', async () => { await tab(p, 'Витрины DM'); await p.getByRole('button', { name: 'Открыть' }).first().click(); await p.waitForTimeout(1500); await shot(p, 'a17_dm', { fullPage: true }); });
  await step('dm sql', async () => { await p.getByText('Готовый SQL-запрос').first().click(); await p.waitForTimeout(900); await shot(p, 'a18_dm_sql', { fullPage: true }); });
  p = await open(b); await nav(p, 'Администрирование');
  await step('audit', async () => { await tab(p, 'Журналы'); await shot(p, 'a19_audit'); });
  p = await open(b);
  await step('loads', async () => { await shot(p, 'a21_loads_objects'); });
  await step('schedules', async () => { await tab(p, 'Расписания'); await shot(p, 'a22_schedules'); });
  await step('schedule form', async () => { await p.getByRole('button', { name: 'Изменить' }).first().click(); await p.waitForTimeout(800); await shot(p, 'a23_schedule_form', { fullPage: true }); });
  await step('marts', async () => { await tab(p, 'Витрины'); await shot(p, 'a24_loads_marts'); });
  await step('errors', async () => { await tab(p, 'Ошибки и история'); await p.getByRole('button', { name: /Ошибки ETL/ }).click(); await p.waitForTimeout(800); await shot(p, 'a25_errors'); });
  await step('server load', async () => { await p.getByText('НАГРУЗКА СЕРВЕРА').first().click(); await p.waitForTimeout(2500); await shot(p, 'a26_server_load'); });
};
