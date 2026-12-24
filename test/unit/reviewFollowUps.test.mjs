import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewFollowUps } from '../../src/features/reviews/reviewFollowUps.ts';

const today = '2026-12-24';
const planned = {
  item_id: 'p1', proposal_id: 'proposal', label: 'Send proposal', plan_date: today,
  completion_status: 'planned', activity_id: null, activity_evidence: null,
};
const reported = { ...planned, item_id: 'p2', completion_status: 'reported_done' };
const opportunity = 'aaaaaaaa-1111-4111-8111-111111111111';
const result = { result: 'Lost', reason: 'Budget frozen', date: today };
function verified(item_id, evidence = {}) {
  return {
    ...planned, item_id, completion_status: 'verified_done', activity_id: 'bbbbbbbb-1111-4111-8111-111111111111',
    activity_evidence: {
      date: '2026-12-20', type: 'Call', summary: 'Gửi hồ sơ', opportunity_id: opportunity,
      opportunity_name: 'Đông Á', outcome: null, outcome_state: 'open', ...evidence,
    },
  };
}

test('follow-up filters partition the same Plan rows while outcomes count each opportunity once', () => {
  const recorded = { outcome: result, outcome_state: 'recorded' };
  const rows = [
    planned, reported, verified('p3'), verified('p4', recorded), verified('p5', recorded),
    verified('p6', { ...recorded, opportunity_id: 'cccccccc-1111-4111-8111-111111111111' }),
  ];
  const all = reviewFollowUps(rows, 'all', '', today);
  assert.deepEqual(all.counts, { all: 6, planned: 1, proof: 1, check: 1, recorded: 3 });
  assert.equal(all.confirmedCount, 2);
  assert.deepEqual(all.visible.map(item => item.row), rows);
  for (const [filter, ids] of Object.entries({
    planned: ['p1'], proof: ['p2'], check: ['p3'], recorded: ['p4', 'p5', 'p6'],
  })) {
    const filtered = reviewFollowUps(rows, filter, '', today);
    assert.deepEqual(filtered.counts, all.counts);
    assert.deepEqual(filtered.visible.map(item => item.row.item_id), ids);
  }
});

test('a reported task, a disputed result and outdated evidence never supply outcome search hits', () => {
  const claim = { ...result, result: 'Won', reason: 'Signed renewal' };
  const rows = [
    { ...reported, activity_evidence: { outcome: claim, opportunity_id: opportunity, date: today } },
    verified('conflict', { outcome: claim, outcome_state: 'conflicting' }),
    verified('old', { outcome: { ...claim, date: '2026-12-01' }, outcome_state: 'recorded' }),
    verified('missing', { opportunity_id: null, outcome_state: 'unlinked' }),
    verified('hidden', { outcome_state: 'unavailable' }),
  ];
  const list = reviewFollowUps(rows, 'all', 'signed renewal', today);
  assert.deepEqual(list.counts, { all: 5, planned: 0, proof: 1, check: 4, recorded: 0 });
  assert.equal(list.confirmedCount, 0);
  assert.deepEqual(list.visible, []);
});

test('Vietnamese search matches words across the visible evidence and respects the selected stage', () => {
  const rows = [planned, verified('open'), verified('closed', { outcome: result, outcome_state: 'recorded' })];
  const search = (filter, query) => reviewFollowUps(rows, filter, query, today).visible.map(item => item.row.item_id);
  assert.deepEqual(search('all', 'SO dong gui'), ['open', 'closed']);
  assert.deepEqual(search('recorded', 'budget đông'), ['closed']);
  assert.deepEqual(search('check', 'budget'), []);
  assert.deepEqual(search('planned', 'proposal'), ['p1']);
  const unlinked = verified('unlinked', { opportunity_id: null, outcome_state: 'unlinked' });
  assert.deepEqual(reviewFollowUps([unlinked], 'all', 'dong', today).visible, []);
});

test('only still-planned work can be overdue and the planned view prioritizes oldest due dates', () => {
  const late = { ...planned, item_id: 'late', plan_date: '2026-12-22' };
  const rows = Object.freeze([planned, { ...reported, plan_date: late.plan_date }, late]);
  const list = reviewFollowUps(rows, 'planned', '', today);
  assert.deepEqual(list.visible.map(item => item.row.item_id), ['late', 'p1']);
  assert.deepEqual(reviewFollowUps(rows, 'all', '', today).visible.map(item => item.overdue), [false, false, true]);
});
