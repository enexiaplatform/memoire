import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { QuoteMessageEditor } from '../quotes/QuoteMessageEditor';
import { useLocalDay } from '../../hooks/useLocalDay';
import { planItemHref } from '../../utils/reviewPlanStatus';
import { isDemoWorkspaceActive } from '../../lib/demoMode';
import { guardLocalWorkspaceScope } from '../../services/localWorkspaceOwner';
import { loadPlanItems, loadPlanItemsForWorkspace } from '../../services/planItemStore';
import { getWorkspaceSyncFailureCount } from '../../services/workspaceSyncStatus';
import type { CommercialCommitment } from '../../domain/commercialKernel/types';
import { loadSalesWorkspaceData, type SalesWorkspaceData } from '../../services/workspaceData';
import { formatSafeBusinessDate, isValidBusinessDate } from '../../utils/safeDate';
import { matchingReviewPlanItem, type ReviewPlanHandoff } from '../../utils/reviewPlanDraft';
import { createPersonalPlanRecord, splitBracketTag, type PlanRecord } from '../../utils/weeklyPlan';
import type { RankedRecommendation } from '../../domain/commercialKernel/rankRecommendations';
import { followUpGuard, quoteAction, quoteForFollowUp, threadSnapshot, type FollowUpGuard } from '../../utils/sellerFollowUp';
import { resolveCommercialThreads, type ResolvedThread } from '../../domain/commercialKernel/deriveThreads';
import { mergePlanCommitments } from '../../domain/commercialKernel/derivePlanCommitments';
import { commercialReviewEvidenceBasis, indexCommercialReviewSources } from '../threads/commercialReviewSources';

const review = '/app/reviews';
const plan = (date: string) => `/app/timeline?view=upcoming&date=${encodeURIComponent(date)}`;

export function ReviewPlanDraftPanel({
  origin, date, scope, ownerId, sampleWorkspace, workspaceName, proposal, workspace, commitments, threads: currentThreads, sources, loading, unavailable, records, onSave, retry,
}: {
  origin: ReviewPlanHandoff;
  date: string;
  scope: string;
  ownerId?: string | null;
  sampleWorkspace: boolean;
  workspaceName: string;
  proposal?: RankedRecommendation;
  workspace: SalesWorkspaceData | null;
  commitments: readonly CommercialCommitment[];
  sources?: ReadonlyMap<string, string | null>;
  loading: boolean;
  unavailable: boolean;
  records: readonly PlanRecord[];
  threads: readonly ResolvedThread[];
  onSave: (ownerId: string | null, record: PlanRecord, guard: FollowUpGuard) => Promise<boolean | 'changed'>;
  retry: () => void;
}) {
  const navigate = useNavigate();
  const wrongScope = ownerId === undefined || origin.scope !== scope;
  const citations = origin.sourceRecordIds.map(id => sources?.get(id));
  const deal = workspace?.opportunities.find(item => item.id === proposal?.opportunityId);
  const eligible = Boolean(proposal?.accountName && (proposal.threadId || proposal.opportunityId || proposal.commitmentId));
  const quote = proposal && workspace ? quoteForFollowUp(proposal, workspace, sampleWorkspace)?.quote : undefined;
  const stale = (proposal?.reasonCode === 'QUOTE_EXPIRING' && !quote) || !eligible || citations.some(label => typeof label !== 'string')
    || proposal?.sourceRecordIds.some(id => !origin.sourceRecordIds.includes(id))
    || origin.sourceRecordIds.some(id => !proposal?.sourceRecordIds.includes(id));
  const evidence = commercialReviewEvidenceBasis(origin.sourceRecordIds, workspace, commitments, sources, sampleWorkspace);
  const basis = evidence && JSON.stringify([evidence, threadSnapshot(origin.sourceRecordIds, currentThreads)]);
  const [reviewedBasis, setReviewedBasis] = useState<string>();
  useEffect(() => {
    if (basis && !wrongScope && !loading && !unavailable && !stale) setReviewedBasis(current => current ?? basis);
  }, [basis, wrongScope, loading, unavailable, stale]);
  const evidenceChanged = Boolean(reviewedBasis && basis !== reviewedBasis);
  const [editedLabel, setEditedLabel] = useState<string | undefined>();
  const [draftDate, setDraftDate] = useState(date);
  const [saving, setSaving] = useState(false);
  const [changedEvidence, setChangedEvidence] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const today = useLocalDay();
  const afterValidity = quote && isValidBusinessDate(draftDate) && draftDate > quote.validUntil;
  const proposedLabel = quote ? quoteAction(quote, afterValidity ? draftDate : today) : proposal?.verifiedPrerequisiteId && proposal.question
    ? proposal.question
    : proposal?.candidateAction || proposal?.recommendedAction || '';
  const label = editedLabel ?? (eligible ? proposedLabel : '');
  const parsed = splitBracketTag(label);
  const candidate = {
    date: draftDate,
    label: parsed.label, tag: parsed.tag || proposal?.accountName || '',
    linkedAccountName: proposal?.accountName, linkedOpportunityId: proposal?.opportunityId || undefined,
    reviewProposal: { proposalId: origin.proposalId, sourceRecordIds: origin.sourceRecordIds },
  };
  const duplicate = matchingReviewPlanItem(records, candidate, sampleWorkspace);

  const save = async () => {
    if (inFlight.current || ownerId === undefined || wrongScope || loading || unavailable || stale || evidenceChanged || changedEvidence || !reviewedBasis || duplicate
        || !candidate.label.trim() || !isValidBusinessDate(draftDate)) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      const assertCurrent = guardLocalWorkspaceScope(ownerId);
      const failedBefore = getWorkspaceSyncFailureCount();
      const [hash, workspace, latestPlan] = await Promise.all([
        crypto.subtle.digest('SHA-256', new TextEncoder().encode(origin.proposalId)),
        loadSalesWorkspaceData(ownerId, { force: true, waitForCloud: true }),
        loadPlanItemsForWorkspace(ownerId, sampleWorkspace),
      ]);
      if (!mounted.current) return;
      assertCurrent();
      if (ownerId === null && !isDemoWorkspaceActive()) return;
      const commitments = mergePlanCommitments(workspace.commitments, {
        activities: workspace.activities, planItems: latestPlan, includeSampleRecords: sampleWorkspace,
      });
      const threads = resolveCommercialThreads({
        storedThreads: workspace.threads, opportunities: workspace.opportunities,
        activities: workspace.activities, quotes: workspace.quotes, commitments,
      });
      const latestSources = indexCommercialReviewSources(workspace, threads, commitments, sampleWorkspace);
      const latestEvidence = commercialReviewEvidenceBasis(origin.sourceRecordIds, workspace, commitments, latestSources, sampleWorkspace);
      if (!latestEvidence || JSON.stringify([latestEvidence, threadSnapshot(origin.sourceRecordIds, threads)]) !== reviewedBasis
          || (quote && (!proposal || !quoteForFollowUp(proposal, workspace, sampleWorkspace)))) {
        setChangedEvidence(true);
        return;
      }
      if (ownerId && getWorkspaceSyncFailureCount() !== failedBefore) {
        setError('Could not recheck the account evidence. Reconnect and try again. Your edits are still here.');
        return;
      }
      const record = {
        ...createPersonalPlanRecord({ ...candidate, label, source: sampleWorkspace ? 'demo' : 'user', isSample: sampleWorkspace }),
        id: 'review-plan-' + Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join(''),
        reviewProposal: candidate.reviewProposal,
      };
      if (matchingReviewPlanItem([...latestPlan, ...loadPlanItems()], record, sampleWorkspace)) {
        setError('A matching Plan item appeared. Open Plan to review it before saving.');
        return;
      }
      const saved = await onSave(ownerId, record, followUpGuard(origin.sourceRecordIds, workspace));
      if (!mounted.current) return;
      assertCurrent();
      if (saved === 'changed') {
        setChangedEvidence(true);
        return;
      }
      if (!saved) {
        setError('This proposal already has a Plan item. Open Plan to review the saved item.');
        return;
      }
      navigate(planItemHref(record.id, draftDate), { replace: true, state: { planItemScope: scope } });
    } catch {
      if (mounted.current) setError('Could not save this draft. Your edits are still here.');
    } finally {
      inFlight.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  return (
    <section aria-label="Review follow-up draft" className="space-y-3 rounded-panel bg-white p-4 shadow-panel sm:p-5">
      <h2 className="text-lg font-semibold text-ink">Review follow-up draft</h2>
      {wrongScope ? <p role="alert">This draft belongs to another workspace. Switch back to the originating workspace and reopen it from Review.</p>
        : loading ? <p role="status">Checking the proposal and Plan items…</p>
        : unavailable ? <><p role="alert">The proposal evidence is unavailable. Your draft is still open.</p>
          <button type="button" className="min-h-11 font-semibold text-brand-blue underline" onClick={retry}>Retry evidence</button></>
        : stale || evidenceChanged || changedEvidence ? <>
          <p role="alert">The proposal or its source evidence changed. Open Review to choose a current proposal.</p>
          {editedLabel?.trim() && <label className="block text-sm font-semibold">Your unsaved wording
            <textarea readOnly value={editedLabel} className="mt-1 block w-full rounded-lg border border-line px-3 py-2" />
          </label>}
        </>
        : (
          <form onSubmit={event => { event.preventDefault(); void save(); }} className="space-y-3">
            <p className="text-sm text-muted">{workspaceName} · Proposed{ownerId === null ? ' · This browser only' : ''}</p>
            <p className="text-sm">{proposal?.accountName}{deal && <> · {deal.opportunityName}</>}</p>
            {quote && <p className="break-words text-sm text-ink">Quote {quote.quoteId} · {quote.validUntil < today ? 'Expired' : 'Valid through'} {formatSafeBusinessDate(quote.validUntil)}</p>}
            <label className="block text-sm font-semibold">Follow-up
              <input autoFocus className="mt-1 block min-h-11 w-full rounded-lg border border-line px-3"
                value={label} maxLength={500} disabled={saving} onChange={event => setEditedLabel(event.target.value)} required />
            </label>
            <label className="block text-sm font-semibold">Plan date
              <input type="date" className="mt-1 block min-h-11 max-w-full rounded-lg border border-line px-3"
                value={draftDate} disabled={saving} onChange={event => setDraftDate(event.target.value)} required />
            </label>
            {quote && afterValidity && <p role="status" className="text-sm text-amber-800">
              This date is after the quote expires. Check revised terms before contacting the customer.
            </p>}
            {quote && !afterValidity && <QuoteMessageEditor quote={quote} scope={scope} today={today} />}
            <div className="text-sm text-muted">
              <p className="font-semibold text-ink">Source evidence</p>
              <ul className="list-disc break-words pl-5">
                {origin.sourceRecordIds.map((id, index) => <li key={id}>{citations[index]}</li>)}
              </ul>
            </div>
            {duplicate && <p role="alert">Possible duplicate: “{duplicate.label}” on {formatSafeBusinessDate(duplicate.date)}.
              {duplicate.reviewProposal?.proposalId === origin.proposalId ? ' This proposal already has a Plan item.' : ' Change the draft or review the existing item.'}
            </p>}
            {duplicate && <Link replace to={planItemHref(duplicate.id, duplicate.date)} state={{planItemScope: scope}} className="inline-flex min-h-11 items-center font-semibold text-brand-blue underline">Open matching Plan week</Link>}
            {error && <p role="alert">{error}</p>}
            <button type="submit" disabled={saving || !reviewedBasis || Boolean(duplicate) || !candidate.label.trim() || !isValidBusinessDate(draftDate)}
              className="min-h-11 rounded-lg bg-brand-blue px-4 font-semibold text-white disabled:opacity-50">Save to Plan</button>
          </form>
        )}
      {!saving && <nav aria-label="Leave follow-up draft" className="flex flex-wrap gap-x-4 text-sm font-semibold text-brand-blue">
        <Link replace to={plan(date)} className="inline-flex min-h-11 items-center underline">Cancel draft</Link>
        <Link replace to={review} className="inline-flex min-h-11 items-center underline">Back to Review</Link>
      </nav>}
    </section>
  );
}
