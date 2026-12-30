
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { seedFounderCommercialDay } from './fixtures/founder-commercial-day.mjs';

const base = new URL(process.env.MEMOIRE_BROWSER_BASE || 'http://127.0.0.1:4924');
assert.equal(base.hostname, '127.0.0.1');
const browser = await chromium.launch(process.argv.includes('--system-chrome') ? { channel: 'chrome' } : {});
const question = 'Will the lab approve the verified LIMS configuration?';
const heading = 'Review follow-up draft';

async function scenario(partial, width, exercise) {
  const context = await browser.newContext({
    viewport: { width, height: 950 }, timezoneId: 'UTC', serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  try {
    await context.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    if (partial === 'empty') {
      await context.addInitScript(() => localStorage.setItem('memoire_demo_workspace', 'interactive-demo'));
    } else {
      await context.addInitScript(seedFounderCommercialDay, { origin: base.origin, partial });
    }
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(new URL('/app/start', base).href);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('button', { name: 'Save and continue', exact: true }).click();
    await page.getByRole('button', { name: 'Start with something real', exact: true }).click();
    await page.getByRole('heading', { name: 'Paste the note. Keep the memory.' }).waitFor();
    await exercise(page);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

const plans = page => page.evaluate(() => JSON.parse(localStorage.getItem('memoire.planItems.v1') || '[]'));
const receipts = page => page.evaluate(() => JSON.parse(localStorage.getItem('memoire.orderReceivables.v1'))[0].receipts);
const today = page => page.getByRole('navigation', { name: 'Quick navigation', exact: true }).getByRole('link', { name: 'Today', exact: true })
  .or(page.getByRole('navigation', { name: 'Primary', exact: true }).getByRole('link', { name: 'Today', exact: true })).filter({ visible: true }).last();
const openDraft = page => page.getByRole('region', { name: 'Verified evidence follow-up' }).getByRole('link', { name: 'Plan follow-up', exact: true });

try {
  for (const width of [1440, 390]) await scenario(false, width, async page => {
    const intake = page.getByRole('link', { name: 'Receive a supplier statement', exact: true });
    await intake.focus();
    await page.keyboard.press('Enter');
    const disclosure = page.locator('summary').filter({ hasText: 'Receive an external statement' });
    await disclosure.waitFor();
    assert.equal(await disclosure.evaluate(node => node === document.activeElement), true);
    await page.getByLabel('Choose a statement file').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Receive statement', exact: true }).isEnabled(), false);

    await page.goBack();
    await page.getByRole('heading', { name: 'Paste the note. Keep the memory.' }).waitFor();
    await page.goForward();
    await disclosure.waitFor();
    await page.goto(new URL('/app/reviews', base).href);
    await page.getByRole('heading', { name: 'Changes in the last 7 days', exact: true }).waitFor();
    await page.getByText('No confirmed review available', { exact: true }).waitFor();
    const forwardLook = page.locator('summary').filter({ hasText: 'What this leaves for next week' });
    assert.equal(await forwardLook.evaluate(node => node.parentElement.open), false);
    const jump = page.getByRole('button', { name: 'Jump to next actions' });
    await jump.focus();
    await page.keyboard.press('Enter');
    assert.equal(await forwardLook.evaluate(node => node.parentElement.open && node === document.activeElement), true);

    await today(page).click();
    const before = await plans(page);
    await openDraft(page).click();
    const draft = page.getByRole('region', { name: heading });
    const input = draft.getByLabel('Follow-up', { exact: true });
    await input.waitFor();
    assert.equal(await input.inputValue(), question);
    assert.equal(await draft.getByText('Fictional Redwood University · Slide scanner qualification', { exact: true }).isVisible(), true);
    assert.deepEqual(await plans(page), before);
    await draft.getByRole('link', { name: 'Cancel draft' }).click();
    assert.deepEqual(await plans(page), before);
    await today(page).click();
    await openDraft(page).click();
    await input.waitFor();
    // Simulate a previously opened draft being restored under a different scope.
    await page.evaluate(() => {
      const state = history.state;
      history.replaceState({
        ...state, usr: { reviewPlanDraft: { ...state.usr.reviewPlanDraft, scope: 'previous-workspace' } },
      }, '');
    });
    await page.reload();
    await draft.getByRole('alert').filter({ hasText: 'This draft belongs to another workspace' }).waitFor();
    assert.equal(await input.count(), 0);
    assert.deepEqual(await plans(page), before);
    await today(page).click();
    await openDraft(page).click();
    await input.waitFor();
    await draft.getByRole('button', { name: 'Save to Plan', exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('memoire.planItems.v1')).some(row => row.reviewProposal));
    const after = await plans(page);
    assert.equal(after.length, before.length + 1);
    const item = after.find(row => row.reviewProposal);
    assert.equal(item.done, false);
    assert.equal(item.linkedOpportunityId, '10000000-0000-4000-8000-000000000001');
    assert.equal(item.label, question);
    assert.ok(item.reviewProposal.sourceRecordIds.includes('lims-check'));
    await today(page).click();
    await page.getByRole('link', { name: /Overdue cash/ }).waitFor();
    assert.equal(await openDraft(page).count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);

    await page.getByRole('link', { name: /Overdue cash/ }).click();
    const amount = page.getByLabel('Amount (USD)', { exact: true });
    await amount.waitFor();
    const previous = await receipts(page);
    await amount.fill('400');
    await page.getByLabel('Received on', { exact: true }).fill(previous[0].receivedOn);
    await page.getByLabel('How', { exact: true }).fill(' transfer ');
    await page.getByRole('button', { name: 'Record', exact: true }).click();
    const warning = page.getByRole('alert').filter({ hasText: 'Possible duplicate payment' });
    await warning.waitFor();
    assert.equal(await warning.evaluate(node => node.parentElement === document.activeElement), true);
    assert.deepEqual(await receipts(page), previous);
    await page.getByRole('button', { name: 'Record as a separate payment' }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('memoire.orderReceivables.v1'))[0].receipts.length === 2);
    assert.equal((await receipts(page)).filter(row => row.amount === 400).length, 2);
    console.log(width, 'supplier intake focus, Plan cancel and explicit save, and payment duplicate warning passed');
  });

  await scenario(true, 1440, async page => {
    await today(page).click();
    await page.getByRole('link', { name: /Overdue cash/ }).waitFor();
    assert.equal(await openDraft(page).count(), 0);
    assert.equal((await plans(page)).some(row => row.reviewProposal), false);
    console.log('Partial scenario has no verified-evidence draft');
  });
  await scenario('empty', 1440, async page => {
    const account = 'Fictional Northbridge Lab';
    const nextDay = new Date();
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const due = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(nextDay);
    const note = `Fictional Northbridge Lab requested a slide scanner quote. I agreed to send the revised quotation on ${due}.`;
    const promise = 'Send the revised quotation';
    await page.getByRole('button', { name: 'fill in quick details', exact: true }).click();
    await page.getByPlaceholder("Your customer's company").fill(account);
    await page.locator('label').filter({ hasText: /^What happened\?/ }).locator('textarea').fill(note);
    await page.getByRole('button', { name: 'Save Quick Capture', exact: true }).click();
    await page.getByText(/You owe: Send the revised quotation/).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('memoire.commercialCommitments.v1')), null);
    await page.getByRole('button', { name: 'Save 1 item', exact: true }).click();
    await page.getByText('Saved 1 item to your records.', { exact: true }).waitFor();
    const [saved] = await page.evaluate(() => JSON.parse(localStorage.getItem('memoire.commercialCommitments.v1')));
    assert.equal(saved.accountName, account);
    assert.equal(saved.opportunityId, null);
    assert.equal(saved.commitmentText, promise);
    assert.equal(saved.status, 'open');
    assert.equal(saved.currentDueDate, nextDay.toISOString().slice(0, 10));
    await page.getByRole('navigation', { name: 'Primary', exact: true }).getByRole('link', { name: 'Plan', exact: true }).click();
    await page.waitForURL('**/app/timeline');
    await page.getByRole('heading', { name: 'Commitments', exact: true }).waitFor();
    const ledger = page.getByRole('region', { name: 'Commitments', exact: true });
    await ledger.getByText('1 open', { exact: true }).waitFor();
    await ledger.getByRole('button', { name: 'Show list', exact: true }).click();
    // The next day can be on this week's board or outside the displayed week.
    const folded = ledger.getByRole('button', { name: 'List them', exact: true });
    if (await folded.isVisible()) await folded.click();
    await ledger.getByRole('listitem').filter({ hasText: /Send the revised quotation.*Fictional Northbridge Lab/ }).waitFor();
    console.log('Empty scenario preserved the first promise with no account or deal creation');
  });
} finally {
  await browser.close();
}
