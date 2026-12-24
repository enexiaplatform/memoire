import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quoteForSavedPlan, selectQuoteFollowUps } from '../../src/utils/sellerFollowUp.ts';
import { filterQuoteDecisions, prepareQuotes } from '../../src/utils/quotePreparation.ts';

const today = '2026-12-24';
const deal = {id:'one', accountName:'Đại học Y Dược', opportunityName:'Scanner', status:'Active'};
const quote = {id:'q1', quoteId:'Q-01', accountName:deal.accountName, opportunityId:deal.id, validUntil:today, status:'Sent'};
const proposal = {id:'q1:expiring', reasonCode:'QUOTE_EXPIRING', accountName:deal.accountName, opportunityId:deal.id, sourceRecordIds:['q1']};
const plan = {id:'plan', linkedAccountName:deal.accountName, linkedOpportunityId:deal.id,
  reviewProposal:{proposalId:proposal.id,sourceRecordIds:['q1']}};
const book = {quotes:[quote],opportunities:[deal],threads:[]};
const select = (proposals=[proposal], input=book, plans=[]) =>
  selectQuoteFollowUps(proposals, input, plans, new Map([['q1','Scanner']]), false);

test('quote preparation uses only the exact deal, with the latest actual activity and nearest supplier commitment', () => {
  const call = {id:'call',activityDate:today,linkedOpportunityId:deal.id,accountName:deal.accountName,linkStatus:'Linked',createdAt:today+'T08:00:00Z'};
  const due = {id:'pricing',linkedOpportunityId:deal.id,party:'supplier',status:'open',dueDate:today,brand:'Hãng thiết bị'};
  const activities = [call, {...call,id:'earlier',createdAt:today+'T02:00:00Z'},
    ...[{activityDate:'2026-12-25'}, {linkStatus:'Suggested'}, {linkedOpportunityId:'another scanner'},
      {__deleted:true}, {source:'demo'}, {isSample:true}, {activityDate:'invalid'}].map(patch => ({...call,id:'other',createdAt:today+'T10:00:00Z',...patch}))];
  const promises = [due, {...due,id:'document',dueDate:'2026-12-23'},
    ...[{status:'done'}, {party:'self'}, {linkedOpportunityId:''}, {linkedOpportunityId:'another scanner'},
      {__deleted:true}, {isSample:true}].map(patch => ({...due,...patch}))];
  const [row] = prepareQuotes(select(), activities, promises, false, today);
  assert.equal(row.latest.id,'call');
  assert.deepEqual(row.suppliers.map(s=>s.id),['document','pricing']);
  assert.equal(row.expired,false);
  assert.equal(filterQuoteDecisions([row],'unscheduled','thiet bi duoc scanner').length,1);
  assert.equal(prepareQuotes(select(), [{...call,linkedAccountName:'Different'}], [], false, today)[0].latest, undefined);
});

test('deadline, planning and accent insensitive query can narrow a mixed book without changing rank', () => {
  const current = prepareQuotes(select(), [], [], false, today)[0];
  const expired = prepareQuotes(select([proposal], book, [plan]), [], [], false, '2026-12-25')[0];
  const rows = [expired,current];
  assert.deepEqual(filterQuoteDecisions(rows,'all','dai hoc q-01'),rows);
  assert.deepEqual(filterQuoteDecisions(rows,'planned',''),[expired]);
  assert.deepEqual(filterQuoteDecisions(rows,'revision','scanner'),[expired]);
  assert.deepEqual(filterQuoteDecisions(rows,'unscheduled',''),[current]);
  assert.deepEqual(filterQuoteDecisions(rows,'all','another deal'),[]);
});

test('drafts on a saved plan require a unique, current quote, exact source, deal, account and workspace', () => {
  assert.equal(quoteForSavedPlan(plan,book,false),quote);
  for (const patch of [{linkedAccountName:'Other'}, {linkedOpportunityId:'other'}, {dismissed:true},
    {done:true}, {isSample:true}, {reviewProposal:{...plan.reviewProposal,sourceRecordIds:['q1','q2']}},
    {reviewProposal:{...plan.reviewProposal,proposalId:'other:expiring'}}]) {
    assert.equal(quoteForSavedPlan({...plan,...patch}, book, false),undefined);
  }
  for (const patch of [{quotes:[quote,quote]}, {opportunities:[deal,deal]}, {quotes:[{...quote,status:'Accepted'}]},
    {opportunities:[{...deal,status:'Won'}]}]) {
    assert.equal(quoteForSavedPlan(plan,{...book,...patch},false),undefined);
    assert.equal(select([proposal],{...book,...patch}).length,0);
  }
  assert.equal(select([{...proposal,id:'other:expiring'}]).length,0);
  assert.equal(select([proposal],book,[plan,plan]).length,0);
});
