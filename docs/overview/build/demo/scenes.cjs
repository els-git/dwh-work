// Scenes of the DWH demo video: the narration (TEXT, one entry per line of the voice-over) and the actions on the
// screen for each line (SCENES[].lines[i] runs when line i starts).
const TEXT = {
  S01: ['Welcome to the D-W-H product demo.',
    'In the next few minutes, we will follow your data all the way: from connecting a source system to marts, reports, charts and the built-in AI assistant.',
    'Everything you see here runs on fictional data.'],
  S02: ["Let's start with access. An administrator opens Administration, then Users, and clicks Create user.",
    'We enter the user name, full name and e-mail, and choose the account level: a regular user or an administrator.',
    'Next is the sign-in method. A user can sign in with the company domain account, or with a local password. Here, we set a temporary password.',
    'The application checks the password policy right away: the length, the types of characters, and that the password does not contain the user name.',
    'We save. The user is created, and this action is written to the audit log.',
    'Then, in Access, we assign a role. The role decides which sections, data marts and reports this person will see.'],
  S04: ["Next, we connect a data source. In Administration, Integrations, we create a source system called Core Banking, of the Postgres type.",
    'In the connection settings, we enter the server, the port, the database and the account name.',
    'The password is stored encrypted on the server. Nobody can read it back, not even an administrator: it never appears in the interface or in the logs.',
    'We click Test connection. D-W-H connects in read-only mode: it only ever reads from your sources and never changes them.',
    'Then we capture a schema snapshot: the list of tables and their columns, as they are in the source right now.'],
  S05: ['Now we add two objects: customers, with client data, and loans, with loan contracts.',
    'For each object, we open Mapping. We choose the fields to load, the key, for example the customer I-D, and the load strategy: a full reload, or an incremental load by the change date.',
    'We click Check. The application verifies the types and the key, and shows any problem before anything is created.',
    'Publish creates the staging table automatically, with no database administrator involved.',
    'On the next tab, we set up the operational layer: a clean, typed copy of the data. And we publish it the same way.'],
  S06: ['Everything is ready. In Data Loads, Objects, we click Run on the loans object.',
    'A request goes into the queue. The dispatcher picks it up, reads the source, and writes the data first to staging, then to the operational layer.',
    'The status changes on the screen: queued, running, success, together with the number of rows read, inserted and updated.',
    'Loads can also run on a schedule, so the data stays fresh without anyone pressing a button.',
    'If something goes wrong, Errors and history show exactly what happened: the field, how many rows were affected, and sample values.',
    'Here, an earlier run found dates in the wrong format. Once the source is fixed, Retry starts the load again with one click. Or you can ask the AI assistant to explain the error.'],
  S07: ['With the data in place, we build a data mart. In Administration, D-M marts, we create a new mart and choose Ready S-Q-L query.',
    'The editor helps as you type. After the schema name, it suggests the available tables. After a table alias, it suggests the columns of that table.',
    'Validation runs while you type: a misspelled column is underlined immediately, with a hint about what is wrong.',
    'Format makes the query neat and easy to read.',
    'We click Check the query. The application first validates the script: only read-only queries over the operational layer are allowed. If it passes, the query runs under a read-only role, and we see the resulting columns, their types and the first rows.',
    'We mark the key column and click Publish. The mart table is built in the background, and users keep seeing the previous data until the new version is ready.'],
  S08: ["Now, the business user's view. In Reporting, Marts, we open Loan contracts.",
    'The table supports filters and sorting, and exports to CSV, Excel and PDF. Every view and every export is recorded.',
    'An administrator clicks Chart to add up to two chart panels.',
    'Panel one is a bar chart: the number of contracts by month of the contract date.',
    'Panel two shows the same numbers as a pie chart.',
    'The preview is calculated over the whole mart, not just the visible page. We save, and the charts now appear above the table for everyone who has access to this mart.',
    'Values shows the numbers right on the chart. A click on a month in the first panel filters the second one. And PNG saves a chart as an image.'],
  S09: ['Now, the AI assistant. It runs on your own server, so your data never leaves your network.',
    "We ask: show me John Smith's loan contracts for the last two years.",
    "The assistant writes a query over the data marts allowed for this user's role. Before it runs, the application checks it: read-only, and only permitted marts.",
    'The answer: six contracts. You can open the query behind it, download the result, or save it as a report.',
    'We save it to the shared folder, Client reviews.'],
  S10: ['In Reporting, My and shared reports, the new report is ready. Each time it opens, it runs again, with the rights of the person who opens it.',
    "We click Chart and add a pie chart: John Smith's contracts by loan product.",
    'We save it, and the chart now opens together with the report. The table can be downloaded as CSV, and the chart as a PNG image.'],
  S11: ['Finally, the audit log, in Administration, Journals.',
    "Every action from this demo is here: the new user and the sign-in, the source and its password operations, the load runs, the mart publication, the chart settings and the assistant's report.",
    'Records cannot be changed or deleted, and secret values are always hidden.'],
  S12: ['That was D-W-H: from the source to the report, fast, controlled and secure.',
    'Thank you for watching. For a demo or any questions, write to us at info at asgarsystems dot com.'],
  S03: ['Now the new user signs in.',
    'On the first sign-in with a temporary password, D-W-H asks for a new personal password. Until it is changed, nothing else is available.',
    'After that, the user lands on the main screen and sees only the sections that their role allows.'],
};
const SCENES = [
  { id: 'S01', card: true },
  { id: 'S12', card: true },
  { id: 'S02', lines: [
    async ({ nav, tab, btn, click, wait, pick }) => { await nav('Administration'); await tab('Users'); await wait(500); await click(btn('Create user')); },
    async ({ field, type, hl, page, click, wait, pick }) => {
      await type(field('Username'), 'j.miller'); await type(field('Display name'), 'Jessica Miller', 30); await type(field('E-mail'), 'j.miller@demobank.example', 25);
      const lvl = field('Account level'); await hl(lvl); await click(lvl); await wait(700); await page.keyboard.press('Escape'); await wait(300); await hl(null);
    },
    async ({ field, type, hl, wait, pick }) => {
      await hl(field('Authentication provider')); await wait(2400); await hl(null);
      await type(field('Initial password'), 'Welcome#2026Dmo', 30);
    },
    async ({ page, hl, wait, pick }) => { await hl(page.getByText('Password policy:').locator('..')); await wait(2400); await hl(page.getByText('Require password change')); await wait(2400); await hl(null); },
    async ({ btn, click, page, hl, wait, pick }) => { await click(btn('Save')); await wait(900); await hl(page.locator('tr', { hasText: 'j.miller' }).first()); await wait(2400); await hl(null); },
    async ({ tab, wait, page, click, hl, pick }) => { await tab('Access'); await wait(500); await tab('User assignments'); await wait(600);
      await click(page.getByText('j.miller').first()); await wait(1020);
      const row = page.locator('tr', { hasText: 'Reports analyst' }); await hl(row); await wait(900); await click(row.getByRole('button', { name: 'Grant' })); await hl(null); await wait(900);
      await click(page.getByRole('button', { name: 'Grant', exact: true }).last()); await wait(1020); await hl(row); await wait(1530); await hl(null); },
  ] },
  { id: 'S03', state: { signedOut: true }, lines: [
    async ({ page, type, click, btn, wait, pick }) => {
      await type(page.getByLabel('Username'), 'j.miller', 30); await type(page.getByLabel('Password'), 'Welcome#2026Dmo', 30);
      await wait(300); await click(btn('Sign in')); await wait(900); },
    async ({ page, type, click, hl, wait, pick }) => {
      await hl(page.getByText('You must change your temporary password before continuing.'), 8); await wait(1870);
      const pw = page.locator('input[type=password]');
      for (let i = 0; i < await pw.count(); i++) await type(pw.nth(i), 'Jm!Reports2026', 30);
      await hl(null); await click(page.getByRole('button', { name: 'Change password' }).last()); await wait(1020); },
    async ({ page, hl, wait, pick }) => { await hl(page.locator('.nav-item').first().locator('..'), 6); await wait(2400); await hl(null); },
  ] },
  { id: 'S04', lines: [
    async ({ nav, tab, btn, click, type, field, wait, page, pick }) => {
      await nav('Administration'); await tab('Integrations'); await wait(600); await click(btn('Create source system')); await wait(700);
      await type(field('Code'), 'CORE_BANKING', 25); await type(field('Name'), 'Core Banking', 25);
      await pick(field('Source type'), 'POSTGRESQL'); await wait(200);
      await pick(field('Module'), 'CDP'); await wait(200);
      await field('Description').fill('Customers and loan contracts'); await wait(200);
      await click(btn('Save')); await wait(700);
    },
    async ({ page, click, type, field, btn, wait, pick }) => {
      await click(page.locator('tr', { hasText: 'CORE_BANKING' }).getByRole('button', { name: 'Connection' })); await wait(700);
      await type(field('Host'), 'core-db.demo.local', 30);
      await field('Port').fill(''); await type(field('Port'), '5432', 30);
      await type(field('Database'), 'core', 30); await type(field('User name'), 'dwh_reader', 30);
      await pick(field('SSL mode'), 'require'); await wait(200);
      await click(btn('Save settings')); await wait(900);
    },
    async ({ page, click, type, field, btn, hl, wait, pick }) => {
      const pw = field('Password or token'); await hl(pw.locator('xpath=ancestor::label[1]')); await type(pw, 'S3cure-Reader-Pass', 30);
      await click(btn('Save credential')); await wait(900); await hl(null);
      const st = page.getByText(/credential/i).filter({ hasText: /ACTIVE|K2026/ }).first();
      if (await st.count()) { await hl(st); await wait(1309); await hl(null); }
    },
    async ({ page, click, btn, hl, wait, pick }) => {
      await click(btn('Test connection')); await wait(714);
      const ok = page.getByText(/Connection OK/).first(); if (await ok.count()) { await hl(ok); await wait(1680); await hl(null); }
    },
    async ({ page, click, btn, hl, wait, pick }) => {
      await click(btn('Capture schema snapshot')); await wait(714);
      console.log('SNAP', JSON.stringify(await page.locator('text=/snapshot/i').allInnerTexts()));
      const ok = page.getByText(/Schema snapshot saved/).first(); if (await ok.count()) { await hl(ok); await wait(1680); await hl(null); }
      console.log('BTNS', JSON.stringify(await page.getByRole('button').allInnerTexts()));
    },
  ] },
  { id: 'S05', state: { coreBanking: true, customersObject: true }, lines: [
    async ({ nav, tab, btn, click, type, field, hl, wait, page, pick }) => {
      await nav('Administration'); await tab('Integrations'); await wait(400); await tab('Source objects'); await wait(500);
      const flt = page.locator('label').filter({ hasText: /^\s*Source system/ }).locator('select').first();
      await pick(flt, { label: 'CORE_BANKING Core Banking' }); await wait(500);
      await hl(page.locator('tr', { hasText: 'customers' }).first()); await wait(800); await hl(null);
      await click(btn('Create source object')); await wait(500);
      const sys = page.locator('label').filter({ hasText: /^\s*Source system/ }).locator('select').nth(1);
      await pick(sys, { label: 'CORE_BANKING' }); await wait(150);
      await type(field('Source schema'), 'public', 25); await type(field('Source object'), 'loans', 30);
      await click(btn('Save')); await wait(700); await hl(page.locator('tr', { hasText: 'loans' }).first()); await wait(900); await hl(null); },
    async ({ page, click, hl, btn, wait, pick }) => {
      await click(page.locator('tr', { hasText: 'loans' }).getByRole('button', { name: 'Mapping' })); await wait(850);
      const fields = page.locator('table').filter({ hasText: 'SOURCE FIELD' }).first();
      await fields.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'smooth' })); await wait(700);
      await hl(fields); await wait(892);
      await hl(fields.locator('tr', { hasText: 'contract_id' })); await wait(951);
      const strat = page.locator('label').filter({ hasText: /^\s*Strategy/ });
      await strat.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'smooth' })); await wait(600);
      await hl(strat.locator('xpath=..')); await wait(1680); await hl(null);
      await click(btn('Save draft')); await wait(600); },
    async ({ page, click, hl, btn, wait, pick }) => {
      await click(btn('Check')); await wait(850);
      const ok = page.getByText('Check passed', { exact: true }).first();
      if (await ok.count()) { await hl(ok); await wait(1680); await hl(null); } },
    async ({ page, click, hl, btn, wait, pick }) => {
      await click(btn('Publish')); await wait(850);
      const plan = page.locator('pre, .confirm-details, [class*=confirm] [class*=detail]').filter({ hasText: 'CREATE TABLE' }).first();
      if (await plan.count()) { await hl(plan); await wait(1680); await hl(null); }
      await click(btn('Publish').last()); await wait(714); },
    async ({ page, click, hl, btn, wait, pick }) => {
      const t = page.getByRole('button', { name: 'STG → ODS' }); await t.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'smooth' })); await wait(500);
      await click(t); await wait(850);
      const fields = page.locator('table').filter({ hasText: 'TRANSFORM' }).first();
      if (await fields.count()) { await fields.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'smooth' })); await wait(600); await hl(fields); await wait(1309); await hl(null); }
      await click(btn('Save draft')); await wait(500); await click(btn('Check')); await wait(800);
      await click(btn('Publish')); await wait(900); await click(btn('Publish').last()); await wait(714);
      await page.screenshot({ path: process.argv[2] + '/S05_end.png' }); },
  ] },
  { id: 'S06', state: { coreBanking: true, customersObject: true, loansObject: true, published: true, customersFailed: true }, lines: [
    async ({ nav, click, page, wait, pick }) => { await nav('Data Loads'); await wait(600);
      const src = page.locator('label').filter({ hasText: /^\s*Source/ }).locator('select').first();
      await pick(src, { label: 'CORE_BANKING' }); await wait(700);
      const row = page.locator('tr', { hasText: 'public.loans' });
      await click(row.getByRole('button', { name: 'Run', exact: true })); await wait(700);
      await click(page.getByRole('button', { name: 'Create request' }).last()); await wait(700); },
    async ({ page, hl, wait, pick }) => { const row = page.locator('tr', { hasText: 'public.loans' });
      await hl(row.locator('td').nth(5)); await wait(2400); await hl(null); },
    async ({ page, click, hl, btn, wait, pick }) => { const row = page.locator('tr', { hasText: 'public.loans' });
      await click(btn('Refresh')); await wait(900); await hl(row.locator('td').nth(2)); await wait(1530);
      await click(btn('Refresh')); await wait(900); await hl(row); await wait(2400); await hl(null); },
    async ({ tab, page, hl, wait, pick }) => { await tab('Schedules'); await wait(700); await hl(page.locator('table').first()); await wait(2400); await hl(null); },
    async ({ tab, page, click, hl, wait, pick }) => { await tab('Errors and history'); await wait(800);
      await click(page.getByRole('button', { name: /ETL Errors/ })); await wait(900);
      const r = page.locator('tr', { hasText: 'birth_date' }).first(); await hl(r); await wait(1870);
      await hl(r.locator('td').nth(4)); await wait(2400); await hl(null); },
    async ({ page, click, hl, wait, pick }) => { const r = page.locator('tr', { hasText: 'birth_date' }).first();
      await hl(r.locator('td').nth(4)); await wait(2400);
      const retry = r.getByRole('button', { name: 'Retry' }); await hl(retry); await wait(800); await click(retry); await wait(1275);
      await hl(r.getByRole('button', { name: 'Analyse with the assistant' })); await wait(2400); await hl(null); },
  ] },
  { id: 'S07', lines: [
    async ({ nav, tab, page, click, type, field, wait, pick }) => { await nav('Administration'); await tab('DM marts'); await wait(700);
      await type(field('Code (dm table)'), 'loan_contracts', 30);
      const title = page.locator('label').filter({ hasText: /^\s*Title/ }).locator('input').last(); await title.fill('Loan contracts'); await wait(200);
      await field('Description for the model').fill('One row per loan contract: customer, product, contract date, amount and status'); await wait(300);
      await click(page.getByText('Available to the AI assistant')); await wait(200);
      await click(page.getByRole('button', { name: 'Save', exact: true }).last()); await wait(800);
      await click(page.getByRole('button', { name: 'New draft' })); await wait(850);
      await click(page.getByText('Ready SQL query').first()); await wait(600);
      const c = page.getByRole('button', { name: 'Ready SQL query' }).last(); if (await c.count()) { await click(c); await wait(600); }
      const ed = page.locator('.dm-sql-editor .cm-content'); await ed.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'smooth' })); await wait(600);
      },
    async ({ page, click, wait, pick }) => {
      const ed = page.locator('.dm-sql-editor .cm-content'); await click(ed); await wait(200);
      const sql = async (text, d = 55) => { for (const ch of text) { if (ch === '\n') { await page.keyboard.press('Escape'); await page.keyboard.press('Enter'); }
        else await page.keyboard.type(ch); await wait(d); } };
      await page.keyboard.insertText('SELECT l.contract_id, l.customer_id, c.full_name AS customer_name,'); await wait(300);
      await page.keyboard.press('Enter'); await page.keyboard.insertText('l.product, l.contract_date, l.amount, l.status'); await wait(300);
      await sql('\nFROM ods.', 60); await wait(1120);
      await page.keyboard.insertText('public_loans l'); await page.keyboard.press('Escape'); await page.keyboard.press('Enter');
      await page.keyboard.insertText('JOIN ods.public_customers c ON '); await sql('c.', 90); await wait(1190);
      await page.keyboard.insertText('customer_id = l.customer_id'); await page.keyboard.press('Escape'); },
    async ({ page, wait, pick }) => {
      const sql = async (text, d = 60) => { for (const ch of text) { if (ch === '\n') { await page.keyboard.press('Escape'); await page.keyboard.press('Enter'); } else await page.keyboard.type(ch); await wait(d); } };
      await sql('\nWHERE l.stauts', 70); await page.keyboard.press('Escape'); await wait(1309);
      await page.screenshot({ path: process.argv[2] + '/S07_err.png' });
      for (let i = 0; i < 4; i++) { await page.keyboard.press('Backspace'); await wait(90); }
      await sql('atus <> \'DRAFT\'', 70); await page.keyboard.press('Escape'); await wait(892); },
    async ({ page, click, btn, hl, wait, pick }) => {
      await click(btn('Format')); await wait(900); await hl(page.locator('.dm-sql-editor')); await wait(1680); await hl(null); },
    async ({ page, click, btn, hl, wait, pick }) => {
      await click(btn('Check the query')); await wait(773);
      const cols = page.getByText('Columns of the mart').first();
      if (await cols.count()) { await cols.evaluate(e => e.scrollIntoView({ block: 'start', behavior: 'smooth' })); await wait(800); }
      const t1 = page.locator('table').filter({ hasText: 'contract_id' }).first(); await hl(t1); await wait(1680);
      const t2 = page.locator('table').filter({ hasText: 'John Smith' }).first(); if (await t2.count()) { await t2.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'smooth' })); await wait(700); await hl(t2); await wait(1680); }
      await hl(null); },
    async ({ page, click, btn, hl, wait, pick }) => {
      const keyRow = page.locator('tr', { hasText: 'contract_id' }).filter({ has: page.locator('input[type=radio]') }).first();
      await keyRow.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'smooth' })); await wait(700);
      await hl(keyRow); await click(keyRow.locator('input[type=radio]')); await wait(892); await hl(null);
      await click(btn('Save the query')); await wait(900); await click(btn('Publish')); await wait(935);
      await hl(page.getByText(/reports see the previous data until/).first()); await wait(1680); await hl(null);
      await click(btn('Publish').last()); await wait(892);
      await page.screenshot({ path: process.argv[2] + '/S07_done.png' }); },
  ] },
  { id: 'S08', lines: [
    async ({ nav, tab, page, click, wait, pick }) => { await nav('Reporting'); await tab('Marts'); await wait(700);
      await click(page.locator('.saved-folder', { hasText: 'Loan contracts' })); await wait(892); },
    async ({ page, click, btn, hl, wait, pick }) => {
      await click(btn('+ Filter')); await wait(500); const f = page.locator('.mart-filter').first();
      await pick(f.locator('select').first(), 'contract_date'); await wait(250); await pick(f.locator('select').nth(1), { label: 'from' }); await wait(250);
      const v = f.locator('input').first(); await click(v); await v.fill('2026-04-01'); await wait(400);
      await click(btn('Apply')); await wait(935);
      const fmt = page.locator('.mart-export select').last(); await pick(fmt, 'PDF'); await wait(300);
      await hl(page.locator('.mart-export').first()); await wait(1680); await hl(null); },
    async ({ page, click, btn, wait, pick }) => { await click(btn('Chart')); await wait(714); },
    async ({ page, click, type, hl, wait, pick }) => { const dlg = page.locator('.report-chart-dialog'); const c1 = dlg.locator('.report-chart-card').nth(0);
      await c1.locator('label', { hasText: 'Title' }).locator('input').fill('Contracts by month'); await wait(200);
      const ax = c1.locator('label', { hasText: 'Axis' }).locator('select'); await pick(ax.first(), 'contract_date'); await wait(400);
      if (await ax.count() > 1) await pick(ax.nth(1), 'MONTH'); await wait(300);
      const val = c1.locator('label', { hasText: 'Value' }).locator('select').first(); await pick(val, { label: 'Count' }); await wait(714);
      await hl(c1.locator('canvas')); await wait(892); await hl(null); },
    async ({ page, click, type, hl, wait, pick }) => { const dlg = page.locator('.report-chart-dialog');
      await click(dlg.getByRole('button', { name: '+ Second panel' })); await wait(500); const c2 = dlg.locator('.report-chart-card').nth(1);
      await c2.locator('label', { hasText: 'Title' }).locator('input').fill('Share by month'); await wait(200);
      await click(c2.getByRole('button', { name: 'Pie', exact: true })); await wait(300);
      const ax = c2.locator('label', { hasText: 'Axis' }).locator('select'); await pick(ax.first(), 'contract_date'); await wait(300);
      if (await ax.count() > 1) await pick(ax.nth(1), 'MONTH');
      await pick(c2.locator('label', { hasText: 'Value' }).locator('select').first(), { label: 'Count' }); await wait(300);
      await click(c2.getByText('Link to a click on panel 1')); await wait(300); await click(dlg.getByRole('button', { name: 'Side by side' })); await wait(714); },
    async ({ page, click, hl, wait, pick }) => { const dlg = page.locator('.report-chart-dialog');
      await hl(dlg.locator('.report-chart-card').nth(0).locator('canvas')); await wait(1309); await hl(null);
      await click(dlg.getByRole('button', { name: 'Save', exact: true })); await wait(1071);
      await hl(page.locator('.report-chart-panels')); await wait(1680); await hl(null); },
    async ({ page, click, hl, wait, pick }) => { const p1 = page.locator('.report-chart-panel').first();
      await click(p1.getByRole('button', { name: 'Values', exact: true })); await wait(892);
      const p2 = page.locator('.report-chart-panel').nth(1); await click(p2.getByRole('button', { name: 'Values', exact: true })); await wait(840);
      const cv = p1.locator('canvas'); const b = await cv.boundingBox(); await page.mouse.move(b.x + b.width * 0.72, b.y + b.height * 0.78, { steps: 16 }); await wait(300);
      await page.mouse.down(); await wait(80); await page.mouse.up(); await wait(1540); if (process.argv.includes('--probe')) await page.screenshot({ path: process.argv[2] + '/S08_click.png' });
      const chip = p2.locator('.report-chart-chip'); if (await chip.count()) { await hl(chip); await wait(840); await hl(null); await click(chip); await wait(900); }
      await hl(p1.getByRole('button', { name: 'PNG' })); await wait(1680); await hl(null);
      await page.screenshot({ path: process.argv[2] + '/S08_end.png' }); },
  ] },
  { id: 'S09', state: { asAnalyst: true }, lines: [
    async ({ page, click, hl, wait, pick }) => { await click(page.locator('.ai-launcher').first()); await wait(800);
      await click(page.locator('.ai-modes button', { hasText: 'Report from a description' })); await wait(500);
      const note = page.getByText(/The model runs on the DWH server/).first(); if (await note.count()) { await hl(note); await wait(2400); await hl(null); } },
    async ({ page, click, wait, pick }) => { const box = page.locator('.ai-panel textarea').first(); await click(box);
      for (const ch of "Show me John Smith's loan contracts for the last two years") { await page.keyboard.type(ch); await wait(38); }
      await wait(300); await page.keyboard.press('Enter'); await wait(800); },
    async ({ page, hl, wait, pick }) => { await hl(page.locator('.ai-panel').first(), 2); await wait(2400); await hl(null); },
    async ({ page, click, hl, wait, pick }) => { const panel = page.locator('.ai-panel');
      await hl(panel.locator('table').last()); await wait(2400);
      const sh = panel.getByText('Show SQL').last(); if (await sh.count()) { await click(sh); await wait(1530); }
      await hl(panel.getByRole('button', { name: 'Download CSV' })); await wait(1105); await hl(panel.getByRole('button', { name: 'Save to Reporting' })); await wait(1105); await hl(null); },
    async ({ page, click, wait, pick }) => { const panel = page.locator('.ai-panel');
      await click(panel.getByRole('button', { name: 'Save to Reporting' })); await wait(700);
      const title = panel.locator('label', { hasText: 'Title' }).locator('input'); await title.fill(''); await click(title);
      for (const ch of 'John Smith — contracts, 2 years') { await page.keyboard.type(ch); await wait(30); }
      const folder = panel.locator('label', { hasText: 'Folder' }).locator('select'); await pick(folder, { label: 'Client reviews — shared' }); await wait(400);
      const btns = await panel.getByRole('button').allInnerTexts(); console.log('BTNS', JSON.stringify(btns));
      await click(panel.getByRole('button', { name: 'Save', exact: true }).last()); await wait(1105);
      await page.screenshot({ path: process.argv[2] + '/S09_save.png' }); },
  ] },
  { id: 'S10', state: { asAnalyst: true, johnSaved: true }, lines: [
    async ({ page, click, hl, wait, pick }) => { await wait(300); const row = page.locator('tr', { hasText: 'John Smith' }).first(); await hl(row); await wait(1275);
      await click(row.getByRole('button', { name: 'Open' })); await wait(1275); await hl(null);
      await page.screenshot({ path: process.argv[2] + '/S10_open.png' }); },
    async ({ page, click, btn, wait, pick }) => { const row = page.locator('tr', { hasText: 'John Smith' }).first();
      await click(row.getByRole('button', { name: 'Chart' })); await wait(1020); const dlg = page.locator('.report-chart-dialog'); const c1 = dlg.locator('.report-chart-card').nth(0);
      await c1.locator('label', { hasText: 'Title' }).locator('input').fill('Contracts by product'); await wait(200);
      await click(c1.getByRole('button', { name: 'Pie', exact: true })); await wait(300);
      const ax = c1.locator('label', { hasText: 'Axis' }).locator('select').first(); await pick(ax, 'product'); await wait(300);
      await pick(c1.locator('label', { hasText: 'Value' }).locator('select').first(), { label: 'Count' }); await wait(1275); },
    async ({ page, click, hl, wait, pick }) => { const dlg = page.locator('.report-chart-dialog');
      await click(dlg.getByRole('button', { name: 'Save', exact: true })); await wait(1275);
      await page.screenshot({ path: process.argv[2] + '/S10_end.png' }); },
  ] },
  { id: 'S11', lines: [
    async ({ nav, tab, page, wait }) => { await nav('Administration'); await tab('Journals'); await wait(1020); },
    async ({ page, hl, wait }) => { const t = page.locator('table').first();
      for (const k of ['j.miller', 'CORE_BANKING', 'OBJECT_RUN', 'MART_PUBLISH', 'MART_CHART_SAVED', 'AI_REPORT']) {
        const r = t.locator('tr', { hasText: k }).last(); if (await r.count()) { await r.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'smooth' })); await wait(250); await hl(r); await wait(1105); } }
      await hl(null); },
    async ({ page, click, hl, wait }) => { await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' })); await wait(600);
      const tab2 = page.getByText('Source password operations', { exact: true }).first(); if (await tab2.count()) { await click(tab2); await wait(1020); await hl(page.locator('table').first()); await wait(2400); await hl(null); }
      await page.screenshot({ path: process.argv[2] + '/S11_end.png' }); },
  ] },
];
module.exports = { TEXT, SCENES };
