import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { seedFounderCommercialDay } from './fixtures/founder-commercial-day.mjs';

const base = new URL(process.env.MEMOIRE_BROWSER_BASE || 'http://127.0.0.1:4924');
assert.equal(base.hostname, '127.0.0.1');
const browser = await chromium.launch(process.argv.includes('--system-chrome') ? { channel: 'chrome' } : {});
const output = process.env.MEMOIRE_BETA_EVIDENCE;
if (output) await mkdir(output, { recursive: true });
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const report = { sha: git('rev-parse', 'HEAD'), tree: git('rev-parse', 'HEAD^{tree}'), scenarios: [], benchmark: [] };
const question = 'Will the lab approve the verified LIMS configuration?';
const opportunity = '10000000-0000-4000-8000-000000000001';
const account = 'Fictional Redwood University';

async function run(width, scenario, exercise) {
  const context = await browser.newContext({
    viewport: { width, height: 950 }, timezoneId: 'UTC', serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  try {
    await context.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    if (scenario === 'Empty') {
      await context.addInitScript(() => localStorage.setItem('memoire_demo_workspace', 'interactive-demo'));
    } else await context.addInitScript(seedFounderCommercialDay, { origin: base.origin, partial: scenario === 'Partial' });
    const page = await context.newPage();
    page.setDefaultTimeout(11_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = (name, root = page) => root.getByRole('button', { name, exact: true });
    const primary = page.getByRole('navigation', { name: 'Primary', exact: true });
    const quick = page.getByRole('navigation', { name: 'Quick navigation', exact: true });
    const nav = async name => {
      if (name === 'Capture') return page.getByRole('link', { name, exact: true }).click();
      if (width < 1024) {
        const link = quick.getByRole('link', { name: name === 'Opportunities' ? 'Deals' : name, exact: true });
        if (await link.count()) return link.click();
        await button('More', quick).click();
      }
      return (name === 'Opportunities' ? primary.locator('a[href="/app/opportunities"]') : primary.getByRole('link', { name, exact: true })).click();
    };
    const shot = async name => { if (output) await page.screenshot({ path: join(output, width + '-' + scenario + '-' + name + '.png') }); };
    await page.goto(new URL('/app/start', base).href);
    await shot('Welcome');
    for (const name of ['Continue', 'Save and continue', 'Start with something real']) await button(name).click();
    await page.getByRole('heading', { name: 'Paste the note. Keep the memory.' }).waitFor();
    await exercise({ page, button, nav, shot });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

const plans = page => page.evaluate(() => JSON.parse(localStorage.getItem('memoire.planItems.v1') || '[]'));
const followUp = page => page.getByRole('region', { name: 'Verified evidence follow-up' }).getByRole('link', { name: 'Plan follow-up' });

try {
  for (const width of [1440, 390]) {
    for (const scenario of ['Complete', 'Partial', 'Empty']) await run(width, scenario, async ({ page, button, nav, shot }) => {
      const main = page.getByRole('main');
      const paths = [];
      for (const [name, route, ready] of [
        ['Today','/app/today', (scenario === 'Empty' ? page.getByRole('heading', { name: /Good morning|Good afternoon|Good evening|Start with something real/ }).first() : page.getByRole('link', { name: /Overdue cash/ }))],
        ['Capture','/app/capture', main.getByRole('heading', { name: 'Paste the note. Keep the memory.' })],
        ['Plan','/app/timeline', main.getByRole('region', { name: /, today$/ })],
        ['Accounts','/app/accounts', main.getByRole('heading', { name: 'Accounts', exact: true })],
        ['Opportunities','/app/opportunities', main.getByRole('heading', { name: 'Opportunities', exact: true })],
        ['Money','/app/revenue', main.getByRole('heading', { name: 'Orders', exact: true })],
        ['Review','/app/reviews', main.getByRole('heading', { name: 'Review', exact: true })],
      ]) {
        await nav(name);
        await page.waitForURL(url => url.pathname === route);
        await ready.waitFor();
        if (name === 'Today' && scenario === 'Complete') await followUp(page).waitFor();
        paths.push(route);
        await shot(name);
      }
      await button('Search Memoire').click();
      const search = page.getByRole('dialog', { name: 'Search Memoire' });
      const query = search.getByRole('textbox', { name: 'Search Memoire' });
      await query.fill(scenario === 'Empty' ? 'fictional missing beta customer' : 'Slide scanner qualification');
      if (scenario === 'Empty') {
        await search.getByText('Nothing matched that name.').waitFor();
        await shot('Search');
        await query.press('Escape');
      } else {
        const result = search.getByRole('button', { name: /Opportunity.*Slide scanner qualification|Deal.*Slide scanner qualification/i }).first();
        await result.waitFor();
        await shot('Search');
        await result.click();
        await page.getByRole('dialog', { name: 'Opportunity details' }).getByRole('heading', { name: 'Slide scanner qualification' }).waitFor();
        await button('Close', page.getByRole('dialog', { name: 'Opportunity details' })).click();
      }
      await nav('Today');
      await page.reload();
      await (scenario === 'Empty' ? page.getByRole('heading', { name: /Good morning|Good afternoon|Good evening|Start with something real/ }).first() : page.getByRole('link', { name: /Overdue cash/ })).waitFor();
      if (scenario === 'Complete') await followUp(page).waitFor();
      report.scenarios.push({ width, scenario, paths, search: 'PASS', returning: 'PASS' });
    });

    // Both paths start on Today with identical wording, date and deal.
    for (const path of ['manual', 'prefilled']) await run(width, 'Complete', async ({ page, button, nav, shot }) => {
      await nav('Today');
      await followUp(page).waitFor();
      let clicks = 0;
      let entries = 0;
      let keySubmissions = 0;
      if (path === 'manual') {
        await nav('Plan'); clicks++;
        await button('Add a plan item', page.getByRole('region', { name: /, today$/ })).click(); clicks++;
        const input = page.getByRole('textbox', { name: /^Add an item to/ });
        await input.fill('Slide scanner qualification'); entries++;
        await page.getByRole('button', { name: /Slide scanner qualification/ }).filter({ hasText: account }).click(); clicks++;
        await input.fill(question); entries++;
        await input.press('Enter'); keySubmissions++;
      } else {
        await followUp(page).click(); clicks++;
        const draft = page.getByRole('region', { name: 'Review follow-up draft' });
        assert.equal(await draft.getByLabel('Follow-up', { exact: true }).inputValue(), question);
        await shot('Benchmark-prefilled');
        await button('Save to Plan', draft).click(); clicks++;
      }
      await page.getByRole('checkbox', { name: /Mark "Will the lab approve/ }).waitFor();
      const found = (await plans(page)).filter(item => item.label === question);
      assert.equal(found.length, 1);
      assert.equal(found[0].linkedOpportunityId, opportunity);
      assert.equal(found[0].done, false);
      report.benchmark.push({ width, path, clicks, entries, keySubmissions, total: clicks + entries + keySubmissions, date: found[0].date });
    });
  }
  report.quotes = [];
  for (const width of [1440, 390]) await run(width, 'Complete', async ({page,button,nav,shot}) => {
    await nav('Today');
    const queue = page.getByRole('region', { name: 'Quote decisions' });
    await queue.getByText(/Slide scanner qualification.*SCANNER-01/).waitFor();
    await queue.getByText('Lab requested a slide scanner quotation and LIMS details.').waitFor();
    await queue.getByText(/Provide written LIMS compatibility/).waitFor();
    assert.doesNotMatch(await queue.innerText(), /revised calibration terms|Microscope renewal/i);
    const latest = queue.getByRole('link', {name:/Latest activity/});
    assert.equal(new URL(await latest.getAttribute('href'), base).searchParams.get('activityId'), 'practice-request');
    assert.equal(new URL(await queue.getByRole('link',{name:'Open deal'}).getAttribute('href'), base).searchParams.get('opportunityId'), opportunity);
    const quoteLink = queue.getByRole('link', {name:'View quote'});
    assert.equal(new URL(await quoteLink.getAttribute('href'), base).searchParams.get('quoteId'), 'SCANNER-01');
    await queue.getByText('Draft customer message').click();
    const message = queue.getByLabel('Customer message', {exact:true});
    assert.match(await message.inputValue(), /SCANNER-01/);
    await message.fill('Edited locally');
    await queue.getByLabel('Message language').selectOption('vi');
    assert.match(await message.inputValue(), /báo giá SCANNER-01/);
    await queue.getByLabel('Message language').selectOption('en');
    assert.equal(await message.inputValue(), 'Edited locally');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),true);
    await shot('quote-decision');
    const action = queue.getByRole('link', {name:'Plan quote follow-up'});
    await action.click();
    const draft = page.getByRole('region', {name:'Review follow-up draft'});
    assert.match(await draft.getByLabel('Follow-up', {exact:true}).inputValue(), /SCANNER-01/);
    await draft.getByText('Draft customer message').click();
    const privateText = draft.getByLabel('Customer message', {exact:true});
    assert.equal(await privateText.inputValue(), 'Edited locally');
    await privateText.fill('Private edit from Plan');
    await draft.getByLabel('Plan date').fill('2035-09-30');
    await draft.getByText(/This date is after the quote expires/).waitFor();
    assert.equal(await privateText.count(), 0);
    assert.match(await draft.getByLabel('Follow-up', {exact:true}).inputValue(), /Check revised terms/);
    await draft.getByRole('link', {name:'Cancel draft'}).click();
    assert.equal((await plans(page)).some(row=>row.reviewProposal),false);
    await nav('Today');
    await queue.getByText('Draft customer message').click();
    assert.equal(await message.inputValue(), 'Private edit from Plan');
    await action.click();
    await button('Save to Plan',draft).click();
    await draft.waitFor({state:'detached'});
    const saved = (await plans(page)).filter(row=>row.reviewProposal?.proposalId==='SCANNER-01:expiring');
    assert.equal(saved.length,1);
    assert.equal(saved[0].linkedOpportunityId,opportunity);
    assert.equal(saved[0].done,false);
    const focused = page.locator('#focused-plan-item').filter({hasText:'SCANNER-01'});
    await focused.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('planItem'), saved[0].id);
    await focused.getByText('Draft customer message').click();
    assert.equal(await focused.getByLabel('Customer message', {exact:true}).inputValue(), 'Private edit from Plan');
    assert.equal(await page.evaluate(() => [localStorage, sessionStorage, history.state].some(s => JSON.stringify(s).includes('Private edit from Plan'))), false);
    await nav('Today');
    const open = queue.getByRole('link',{name:'Open saved follow-up'});
    await open.waitFor();
    assert.equal(await action.count(),0);
    assert.equal(new URL(await open.getAttribute('href'),base).searchParams.get('planItem'),saved[0].id);
    await open.click();
    await focused.waitFor();
    const activities = () => page.evaluate(() => JSON.parse(localStorage.getItem('memoire.salesActivities.v1')));
    const before = await activities();
    const record = button('Record follow-up', focused);
    await record.click();
    const drawer = page.getByRole('dialog', {name: /SCANNER-01/});
    await drawer.getByText(/Slide scanner qualification/).waitFor();
    await button('Not now',drawer).click();
    assert.deepEqual(await activities(), before);
    assert.equal((await plans(page)).find(row => row.id === saved[0].id).done, false);
    await record.click();
    if (width === 390) {
      await drawer.getByLabel('Activity date').fill(before.find(row => row.id === 'practice-request').activityDate);
      await drawer.getByLabel('Activity entry').selectOption('practice-request');
      await shot('link-existing');
      await button('Link and mark done', drawer).click();
    } else {
      await drawer.getByLabel(/How it happened/).selectOption('Phone call');
      await drawer.getByLabel('Name', {exact:true}).fill('Fictional contact');
      await drawer.getByLabel('What happened').fill('The lab will review the scanner quote at Friday’s meeting.');
      await shot('capture-follow-up');
      await button('Capture and mark done', drawer).evaluate(node => { node.click(); node.click(); });
    }
    await drawer.waitFor({state:'detached'});
    const completed = (await plans(page)).filter(row => row.id === saved[0].id);
    assert.equal(completed.length, 1);
    assert.equal(completed[0].done, true);
    const after = await activities();
    assert.equal(after.length, before.length + (width === 390 ? 0 : 1));
    const activity = after.find(row => row.id === completed[0].completionActivityId);
    assert.equal(activity.linkedOpportunityId, opportunity);
    if (width === 390) assert.equal(activity.id, 'practice-request');
    else assert.match(activity.summary, /review the scanner quote/);
    await nav('Today');
    await followUp(page).waitFor();
    assert.equal(await queue.count(), 0);
    report.quotes.push({width, capture: width === 390 ? 'linked' : 'created', result:'PASS'});
  });

  await run(390, 'Complete', async ({page,nav,shot}) => {
    // Two quotes for one university. The second deal must not inherit the scanner's evidence.
    await page.evaluate(() => {
      const key = 'memoire.quotes.v1';
      const quotes = JSON.parse(localStorage.getItem(key));
      const microscope = JSON.parse(localStorage.getItem('memoire.opportunities.v1')).find(row => row.opportunityName === 'Microscope renewal');
      quotes.push({...quotes[0], id:'MICRO-02', quoteId:'MICRO-02', title:'Quote MICRO-02',
        opportunityId:microscope.id, opportunityName:microscope.opportunityName,
        validUntil: new Date(Date.now() - 3 * 86400000).toISOString().slice(0,10)});
      localStorage.setItem(key, JSON.stringify(quotes));
    });
    await page.reload();
    await nav('Today');
    const queue = page.getByRole('region', {name:'Quote decisions'});
    const filters = queue.getByRole('group', {name:'Filter quote decisions'});
    await filters.getByRole('button', {name:'Expired 1'}).click();
    await queue.getByRole('link', {name:'Plan revision'}).waitFor();
    assert.match(await queue.innerText(), /Microscope renewal.*MICRO-02/);
    assert.doesNotMatch(await queue.innerText(), /LIMS|Draft customer message|SCANNER-01/);
    const search = queue.getByRole('searchbox');
    await search.fill('SCANNER-01');
    await queue.getByRole('button', {name:'Clear filters'}).click();
    await search.fill('Heliotrope scanner');
    await queue.getByText('Draft customer message').click();
    await queue.getByLabel('Customer message',{exact:true}).fill('Cleared on refresh');
    assert.doesNotMatch(await queue.innerText(), /MICRO-02/);
    await page.reload();
    await queue.getByText('Draft customer message').click();
    assert.match(await queue.getByLabel('Customer message',{exact:true}).inputValue(), /SCANNER-01/);
    assert.equal(await queue.evaluate(panel => panel.scrollWidth <= panel.clientWidth + 1), true);
    await filters.getByRole('button', {name:'Expired 1'}).click();
    await shot('expired-filter');
    report.quoteFilters = 'PASS';
  });

  for (const width of [1440, 390]) assert.equal(new Set(report.benchmark.filter(row => row.width === width).map(row => row.date)).size, 1);

  await run(1440, 'Complete', async ({ page, button, nav, shot }) => {
    await nav('Today');
    await followUp(page).click();
    const draft = page.getByRole('region', { name: 'Review follow-up draft' });
    await draft.getByLabel('Follow-up', { exact: true }).fill('My unsaved seller wording');
    await page.evaluate(() => {
      const key = 'memoire.commercialEvidence.v1';
      const rows = JSON.parse(localStorage.getItem(key));
      rows.find(row => row.id === 'lims-check').evidenceText = 'The supplier document did not cover the lab configuration.';
      localStorage.setItem(key, JSON.stringify(rows));
    });
    await button('Save to Plan', draft).click();
    await draft.getByRole('alert').filter({ hasText: 'source evidence changed' }).waitFor();
    assert.equal(await draft.getByLabel('Your unsaved wording').inputValue(), 'My unsaved seller wording');
    assert.equal((await plans(page)).some(item => item.reviewProposal), false);
    await shot('Changed-same-ID');
    report.changedEvidence = 'PASS';
  });
} finally {
  await browser.close();
  if (output) await writeFile(join(output, 'beta-browser.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
