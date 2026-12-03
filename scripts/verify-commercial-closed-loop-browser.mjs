import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import { chromium } from 'playwright';

const origin = new URL(process.env.MEMOIRE_BROWSER_BASE || 'http://127.0.0.1:4924');
assert.equal(origin.hostname, '127.0.0.1', 'This synthetic rehearsal requires a loopback app.');
const account = 'Fictional Redwood University';
const primary = 'Slide scanner qualification';
const sibling = 'Microscope renewal';
const dealId = '10000000-0000-4000-8000-000000000001';
const otherId = '10000000-0000-4000-8000-000000000002';
const accountId = '10000000-0000-4000-8000-000000000003';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', dateStyle: 'short' }).format(new Date());
const request = 'The lab requested a slide scanner quotation and LIMS compatibility details.';
const followUp = 'Send verified LIMS compatibility to the lab';
const supplierPromise = 'Send a compatibility statement for the slide scanner';
const evidencePath = process.env.MEMOIRE_JOURNEY_EVIDENCE;
const evidence = { sha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), mode: 'synthetic local persistence', runs: [] };
const browser = await chromium.launch(process.argv.includes('--system-chrome') ? { channel: 'chrome' } : {});

async function activation() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, timezoneId: 'UTC', serviceWorkers: 'block' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
  await context.addInitScript(() => localStorage.setItem('memoire_demo_workspace', 'interactive-demo'));
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const started = Date.now();
  const run = { interactions: 0 };
  evidence.activation = run;
  const click = async name => { await page.getByRole('button', { name, exact: true }).click(); run.interactions++; };
  try {
    await page.goto(new URL('/app/start', origin).href);
    run.welcome = await page.getByRole('heading', { level: 1 }).textContent();
    await click('Continue');
    await click('Save and continue');
    await click('Start with something real');
    await click('fill in quick details');
    await page.getByPlaceholder("Your customer's company").fill(account);
    await page.locator('label').filter({ hasText: /^What happened\?/ }).locator('textarea').fill(request);
    run.interactions += 2;
    await click('Save Quick Capture');
    await page.waitForFunction(note => JSON.parse(localStorage.getItem('memoire.salesActivities.v1') || '[]')
      .some(row => row.summary === note), request);
    run.firstCaptureMs = Date.now() - started;
    run.firstCaptureInteractions = run.interactions;
    await page.goto(new URL('/app/timeline?view=upcoming&date=' + today, origin).href);
    await page.getByRole('region', { name: /, today$/ }).getByRole('button', { name: 'Add a plan item' }).click();
    run.interactions++;
    const input = page.getByRole('textbox', { name: /^Add an item to/ });
    await input.fill(followUp);
    await input.press('Enter');
    run.interactions += 2;
    await page.getByRole('checkbox', { name: 'Mark "' + followUp + '" done' }).waitFor();
    run.planConfirmedMs = Date.now() - started;
    const activity = await page.evaluate(note => JSON.parse(localStorage.getItem('memoire.salesActivities.v1'))
      .find(row => row.summary === note), request);
    await page.goto(new URL('/app/timeline?view=history&activityId=' + activity.id, origin).href);
    await page.getByRole('dialog').getByText(request, { exact: false }).first().waitFor();
    run.evidenceReturnedMs = Date.now() - started;
    console.log('Activation synthetic rehearsal:', JSON.stringify(run));
  } catch (error) {
    run.failure = error.message;
    throw error;
  } finally {
    await context.close();
  }
}

async function rehearsal(width) {
  const run = { width, steps: [], errors: [] };
  evidence.runs.push(run);
  const context = await browser.newContext({ viewport: { width, height: 950 }, timezoneId: 'UTC', serviceWorkers: 'block' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
  await context.addInitScript(({ account, primary, sibling, dealId, otherId, accountId, today }) => {
    if (location.hostname !== '127.0.0.1' || sessionStorage.getItem('closed-loop-fixture')) return;
    sessionStorage.setItem('closed-loop-fixture', 'true');
    localStorage.setItem('memoire_demo_workspace', 'interactive-demo');
    localStorage.setItem('memoire_reporting_currency', 'USD');
    const at = today + 'T00:00:00Z';
    localStorage.setItem('memoire.accounts.v1', JSON.stringify([{ id: accountId, accountName: account, createdAt: at, updatedAt: at }]));
    const common = { accountId, accountName: account, currency: 'USD', createdAt: at, updatedAt: at, storageMode: 'local' };
    localStorage.setItem('memoire.opportunities.v1', JSON.stringify([
      { ...common, id: dealId, opportunityName: primary, status: 'Active', stage: 'Proposal', estimatedValue: 1000 },
      { ...common, id: otherId, opportunityName: sibling, status: 'Won', stage: 'Won', estimatedValue: 2000 },
    ]));
  }, { account, primary, sibling, dealId, otherId, accountId, today });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on('pageerror', error => run.errors.push(error.message));
  const go = path => page.goto(new URL(path, origin).href);
  const records = key => page.evaluate(key => JSON.parse(localStorage.getItem('memoire.' + key + '.v1') || '[]'), key);
  const label = (surface, name, field) => surface.locator('label').filter({
    hasText: new RegExp('^\\s*' + name.replace(/[.*+?^$${}()|[\]\\]/g, '\\$&')),
  }).locator(field);
  const button = (surface, name) => surface.getByRole('button', { name, exact: true });
  const checkpoint = message => { run.steps.push(message); console.log(width, message); };
  const deal = id => go('/app/opportunities?opportunityId=' + id);
  const reveal = async (surface, pattern) => {
    const summary = surface.locator('summary').filter({ hasText: pattern });
    await summary.waitFor();
    if (!await summary.evaluate(node => node.parentElement.open)) await summary.click();
  };
  const capture = async note => {
    await go('/app/capture?mode=quick&' + new URLSearchParams({ account, opportunity: primary, opportunityId: dealId }));
    await label(page, 'What happened?', 'textarea').fill(note);
    await button(page, 'Save Quick Capture').click();
    await page.waitForFunction(note => JSON.parse(localStorage.getItem('memoire.salesActivities.v1') || '[]')
      .some(row => row.summary === note), note);
    const activity = (await records('salesActivities')).find(row => row.summary === note);
    assert.equal(activity.linkedOpportunityId, dealId);
    return activity;
  };
  const openCollections = id => go('/app/revenue?view=collections&orderId=' + id);
  try {
    const started = Date.now();
    await capture(request);
    run.firstUsefulRecordMs = Date.now() - started;
    checkpoint('Captured the request against the exact deal.');

    await go('/app/revenue');
    const suppliers = page.getByRole('heading', { name: 'Your principals', exact: true }).locator('xpath=ancestor::section[1]');
    await button(suppliers, 'Record').click();
    await suppliers.getByPlaceholder('The line this is for').fill('Fictional Heliotrope Imaging');
    await label(suppliers, 'What', 'select').selectOption('Document');
    await label(suppliers, 'Direction', 'select').selectOption('supplier');
    await label(suppliers, 'Due', 'input').fill(today);
    await suppliers.getByPlaceholder('What was promised, in your own words').fill(supplierPromise);
    await button(suppliers, 'Save').click();
    await button(suppliers, 'Mark "' + supplierPromise + '" done').waitFor();
    assert.equal((await records('supplierCommitments'))[0].status, 'open');
    checkpoint('Tracked an unanswered supplier commitment and due date.');

    await go('/app/reviews');
    await reveal(page, 'What this leaves for next week');
    await reveal(page, 'External promise statements');
    const external = page.getByRole('region', { name: 'External promise statements', exact: true });
    await reveal(external, 'Receive an external statement');
    await reveal(external, 'Or paste the statement contents');
    const statement = {
      format: 'memoire.shared-commitment', version: 1, statementId: 'cc9c7ac5-d3a7-42af-aedc-a8ed019e3ab8',
      issuedAt: today + 'T00:00:00Z', sourceUpdatedAt: today + 'T00:00:00Z',
      issuer: { reference: 'synthetic-supplier', label: 'Fictional Heliotrope Imaging' },
      recipient: { reference: 'synthetic-seller', label: 'Fictional Redwood Seller' }, commitmentRef: 'TECH-SCANNER-01',
      promise: { text: 'Preview document received. Written compatibility confirmation is still missing.',
        responsiblePerson: 'Supplier specialist', dueDate: today, status: 'open', completionEvidence: null },
      sample: false, authority: { kind: 'issuer-declaration', recipientAccepted: false },
    };
    await external.getByLabel('Statement JSON', { exact: true }).fill(JSON.stringify(statement));
    await external.getByLabel('Your agreed recipient reference', { exact: true }).fill('synthetic-seller');
    const confirm = external.getByRole('checkbox', { name: 'I confirm receipt as an unaccepted source claim.' });
    await confirm.check();
    await button(external, 'Receive statement').click();
    await external.getByText(/received as an unaccepted source claim/).waitFor();
    await confirm.check();
    await button(external, 'Receive statement').click();
    await external.getByText(/already received/).waitFor();
    assert.equal((await records('commercialEvents')).filter(event => event.eventType === 'external_observation_received').length, 1);
    assert.equal((await records('supplierCommitments'))[0].status, 'open');
    checkpoint('Partial and replayed external evidence remained unaccepted and left the supplier promise open.');

    await deal(dealId);
    const opportunityDrawer = page.getByRole('dialog', { name: 'Opportunity details' });
    await reveal(opportunityDrawer, 'Advanced commercial analysis');
    const requirements = opportunityDrawer.getByLabel('Outcome requirements', { exact: true });
    await button(requirements, 'Add requirement').click();
    const customerQuestion = 'Has the lab accepted the verified LIMS configuration?';
    await label(requirements, 'Required outcome or knowledge', 'textarea').fill('Confirm the configuration with the lab');
    await label(requirements, 'Question to ask (optional)', 'input').fill(customerQuestion);
    await button(requirements, 'Record requirement').click();
    const nextQuestion = requirements.getByText('Next question · Required now', { exact: true }).locator('..');
    await nextQuestion.getByText(customerQuestion, { exact: true }).waitFor();
    await nextQuestion.getByText(/No answer recorded/).waitFor();
    checkpoint('The deal recommends asking the lab about its configuration based on an explicitly recorded requirement.');

    await capture('Verified LIMS compatibility against supplier document TECH-SCANNER-01 and the lab configuration.');
    const evidenceSummary = 'Seller checked TECH-SCANNER-01 against the required LIMS settings.';
    await deal(dealId);
    await reveal(opportunityDrawer, 'Advanced commercial analysis');
    await button(opportunityDrawer, 'Record technical evidence').click();
    await label(opportunityDrawer, 'What was observed?', 'textarea').fill(evidenceSummary);
    await label(opportunityDrawer, 'Observation date', 'input').fill(today);
    await label(opportunityDrawer, 'Who supplied this evidence?', 'select').selectOption('self');
    await button(opportunityDrawer, 'Record evidence').click();
    await opportunityDrawer.getByText('Evidence recorded. Link it to a condition to support an outcome.', { exact: true }).waitFor();
    assert.equal((await records('supplierCommitments'))[0].status, 'open');

    await deal(otherId);
    await reveal(opportunityDrawer, 'Advanced commercial analysis');
    await button(opportunityDrawer, 'Add condition').click();
    const evidencePicker = label(opportunityDrawer, 'Existing evidence (optional)', 'select');
    assert.equal(await evidencePicker.locator('option').filter({ hasText: evidenceSummary }).count(), 0);
    await deal(dealId);
    await reveal(opportunityDrawer, 'Advanced commercial analysis');
    await button(opportunityDrawer, 'Add condition').click();
    const condition = 'Scanner is compatible with the lab LIMS';
    await label(opportunityDrawer, 'Commercial proposition', 'textarea').fill(condition);
    await evidencePicker.selectOption({ label: evidenceSummary + ' · ' + today });
    await button(opportunityDrawer, 'Record condition').click();
    await opportunityDrawer.locator('summary').filter({ hasText: condition }).filter({ hasText: /Supported/ }).waitFor();

    const optionalCondition = 'Remote calibration is included';
    const contradictingObservation = 'The supplier confirmed that remote calibration must be purchased separately.';
    await button(opportunityDrawer, 'Record technical evidence').click();
    await label(opportunityDrawer, 'What was observed?', 'textarea').fill(contradictingObservation);
    await label(opportunityDrawer, 'Observation date', 'input').fill(today);
    await label(opportunityDrawer, 'Who supplied this evidence?', 'select').selectOption('self');
    await button(opportunityDrawer, 'Record evidence').click();
    await opportunityDrawer.getByText('Evidence recorded. Link it to a condition to support an outcome.', { exact: true }).waitFor();
    await button(opportunityDrawer, 'Add condition').click();
    await label(opportunityDrawer, 'Commercial proposition', 'textarea').fill(optionalCondition);
    await evidencePicker.selectOption({ label: contradictingObservation + ' · ' + today });
    await label(opportunityDrawer, 'This evidence', 'select').selectOption('contradicts');
    await button(opportunityDrawer, 'Record condition').click();
    const conflicting = opportunityDrawer.locator('summary').filter({ hasText: optionalCondition }).filter({ hasText: /Conflicting evidence/ });
    await conflicting.click();
    await conflicting.locator('..').getByText(contradictingObservation, { exact: true }).waitFor();

    await go('/app/revenue');
    await suppliers.getByRole('button', { name: 'Mark "' + supplierPromise + '" done' }).click();
    assert.equal((await records('supplierCommitments'))[0].status, 'done');
    checkpoint('Seller verified and linked the evidence on the right deal, then separately closed the supplier promise.');

    await go('/app/timeline?view=upcoming&date=' + today);
    await button(page.getByRole('region', { name: /, today$/ }), 'Add a plan item').click();
    const planInput = page.getByRole('textbox', { name: /^Add an item to/ });
    await planInput.fill(primary);
    await page.getByRole('button', { name: new RegExp(primary) }).filter({ hasText: account }).click();
    await planInput.fill(followUp);
    await planInput.press('Enter');
    await page.getByRole('checkbox', { name: 'Mark "' + followUp + '" done' }).waitFor();
    const activity = await capture('Sent verified LIMS compatibility details to the lab.');
    const plan = (await records('planItems')).find(row => row.label === followUp);
    assert.ok(plan && activity.id);
    assert.equal(plan.linkedOpportunityId, dealId);
    await go('/app/timeline?view=upcoming&date=' + plan.date);
    await page.getByRole('checkbox', { name: 'Mark "' + followUp + '" done' }).click();
    const completion = page.getByRole('dialog');
    await completion.getByLabel('Activity entry').selectOption(activity.id);
    await button(completion, 'Link and mark done').click();
    await page.waitForFunction(({ id, activityId }) => JSON.parse(localStorage.getItem('memoire.planItems.v1') || '[]')
      .some(row => row.id === id && row.done && row.completionActivityId === activityId), { id: plan.id, activityId: activity.id });
    checkpoint('Confirmed a planned follow-up and saved the actual linked Activity.');

    await go('/app/quotes?' + new URLSearchParams({ accountName: account, opportunityId: dealId, opportunityName: primary, create: '1' }));
    const quoteDialog = page.getByRole('dialog');
    await label(quoteDialog, 'Quote title', 'input').fill('Scanner quotation');
    await label(quoteDialog, 'Quote ID', 'input').fill('SCANNER-01');
    await label(quoteDialog, 'Amount', 'input').fill('1000');
    await label(quoteDialog, 'Currency', 'select').selectOption('USD');
    await label(quoteDialog, 'Payment term', 'input').fill('Net 30');
    await button(quoteDialog, 'Save quote').click();
    await page.waitForFunction(id => JSON.parse(localStorage.getItem('memoire.quotes.v1') || '[]')
      .some(quote => quote.quoteId === 'SCANNER-01' && quote.opportunityId === id), dealId);
    const quote = (await records('quotes')).find(row => row.quoteId === 'SCANNER-01');
    assert.equal(quote.status, 'Draft');
    for (const state of ['Sent', 'Accepted']) {
      await go('/app/quotes?quoteId=' + quote.id);
      await label(quoteDialog, 'Status', 'select').selectOption(state);
      await button(quoteDialog, 'Save quote').click();
      await page.waitForFunction(({ id, state }) => JSON.parse(localStorage.getItem('memoire.quotes.v1') || '[]')
        .some(row => row.id === id && row.status === state), { id: quote.id, state });
    }
    assert.equal((await records('quotes')).find(row => row.id === quote.id).poStatus, 'Pending');
    await capture('The lab accepted the scanner quotation and sent the purchase order.');
    await go('/app/quotes?quoteId=' + quote.id);
    await label(quoteDialog, 'PO', 'select').selectOption('Received');
    await label(quoteDialog, 'Delivery', 'select').selectOption('Delivered');
    await label(quoteDialog, 'Payment', 'select').selectOption('Due');
    await button(quoteDialog, 'Save quote').click();
    await page.waitForFunction(id => JSON.parse(localStorage.getItem('memoire.quotes.v1') || '[]')
      .some(row => row.id === id && row.deliveryStatus === 'Delivered'), quote.id);
    checkpoint('Persisted draft, sent and accepted quotation states, PO receipt and delivery.');

    await deal(dealId);
    const dealDialog = page.getByRole('dialog', { name: 'Opportunity details' });
    await label(dealDialog, 'Stage', 'select').selectOption('Procurement');
    await button(dealDialog, 'Save Opportunity').click();
    await page.waitForFunction(id => JSON.parse(localStorage.getItem('memoire.opportunities.v1') || '[]')
      .some(row => row.id === id && row.stage === 'Procurement' && row.status === 'Active'), dealId);
    checkpoint('Moved the deal to Procurement while its outcome remained open.');

    await capture('The lab expects to pay the USD 600 balance once its invoice is approved.');
    assert.equal((await records('orderReceivables')).length, 0, 'A payment promise must not create a receipt.');
    await go('/app/quotes?quoteId=' + quote.id);
    const paymentLink = quoteDialog.getByRole('link', { name: 'Record or review payment', exact: true });
    const paymentHref = new URL(await paymentLink.getAttribute('href'), origin);
    assert.equal(paymentHref.searchParams.get('opportunityId'), dealId);
    await paymentLink.press('Enter');
    const collection = page.locator('li').filter({ has: page.getByRole('button', { name: /SCANNER-01.*Slide scanner/ }) });
    await collection.waitFor();
    assert.equal(await page.getByRole('button', { name: /Microscope renewal/ }).count(), 0);
    checkpoint('A payment promise created no receipt and the quotation link opened only the exact order.');

    const transferReference = 'TEST-TRANSFER-001-'.padEnd(100, 'X');
    const displayedReference = collection.getByText('Ref. ' + transferReference, { exact: false });
    const pay = async (amount, ref, day = today) => {
      await collection.getByLabel('Amount (USD)', { exact: true }).fill(String(amount));
      await collection.getByLabel('Received on', { exact: true }).fill(day);
      await collection.getByLabel('Payment reference (optional)', { exact: true }).fill(ref);
      await button(collection, 'Record').press('Enter');
    };
    await pay(400, transferReference);
    await displayedReference.waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Long payment reference overflows Collections');
    const remove = collection.getByRole('button', { name: 'Remove this payment', exact: true });
    const removeBounds = await remove.boundingBox();
    assert.ok(removeBounds && removeBounds.x + removeBounds.width <= width, 'Long reference displaces the payment control');
    await pay(400, transferReference);
    await collection.getByText(/already recorded for this order/).waitFor();
    await pay(450, transferReference);
    await collection.getByRole('alert').filter({ hasText: 'Conflicting payment receipt identity' }).waitFor();
    await pay(600, 'NO-RECEIPT', '');
    await collection.getByRole('alert').filter({ hasText: /date/i }).waitFor();
    await page.reload();
    await openCollections(dealId);
    await displayedReference.waitFor();
    const receivables = await records('orderReceivables');
    assert.equal(receivables.find(row => row.opportunityId === dealId).receipts.reduce((sum, row) => sum + row.amount, 0), 400);
    assert.equal(receivables.some(row => row.opportunityId === otherId), false);
    await collection.getByText(/600/).first().waitFor();
    checkpoint('Partial receipt left USD 600 outstanding. Duplicate, conflicting and incomplete input did not change either order.');

    await deal(dealId);
    await label(dealDialog, 'Status', 'select').selectOption('Won');
    await dealDialog.getByText('Why did this happen?', { exact: true }).locator('xpath=ancestor::div[1]').locator('textarea').fill('The lab accepted SCANNER-01 and issued its purchase order.');
    await button(dealDialog, 'Save outcome retro').click();
    await page.waitForFunction(id => JSON.parse(localStorage.getItem('memoire.opportunityOutcomes.v1') || '[]')
      .some(outcome => outcome.opportunityId === id && outcome.outcome === 'Won'), dealId);
    checkpoint('Seller explicitly recorded the outcome for the scanner deal.');

    await go('/app/today');
    const overdue = page.getByRole('link', { name: /Overdue cash/ });
    const aging = overdue.getByRole('img', { name: /Not overdue \/ date to confirm:\s*(?:2[,.]6\s*[Kk]|2,600)\s*USD/ });
    await aging.waitFor({ state: 'attached' }).catch(async error => {
      console.error('Expected USD 2,600 outstanding in the Today aging chart.', await overdue.allTextContents(),
        await overdue.locator('[role="img"]').evaluateAll(rows => rows.map(row => row.getAttribute('aria-label'))));
      throw error;
    });
    checkpoint('Today shows USD 2,600 outstanding across the two orders, consistent with Collections.');

    await go('/app/reviews');
    await page.getByRole('heading', { name: 'Review', exact: true }).waitFor();
    await reveal(page, 'How the period was worked');
    const timeline = page.getByText('Activity timeline', { exact: true }).locator('xpath=ancestor::section[1]');
    await timeline.getByText(request, { exact: true }).waitFor();
    await timeline.getByText(activity.summary, { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Review overflows viewport');
    assert.deepEqual(run.errors, []);
    checkpoint('Review shows the original request and the completed customer follow-up in the Activity timeline after reload.');
  } catch (error) {
    run.failure = error.message.slice(0, 1600);
    run.route = new URL(page.url()).pathname;
    if (evidencePath) await page.screenshot({ path: evidencePath + '-' + width + '-failure.png', fullPage: true }).catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}

try {
  if (process.argv.includes('--activation-only')) await activation();
  else {
    const widths = process.argv.includes('--desktop-only') ? [1440] : [1440, 390];
    for (const width of widths) await rehearsal(width);
  }
} finally {
  await browser.close();
  if (evidencePath) {
    await mkdir(dirname(evidencePath), { recursive: true });
    await writeFile(evidencePath + '.json', JSON.stringify(evidence, null, 2) + '\n');
  }
}
