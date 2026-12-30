import { confirmedReviewOutcome, type ReviewPlanStatusRow } from '../../utils/reviewPlanStatus.ts';
import { matchesSearchQuery } from '../../utils/textSearch.ts';
import { isBusinessDateOverdue, todayDateKey } from '../../utils/safeDate.ts';

export const followUpFilters = [
  ['all', 'All'],
  ['planned', 'Planned'],
  ['proof', 'Needs proof'],
  ['check', 'Check outcome'],
  ['recorded', 'Recorded'],
] as const;

export type FollowUpFilter = typeof followUpFilters[number][0];

export function reviewFollowUps(rows: readonly ReviewPlanStatusRow[], filter: FollowUpFilter, query: string, today = todayDateKey()) {
  const counts = { all: rows.length, planned: 0, proof: 0, check: 0, recorded: 0 };
  // Several follow-ups can point to the same opportunity and the same commercial result.
  const confirmedOpportunities = new Set<string>();
  const visible = rows.flatMap(row => {
    const activity = row.completion_status === 'verified_done' ? row.activity_evidence : null;
    const outcome = confirmedReviewOutcome(activity);
    const stage = row.completion_status === 'planned' ? 'planned'
      : row.completion_status === 'reported_done' ? 'proof'
      : outcome ? 'recorded' : 'check';
    counts[stage]++;
    if (outcome && activity?.opportunity_id) confirmedOpportunities.add(activity.opportunity_id);

    if (filter !== 'all' && stage !== filter) return [];
    if (query && !matchesSearchQuery([
      row.label, row.plan_date, activity?.type, activity?.summary, activity?.opportunity_id && activity.opportunity_name,
      outcome?.result, outcome?.reason,
    ].join(' '), query)) return [];
    return [{ row, activity, outcome, overdue: stage === 'planned' && isBusinessDateOverdue(row.plan_date, today) }];
  });

  // The default view follows Review's newest-first order. Work the Plan from oldest due first.
  if (filter === 'planned') visible.sort((a, b) => a.row.plan_date.localeCompare(b.row.plan_date));
  return { counts, visible, confirmedCount: confirmedOpportunities.size };
}
