import { Link } from 'react-router-dom';
import { useEffect, useMemo, useRef, useState, type Ref } from 'react';
import { formatSafeBusinessDate } from '../../utils/safeDate';
import { planItemHref, requiresLegacyReviewLookup, reviewOutcomeGap, reviewPendingFollowUp, reviewPlanStatusLabels } from '../../utils/reviewPlanStatus';
import type { PlanStatus } from './useReviewPlanStatus';
import type { SalesWorkspaceData } from '../../services/workspaceData';
import { findPossibleReviewFollowUps } from '../../utils/legacyReviewFollowUps';
import { followUpFilters, reviewFollowUps, type FollowUpFilter } from './reviewFollowUps';

export function ReviewPlanTracking({ status, scope, ownerId, workspace, returnItemId, onRetry, headingRef }: {
  status: PlanStatus; scope: string; ownerId: string; workspace: SalesWorkspaceData | null; returnItemId?: string; onRetry: () => void;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const [filter, setFilter] = useState<FollowUpFilter>('all');
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const returnTitle = useRef<HTMLParagraphElement>(null);
  const focusedItem = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (returnItemId && returnTitle.current && focusedItem.current !== returnItemId) {
      returnTitle.current.focus();
      focusedItem.current = returnItemId;
    }
  }, [returnItemId, status.state]);
  const possibleFollowUps = useMemo(() => status.state === 'ready' && status.legacy.state === 'ready' && workspace
    ? findPossibleReviewFollowUps(status.rows, status.legacy.plans, workspace, ownerId) : null, [status, workspace, ownerId]);
  if (status.state === 'ready' && status.rows.length === 0) return null;
  const legacy = status.state === 'ready' ? status.legacy : undefined;
  const list = status.state === 'ready' ? reviewFollowUps(status.rows, filter, query) : null;
  return (
    <section aria-label="Review follow-ups in Plan" className="min-w-0 rounded-panel border border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 ref={headingRef} tabIndex={-1} className="scroll-mt-24 text-sm font-bold text-ink">Review follow-ups in Plan</h2>
        {list && <p aria-label="Review follow-up status overview" className="text-xs text-muted">
          {list.counts.planned} Planned · {list.counts.proof} Reported · {list.counts.check + list.counts.recorded} Verified · {list.confirmedCount} Confirmed outcomes
        </p>}
      </div>
      {status.state === 'loading' && <p role="status" className="mt-2 text-sm text-muted">Checking Plan items…</p>}
      {status.state === 'unavailable' && <div className="mt-2 text-sm">
        <p role="alert">Plan status unavailable.</p>
        <button type="button" onClick={onRetry} className="min-h-11 font-semibold text-brand-blue underline">Retry Plan status</button>
      </div>}
      {legacy?.state === 'loading' && <p role="status" className="mt-2 text-sm text-muted">Checking possible follow-ups…</p>}
      {legacy?.state === 'unavailable' && <div className="mt-2 flex flex-wrap items-center gap-x-3 text-sm text-muted">
        <p role="status">Possible follow-ups could not be checked.</p>
        <button type="button" onClick={onRetry} className="min-h-11 font-semibold text-brand-blue underline">
          Retry possible follow-ups
        </button>
      </div>}
      {list && <div className="mt-3 space-y-2">
        <div role="group" aria-label="Filter review follow-ups" className="flex flex-wrap gap-2">
          {followUpFilters.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={filter === value} aria-label={label}
              aria-description={`${list.counts[value]} follow-ups`} onClick={() => setFilter(value)}
              className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 text-xs font-semibold focus-visible:ring-2 focus-visible:ring-brand-blue ${
                filter === value ? 'border-navy bg-navy text-white' : 'border-line bg-white text-ink hover:bg-gray-50'
              }`}>
              {label}<span className="font-mono tabular-nums">{list.counts[value]}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <input ref={search} type="search" aria-label="Search review follow-ups"
            placeholder="Search tasks, activities or opportunities" autoComplete="off"
            value={query} onChange={event => setQuery(event.currentTarget.value)}
            className="min-h-11 w-full min-w-0 flex-auto rounded-lg border border-line px-3 text-sm text-ink sm:w-auto" />
          {(filter !== 'all' || query) && <button type="button" className="min-h-11 text-sm font-semibold text-brand-blue underline"
            onClick={() => { setFilter('all'); setQuery(''); search.current?.focus(); }}>
            Clear filters
          </button>}
        </div>
        <p role="status" className="text-xs text-muted">
          {list.visible.length ? `Showing ${list.visible.length} of ${list.counts.all} follow-ups across all dates.` : 'No follow-ups match these filters.'}
          {filter === 'planned' && list.visible.length > 1 && ' Earliest due first.'}
          {list.counts.recorded > list.confirmedCount && ' Confirmed outcomes count each opportunity once.'}
        </p>
      </div>}
      {list && <ul className="mt-3 space-y-3">
        {list.visible.map(({ row, activity, outcome, overdue }) => {
          const gap = activity && !outcome ? reviewOutcomeGap(activity) : null;
          const followUp = activity && !outcome ? reviewPendingFollowUp(activity) : null;
          const opportunity = activity?.opportunity_id;
          const opportunityQuery = opportunity ? new URLSearchParams({ opportunityId: opportunity }) : null;
          const canCapture = opportunity && !outcome && !followUp && activity.outcome_state === 'open';
          const possible = possibleFollowUps?.get(row.item_id);
          return (
          <li key={row.item_id} className="min-w-0 space-y-3 rounded-xl border border-line bg-white p-3 sm:p-4">
            <div className="min-w-0">
              <p ref={row.item_id === returnItemId ? returnTitle : undefined}
                tabIndex={row.item_id === returnItemId ? -1 : undefined}
                className="break-words text-sm font-semibold text-ink">{row.label}</p>
              <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                <p>{formatSafeBusinessDate(row.plan_date)} · {reviewPlanStatusLabels[row.completion_status]}</p>
                {overdue && <span className="font-semibold text-tint-red-ink">Overdue</span>}
              </div>
            </div>
            {activity && <div className="min-w-0 rounded-lg bg-gray-50 p-3 text-sm">
              <p className="font-semibold text-ink">Verified Activity</p>
              {opportunity && activity.opportunity_name?.trim() && <p className="break-words text-ink">{activity.opportunity_name}</p>}
              <p className="text-muted">{formatSafeBusinessDate(activity.date)} · {activity.type?.trim() || 'Type unavailable'}</p>
              {activity.summary?.trim() && <p className="whitespace-pre-wrap break-words text-ink">{activity.summary}</p>}
            </div>}
            {possible && <div className="min-w-0 rounded-lg border border-line bg-gray-50 p-3 text-sm">
              <p className="font-semibold text-ink">Possible existing follow-up</p>
              <p className="text-muted">{possible.length > 1
                ? 'Multiple Plan items could match. Open one to check which concerns this opportunity.'
                : 'The account and wording match. Open the Plan item to check whether it concerns this opportunity.'}</p>
              <ul>
                {possible.map(item => <li key={item.id}>
                  <Link to={planItemHref(item.id, item.date)} state={{ planItemScope: scope }}
                    className="inline-flex min-h-11 flex-wrap items-center gap-x-2 font-semibold text-brand-blue underline">
                    <span className="break-words">{item.label}</span>
                    <span className="text-muted">{formatSafeBusinessDate(item.date)} · Planned</span>
                  </Link>
                </li>)}
              </ul>
            </div>}
            {outcome ? <div className="min-w-0 rounded-lg border-l-2 border-green-500 bg-gray-50 p-3 text-sm">
              <p className="font-semibold text-ink">Confirmed opportunity outcome · {outcome.result} · {formatSafeBusinessDate(outcome.date)}</p>
              <p className="whitespace-pre-wrap break-words text-muted">{outcome.reason}</p>
            </div> : <div className="min-w-0 rounded-lg bg-gray-50 p-3 text-sm text-muted">
              <p className="font-semibold text-ink">Outcome not yet confirmed</p>
              {row.completion_status === 'planned' && <p>Open this task in Plan to record what happened.</p>}
              {row.completion_status === 'reported_done' && <p>In Plan, check for an existing Activity and confirm its link, or capture the missing Activity.</p>}
              {gap && <p>{gap}</p>}
              {followUp && <p>A Plan item is already open for this opportunity.</p>}
              {canCapture && !possible && (!requiresLegacyReviewLookup(row) || legacy?.state === 'ready') &&
                <p>Capture a follow-up when you have a new update.</p>}
            </div>}
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold text-brand-blue">
              <Link to={planItemHref(row.item_id, row.plan_date)} state={{ planItemScope: scope }}
                className="inline-flex min-h-11 items-center rounded-lg border border-line px-3 focus-visible:ring-2 focus-visible:ring-brand-blue">
                Open in Plan<span className="sr-only"> · {row.label}</span>
              </Link>
              <nav aria-label={`Other follow-up actions for ${row.label}`} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
              {row.completion_status === 'verified_done' && row.activity_id && (
                <Link to={`/app/timeline?view=history&activityId=${encodeURIComponent(row.activity_id)}`}
                  state={{ reviewActivityOwner: ownerId }}
                  className="inline-flex min-h-11 items-center underline">View linked Activity<span className="sr-only"> · {row.label}</span></Link>
              )}
              {opportunityQuery && <Link to={`/app/opportunities?${opportunityQuery}`}
                state={{ reviewOpportunityOwner: ownerId }}
                className="inline-flex min-h-11 items-center underline">
                Open related opportunity<span className="sr-only"> · {activity?.opportunity_name || row.label}</span>
              </Link>}
              {opportunityQuery && (activity?.has_outcome_evidence === true || activity?.outcome_state === 'unrecorded') &&
                <Link to={`/app/opportunities?${opportunityQuery}&reviewOutcome=1`} state={{ reviewOpportunityOwner: ownerId }}
                  className="inline-flex min-h-11 items-center underline">
                  {activity.has_outcome_evidence === true ? 'Review existing outcome evidence' : 'Open outcome recording'}
                  <span className="sr-only"> · {row.label}</span>
                </Link>}
              {followUp && <Link to={planItemHref(followUp.id, followUp.date)} state={{ planItemScope: scope }}
                className="inline-flex min-h-11 items-center underline">
                Open existing follow-up Plan item<span className="sr-only"> · {row.label}</span>
              </Link>}
              {canCapture && <Link to={`/app/capture?mode=quick&${opportunityQuery}`}
                state={{ reviewOpportunityOwner: ownerId, reviewReturn: { scope, itemId: row.item_id } }}
                className="inline-flex min-h-11 items-center underline">
                Capture a follow-up Activity<span className="sr-only"> · {row.label}</span>
              </Link>}
              {activity?.outcome_state === 'unavailable' &&
                <button type="button" onClick={onRetry} className="min-h-11 underline">Refresh Plan status</button>}
              </nav>
            </div>
          </li>
          );
        })}
      </ul>}
    </section>
  );
}
