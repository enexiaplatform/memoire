import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followUpGuard, quoteAction, quoteMessage, selectQuoteFollowUps, threadSnapshot } from '../../src/utils/sellerFollowUp.ts';

const quote = { id:'q', quoteId:'Q-12', accountName:'Lab', opportunityId:'o', status:'Sent', validUntil:'2026-12-24',
  updatedAt:'2026-12-23T10:00:00Z', notes:'Internal margin review' };
const deal = { id:'o', accountName:'Lab', status:'Active' };
const item = { id:'q:expiring', reasonCode:'QUOTE_EXPIRING', sourceRecordIds:['q'], accountName:'Lab', opportunityId:'o' };
const book = {quotes:[quote], opportunities:[deal], threads:[]};
const labels = new Map([['q','Quote Q-12']]);
const reviewProposal = {proposalId:item.id,sourceRecordIds:['q']};
const planned = { id:'p', linkedOpportunityId:'o', reviewProposal };
const select = (workspace = book, plans = [], sources = labels) =>
  selectQuoteFollowUps([item,item],workspace,plans,sources,false);

test('quote queue reuses a saved follow-up by its exact proposal and deal', () => {
  assert.equal(select().length,1);
  assert.equal(select(book,[planned])[0].planned.id,'p');
  for(const patch of [{done:true},{dismissed:true},{linkedOpportunityId:'other'}]) {
    assert.deepEqual(select(book,[{...planned,...patch}]),[]);
  }
  assert.equal(select(book,[{...planned,isSample:true}])[0].planned,undefined);
});

test('quote queue excludes stale, ambiguous, closed, sample and mismatched sources', () => {
  assert.deepEqual(select(book,[],new Map([['q',null]])),[]);
  for(const patch of [{status:'Accepted'},{status:'Draft'},{opportunityId:'other'},{source:'demo'},
    {validUntil:'2026-02-30'},{accountName:'Other'},{__deleted:true}]) {
    assert.deepEqual(select({...book,quotes:[{...quote,...patch}]}),[]);
  }
  for(const patch of [{id:'other'},{status:'Won'},{status:'Lost'},{isSample:true},{accountName:'Other'}]) {
    assert.deepEqual(select({...book,opportunities:[{...deal,...patch}]}),[]);
  }
  assert.equal(select({...book,quotes:[{...quote,status:'Revised'}]}).length,1);
});

test('a customer draft uses public terms only and stops when validity ends', () => {
  for(const lang of ['en','vi']) {
    const text=quoteMessage(quote,'2026-12-24',lang);
    assert.match(text,/Q-12/);
    assert.doesNotMatch(text,/margin|undefined|Internal/);
    assert.equal(quoteMessage(quote,'2026-12-25',lang),'');
  }
  assert.match(quoteAction(quote,'2026-12-25'),/revised terms/);
  assert.equal(followUpGuard(['q'],book).version,quote.updatedAt);
  assert.equal(followUpGuard(['q','other'],book),undefined);
});

test('a derived thread changes on closure or a new promise, never from a new synthetic timestamp alone', () => {
  const thread = {id:'t',status:'active',derived:true,openCommitmentCount:0};
  const get = patch=>threadSnapshot(['t'],[{...thread,...patch}]);
  assert.equal(get({}),get({updatedAt:'2026-12-23T10:00:00Z'}));
  assert.notEqual(get({}),get({status:'won'}));
  assert.notEqual(get({}),get({openCommitmentCount:1}));
});
