import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCommercialJourneySnapshot, formatJourneyCommitment } from '../src/utils/commercialJourney.ts';
import { buildMoneyFlow } from '../src/utils/moneyFlow.ts';
import { buildOrderBook } from '../src/utils/orderToCash.ts';

const today = '2026-07-09';

function makeOpportunity(patch = {}) {
  return {
    id: 'opp-1', accountName: 'Apex Labs', opportunityName: 'Validation', stage: 'Negotiation',
    estimatedValue: 100_000_000, currency: 'VND', expectedClosePeriod: '', productOrSolution: '',
    decisionMaker: '', budgetOwner: '', procurementPath: '', technicalCriteria: '',
    nextAction: 'Send revised quote', nextActionDate: '2026-07-12', evidence: 'Budget approved.',
    missingContext: '', objectionDebt: 'Lead time concern',
    forecastEvidenceCategory: 'Defensible', decisionRecommendation: 'Defend',
    status: 'Active', createdAt: '2026-06-01T00:00:00.000Z', updatedAt: '', storageMode: 'local',
    ...patch,
  };
}

function makeActivity(patch = {}) {
  return {
    id: `a-${Math.random().toString(36).slice(2)}`, accountName: 'Apex Labs', opportunityName: 'Validation',
    activityType: 'Meeting', summary: 'Met the buyer', nextAction: '', dueDate: '', tags: [],
    linkedOpportunityId: 'opp-1', linkedOpportunityName: 'Validation', linkedAccountName: 'Apex Labs',
    linkStatus: 'Linked', rawNote: 'x', activityDate: '2026-07-05', createdAt: '', updatedAt: '', storageMode: 'local',
    ...patch,
  };
}

function makeQuote(patch = {}) {
  return {
    id: 'q-1', quoteId: 'Q-1', accountName: 'Apex Labs', opportunityId: 'opp-1', opportunityName: 'Validation',
    title: 'Validation quote', quoteDate: '2026-06-20', validUntil: '2026-07-20', amount: 100_000_000,
    currency: 'VND', grossMarginEstimate: null, discount: null, paymentTerm: '', status: 'Accepted',
    poStatus: 'Received', deliveryStatus: 'Delivered', expectedDeliveryDate: '', paymentStatus: 'Due',
    paymentDueDate: '2026-07-01', nextAction: '', notes: '', createdAt: '', updatedAt: '',
    ...patch,
  };
}

// 1. With a quote, the money flow speaks for the journey position.
{
  const snapshot = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity(),
    quotes: [makeQuote()],
    activities: [makeActivity()],
    objections: [],
    today,
  });
  assert.equal(snapshot.position, 'Pending payment');
  assert.equal(snapshot.positionSource, 'money-flow');
  assert.ok(snapshot.moneyStatus.includes('Payment overdue'), 'overdue payment must surface as stuck money');
  assert.equal(snapshot.lastTouch?.date, '2026-07-05');
  assert.equal(formatJourneyCommitment(snapshot.nextCommitment), 'Send revised quote - Jul 12, 2026');
}

// 2. Without a quote, the sales stage speaks for the journey head.
{
  const snapshot = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity(),
    quotes: [],
    activities: [],
    objections: [],
    today,
  });
  assert.equal(snapshot.position, 'Negotiation');
  assert.equal(snapshot.positionSource, 'stage');
  assert.equal(snapshot.moneyStatus, 'No quote yet');
  assert.equal(snapshot.lastTouch, null);
}

// 3. Blockers: an open objection beats the static objection-debt text; risk names silence.
{
  const snapshot = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity({ nextActionDate: '', nextAction: '', forecastEvidenceCategory: 'Hope-based' }),
    quotes: [],
    activities: [makeActivity({ activityDate: '2026-06-20' })],
    objections: [{
      id: 'ob-1', accountId: '', accountName: 'Apex Labs', opportunityId: 'opp-1', opportunityName: 'Validation',
      stakeholderId: '', stakeholderName: '', sourceActivityId: '', objectionType: 'Price',
      objectionText: 'Too expensive vs incumbent', impact: 'High', status: 'Open',
      requiredProof: '', responsePlan: '', resolutionNote: '', dueDate: '', resolvedAt: '', tags: [],
      createdAt: '', updatedAt: '', storageMode: 'local',
    }],
    today,
  });
  assert.equal(snapshot.blocker, 'Too expensive vs incumbent');
  assert.ok(snapshot.riskStatus.includes('Going silent (quiet 19d)'), 'silence must be named with quiet days');
  assert.ok(snapshot.riskStatus.includes('Hope-based forecast'));
}

// 4. Healthy deal reads honestly.
{
  const snapshot = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity({ objectionDebt: '' }),
    quotes: [],
    activities: [makeActivity({ activityDate: '2026-07-08' })],
    objections: [],
    today,
  });
  assert.equal(snapshot.riskStatus, 'No active risk signal');
  assert.equal(snapshot.blocker, '');
}

// 5. Solo journey head (direction 7.3): the same derived state in the solo
// operator's language. Money in motion speaks first; the stage speaks before.
{
  const paidQuote = makeQuote({ status: 'Accepted', poStatus: 'Received', deliveryStatus: 'Delivered', paymentStatus: 'Paid', paymentReceiptVerified: true, paymentDueDate: '' });
  const quoted = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity(), quotes: [makeQuote({ status: 'Sent', poStatus: 'None', deliveryStatus: 'Pending', paymentStatus: 'Not requested', paymentDueDate: '' })],
    activities: [makeActivity()], objections: [], today,
  });
  assert.equal(quoted.soloPosition, 'Offer', 'a live quote is the solo Offer');

  const noQuoteLead = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity({ stage: 'Lead' }), quotes: [], activities: [], objections: [], today,
  });
  assert.equal(noQuoteLead.soloPosition, 'Audience');
  assert.equal(noQuoteLead.retentionStatus, null, 'retention must stay null before money lands');

  const conversation = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity({ stage: 'Discovery' }), quotes: [], activities: [], objections: [], today,
  });
  assert.equal(conversation.soloPosition, 'Conversation');

  const pendingPayment = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity(), quotes: [makeQuote()], activities: [makeActivity()], objections: [], today,
  });
  assert.equal(pendingPayment.soloPosition, 'Payment');
  assert.equal(pendingPayment.retentionStatus, null);

  // 6. Retention is honest: paid + quiet says so, paid + fresh touch says
  // so, a dated next action reads as planned, and no history says so plainly.
  const paidQuiet = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity({ nextAction: '', nextActionDate: '' }), quotes: [paidQuote],
    activities: [makeActivity({ activityDate: '2026-06-20' })], objections: [], today,
  });
  assert.equal(paidQuiet.soloPosition, 'Retention');
  assert.ok(paidQuiet.retentionStatus.includes('quiet 19d'), 'quiet retention must name the quiet days');
  assert.ok(paidQuiet.retentionStatus.includes('book a retention touch'));

  const paidFresh = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity({ nextAction: '', nextActionDate: '' }), quotes: [paidQuote],
    activities: [makeActivity({ activityDate: '2026-07-08' })], objections: [], today,
  });
  assert.ok(paidFresh.retentionStatus.includes('last touch 1d ago'), 'fresh retention must read as healthy');

  const paidPlanned = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity(), quotes: [paidQuote],
    activities: [makeActivity({ activityDate: '2026-06-20' })], objections: [], today,
  });
  assert.equal(paidPlanned.retentionStatus, 'Paid - next touch planned.', 'a dated next action must read as a plan, not silence');

  const paidNoTouch = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity({ nextAction: '', nextActionDate: '', createdAt: '' }), quotes: [paidQuote],
    activities: [], objections: [], today,
  });
  assert.ok(paidNoTouch.retentionStatus.includes('no touch captured since'), 'paid with no touches must say so plainly');
}

// 7. UI contract: Timeline > History's detail modal shows where the deal
// stands and surfaces retention when money has landed. It states one position
// in one vocabulary - the persona lens that used to fork this copy is gone,
// because one product with two voices taught the reader neither.
const ledger = readFileSync(new URL('../src/features/calendar/SalesActivityCalendarPage.tsx', import.meta.url), 'utf8');
for (const marker of ['buildCommercialJourneySnapshot', 'Where this deal stands', 'Next commitment', 'formatJourneyCommitment', 'retentionStatus']) {
  assert.ok(ledger.includes(marker), `Timeline history missing journey marker: ${marker}`);
}
assert.equal(
  ledger.includes('getWorkspaceLens'),
  false,
  'the persona lens must not fork the journey vocabulary again',
);

// 8. The journey read-model still has a home at the deal level. The standalone
// Journey page was removed on 2026-07-18 - it was the last surface on the
// superseded v31 data layer, reachable only from legacy onboarding and a page
// that was itself dead code. What mattered about it was never the page: it was
// that a deal states its position, money, risk, and next commitment from the
// one journey model. The deal drawer carries that, so the contract follows it
// there rather than protecting a route nobody could reach.
{
  const opportunity = makeOpportunity({ nextActionDate: '' });
  const legacy = makeActivity({ id: 'older', linkedOpportunityId: '', summary: 'Discussed validation.' });
  const sibling = makeActivity({ id: 'sibling', linkedOpportunityId: 'other-deal', activityDate: today });
  const ignored = makeActivity({ id: 'ignored', linkStatus: 'Ignored', activityDate: today });
  const snapshot = buildCommercialJourneySnapshot({
    opportunity, activities: [legacy, sibling, ignored],
    objections: [
      { opportunityId: 'other-deal', accountName: 'Apex Labs', opportunityName: 'Validation', status: 'Open', impact: 'High', objectionText: 'Other deal' },
      { opportunityId: '', accountName: 'Apex Labs', opportunityName: 'Validation', status: 'Open', impact: 'Low', objectionText: 'Validation timing' },
    ],
    quotes: [makeQuote({ opportunityId: 'other-deal' }), makeQuote({ id: 'q/draft', status: 'Draft' })], today,
  });
  assert.deepEqual(snapshot.lastTouch, { date: legacy.activityDate, summary: legacy.summary });
  assert.equal(snapshot.blocker, 'Validation timing');
  assert.equal(snapshot.position, opportunity.stage);
  assert.equal(snapshot.moneyStatus, 'Draft quotation');
  assert.deepEqual(snapshot.moneyReview, { label: 'Open draft quotation', href: '/app/quotes?quoteId=q%2Fdraft', suggestion: null });
}

// 9. Distinguish a draft, an actual quotation, and the correct order/collection.
{
  const deal = makeOpportunity();
  const draft = makeQuote({ id: 'draft', status: 'Draft', amount: 1_000_000_000 });
  const recentlyRejected = makeQuote({ id: 'rejected', status: 'Rejected' });
  const pipeline = buildMoneyFlow({ opportunities: [deal], quotes: [draft, recentlyRejected], today });
  assert.deepEqual(pipeline.threads.map(thread => thread.id), ['opp-opp-1']);
  const draftOrder = buildOrderBook({ opportunities: [{ ...deal, status: 'Won' }], quotes: [draft], milestoneRecords: [], today }).orders[0];
  assert.equal(draftOrder.amount, deal.estimatedValue);
  assert.equal(draftOrder.quoteCount, 1);
  const sent = buildCommercialJourneySnapshot({
    opportunity: deal, quotes: [makeQuote({ status: 'Sent' })], activities: [], objections: [], today,
  });
  assert.equal(sent.position, 'Quoted');
  assert.equal(sent.moneyReview.href, '/app/quotes?quoteId=q-1');
  assert.ok(sent.moneyReview.suggestion.includes('Follow up'));
  const order = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity({ status: 'Won' }), quotes: [draft, makeQuote({ poStatus: 'Pending', deliveryStatus: 'Pending' })],
    activities: [], objections: [], receivableRecords: [], today,
  });
  assert.equal(order.position, 'Pending PO');
  assert.equal(order.moneyReview.href, '/app/revenue?orderId=opp-1');
  const collection = buildCommercialJourneySnapshot({
    opportunity: makeOpportunity({ status: 'Won' }), quotes: [makeQuote()],
    activities: [], objections: [], receivableRecords: [], today,
  });
  assert.equal(collection.position, 'Pending payment');
  assert.equal(collection.moneyReview.href, '/app/revenue?view=collections&orderId=opp-1');
  assert.equal(collection.nextCommitment.action, 'Send revised quote');
}

const dealDrawer = readFileSync(new URL('../src/features/opportunities/OpportunitiesPage.tsx', import.meta.url), 'utf8');
for (const marker of ['buildCommercialJourneySnapshot', 'formatJourneyCommitment', 'moneyStatus', 'riskStatus']) {
  assert.ok(dealDrawer.includes(marker), `Deal drawer missing journey marker: ${marker}`);
}

// The removed page must stay removed, and its route must land somewhere real.
const appRoutes = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
assert.ok(!appRoutes.includes('JourneyPage'), 'the v31 Journey page is not routed');
assert.match(
  appRoutes,
  /path="journey" element={<LegacyRedirect to="\/app\/accounts" \/>}/,
  'the journey route redirects rather than 404s, keeping any query string',
);

console.log('Commercial journey read-model contract verified.');
