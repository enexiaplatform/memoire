import assert from 'node:assert/strict';
import { test } from 'node:test';
import { supplierEvidenceContext } from '../../src/domain/commercialKernel/supplierEvidenceContext.ts';
import { evaluateCommercialPolicies } from '../../src/domain/commercialKernel/policyEngine.ts';

const at = '2026-11-29T09:00:00.000Z';
const today = new Date('2026-11-30T12:00:00.000Z');
const scope = { userId: 'owner' };
const deal = { id: 'scanner', userId: 'owner', accountId: 'college', accountName: 'Fictional College', opportunityName: 'Scanner', brand: 'Fictional Supplier', status: 'Active', stage: 'Proposal' };
const sibling = { ...deal, id: 'microscope', opportunityName: 'Microscope' };
const foreign = { ...deal, id: 'foreign', userId: 'other', opportunityName: 'Foreign' };
const statement = { issuer: { label: 'fictional supplier' }, commitmentRef: 'promise', sample: false };
const promise = { id: 'promise', status: 'open', party: 'supplier', brand: 'Fictional Supplier', linkedOpportunityId: deal.id, dueDate: '2026-11-30' };
const requirement = (id, props = {}) => ({ id, userId: scope.userId, accountId: deal.accountId, opportunityId: deal.id,
  expectedOutcome: id, question: `Confirm ${id}?`, role: 'required_now', lifecycle: 'active', sourceType: 'manual', createdAt: at, updatedAt: at, conditionId: null, ...props });
const technical = requirement('LIMS compatibility', { conditionId: 'condition', role: 'required_later' });
const decision = requirement('Lab approval');
const condition = { id: 'condition', userId: scope.userId, accountId: deal.accountId, opportunityId: deal.id,
  statement: 'LIMS compatible', conditionCategory: 'technical', intent: 'hypothesis', lifecycle: 'active',
  evidenceLinks: [{ evidenceId: 'technical', assessment: 'supports', recordedAt: at }], sourceType: 'manual', createdAt: at, updatedAt: at };
const evidence = { id: 'technical', userId: scope.userId, accountId: deal.accountId, opportunityId: deal.id,
  category: 'technical_outcome', providedBy: 'self', direction: 'neutral', summary: 'Evidence checked', evidenceText: 'Seller checked the exact LIMS configuration.',
  observedAt: '2026-11-29', recordedAt: at, sourceType: 'manual', createdAt: at, updatedAt: at };
const dependency = { id: 'dependency', userId: scope.userId, opportunityId: deal.id, dependentRequirementId: decision.id,
  prerequisiteRequirementId: technical.id, lifecycle: 'active', basis: 'Verify compatibility before asking for approval.', sourceType: 'manual', createdAt: at, updatedAt: at };

test('exact promise reference selects its canonical deal ahead of same-account brand matches', () => {
  const input = { scope, statement, opportunities: [deal, sibling, foreign], promises: [promise], conditions: [condition], requirements: [technical, decision, { ...technical, userId: 'other', expectedOutcome: 'Private' }] };
  assert.equal(supplierEvidenceContext(input).kind, 'exact');
  assert.deepEqual(supplierEvidenceContext(input).deals.map(row => [row.id, row.requirements]), [[deal.id, [technical.expectedOutcome, decision.expectedOutcome]]]);
  assert.deepEqual(supplierEvidenceContext(input).deals[0].conditions, ['LIMS compatible']);
  const brandOnly = { ...input, statement: { ...statement, commitmentRef: 'external-opaque' } };
  assert.equal(supplierEvidenceContext(brandOnly).kind, 'ambiguous');
  assert.deepEqual(supplierEvidenceContext(brandOnly).deals.map(row => row.id), [sibling.id, deal.id]);
  assert.equal(supplierEvidenceContext({ ...brandOnly, opportunities: [deal] }).kind, 'possible');
  assert.equal(supplierEvidenceContext({ ...input, statement: { ...statement, issuer: { label: 'Unknown' } } }).kind, 'none');
  assert.equal(supplierEvidenceContext({ ...input, scope: { userId: null }, promises: [] }).kind, 'none');
});

const policy = { threads: [], commitments: [], opportunities: [deal, sibling], quotes: [], requirements: [technical, decision],
  conditions: [condition], evidence: [evidence], dependencies: [dependency], today };
const next = patch => evaluateCommercialPolicies({ ...policy, ...patch }).filter(row => row.reasonCode === 'OUTCOME_REQUIREMENT_QUESTION');

test('verified technical prerequisite explains the existing next action once, using exact sources', () => {
  const [question] = next({ evidence: [evidence, evidence] });
  assert.equal(next({ evidence: [evidence, evidence] }).length, 1);
  assert.equal(question.question, 'Confirm Lab approval?');
  assert.match(question.reasonText, /technical evidence supports “LIMS compatibility”/);
  assert.deepEqual(question.sourceRecordIds, ['Lab approval', 'dependency', 'LIMS compatibility', 'condition', 'technical']);
  assert.match(question.href, /opportunityId=scanner&reviewEvidence=1$/);
  assert.equal(next({ requirements: [technical, { ...decision, lifecycle: 'retired' }] }).length, 0);
});

test('partial, conflicting, superseded or out-of-scope evidence cannot explain an unblocked dependency', () => {
  const conflict = { ...evidence, id: 'conflict' };
  const withConflict = { ...condition, evidenceLinks: [...condition.evidenceLinks, { evidenceId: conflict.id, assessment: 'contradicts', recordedAt: at }] };
  const replaced = { ...condition, evidenceLinks: [...condition.evidenceLinks, { evidenceId: conflict.id, assessment: 'supports', supersedesEvidenceId: evidence.id, recordedAt: at }] };
  for (const patch of [
    { evidence: [] },
    { evidence: [evidence, conflict], conditions: [withConflict] },
    { evidence: [evidence, { ...conflict, providedBy: 'customer' }], conditions: [replaced] },
    { evidence: [{ ...evidence, opportunityId: sibling.id }] },
    { evidence: [{ ...evidence, userId: 'other' }] },
    { evidence: [{ ...evidence, observedAt: '2026-12-01' }] },
  ]) assert.doesNotMatch(next(patch)[0].reasonText, /technical evidence supports/);
  assert.equal(next({ evidence: [{ ...evidence, observedAt: '2026-12-01' }] })[0].requirementId, technical.id);
});
