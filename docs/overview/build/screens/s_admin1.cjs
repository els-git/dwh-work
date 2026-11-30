module.exports = async (b, { open, nav, tab, shot }) => {
  const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('STEPFAIL', name, e.message.split('\n')[0]); } };
  const p = await open(b);
  await nav(p, 'Администрирование');
  await step('users', async () => { await tab(p, 'Пользователи'); await shot(p, 'a01_users'); });
  await step('user form', async () => { await p.getByRole('button', { name: 'Создать пользователя' }).click(); await p.waitForTimeout(600); await shot(p, 'a02_user_form', { fullPage: true }); });
  await step('roles', async () => { await tab(p, 'Роли'); await shot(p, 'a03_roles'); });
  await step('role form', async () => { await p.getByRole('button', { name: 'Создать роль' }).click(); await p.waitForTimeout(600); await shot(p, 'a04_role_form', { fullPage: true }); });
  await step('access', async () => { await tab(p, 'Доступ'); await shot(p, 'a05_access_roles', { fullPage: true }); });
  await step('access users', async () => { await p.getByRole('button', { name: 'Назначения пользователей' }).click(); await p.waitForTimeout(800);
    await p.getByText('r.aliyev').first().click().catch(() => {}); await p.waitForTimeout(800); await shot(p, 'a06_access_users', { fullPage: true }); });
  await step('modules', async () => { await tab(p, 'Модули'); await shot(p, 'a07_modules'); });
};
