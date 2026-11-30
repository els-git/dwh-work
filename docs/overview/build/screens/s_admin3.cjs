module.exports = async (b, { open, nav, tab, shot }) => {
  const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('STEPFAIL', name, e.message.split('\n')[0]); } };
  const objects = async (p, srcLabel) => {
    await nav(p, 'Администрирование'); await tab(p, 'Интеграции');
    await p.getByRole('button', { name: 'Объекты источника', exact: true }).first().click(); await p.waitForTimeout(800);
    if (srcLabel) { const sel = p.locator('select').filter({ hasText: 'CRM_RETAIL' }).first(); const opts = await sel.locator('option').allInnerTexts();
      const o = opts.find(t => t.includes(srcLabel)); await sel.selectOption({ label: o }); await p.waitForTimeout(800); }
  };
  let p = await open(b);
  await step('mapping stg', async () => { await objects(p); await p.getByRole('button', { name: 'Маппинг' }).first().click(); await p.waitForTimeout(1500);
    console.log('TABS', JSON.stringify((await p.getByRole('button').allInnerTexts()).slice(12, 40))); await shot(p, 'a12_mapping_stg', { fullPage: true }); });
  await step('mapping ods', async () => { await p.getByRole('button', { name: 'STG → ODS' }).first().click(); await p.waitForTimeout(1200); await shot(p, 'a13_mapping_ods', { fullPage: true }); });
  p = await open(b);
  await step('api', async () => { await objects(p, 'PV_API'); await p.getByRole('button', { name: 'Маппинг' }).first().click(); await p.waitForTimeout(1500); await shot(p, 'a14_api_request', { fullPage: true }); });
  p = await open(b);
  await step('files', async () => { await objects(p, 'PV_FILES'); await p.getByRole('button', { name: 'Маппинг' }).first().click(); await p.waitForTimeout(1500); await shot(p, 'a15_files', { fullPage: true }); });
};
