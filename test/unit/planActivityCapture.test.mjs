import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlanBoard, createPersonalPlanRecord, createPlanItemToggleRecord } from '../../src/utils/weeklyPlan.ts';
import { planItemDoneRecord } from '../../src/utils/capturePlanReconciliation.ts';
import {
  buildPlanCompletionActivity, findPlanCompletionActivity, planCompletionActivityDate, planCompletionActivityId,
} from '../../src/utils/planCompletionLog.ts';
import {
  planCaptureContext, planCaptureDateProblem, planCaptureOptions, resolvePlanCapture,
} from '../../src/utils/planActivityCapture.ts';

const today = '2026-12-24';
const earlier = '2026-12-22';
const accountName = 'Fictional Redwood University';
const scanner = { id: 'scanner', opportunityName: 'Scanner qualification', accountName, status: 'Active' };
const renewal = { ...scanner, id: 'renewal', opportunityName: 'Microscope renewal' };
const deals = [renewal, scanner];
const quote = { id: 'q1', quoteId: 'SCANNER-01', opportunityId: scanner.id, accountName };
const plan = {
  ...createPersonalPlanRecord({
    label: 'Check quote SCANNER-01', date: '2026-12-25', linkedAccountName: accountName,
    linkedOpportunityId: scanner.id, source: 'user',
  }),
  reviewProposal: { proposalId: 'q1:expiring', sourceRecordIds: ['q1'] },
};
const item = buildPlanBoard({
  periodType: 'month', anchorDate: new Date(2026, 11, 24), today, records: [plan],
  opportunities: deals, activities: [], obligations: [],
}).days.flatMap(day => day.items).find(row => row.id === plan.id);
const existing = {
  id: 'a1', activityDate: earlier, accountName, linkedOpportunityId: scanner.id, linkStatus: 'Linked',
  activityChannel: 'Phone call', stakeholderName: 'Mai', summary: 'Mai asked for a revised scope.',
};

test('the focused plan resolves its saved deal without implying that its planned action happened', () => {
  const context = planCaptureContext(item, plan, [quote], deals, false);
  assert.equal(context.deal, scanner);
  assert.equal(context.quote, quote);
  assert.equal(item.done, false);
  assert.equal(planCompletionActivityDate(item, today), today);
  const input = { item, opportunities: deals, activityDate: earlier, channel: 'Phone call' };
  assert.equal(buildPlanCompletionActivity({ ...input, note: '', person: { name: 'Mai' } }), null);
  assert.equal(buildPlanCompletionActivity({ ...input, note: existing.summary, person: null }), null);
  const log = buildPlanCompletionActivity({ ...input, note: existing.summary, person: { name: 'Mai' } });
  assert.equal(log.link.linkedOpportunityId, scanner.id);
  assert.equal(log.link.linkedAccountName, accountName);
  assert.equal(log.activity.activityDate, earlier);
  assert.equal(log.activity.summary, existing.summary);
  assert.equal(log.activity.stakeholderName, 'Mai');
  assert.equal(plan.done, false);
});

test('removed, ambiguous or re-linked quotes and cross-workspace records fail closed', () => {
  for (const [record, quotes, opportunities] of [
    [plan, [], deals], [plan, [quote, quote], deals], [plan, [quote], [...deals, scanner]],
    [plan, [quote], [renewal]], [plan, [{ ...quote, opportunityId: renewal.id }], deals],
    [plan, [{ ...quote, accountName: 'Another account' }], deals],
    [plan, [{ ...quote, __deleted: true }], deals], [plan, [{ ...quote, isSample: true }], deals],
    [{ ...plan, source: 'demo' }, [quote], deals], [plan, [quote], [{ ...scanner, source: 'demo' }]],
    [{ ...plan, linkedOpportunityId: renewal.id }, [quote], deals],
    [{ ...plan, reviewProposal: { ...plan.reviewProposal, sourceRecordIds: ['q1', 'q2'] } }, [quote], deals],
  ]) assert.match(planCaptureContext(item, record, quotes, opportunities, false).error, /changed/);
  assert.equal(planCaptureContext(item, plan, [{ ...quote, status: 'Accepted' }], deals, false).deal, scanner);
});

test('selecting the real date offers only the correct workspace, account and linked opportunity', () => {
  const rows = [
    existing, { ...existing, id: 'a2', linkedOpportunityId: renewal.id },
    { ...existing, id: 'a3', linkStatus: 'Unlinked', linkedOpportunityId: '' },
    { ...existing, id: 'a4', accountName: 'Another account' },
    { ...existing, id: 'a5', activityChannel: 'Out of office' },
    { ...existing, id: 'a6', linkStatus: 'Suggested' },
    { ...existing, id: 'a7', source: 'demo' }, { ...existing, id: 'a8', isSample: true },
  ];
  assert.deepEqual(planCaptureOptions(item, rows, deals, today, today, false, quote), []);
  assert.deepEqual(planCaptureOptions(item, rows, deals, earlier, today, false, quote), [existing]);
  assert.deepEqual(planCaptureOptions(item, rows, deals, earlier, today, true, quote), rows.slice(-2));
  for (const date of ['', '2026-02-29', '2026-12-25']) {
    assert.ok(planCaptureDateProblem(date, today));
    assert.deepEqual(planCaptureOptions(item, [{ ...existing, activityDate: date }], deals, date, today, false, quote), []);
  }
});

test('linking is an explicit choice and a stale selection can never produce a new Activity', () => {
  assert.equal(resolvePlanCapture(undefined, undefined, [existing]).create, true);
  assert.equal(resolvePlanCapture(existing.id, undefined, [existing]).activity, existing);
  assert.ok(resolvePlanCapture(existing.id, undefined, []).error);
  assert.ok(resolvePlanCapture(existing.id, { ...existing, id: 'a2' }, [existing]).error);
  assert.ok(resolvePlanCapture(undefined, undefined, [], existing.id).error);
  assert.ok(resolvePlanCapture(undefined, existing, []).error);
});

test('a retry before the Plan receipt and a later reopen reuse the saved Activity ID', async () => {
  const log = buildPlanCompletionActivity({
    item, opportunities: deals, note: existing.summary, person: { name: 'Mai' }, activityDate: earlier,
  });
  const id = await planCompletionActivityId('owner', plan.id);
  const activity = { ...log.activity, ...log.link, id, linkStatus: 'Linked' };
  const done = planItemDoneRecord(item, [plan], { activityId: id });
  const reopened = createPlanItemToggleRecord(item, false, [done]);
  for (const record of [plan, done, reopened]) {
    const linked = findPlanCompletionActivity(item, [activity], record);
    assert.equal(resolvePlanCapture(id, linked, [], record.completionActivityId).activity, activity);
  }
  assert.equal(plan.done, false);
  assert.equal(reopened.done, false);
});
