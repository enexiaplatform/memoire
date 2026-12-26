import { checkAtlasReference } from './verify-atlas-reference-browser.mjs';
import { checkSwitcher } from './enexia-browser.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { build, preview } from 'vite';
import react from '@vitejs/plugin-react';

process.env.VITE_SUPABASE_URL = 'https://memoire-plan.example.test';
process.env.VITE_SUPABASE_ANON_KEY = 'local-fixture-key';
process.env.VITE_ENABLE_NATIVE_WORKSPACES = 'true';
const repeat = Number(process.argv.find(arg => arg.startsWith('--repeat='))?.split('=')[1] ?? 1);
assert.ok(Number.isSafeInteger(repeat) && repeat > 0, 'Repeat count must be a positive integer.');
let browser, base;
const login = '11111111-1111-4111-8111-111111111111';
const workspace = 'bbbbbbbb-1111-4111-8111-111111111111';
const owner = '33333333-3333-4333-8333-333333333333';
const stamp = new Date().toISOString();
const day = stamp.slice(0, 10);
const user = { id: login, aud: 'authenticated', role: 'authenticated', email: 'fixture@example.test', created_at: '2026-01-01T00:00:00Z', app_metadata: { provider: 'email' }, user_metadata: {} };
const session = { user, access_token: 'fixture-token', refresh_token: 'fixture-refresh', expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: 'bearer' };

async function scenario(named, surface, guardOnly = false) {
  const identity = surface === 'Atlas' && !named ? { ...user, app_metadata: { provider: 'sso:pilot' } } : user;
  const fromPlan = surface === "Plan";
  const freshCapture = surface === 'New activity';
  const fromReview = surface === 'Review';
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'UTC' });
  let releaseScope;
  const scopeGate = new Promise(resolve => { releaseScope = resolve; });
  let releaseWorkspaceData;
  const workspaceDataGate = new Promise(resolve => { releaseWorkspaceData = resolve; });
  let incidentResponse;
  let incidentRequests = 0;
  let releaseIncidents;
  let releasePlanStatus;
  try {
    const priorSaturday = new Date(Date.parse(stamp) - 14 * 86_400_000);
    priorSaturday.setUTCDate(priorSaturday.getUTCDate() - ((priorSaturday.getUTCDay() + 1) % 7));
    const planDate = fromPlan || freshCapture ? day : priorSaturday.toISOString().slice(0, 10);
    const plan = { id: 'synthetic-plan', date: planDate, label: 'Call the fixture account', tag: 'Fixture account', createdAt: stamp, updatedAt: stamp, done: false, source: 'user' };
    const activityId = randomUUID();
    let existing = {
      id: activityId, user_id: named ? owner : login, activity_date: planDate, raw_note: 'Existing fixture call',
      summary: 'Existing fixture call', activity_type: 'Call', account_name: 'Fixture account', tags: [], created_at: stamp, updated_at: stamp,
    };
    const requests = [];
    const reviewWrites = [];
    const createdActivities = [];
    let reviewStatus = 'planned';
    let reviewOutcome = null;
    let reviewOutcomeState = 'unrecorded';
    let hasOutcomeEvidence = false;
    let pendingFollowUp = null;
    let existingFollowUpRecord;
    const legacyFollowUps = [];
    let allowFollowUpCapture = false;
    const capturedFollowUps = [];
    let hideOpportunity = false;
    const linkedOpportunity = randomUUID();
    const quoteId = randomUUID();
    let opportunityWon = false;
    let quoteDelivered = false;
    let quoteRevision = 0;
    let statusUnavailable = false;
    let legacyReadGate;
    let legacyFailure;
    let includeExactReviewRow = false;
    let reviewStatusReads = 0;
    let storedThread;
    let guardedWrites = 0;
    let duplicate;
    let hideActivities = false;
    let completed = null;
    let dropped = false;
    let releaseResponse;
    const firstResponse = new Promise(resolve => { releaseResponse = resolve; });
    const corruptKey = (named ? 'memoire.workspace.v1.' + login + '.' + workspace + '.' : '')
      + 'memoire.plan-completion.v1.' + login + '.' + randomUUID();
    await context.addInitScript(({ origin, auth, book, corruptKey }) => {
      if (location.origin !== origin || sessionStorage.getItem('fixture-seeded')) return;
      localStorage.setItem('memoire.supabase.auth', JSON.stringify(auth));
      if (book) sessionStorage.setItem('memoire.active-data-workspace.v1:' + auth.user.id, book);
      if (corruptKey) localStorage.setItem(corruptKey, '{unreadable');
      sessionStorage.setItem('fixture-seeded', 'true');
    }, { origin: base, auth: { ...session, user: identity }, book: named ? workspace : null, corruptKey: fromPlan ? corruptKey : null });
    await context.route('https://memoire-plan.example.test/**', async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': '*', 'access-control-allow-headers': '*' } });
      const respond = (json, status = 200) => route.fulfill({ json, status, headers: { 'access-control-allow-origin': '*', 'content-range': '0-0/*' } });
      if (path === '/auth/v1/user') return respond(identity);
      if (path.endsWith('/rpc/activate_commercial_history')) return respond(stamp);
      if (path.endsWith('/rpc/memoire_get_native_workspace_scope')) {
        if (named && fromPlan) await scopeGate;
        return respond({ data_owner_id: owner, name: 'Fixture workspace' });
      }
      if (path.endsWith('/rpc/memoire_active_data_owner')) return respond(owner);
      if (path.endsWith('/commercial_threads') && storedThread) return respond([storedThread]);
      if (path.endsWith('/rpc/memoire_create_review_follow_up')) {
        assert.equal(req.method(), 'POST');
        const { p_owner, p_guard, p_item } = req.postDataJSON();
        assert.equal(p_owner, login);
        assert.equal(p_guard.id, storedThread.id);
        assert.equal(p_guard.status, 'active');
        assert.equal(p_item.done, false);
        guardedWrites++;
        // A second writer commits after the last read but before this insert.
        return respond('changed');
      }
      if (path.endsWith('/rpc/memoire_review_plan_status')) {
        assert.equal(req.method(), 'GET');
        reviewStatusReads++;
        if (statusUnavailable) return respond({ message: 'Status unavailable' }, 403);
        const scopedOwner = req.headers()['x-memoire-data-workspace'] === workspace ? owner : login;
        const statusRows = reviewWrites.filter(row => row.user_id === scopedOwner).map(row => ({
          item_id: row.id, proposal_id: row.payload.reviewProposal.proposalId, label: row.payload.label,
          plan_date: row.payload.date, completion_status: reviewStatus,
          activity_id: reviewStatus === 'verified_done' ? existing.id : null,
          activity_evidence: reviewStatus === 'verified_done' ? {
            date: existing.activity_date, type: existing.activity_type, summary: existing.summary,
            opportunity_id: linkedOpportunity, opportunity_name: 'Fixture renewal', outcome: reviewOutcome,
            outcome_state: reviewOutcomeState, has_outcome_evidence: hasOutcomeEvidence, pending_follow_up: pendingFollowUp,
          } : null,
        }));
        if (includeExactReviewRow && statusRows[0]?.activity_evidence) {
          const original = statusRows[0];
          statusRows.push({ ...original, item_id: 'exact-review-row', label: 'Follow-up already linked',
            activity_evidence: { ...original.activity_evidence,
              pending_follow_up: { item_id: 'exact-plan-item', date: planDate } } });
        }
        return respond(statusRows);
      }
      if (path.endsWith('/memoire_personal_workspaces')) return respond([{ id: workspace, name: 'Fixture workspace', created_at: stamp }]);
      if (path.endsWith('/user_profiles')) return respond({ id: login, email: user.email, created_at: user.created_at, display_name: 'Fixture operator' });
      if (fromReview && path.endsWith('/opportunities')) {
        assert.equal(req.method(), 'GET');
        const query = new URL(req.url()).searchParams;
        const namedRequest = req.headers()['x-memoire-data-workspace'] === workspace;
        if (hideOpportunity || namedRequest || (!query.has('id') && reviewStatus !== 'verified_done')) return respond([]);
        return respond([{ id: linkedOpportunity, user_id: login, title: 'Fixture renewal', opportunity_name: 'Fixture renewal',
          account_name: 'Fixture account', status: opportunityWon ? 'Won' : 'Active',
          stage: opportunityWon ? 'won' : 'active', created_at: stamp, updated_at: stamp }]);
      }
      if (fromReview && path.endsWith('/opportunity_outcomes')) {
        assert.equal(req.method(), 'GET');
        if (!hasOutcomeEvidence) return respond([]);
        return respond([{ id: 'fixture-retro', user_id: login, payload: { id: 'fixture-retro', opportunityId: linkedOpportunity,
          opportunityName: 'Fixture renewal', accountName: 'Fixture account', outcome: 'Won', outcomeDate: day,
          reasonText: 'Saved opportunity retro.', createdAt: stamp, updatedAt: stamp } }]);
      }
      if (fromReview && path.endsWith('/quotes')) {
        assert.equal(req.method(), 'GET', 'opening a quotation must leave its source unchanged');
        if (req.headers()['x-memoire-data-workspace'] === workspace) return respond([]);
        const quoteUpdatedAt = new Date(Date.parse(stamp) + quoteRevision * 1000).toISOString();
        return respond([{ id: quoteId, user_id: login, updated_at: quoteUpdatedAt, payload: {
          id: quoteId, quoteId: 'MEMOIRE-TEST-01', accountName: 'Fixture account', opportunityId: linkedOpportunity,
          opportunityName: 'Fixture renewal', title: 'Fixture renewal quotation', status: quoteDelivered ? 'Accepted' : 'Sent',
          quoteDate: planDate, validUntil: '', amount: 500, currency: 'USD', poStatus: quoteDelivered ? 'Received' : 'None',
          deliveryStatus: quoteDelivered ? 'Delivered' : 'Not scheduled', paymentStatus: quoteDelivered ? 'Due' : 'Not requested',
          createdAt: stamp, updatedAt: quoteUpdatedAt,
        } }]);
      }
      if (path.endsWith('/commercial_incidents') && incidentResponse && req.headers()['x-memoire-data-workspace'] !== workspace) {
        incidentRequests++;
        const status = await incidentResponse;
        return status === 200 ? respond([]) : respond({ message: 'Fixture evidence unavailable' }, status);
      }
      if (path.endsWith('/plan_items')) {
        if (!fromReview) return respond([{ id: plan.id, payload: completed || plan, updated_at: (completed || plan).updatedAt }]);
        const namedRequest = req.headers()['x-memoire-data-workspace'] === workspace;
        if (req.method() === 'POST') {
          const row = req.postDataJSON();
          assert.match(req.headers().prefer, /resolution=ignore-duplicates/);
          assert.equal(row.user_id, namedRequest ? owner : login);
          assert.equal(row.payload.done, false);
          assert.equal(row.payload.completionActivityId, undefined);
          assert.ok(row.payload.reviewProposal.sourceRecordIds.length);
          reviewWrites.push(row);
          return respond({ id: row.id }, 201);
        }
        if (!namedRequest && legacyReadGate) await legacyReadGate;
        if (!namedRequest && legacyFailure === 'network') return route.abort('internetdisconnected');
        if (!namedRequest && legacyFailure) return respond({ message: 'Legacy Plan lookup unavailable' }, legacyFailure);
        return respond([...(duplicate && !namedRequest ? [duplicate] : []),
          ...(existingFollowUpRecord && !namedRequest ? [existingFollowUpRecord] : []),
          ...(!namedRequest ? legacyFollowUps : []),
          ...reviewWrites.filter(row => row.user_id === (namedRequest ? owner : login))]);
      }
      if (path.endsWith('/sales_activities')) {
        if (fromReview && req.method() !== 'GET') {
          assert.ok(allowFollowUpCapture && req.method() === 'POST', 'Only the explicit Capture save can add an Activity.');
          const payload = req.postDataJSON();
          assert.equal(payload.user_id, login);
          const captured = { ...payload, created_at: stamp, updated_at: stamp };
          capturedFollowUps.push(captured);
          return respond(captured);
        }
        if (req.method() === 'POST') {
          const payload = req.postDataJSON();
          if (freshCapture) {
            assert.equal(payload.user_id, named ? owner : login);
            assert.equal(req.headers()['x-memoire-data-workspace'] === workspace, named);
            createdActivities.push(payload);
          }
          existing = { ...existing, ...payload, created_at: stamp, updated_at: stamp };
          return respond(existing);
        }
        if (fromReview) return respond(hideActivities ? [] : [{ ...existing, user_id: req.headers()['x-memoire-data-workspace'] === workspace ? owner : login }]);
        if (!named && req.headers()['x-memoire-data-workspace'] === workspace) {
          await workspaceDataGate;
          return respond([{ ...existing, id: 'aaaaaaaa-1111-4111-8111-111111111111', user_id: owner, account_name: 'Second workspace account' }]);
        }
        return respond([existing]);
      }
      return respond([]);
    });
    // This browser fixture owns only the synthetic PR-01 API.
    await context.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'fixture_unavailable' } }));
    await context.route('**/api/commercial?resource=plan-completion', async route => {
      const req = route.request();
      assert.equal(req.headers()['x-memoire-data-workspace'], named ? workspace : 'default');
      const payload = req.postDataJSON();
      requests.push(payload);
      assert.equal(payload.planId, plan.id);
      const receiptId = completed?.completionRevision ?? randomUUID();
      completed = { ...plan, done: true, updatedAt: new Date(Date.now() + 1000).toISOString(), doneAt: stamp,
        completionRevision: receiptId, completionActivityId: payload.activityId };
      if (fromPlan && !dropped) {
        dropped = true;
        await firstResponse;
        return route.abort('connectionreset');
      }
      return route.fulfill({ json: { status: 'confirmed', receiptId, committedAt: stamp, transitioned: !fromPlan, record: completed } });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    if (surface === 'Atlas') {
      await checkAtlasReference(page, base, named);
      assert.deepEqual(errors, []);
      return;
    }
    if (fromReview) {
      const draft = page.getByRole('region', { name: 'Review follow-up draft' });
      const followUp = draft.getByRole('textbox', { name: 'Follow-up' });
      const save = draft.getByRole('button', { name: 'Save to Plan' });
      const loadReview = async () => {
        await page.goto(base + '/app/reviews');
        await page.getByText('What this leaves for next week', { exact: true }).click();
        const action = page.getByRole('link', { name: 'Plan follow-up for Fixture account', exact: true }).first();
        await action.waitFor();
        return action;
      };
      await page.setViewportSize({ width: 390, height: 844 });
      if (guardOnly) {
        storedThread = {
          id: randomUUID(), user_id: login, account_name: 'Fixture account', title: 'Fixture account',
          status: 'active', current_money_state: 'none', current_waiting_party: 'customer',
          source_type: 'manual', last_activity_at: stamp, created_at: stamp, updated_at: stamp,
        };
        for (const edit of ['completed','reassigned','at-insert']) {
          storedThread.status = 'active';
          storedThread.current_waiting_party = 'customer';
          storedThread.updated_at = new Date(Date.parse(storedThread.updated_at) + 1000).toISOString();
          const editAction = await loadReview();
          await editAction.press('Enter');
          await followUp.fill('Keep this text on conflict');
          if (edit === 'completed') storedThread.status = 'completed';
          if (edit === 'reassigned') storedThread.current_waiting_party = 'internal';
          if (edit !== 'at-insert') storedThread.updated_at = new Date(Date.parse(storedThread.updated_at) + 1000).toISOString();
          await save.click();
          await draft.getByRole('alert').filter({ hasText: 'source evidence changed' }).waitFor();
          assert.equal(await draft.getByLabel('Your unsaved wording').inputValue(),'Keep this text on conflict');
          assert.equal(reviewWrites.length, 0);
          assert.equal(guardedWrites,edit === 'at-insert' ? 1 : 0);
        }
        assert.deepEqual(errors, []);
        return;
      }
      const action = await loadReview();
      await action.press('Enter');
      await followUp.waitFor();
      assert.equal(await followUp.evaluate(input => document.activeElement === input), true);
      assert.ok(await draft.evaluate(panel => panel.scrollWidth <= panel.clientWidth));
      const original = await followUp.inputValue();
      await draft.getByText('Personal workspace · Proposed', { exact: true }).waitFor();
      await draft.getByText('Commercial thread · Fixture account', { exact: false }).waitFor();
      const defaultDate = await draft.getByLabel('Plan date').inputValue();
      await page.goBack();
      await page.goForward();
      await followUp.waitFor();
      assert.equal(await followUp.inputValue(), original);
      await draft.getByRole('link', { name: 'Cancel draft' }).click();
      await draft.waitFor({ state: 'detached' });
      assert.equal(reviewWrites.length, 0);

      const staleAction = await loadReview();
      hideActivities = true;
      await staleAction.press('Enter');
      await draft.getByRole('alert').filter({ hasText: 'proposal or its source evidence changed' }).waitFor();
      assert.equal(await save.count(), 0);
      assert.equal(reviewWrites.length, 0);
      hideActivities = false;

      const staleBeforeSave = await loadReview();
      await staleBeforeSave.press('Enter');
      await followUp.waitFor();
      await followUp.fill('Unsubmitted wording');
      hideActivities = true;
      await save.click();
      await draft.getByRole('alert').filter({ hasText: 'proposal or its source evidence changed' }).waitFor();
      assert.equal(await draft.getByLabel('Your unsaved wording').inputValue(), 'Unsubmitted wording');
      assert.equal(reviewWrites.length, 0);
      hideActivities = false;

      const switchAction = await loadReview();
      await switchAction.press('Enter');
      await followUp.waitFor();
      await page.setViewportSize({ width: 1440, height: 1000 });
      const switched = page.waitForURL('**/app/today');
      await page.getByLabel('Switch workspace').selectOption(workspace);
      await switched;
      await page.goBack();
      await draft.getByRole('alert').filter({ hasText: 'belongs to another workspace' }).waitFor();
      assert.equal(await followUp.count(), 0);
      assert.equal(reviewWrites.length, 0);

      const returned = page.waitForURL('**/app/today');
      await page.getByLabel('Switch workspace').selectOption('');
      await returned;
      duplicate = { id: 'matching-plan-item', updated_at: stamp, payload: {
        ...plan, id: 'matching-plan-item', label: 'Check a previous follow-up', date: defaultDate,
        linkedAccountName: 'Fixture account',
      } };
      const matchingAction = await loadReview();
      await matchingAction.press('Enter');
      await followUp.fill('Check a previous follow-up');
      await draft.getByRole('alert').filter({ hasText: 'Possible duplicate' }).waitFor();
      assert.ok(await save.isDisabled());
      await followUp.fill('Follow up on the revised terms');
      await draft.getByLabel('Plan date').fill(planDate);
      await save.evaluate(button => { button.click(); button.click(); });
      await draft.waitFor({ state: 'detached' });
      await page.getByRole('checkbox', { name: 'Mark "Follow up on the revised terms" done', exact: true }).waitFor();
      await page.getByText('Planned from Review', { exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get('date'), planDate);
      assert.equal(reviewWrites.length, 1);
      assert.equal(reviewWrites[0].payload.date, planDate);
      assert.equal(reviewWrites[0].payload.linkedAccountName, 'Fixture account');
      assert.equal(requests.length, 0);
      await page.goBack();
      await page.goForward();
      await page.getByRole('checkbox', { name: 'Mark "Follow up on the revised terms" done', exact: true }).waitFor();
      assert.equal(await draft.count(), 0);
      assert.equal(reviewWrites.length, 1);
      const tracking = page.getByRole('region', { name: 'Review follow-ups in Plan' });
      const savedRow = tracking.locator(':scope > ul > li').filter({ hasText: 'Follow up on the revised terms' });
      const openStatus = async () => {
        await page.goto(base + '/app/reviews');
        const summary = page.getByText('What this leaves for next week', { exact: true });
        await summary.waitFor();
        if (!await summary.evaluate(node => node.closest('details').open)) await summary.click();
      };
      await page.goto(base + '/app/reviews');
      await page.getByRole('button', { name: /^Track follow-ups \(/ }).click();
      await page.waitForFunction(() => document.activeElement?.textContent === 'Review follow-ups in Plan');
      await savedRow.getByText(/· Planned$/).waitFor();
      const byStage = name => tracking.getByRole('group', {name: 'Filter review follow-ups'}).getByRole('button', {name, exact: true});
      await byStage('Planned').click();
      assert.equal(await byStage('Planned').getAttribute('aria-pressed'), 'true');
      const search = tracking.getByRole('searchbox', {name: 'Search review follow-ups'});
      await search.fill('terms revised');
      await savedRow.waitFor();
      await byStage('Recorded').click();
      await tracking.getByText('No follow-ups match these filters.').waitFor();
      assert.equal(await savedRow.count(), 0);
      await tracking.getByRole('button', {name: 'Clear filters'}).click();
      assert.equal(await search.inputValue(), '');
      await savedRow.waitFor();
      assert.match(await tracking.getByLabel('Review follow-up status overview').innerText(),
        /1 Planned · 0 Reported · 0 Verified · 0 Confirmed outcomes/);
      await savedRow.getByText('Outcome not yet confirmed', { exact: true }).waitFor();
      const linkedPlan = savedRow.getByRole('link', { name: /^Open in Plan/ });
      const href = new URL(await linkedPlan.getAttribute('href'), base);
      assert.equal(href.searchParams.get('planItem'), reviewWrites[0].id);
      assert.equal(href.searchParams.get('date'), planDate);
      const alreadyPlanned = page.getByRole('link', { name: 'Already in Plan for Fixture account', exact: true });
      assert.equal(await alreadyPlanned.getAttribute('href'), await linkedPlan.getAttribute('href'));
      await linkedPlan.press('Enter');
      await page.waitForFunction(() => document.activeElement?.id === 'focused-plan-item');
      assert.match(await page.locator('#focused-plan-item').innerText(), /Follow up on the revised terms/);

      reviewStatus = 'reported_done';
      await openStatus();
      await byStage('Needs proof').click();
      await savedRow.getByText(/· Reported Done$/).waitFor();
      assert.equal(await savedRow.getByText(/Verified Done/).count(), 0);
      assert.equal(await savedRow.getByRole('link', { name: /^View linked Activity/ }).count(), 0);
      assert.equal(await savedRow.getByText('Verified Activity', { exact: true }).count(), 0);
      reviewStatus = 'verified_done';
      await openStatus();
      await byStage('Check outcome').click();
      await savedRow.getByText(/· Verified Done$/).waitFor();
      assert.match(await tracking.getByLabel('Review follow-up status overview').innerText(),
        /0 Planned · 0 Reported · 1 Verified · 0 Confirmed outcomes/);
      assert.equal(await savedRow.getByRole('navigation', { name: /Other follow-up actions for/ }).count(), 1);
      await savedRow.getByText('Verified Activity', { exact: true }).waitFor();
      await savedRow.getByText('Existing fixture call', { exact: true }).waitFor();
      await savedRow.getByText(/· Call$/).waitFor();
      await savedRow.getByText('Outcome not yet confirmed', { exact: true }).waitFor();
      await savedRow.getByText(/No outcome has been recorded/).waitFor();
      const related = savedRow.getByRole('link', { name: /^Open related opportunity/ });
      await related.press('Enter');
      await page.waitForURL(url => url.pathname === '/app/opportunities' && url.searchParams.get('opportunityId') === linkedOpportunity);
      const quoteLink = page.getByRole('link', { name: 'Open quotation', exact: true });
      const statusField = page.getByRole('dialog', { name: 'Opportunity details' })
        .getByText('Status', { exact: true }).locator('xpath=parent::label').locator('select');
      await statusField.selectOption('Won');
      assert.equal(await page.getByRole('link', { name: 'Open order checkpoints', exact: true }).count(), 0);
      await quoteLink.press('Enter');
      await page.waitForURL(url => url.pathname === '/app/quotes' && url.searchParams.get('quoteId') === quoteId);
      const quoteDrawer = page.getByRole('dialog', { name: 'Edit quote' });
      await quoteDrawer.waitFor();
      assert.equal(await quoteDrawer.getByLabel('Quote title').inputValue(), 'Fixture renewal quotation');

      opportunityWon = true;
      await openStatus();
      await related.press('Enter');
      await page.getByRole('link', { name: 'Open order checkpoints', exact: true }).press('Enter');
      await page.waitForURL(url => url.pathname === '/app/revenue' && url.searchParams.get('orderId') === linkedOpportunity);
      await page.waitForFunction(() => document.activeElement?.tagName === 'TR'
        && document.activeElement.textContent.includes('Fixture renewal'));

      quoteDelivered = true;
      quoteRevision++;
      await openStatus();
      await related.press('Enter');
      const collectionLink = page.getByRole('link', { name: 'Open collection record', exact: true });
      await collectionLink.waitFor();
      assert.equal(new URL(await collectionLink.getAttribute('href'), base).searchParams.get('orderId'), linkedOpportunity);
      await collectionLink.press('Enter');
      await page.getByRole('tab', { name: 'Collections' }).waitFor();
      await page.getByRole('listitem').filter({ has: page.getByRole('button', { name: /MEMOIRE-TEST-01.*Fixture renewal/ }) })
        .getByRole('columnheader', { name: 'Outstanding', exact: true }).waitFor();
      quoteDelivered = false;
      quoteRevision++;
      opportunityWon = false;

      reviewOutcomeState = 'open';
      await openStatus();
      await savedRow.getByText('Capture a follow-up when you have a new update.', { exact: true }).waitFor();
      const legacyNotice = tracking.getByText('Possible follow-ups could not be checked.', { exact: true });
      assert.equal(await legacyNotice.count(), 0);
      assert.equal(await savedRow.getByText('Possible existing follow-up', { exact: true }).count(), 0);
      includeExactReviewRow = true;
      legacyFailure = 503;
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await legacyNotice.waitFor();
      const exactRow = tracking.locator(':scope > ul > li').filter({ hasText: 'Follow-up already linked' });
      await exactRow.getByRole('link', { name: /^Open existing follow-up Plan item/ }).waitFor();
      await savedRow.getByRole('link', { name: /^Capture a follow-up Activity/ }).waitFor();
      assert.equal(await savedRow.getByText('Capture a follow-up when you have a new update.').count(), 0);
      const retryLegacy = tracking.getByRole('button', { name: 'Retry possible follow-ups', exact: true });
      legacyFailure = 403;
      await retryLegacy.press('Enter');
      await legacyNotice.waitFor();
      assert.equal(await exactRow.getByRole('link', { name: /^Open existing follow-up Plan item/ }).count(), 1);
      legacyFailure = 'network';
      const failedLegacy = page.waitForEvent('requestfailed', request => new URL(request.url()).pathname.endsWith('/plan_items'));
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await failedLegacy;
      await legacyNotice.waitFor();
      legacyFailure = undefined;
      includeExactReviewRow = false;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await savedRow.getByText('Capture a follow-up when you have a new update.', { exact: true }).waitFor();
      assert.equal(await legacyNotice.count(), 0);
      legacyFailure = 503;
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await legacyNotice.waitFor();
      legacyFailure = undefined;
      await retryLegacy.click();
      await savedRow.getByText('Capture a follow-up when you have a new update.', { exact: true }).waitFor();
      assert.equal(await legacyNotice.count(), 0);

      for (const [id, label, options] of [
        ['legacy-renewal', 'Call about Fixture renewal', {}],
        ['legacy-pricing', 'Send pricing for Fixture renewal', {}],
        ['legacy-deleted', 'Send samples for Fixture renewal', { __deleted: true }],
        ['legacy-completed', 'Discuss Fixture renewal', { done: true }],
      ]) {
        legacyFollowUps.push({ id, updated_at: stamp,
          payload: { ...plan, id, label, linkedAccountName: 'Fixture account.', ...options } });
      }
      pendingFollowUp = { item_id: 'existing-outcome-follow-up', date: planDate };
      existingFollowUpRecord = { id: pendingFollowUp.item_id, updated_at: stamp,
        payload: { ...plan, id: pendingFollowUp.item_id, label: 'Existing outcome follow-up' } };
      await openStatus();
      await savedRow.getByText('The linked opportunity is still open.', { exact: true }).waitFor();
      assert.equal(await savedRow.getByText('Possible existing follow-up').count(), 0);
      assert.equal(await savedRow.getByRole('link', { name: /^Capture a follow-up Activity/ }).count(), 0);
      await savedRow.getByRole('link', { name: /^Open existing follow-up Plan item/ }).press('Enter');
      await page.waitForFunction(() => document.activeElement?.id === 'focused-plan-item');
      assert.match(await page.locator('#focused-plan-item').innerText(), /Existing outcome follow-up/);
      pendingFollowUp = null;
      existingFollowUpRecord.updated_at = new Date(Date.parse(stamp) + 1000).toISOString();
      existingFollowUpRecord.payload = { ...existingFollowUpRecord.payload, done: true, updatedAt: existingFollowUpRecord.updated_at };
      await openStatus();
      await savedRow.getByText('Possible existing follow-up', { exact: true }).waitFor();
      await savedRow.getByText(/Multiple Plan items could match/).waitFor();
      assert.equal(await savedRow.getByRole('link', { name: /Send samples for|Discuss Fixture/ }).count(), 0);
      await savedRow.getByRole('link', { name: /^Call about Fixture renewal/ }).press('Enter');
      await page.waitForFunction(() => document.activeElement?.id === 'focused-plan-item');
      assert.match(await page.locator('#focused-plan-item').innerText(), /Call about Fixture renewal/);
      await openStatus();
      await savedRow.getByRole('link', { name: /^Capture a follow-up Activity/ }).press('Enter');
      await page.waitForURL(url => url.pathname === '/app/capture' && url.searchParams.get('opportunityId') === linkedOpportunity);
      await page.getByText('What happened?', { exact: true }).waitFor();
      await page.waitForFunction(() =>
        document.querySelector('input[placeholder="Deal or project name"]')?.value === 'Fixture renewal');
      assert.equal(await page.getByPlaceholder("Your customer's company").inputValue(), 'Fixture account');
      assert.equal(capturedFollowUps.length, 0);
      allowFollowUpCapture = true;
      await page.getByText('What happened?', { exact: true }).locator('xpath=ancestor::label').locator('textarea')
        .fill('Discussed revised terms with the customer.');
      await page.getByRole('button', { name: 'Save Quick Capture', exact: true }).click();
      const returnToReview = page.getByRole('link', { name: 'Return to Review follow-up' });
      const dismissCaptureReview = page.getByRole('button', { name: 'Not now', exact: true });
      await returnToReview.or(dismissCaptureReview).first().waitFor();
      if (await dismissCaptureReview.first().isVisible()) await dismissCaptureReview.click();
      await returnToReview.click();
      await page.waitForFunction(() => document.activeElement?.textContent === 'Follow up on the revised terms');
      assert.equal(capturedFollowUps.length, 1);
      assert.equal(capturedFollowUps[0].linked_opportunity_id, linkedOpportunity);
      assert.equal(reviewWrites.length, 1);
      allowFollowUpCapture = false;

      reviewOutcomeState = 'conflicting';
      hasOutcomeEvidence = true;
      await openStatus();
      await savedRow.getByText(/outcome records disagree/).waitFor();
      assert.equal(await savedRow.getByText(/Confirmed opportunity outcome/).count(), 0);
      await savedRow.getByRole('link', { name: /^Review existing outcome evidence/ }).press('Enter');
      await page.getByRole('heading', { name: 'Outcome evidence', exact: true }).waitFor();
      await page.getByText('Saved opportunity retro.', { exact: true }).waitFor();
      await page.waitForFunction(() => document.activeElement?.textContent === 'Outcome evidence');

      await openStatus();
      hideOpportunity = true;
      await savedRow.getByRole('link', { name: /^Open related opportunity/ }).press('Enter');
      await page.getByRole('alert').filter({ hasText: 'The linked opportunity is unavailable' }).waitFor();
      const retryLookup = page.getByRole('button', { name: 'Retry opportunity lookup' });
      await retryLookup.click();
      await page.getByRole('alert').filter({ hasText: 'The linked opportunity is unavailable' }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Close opportunity details' }).count(), 0);
      await page.goBack();
      await page.waitForURL('**/app/reviews');
      await openStatus();
      await savedRow.getByRole('link', { name: /^Open related opportunity/ }).press('Enter');
      await page.getByRole('alert').filter({ hasText: 'The linked opportunity is unavailable' }).waitFor();
      hideOpportunity = false;
      await retryLookup.click();
      await page.getByRole('button', { name: 'Close opportunity details' }).waitFor();
      await openStatus();
      hideOpportunity = true;
      await savedRow.getByRole('link', { name: /^Open related opportunity/ }).press('Enter');
      await page.getByRole('alert').filter({ hasText: 'The linked opportunity is unavailable' }).waitFor();
      await page.getByRole('link', { name: 'Back to Review', exact: true }).click();
      await page.waitForURL('**/app/reviews');
      hideOpportunity = false;

      reviewOutcomeState = 'recorded';
      reviewOutcome = { result: 'Won', date: '2026-01-01', reason: 'Superseded evidence' };
      await openStatus();
      await savedRow.getByText(/predates the verified Activity/).waitFor();
      assert.equal(await savedRow.getByText(/Confirmed opportunity outcome/).count(), 0);
      reviewOutcome = { result: 'Won', date: day, reason: 'Customer signed the renewal.' };
      await page.setViewportSize({ width: 390, height: 844 });
      await openStatus();
      await byStage('Recorded').click();
      await savedRow.getByText(/Confirmed opportunity outcome · Won/).waitFor();
      assert.match(await tracking.getByLabel('Review follow-up status overview').innerText(), /1 Confirmed outcomes/);
      await savedRow.getByText('Customer signed the renewal.', { exact: true }).waitFor();
      assert.ok(await tracking.evaluate(panel => panel.scrollWidth <= panel.clientWidth));
      const linkedEvidence = savedRow.getByRole('link', { name: /^View linked Activity/ });
      await linkedEvidence.press('Enter');
      await page.waitForURL(url => url.searchParams.get('activityId') === existing.id && url.searchParams.get('view') === 'history');
      await page.getByRole('dialog').waitFor();
      await openStatus();
      await savedRow.getByText(/Confirmed opportunity outcome · Won/).waitFor();
      hideActivities = true;
      await savedRow.getByRole('link', { name: /^View linked Activity/ }).press('Enter');
      await page.getByRole('alert').filter({ hasText: 'Linked Activity is unavailable in this workspace.' }).waitFor();
      assert.equal(await page.getByRole('dialog').count(), 0);
      await page.getByRole('link', { name: 'Back to Review', exact: true }).click();
      await page.waitForURL('**/app/reviews');
      hideActivities = false;
      reviewStatus = 'reported_done';
      await openStatus();
      await savedRow.getByText(/· Reported Done$/).waitFor();
      await savedRow.getByText('Outcome not yet confirmed', { exact: true }).waitFor();
      assert.equal(await savedRow.getByText('Existing fixture call', { exact: true }).count(), 0);
      assert.equal(await savedRow.getByRole('link', { name: /^Open related opportunity/ }).count(), 0);
      reviewStatus = 'verified_done';
      await page.setViewportSize({ width: 1440, height: 1000 });
      reviewOutcomeState = 'open';
      reviewOutcome = null;
      legacyFailure = 503;
      await openStatus();
      await legacyNotice.waitFor();
      statusUnavailable = true;
      await retryLegacy.click();
      await tracking.getByRole('alert').filter({ hasText: 'Plan status unavailable' }).waitFor();
      assert.equal(await savedRow.count(), 0);
      assert.equal(await legacyNotice.count(), 0);
      assert.equal(await page.getByRole('link', { name: /^Plan follow-up/ }).count(), 0);
      statusUnavailable = false;
      legacyFailure = undefined;
      await tracking.getByRole('button', { name: 'Retry Plan status' }).click();
      await savedRow.getByText(/· Verified Done$/).waitFor();
      await savedRow.getByText('Possible existing follow-up', { exact: true }).waitFor();

      reviewOutcomeState = 'open';
      reviewOutcome = null;
      legacyReadGate = new Promise(resolve => { releasePlanStatus = resolve; });
      const oldStatus = page.waitForRequest(req => req.method() === 'GET' && new URL(req.url()).pathname.endsWith('/plan_items'));
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await oldStatus;
      await tracking.getByText('Checking possible follow-ups…').waitFor();
      const readsWhilePending = reviewStatusReads;
      await page.evaluate(() => {
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('focus'));
      });
      assert.equal(reviewStatusReads, readsWhilePending);
      const statusSwitch = page.waitForURL('**/app/today');
      await page.getByLabel('Switch workspace').selectOption(workspace);
      await statusSwitch;
      await page.getByLabel('Switch workspace').waitFor();
      await openStatus();
      await page.getByRole('link', { name: /^Plan follow-up/ }).first().waitFor();
      releasePlanStatus();
      assert.equal(await savedRow.count(), 0);
      assert.equal(await page.getByText('Possible existing follow-up', { exact: true }).count(), 0);
      assert.equal(reviewWrites.length, 1);
      assert.deepEqual(errors, []);
      console.log('Review verified: possible legacy matches, duplicate warning, scoped delayed reads, and return after explicit Capture save.');
      return;
    } else if (freshCapture) {
      await page.setViewportSize({width: named ? 390 : 1440, height: 900});
      await page.goto(base + '/app/timeline?view=upcoming');
      await page.getByRole('checkbox', {name: 'Mark "Call the fixture account" done', exact: true}).click();
      const drawer = page.getByRole('dialog', {name: /Record Call the fixture account/});
      await drawer.getByLabel(/How it happened/).selectOption('Desk work');
      await drawer.getByLabel('What happened').fill('Reviewed pricing assumptions before the call.');
      await drawer.getByRole('button', {name:'Capture and mark done'}).evaluate(node => { node.click(); node.click(); });
      await drawer.waitFor({state:'detached'});
      await page.getByRole('checkbox', {name: 'Mark "Call the fixture account" not done', exact: true}).waitFor();
      assert.equal(createdActivities.length, 1);
      assert.equal(requests.length, 1);
      assert.equal(requests[0].activityId, createdActivities[0].id);
      assert.notEqual(requests[0].activityId, activityId);
      assert.equal(requests[0].expectedUpdatedAt, plan.updatedAt);
      assert.ok(completed.completionRevision);
      assert.equal(completed.completionActivityId, createdActivities[0].id);
      assert.deepEqual(errors, []);
      console.log((named ? 'Named' : 'Default') + ' Plan creation verified with one Activity and one receipt.');
      return;
    } else if (fromPlan) {
      await page.goto(base + '/app/timeline?view=upcoming');
      const box = page.getByRole('checkbox', { name: 'Mark "Call the fixture account" done', exact: true });
      if (named) {
        await page.getByText('Opening workspace…', { exact: true }).waitFor();
        assert.equal(await box.count(), 0);
        assert.equal(await page.getByText('Some saved Plan completions could not be read.', { exact: false }).count(), 0);
        releaseScope();
      }
      await box.waitFor();
      await checkSwitcher(page, 'Memoire');
      assert.equal(await page.evaluate(key => localStorage.getItem(key), corruptKey), '{unreadable');
      await page.getByText('Some saved Plan completions could not be read.', { exact: false }).waitFor();
      await box.click().catch(async error => { console.error((await page.locator('body').innerText()).slice(-3000)); throw error; });
      await page.getByLabel('Activity entry').selectOption(activityId);
      await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, value: false }));
      await page.getByRole('button', { name: 'Link and mark done', exact: true }).click();
      await page.getByText('1 Plan completion waiting for workspace confirmation.').waitFor();
      await page.getByText('Completion saved on this device, waiting for workspace confirmation.', { exact: true }).waitFor();
      await page.getByRole('dialog').getByRole('button', { name: 'Not now', exact: true }).click();
      assert.equal(requests.length, 0);
      assert.equal(await box.count(), 1);
      const attempt = page.waitForRequest('**/api/commercial?resource=plan-completion');
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
        window.dispatchEvent(new Event('online'));
      });
      await attempt;
      assert.equal(await box.count(), 1);
      const checking = page.getByRole('button', { name: 'Checking…', exact: true });
      await checking.waitFor();
      assert.ok(await checking.isDisabled());
      const lost = page.waitForEvent('requestfailed', request => request.url().includes('resource=plan-completion'));
      releaseResponse();
      await lost;
      await page.getByRole('button', { name: 'Retry', exact: true }).click();
      await page.getByRole('checkbox', { name: 'Mark "Call the fixture account" not done', exact: true }).waitFor();
      assert.deepEqual(requests[0], requests[1]);
      assert.equal(await page.evaluate(key => localStorage.getItem(key), corruptKey), '{unreadable');
      const completions = requests.length;
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(base + '/app/reviews');
      await page.getByText('What this leaves for next week', { exact: true }).click();
      const attention = page.getByRole('region', { name: 'Commercial attention' });
      const why = attention.getByRole('button', { name: 'Why am I seeing this?' }).first();
      await why.focus();
      await page.keyboard.press('Enter');
      await attention.getByText('Review proposal', { exact: true }).waitFor();
      await attention.getByText(named ? 'Fixture workspace' : 'Personal workspace', { exact: true }).waitFor();
      await attention.getByText('Suggested for human review', { exact: true }).waitFor();
      await attention.getByText('Commercial thread · Fixture account', { exact: false }).waitFor();
      assert.equal(await why.getAttribute('aria-expanded'), 'true');
      assert.ok(await attention.evaluate(el => el.scrollWidth <= el.clientWidth));
      await page.keyboard.press('Space');
      assert.equal(await attention.getByText('Review proposal', { exact: true }).count(), 0);
      assert.equal(await why.getAttribute('aria-expanded'), 'false');
      if (!named) {
        const failure = attention.getByRole('alert').filter({ hasText: 'Incident responses could not be loaded' });
        const retry = attention.getByRole('button', { name: 'Retry evidence', exact: true });
        const retrying = attention.getByRole('button', { name: 'Retrying evidence…', exact: true });
        const holdIncidents = () => {
          incidentResponse = new Promise(resolve => { releaseIncidents = resolve; });
          return page.waitForRequest(req => new URL(req.url()).pathname.endsWith('/commercial_incidents'));
        };
        const reopenFixtureReview = async () => {
          await page.goto(base + '/app/reviews');
          await page.getByText('What this leaves for next week', { exact: true }).click();
          await failure.waitFor();
        };
        incidentResponse = Promise.resolve(403);
        await reopenFixtureReview();
        const retryUrl = page.url();
        const previousRequests = incidentRequests;
        const failedRetry = holdIncidents();
        await retry.evaluate(button => { button.click(); button.click(); });
        await failedRetry;
        await retrying.waitFor();
        assert.ok(await retrying.isDisabled());
        releaseIncidents(403);
        await failure.waitFor();
        assert.equal(incidentRequests, previousRequests + 1);
        assert.equal(page.url(), retryUrl);

        const recovering = holdIncidents();
        await retry.press('Enter');
        await recovering;
        await retrying.waitFor();
        releaseIncidents(200);
        await retrying.waitFor({ state: 'detached' });
        assert.equal(await failure.count(), 0);
        assert.equal(page.url(), retryUrl);
        assert.equal(incidentRequests, previousRequests + 2);
        await why.press('Enter');
        await attention.getByText('Review proposal', { exact: true }).waitFor();
        await attention.getByText('Commercial thread · Fixture account', { exact: false }).waitFor();

        incidentResponse = Promise.resolve(403);
        await reopenFixtureReview();
        const staleRetry = holdIncidents();
        await retry.click();
        await staleRetry;
        await retrying.waitFor();
        await page.setViewportSize({ width: 1440, height: 1000 });
        const switched = page.waitForURL('**/app/today');
        await page.getByLabel('Switch workspace').selectOption(workspace);
        await switched;
        await page.getByLabel('Switch workspace').waitFor();
        await page.goto(base + '/app/reviews');
        await page.getByText('What this leaves for next week', { exact: true }).click();
        await attention.getByText('Fixture workspace', { exact: true }).waitFor();
        await attention.getByText('Loading workspace evidence…', { exact: true }).waitFor();
        assert.equal(await attention.getByText('Review proposal', { exact: true }).count(), 0);
        assert.equal(await attention.getByText('Commercial thread · Fixture account', { exact: false }).count(), 0);
        releaseIncidents(403);
        releaseWorkspaceData();
        const namedProposal = attention.getByRole('button', { name: 'Why am I seeing this?' }).first();
        await namedProposal.press('Enter');
        await attention.getByText('Commercial thread · Second workspace account', { exact: false }).waitFor();
        assert.equal(await attention.getByText('Commercial thread · Fixture account', { exact: false }).count(), 0);
        assert.equal(await failure.count(), 0);
        assert.equal(await retry.count(), 0);
      }
      assert.equal(requests.length, completions);
    } else {
      await page.goto(base + '/app/capture?mode=quick&account=Fixture%20account');
      await page.getByLabel('Activity date', { exact: true }).fill(planDate);
      await page.locator('label').filter({ hasText: 'What happened?' }).locator('textarea').fill('Completed the scheduled account call.')
        .catch(async error => { console.error((await page.locator('body').innerText()).slice(-2500)); throw error; });
      await page.getByRole('button', { name: 'Save Quick Capture', exact: true }).click();
      await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, value: false }));
      await page.getByRole('button', { name: 'Mark done', exact: true }).click();
      const pendingCapture = page.getByText('Plan completion saved on this device, waiting for workspace confirmation.', { exact: true });
      await pendingCapture.waitFor();
      await page.evaluate(async record => {
        window.dispatchEvent(new CustomEvent('memoire:plan-completion-changed', { detail: { status: 'confirmed', record } }));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, { ...plan, id: 'unrelated-plan', label: 'Unrelated completion', done: true, completionActivityId: existing.id });
      assert.equal(await pendingCapture.isVisible(), true);
      assert.equal(await page.getByRole('link', { name: 'View linked activity' }).count(), 0);
      assert.equal(requests.length, 0);
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
        window.dispatchEvent(new Event('online'));
      });
      await page.getByText('Plan completion confirmed.', { exact: true }).waitFor();
      assert.equal(requests.length, 1);
      const activityHref = '/app/timeline?view=history&activityId=' + existing.id;
      assert.equal(await page.getByRole('link', { name: 'View linked activity' }).getAttribute('href'), activityHref);
      const planLink = page.getByRole('link', { name: 'Review in Plan' });
      assert.equal(await planLink.getAttribute('href'), '/app/timeline?view=upcoming&date=' + planDate + '&planItem=' + plan.id);
      await planLink.click();
      await page.waitForFunction(() => document.activeElement?.id === 'focused-plan-item');
      await page.getByRole('checkbox', { name: 'Mark "Call the fixture account" not done', exact: true }).waitFor();
      const linkedActivity = page.getByRole('link', { name: 'View activity', exact: true }).and(page.locator(`a[href="${activityHref}"]`));
      await linkedActivity.click();
      await page.waitForURL(url => url.searchParams.get('activityId') === existing.id && url.searchParams.get('view') === 'history');
    }
    assert.equal(completed.completionActivityId, existing.id);
    assert.deepEqual(errors, []);
    console.log((named ? 'Named ' : 'Default ') + surface + ' browser path confirmed with the original Activity ID.');
  } finally {
    releasePlanStatus?.();
    releaseIncidents?.(403);
    releaseScope();
    releaseWorkspaceData();
    await context.close();
  }
}

// Exercise the real app and Supabase client without reaching a hosted identity provider.
async function checkEnexiaLogin() {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  const org = 'aaaabbbb-0000-4000-8000-000000000001';
  const starts = [], exchanges = [], direct = [];
  try {
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === 'https://saml.example.test') {
        return route.fulfill({ status: 302, headers: { Location: base + '/enexia/callback?code=synthetic-code' } });
      }
      if (url.origin !== base) {
        if (url.pathname.startsWith('/auth/v1/')) direct.push(url.pathname);
        return route.abort();
      }
      if (url.pathname === '/api/commercial') {
        switch (url.searchParams.get('resource')) {
          case 'enexia-directory':
            return route.fulfill({ json: { organizations: [{ id: org, name: 'Example Lab' }] } });
          case 'enexia-start':
            starts.push(request.postDataJSON());
            return route.fulfill({ json: { url: 'https://saml.example.test/login' } });
          case 'enexia-exchange':
            exchanges.push(request.postDataJSON());
            return route.fulfill({ status: 403, json: { error: 'denied' } });
        }
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.goto(base + '/login');
    await page.getByRole('button', { name: 'Continue with Example Lab SSO' }).click();
    const denied = page.getByRole('alert').filter({ hasText: 'Sign-in could not be completed' });
    await denied.waitFor();
    assert.deepEqual(starts, [{ organizationId: org }]);
    assert.deepEqual(exchanges, [{ code: 'synthetic-code' }]);
    assert.equal(page.url(), base + '/enexia/callback');
    await page.goto(base + '/enexia/callback?code=invalid-code#access_token=blocked&refresh_token=blocked');
    await denied.waitFor();
    assert.equal(page.url(), base + '/enexia/callback');
    assert.equal(exchanges.length, 1);
    assert.deepEqual(direct, []);
    assert.equal(await page.evaluate(() => localStorage.getItem('memoire.supabase.auth')), null);
    console.log('Enexia login selection, one exchange, callback scrubbing and denied membership verified.');
  } finally {
    await context.close();
  }
}

const outDir = await mkdtemp(join(tmpdir(), 'memoire-plan-browser-'));
let server;
try {
  // Serve immutable assets so Vite's dev dependency optimizer cannot replace
  // modules or reload the page while Chrome is bootstrapping a workspace.
  const config = { configFile: false, envDir: false, build: { outDir } };
  await build({ ...config, plugins: [react()], logLevel: 'warn' });
  server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } });
  base = server.resolvedUrls.local[0].replace(/\/$/, '');
  browser = await chromium.launch(process.argv.includes('--system-chrome') ? { channel: 'chrome' } : {});
  await checkEnexiaLogin();
  await scenario(false, 'Atlas');
  await scenario(true, 'Atlas');
  for (let iteration = 0; iteration < repeat; iteration++) {
    for (const named of [false, true]) {
      await scenario(named, "Plan");
      await scenario(named, "Capture");
      await scenario(named, 'New activity');
    }
    await scenario(false, 'Review', true);
    await scenario(false, 'Review');
  }
} finally {
  await browser?.close();
  await server?.close();
  await rm(outDir, { recursive: true, force: true });
}
