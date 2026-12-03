import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { founderSupplierStatement, seedFounderCommercialDay } from './fixtures/founder-commercial-day.mjs';

const base = new URL(process.env.MEMOIRE_BROWSER_BASE || 'http://127.0.0.1:4924');
assert.equal(base.hostname, '127.0.0.1');
const baseline = process.argv.includes('--baseline');
const browser = await chromium.launch(process.argv.includes('--system-chrome') ? { channel: 'chrome' } : {});
const result = { sha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), baseline, runs: [] };
const question = 'Will the lab approve the verified LIMS configuration?';
const observation = 'Seller checked the supplier document against the lab’s required LIMS configuration.';
const outcome = 'The Redwood lab agreed to test the verified LIMS configuration on Monday.';
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 950 }, timezoneId: 'UTC', serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    await context.addInitScript(seedFounderCommercialDay, { origin: base.origin });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const metrics = { width, navigation: 0, controls: 0, entries: 0, manualContextSteps: 0 };
    result.runs.push(metrics);
    const click = async (locator, tally = 'controls') => { await locator.click(); metrics[tally]++; };
    const navigate = async name => {
      if (name === 'Capture') return click(page.getByRole('link', { name, exact: true }), 'navigation');
      const quickNav = page.getByRole('navigation', { name: 'Quick navigation', exact: true });
      const primary = page.getByRole('navigation', { name: 'Primary', exact: true });
      if (width < 1024) {
        const quick = quickNav.getByRole('link', { name, exact: true });
        if (await quick.count()) return click(quick, 'navigation');
        await click(quickNav.getByRole('button', { name: 'More', exact: true }));
      }
      return click(primary.getByRole('link', { name, exact: true }), 'navigation');
    };
    const details = (surface, text) => surface.locator('summary').filter({ hasText: text });
    const account = 'Fictional Redwood University';
    try {
      // Complete first-run setup before counting daily-work interactions.
      await page.goto(new URL('/app/start', base).href);
      for (const name of ['Continue', 'Save and continue', 'Start with something real']) {
        await page.getByRole('button', { name, exact: true }).click();
      }
      await page.getByRole('heading', { name: 'Paste the note. Keep the memory.' }).waitFor();
      await navigate('Today');
      metrics.navigation = 0;
      const started = Date.now();
      const cash = page.getByRole('link', { name: /Overdue cash/ });
      const confirmedCash = cash.filter({ hasText: /600\s*USD\s*1 order late/ });
      await confirmedCash.waitFor({ state: 'attached' }).catch(async error => {
        console.error('Expected USD 600 past due in the founder fixture.', await cash.allTextContents(), page.url());
        throw error;
      });
      if (baseline) {
        await navigate('Review');
        await click(details(page, 'What this leaves for next week'));
        const attention = page.getByRole('region', { name: 'Commercial attention', exact: true });
        await click(attention.getByRole('button', { name: 'Review all candidates', exact: true }));
        const recommendation = attention.locator('li').filter({ hasText: question });
        await recommendation.waitFor();
        assert.equal(await recommendation.getByText(/technical evidence supports/).count(), 0);
        await click(recommendation.getByRole('link').first(), 'navigation');
      } else {
        const recommendation = page.getByRole('region', { name: 'Verified evidence follow-up', exact: true });
        await recommendation.getByText(question, { exact: true }).waitFor();
        await recommendation.getByText(/technical evidence supports “Verify LIMS compatibility”/).waitFor();
        assert.equal(await recommendation.count(), 1);
        await click(recommendation.getByRole('link', { name: /Review evidence/ }), 'navigation');
      }
      const deal = page.getByRole('dialog', { name: 'Opportunity details' });
      await deal.getByRole('heading', { name: 'Slide scanner qualification', exact: true }).waitFor();
      const advanced = details(deal, 'Advanced commercial analysis');
      if (!await advanced.evaluate(node => node.parentElement.open)) {
        await click(advanced);
        metrics.manualContextSteps++;
      }
      const condition = details(deal, 'The scanner supports the lab’s LIMS configuration');
      await click(condition);
      await deal.getByText(observation, { exact: true }).waitFor();
      metrics.evidenceMs = Date.now() - started;
      await click(deal.getByRole('button', { name: 'Close', exact: true }));

      await navigate('Plan');
      const day = page.getByRole('region', { name: /, today$/ });
      await click(day.getByRole('button', { name: 'Add a plan item', exact: true }));
      const planInput = page.getByRole('textbox', { name: /^Add an item to/ });
      await planInput.fill('Slide scanner qualification'); metrics.entries++;
      await click(page.getByRole('button', { name: /Slide scanner qualification/ }).filter({ hasText: account }));
      await planInput.fill('Ask the lab to approve the verified configuration'); metrics.entries++;
      await planInput.press('Enter'); metrics.controls++;
      await page.getByRole('checkbox', { name: /Mark "Ask the lab to approve/ }).waitFor();

      await navigate('Capture');
      await click(page.getByRole('button', { name: 'fill in quick details', exact: true }));
      await page.getByPlaceholder("Your customer's company").fill(account); metrics.entries++;
      await page.locator('label').filter({ hasText: /^What happened\?/ }).locator('textarea').fill(outcome); metrics.entries++;
      await click(page.getByRole('button', { name: 'Save Quick Capture', exact: true }));
      await page.waitForFunction(note => JSON.parse(localStorage.getItem('memoire.salesActivities.v1') || '[]').some(row => row.summary === note), outcome);
      await navigate('Review');
      await click(details(page, 'How the period was worked'));
      await page.getByText(outcome, { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      assert.deepEqual(errors, []);
      console.log(JSON.stringify(metrics));
      if (!baseline) {
        await details(page, 'What this leaves for next week').click();
        await details(page, 'External promise statements').click();
        const external = page.getByRole('region', { name: 'External promise statements', exact: true });
        await details(external, 'Receive an external statement').click();
        await details(external, 'Or paste the statement contents').click();
        const input = external.getByLabel('Statement JSON', { exact: true });
        const claim = founderSupplierStatement();
        await external.getByLabel('Your agreed recipient reference', { exact: true }).fill(claim.recipient.reference);
        const preview = external.getByRole('region', { name: 'Suggested supplier context', exact: true });
        await input.fill(JSON.stringify({ ...claim, commitmentRef: 'unknown-external-ref' }));
        await preview.getByText(/More than one record could match/).waitFor();
        assert.equal(await preview.getByRole('link').count(), 2);
        await input.fill(JSON.stringify(claim));
        await preview.getByText(/reference matches an open supplier promise/).waitFor();
        assert.equal(await preview.getByRole('link').count(), 1);
        await preview.getByText(/includes no completion evidence/).waitFor();
        const plan = () => page.evaluate(() => localStorage.getItem('memoire.planItems.v1'));
        const before = await plan();
        const confirm = external.getByRole('checkbox', { name: 'I confirm receipt as an unaccepted source claim.' });
        for (const status of [/received as an unaccepted source claim/, /already received/]) {
          await confirm.check();
          await external.getByRole('button', { name: 'Receive statement', exact: true }).click();
          await external.getByText(status).waitFor();
        }
        assert.equal(await plan(), before);
        metrics.supplierContext = 'PASS';
      }
    } finally { await context.close(); }
  }
  if (!baseline) {
    // Backup recovery is a separate exercise. Direct entry here is outside the daily-loop measurement.
    const backup = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' });
    const restore = await browser.newContext({ serviceWorkers: 'block' });
    try {
      for (const context of [backup, restore]) await context.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
      await backup.addInitScript(seedFounderCommercialDay, { origin: base.origin });
      await restore.addInitScript(origin => { if (location.origin === origin) localStorage.setItem('memoire_demo_workspace', 'interactive-demo'); }, base.origin);
      const from = await backup.newPage();
      const into = await restore.newPage();
      const settings = new URL('/app/settings?tab=export', base).href;
      await from.goto(settings);
      const download = from.waitForEvent('download');
      await from.getByRole('button', { name: 'Download ZIP', exact: true }).click();
      const file = await readFile(await (await download).path());
      await into.goto(settings);
      await into.locator('#memoire-restore-file').setInputFiles({ name: 'founder-rehearsal.zip', mimeType: 'application/zip', buffer: file });
      await into.getByRole('button', { name: 'Replace workspace with this backup', exact: true }).click();
      await into.getByRole('button', { name: 'Confirm restore', exact: true }).click();
      await into.getByText('Restore complete', { exact: true }).waitFor();
      assert.deepEqual(await into.evaluate(() => JSON.parse(localStorage.getItem('memoire.orderReceivables.v1')).flatMap(row => row.receipts.map(receipt => receipt.amount))), [400]);
      const plans = await into.evaluate(() => JSON.parse(localStorage.getItem('memoire.planItems.v1')));
      assert.ok(plans.some(row => row.id === 'practice-plan' && !row.done));
      result.exportRestore = 'PASS';
    } finally { await backup.close(); await restore.close(); }
  }
} finally {
  await browser.close();
  if (process.env.MEMOIRE_FOUNDER_EVIDENCE) await writeFile(process.env.MEMOIRE_FOUNDER_EVIDENCE, JSON.stringify(result, null, 2) + '\n');
}
