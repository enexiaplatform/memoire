import {TeamCoordinationPanel} from './TeamCoordinationPanel';
import {SharedWorkspacesPanel} from './SharedWorkspacesPanel';
import {ExternalPromisesPanel} from './ExternalPromisesPanel';
import {FederatedThreadsPanel} from './FederatedThreadsPanel';
import {CrossCompanyStatePanel} from './CrossCompanyStatePanel';
import { selectQualifiedPipeline, disqualifiedLeadIds, isDisqualifiedLeadOutcome } from '../../utils/leadIdentity';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { normalizeEntityName } from '../../utils/accountIdentity.ts';
import { Copy, Loader2 } from 'lucide-react';
import { ReviewAnalyticsSection } from './ReviewAnalyticsSection';
import { ReviewScoreboardPanel } from './ReviewScoreboardPanel';
import { ChangesSinceReviewPanel, LeadFunnelPanel } from './ChangesSinceReviewPanel';
import { CommercialRiskPanel } from '../threads/CommercialRiskPanel';
import { useReviewPlanStatus } from './useReviewPlanStatus';
import { ReviewPlanTracking } from './ReviewPlanTracking';
import { ThreadsSection } from '../threads/ThreadsSection';
import { useCommercialThreads } from '../threads/useCommercialThreads';
import { CommitmentLedgerPanel } from '../commitments/CommitmentLedgerPanel';
import { PersonalLearningPanel } from './PersonalLearningPanel';
import { CommercialLinkagePanel } from './CommercialLinkagePanel';
import { buildCommercialDataReadiness } from '../../domain/commercialLearning/commercialDataReadiness';
import { suggestHistoricalLinks } from '../../domain/commercialKernel/suggestHistoricalLinks';
import { updateSalesActivityLink } from '../../services/salesActivityStore';
import { derivePersonalLearning } from '../../domain/commercialLearning/derivePersonalLearning';
import type { CommercialCommitment } from '../../domain/commercialKernel/types';
import type { CommercialEvidence } from '../../domain/commercialKernel/commercialEvidence';
import { useAuthContext } from '../../auth/authContext';
import { hasLocalSampleData } from '../../utils/dataMode';
import {
  filterSalesActivitiesByPeriod,
  type SalesActivityRecord,
} from '../../services/salesActivityStore';
import { FollowUpImpactPanel } from '../dashboard/FollowUpImpactPanel';
import { WeeklyBusinessReviewPanel } from './WeeklyBusinessReviewPanel';
import { WeeklyCommitmentPanel } from './WeeklyCommitmentPanel';
import { buildWeeklyBusinessReview } from '../../utils/weeklyBusinessReview';
import { generateCommercialLearningBriefMarkdown } from '../../utils/commercialLearningBrief';
import { generateRevenueRiskBriefMarkdown } from '../../utils/revenueRiskBrief';
import { generateFollowUpBriefMarkdown } from '../../utils/followUpBrief';
import { type OperatingContextRecord } from '../../services/operatingContextStore';
import { buildFollowUpImpact } from '../../utils/followUpImpact';
import { type AccountMemoryRecord } from '../../services/accountStore';
import { type ObjectionRecord } from '../../services/objectionStore';
import { type CrmLiteOpportunity } from '../../services/opportunityStore';
import { type QuoteRecord } from '../../services/quoteStore';
import type { OrderReceivableRecord } from '../../utils/receivables';
import type { OrderMilestoneRecord } from '../../utils/orderToCash';
import { type StakeholderRecord } from '../../services/stakeholderStore';
import { type ActionOutcomeRecord } from '../../services/actionOutcomeStore';
import { type OpportunityOutcomeRecord } from '../../services/opportunityOutcomeStore';
import { type SalesAssetRecord } from '../../services/salesAssetStore';
import { getCachedSalesWorkspaceData, loadSalesWorkspaceData } from '../../services/workspaceData';
import { analyzePipelineOutcomeLoop, getActionOutcomesInPeriod } from '../../utils/actionOutcomeLoop';
import {
  buildCommercialReviewBrief,
  type CommercialReviewBrief,
  type CommercialReviewMetric,
} from '../../utils/commercialReviewBrief';
import {
  generatePipelineOpportunityActions,
  type OpportunityRecommendedAction,
} from '../../utils/opportunityActionPlan';
import {
  generateExecutionReviewMarkdown,
  generateWeeklyExecutionReview,
  type ExecutionDealMovement,
  type WeeklyExecutionReview,
} from '../../utils/weeklyExecutionReview';
import {
  generateSalesPlaybookPatterns,
  type SalesPlaybookPattern,
} from '../../utils/salesPlaybook';
import { analyzeAssetNeeds, type SalesAssetNeed } from '../../utils/salesAssetSuggestions';
import { addMonthsClamped, formatSafeBusinessDate, isValidBusinessDate, toLocalDateKey, timestampToLocalDateKey } from '../../utils/safeDate.ts';
import { buildWeeklyTouchSeries, buildWinLossByQuarter } from '../../utils/pipelineInsights';
import { Sparkline } from '../../components/charts/Sparkline';
import { MiniBarChart } from '../../components/charts/MiniBarChart';
import { SkeletonScreen, SkeletonCard } from '../../components/common/Skeleton';
import { PageContainer, PageHeader } from '../../components/layout/PageFrame';
import { analyzePersonalSalesLearning, type PersonalSalesLearningAnalysis } from '../../utils/personalSalesLearning.ts';
import {
  generateMonthlySalesRecap,
  generateSalesRecapMarkdown,
  generateWeeklySalesRecap,
  type SalesActivityRecap,
  type SalesRecapPeriod,
  type SalesRecapRange,
} from '../../utils/salesActivityRecap';

export type ReviewTab = 'review' | 'analytics';

const reviewTabs: { value: ReviewTab; label: string }[] = [
  { value: 'review', label: 'Weekly review' },
  // Named for both halves: the charts are the analytics, and what the book is
  // starting to show about how this seller wins is the learning.
  { value: 'analytics', label: 'Learning & Analytics' },
];

/**
 * Review is one destination that closes the weekly loop.
 *
 * Pipeline Defense was a tab here, producing a brief to take into a manager's
 * pipeline review, until 2026-09-15: no workspace ever saved one, and what it
 * answered deal by deal - is the evidence behind this stage - is on every deal
 * now as its MEDDIC score. Analytics is what remains of the Dashboard: trend and history,
 * a weekly question, answered where the weekly work happens.
 */
export function SalesReviewsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const nextActions = useRef<HTMLDetailsElement>(null);
  const followUpHeading = useRef<HTMLHeadingElement>(null);
  const showNextActions = (target?: HTMLElement | null) => {
    const section = nextActions.current;
    if (!section) return;
    section.open = true;
    (target ?? section.querySelector('summary'))?.focus();
  };
  const rawTab = searchParams.get('view');
  // ?view=defense was the retired Pipeline Defense tab; it opens the review.
  const tab: ReviewTab = rawTab === 'analytics' ? rawTab : 'review';
  const openSupplierIntake = tab === 'review' && searchParams.get('intake') === 'supplier';
  const { user: reviewUser, session: reviewSession } = useAuthContext();
  const reviewSample = hasLocalSampleData();
  const reviewScope = useMemo(() => ({userId:reviewSample?null:reviewUser?.id||null,sampleDataActive:reviewSample}),[reviewSample,reviewUser?.id]);
  const { rankedRecommendations: reviewRecommendations, attentionError, attentionLoading, attentionUnavailable, attentionRetrying, retryAttention, attentionScope,
    attentionSources, workspaceName, commitments: teamCommitments, workspace: teamWorkspace } = useCommercialThreads();
  const reviewPlanOwner = tab === 'review' && !reviewSample && reviewSession ? reviewUser?.id : undefined;
  const reviewPlan = useReviewPlanStatus(reviewPlanOwner, attentionScope, reviewSession?.access_token);
  const reviewReturn = location.state?.reviewReturn;
  const returnItemId = reviewPlanOwner && reviewReturn?.scope === attentionScope
    && typeof reviewReturn.itemId === 'string' ? reviewReturn.itemId : undefined;

  // One period for the whole tab. The scoreboard declares it and the recap
  // below reads it: two period pickers on one page meant the headline and the
  // detail could be describing different weeks, which is worse than either.
  const [periodType, setPeriodType] = useState<SalesRecapPeriod>('week');
  const [anchorDate, setAnchorDate] = useState(() => new Date());
  const period = useMemo(() => getRecapRange(periodType, anchorDate), [anchorDate, periodType]);

  const selectTab = (next: ReviewTab) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'review') params.delete('view');
    else { params.set('view', next); params.delete('intake'); }
    setSearchParams(params, { replace: true });
  };

  return (
    <PageContainer density="compact">
      <PageHeader
        size="compact"
        descriptionDisclosure
        title="Review"
        description="Close the week: what moved, what slipped, what went quiet, where money is stuck - and what you commit to next."
        actions={
          <div className="inline-flex flex-wrap rounded-full border border-line bg-gray-50 p-1" role="tablist" aria-label="Review section">
            {reviewTabs.map((option) => (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={tab === option.value}
                onClick={() => selectTab(option.value)}
                className={`rounded-full px-4 py-1.5 text-sm font-bold transition ${
                  tab === option.value ? 'bg-navy text-white' : 'text-gray-600 hover:bg-white'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        }
      />

      {tab === 'review' && (
        <>
          {/* The week as four questions, in the order somebody closing a week
              actually asks them. They were already the four things this tab
              produced; what was missing was any statement that they were one
              argument rather than five independent panels, so a reader met a
              scoreboard, then a ledger, then a recap, then a brand chart, and
              had to assemble the story themselves. */}
          <div className="flex flex-wrap items-center justify-between gap-x-4">
            <ReviewNarrativeLabel label="What happened?" hint="What closed, what moved, and what you promised" />
            <div className="flex flex-wrap gap-x-4">
              {reviewPlanOwner && reviewPlan.status.state === 'ready' && reviewPlan.status.rows.length > 0 && (
                <button type="button" className="min-h-11 text-sm font-semibold text-brand-blue underline"
                  onClick={() => showNextActions(followUpHeading.current)}>
                  Track follow-ups ({reviewPlan.status.rows.length})
                </button>
              )}
              <button type="button" className="min-h-11 text-sm font-semibold text-brand-blue underline"
                onClick={() => showNextActions()}>
                Jump to next actions
              </button>
            </div>
          </div>

          {/* The movement first: what the records prove changed since the week
              was last closed. The scoreboard below is the outcome of a period;
              this is the news, and it is what a review opens on. */}
          <ChangesSinceReviewPanel />

          {/* The outcome, first and above everything else. What closed in this
              window, how that compares with the one before, and what it leaves
              of the quarter and the year. */}
          <ReviewScoreboardPanel
            periodKind={periodType}
            period={{ kind: periodType, label: period.label, start: period.start, end: period.end }}
            onPeriodKindChange={setPeriodType}
            onShiftPeriod={(direction: -1 | 1) => setAnchorDate((date) => shiftRecapAnchor(date, periodType, direction))}
            onResetPeriod={() => setAnchorDate(new Date())}
          />

          {/* Promises kept is the other half of an outcome: a period that hit
              its number by abandoning everything it committed to is not a good
              period, and this is the only place that shows it. */}
          <CommitmentLedgerPanel title="Commitment performance" showComposer={false} />

          <ReviewNarrativeLabel
            label="Why?"
            hint="What the week was made of, and what Memoire has learned from it"
          />
          <WeeklyReviewSection periodType={periodType} period={period} />

          {/* The start of the lifecycle, read as learning: how fast leads are
              touched, how many become pipeline, which sources are worth the
              time. Renders nothing on a workspace with no leads. */}
          <LeadFunnelPanel />

          {/* Products owns current/all-time portfolio readings; Review keeps
              its selected-period story. Original brand text remains available
              as an explicit classification check in Products. */}
          <Link to="/app/products" className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-blue">Review product and brand performance</Link>

          <ReviewNarrativeLabel
            label="What changes next week?"
            hint="What this period leaves standing"
          />
          {/* Forward-looking work, deliberately last and folded. These are the
              two panels Review used to open on; they are what to do about the
              period rather than what the period produced, and Today owns the
              daily version of the same list. */}
          <details ref={nextActions} open={returnItemId || openSupplierIntake ? true : undefined} className="rounded-panel bg-white shadow-panel">
            <summary className="cursor-pointer list-none px-5 py-3">
              <span className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-base font-bold text-ink">What this leaves for next week</span>
                <span className="text-xs font-semibold text-gray-500">
                  {attentionRetrying ? 'Retrying evidence…' : attentionUnavailable ? 'Evidence unavailable' : attentionLoading ? 'Loading evidence…'
                    : `${reviewRecommendations.length} thread${reviewRecommendations.length === 1 ? '' : 's'} at risk`}
                </span>
              </span>
            </summary>
            <div className="flex flex-col gap-4 border-t border-line-soft p-5">
              <CommercialRiskPanel key={attentionScope} recommendations={reviewRecommendations} attention loadError={attentionError}
                loading={attentionLoading} unavailable={attentionUnavailable} retrying={attentionRetrying} onRetryEvidence={retryAttention}
                planDraftScope={reviewPlanOwner ? attentionScope : undefined}
                trackedPlanItems={reviewPlan.status.state === 'ready' && !attentionError ? reviewPlan.status.rows : undefined}
                workspaceName={workspaceName} reviewSources={attentionSources} title="Commercial attention" />
              {reviewPlanOwner && <ReviewPlanTracking key={JSON.stringify([attentionScope, reviewPlanOwner, returnItemId])}
                headingRef={followUpHeading} status={reviewPlan.status} scope={attentionScope} ownerId={reviewPlanOwner}
                workspace={teamWorkspace} returnItemId={returnItemId} onRetry={reviewPlan.retry} />}
              <TeamCoordinationPanel key={'team-'+attentionScope} scope={reviewScope} commitments={teamCommitments} opportunities={teamWorkspace?.opportunities||[]}/>
              <SharedWorkspacesPanel key={'shared-'+attentionScope} scope={reviewScope} commitments={teamCommitments}/>
              <ExternalPromisesPanel key={'external-'+attentionScope} scope={reviewScope} commitments={teamCommitments} workspace={teamWorkspace} workspaceUnavailable={attentionUnavailable} openIntake={openSupplierIntake}/>
              <FederatedThreadsPanel key={'federated-'+attentionScope} scope={reviewScope}/>
              <CrossCompanyStatePanel key={'cross-company-'+attentionScope} scope={reviewScope}/>
              <ThreadsSection title="Threads to look at" description="Quietest first" limit={4} />
            </div>
          </details>
        </>
      )}
      {tab === 'analytics' && <ReviewAnalyticsSection />}
    </PageContainer>
  );
}

/**
 * A step in the weekly argument.
 *
 * Level-3 typography, like the bands on the analytics tab and the labels on
 * Today: it names the question and leaves the panel underneath to answer it.
 * Giving these card shells would have added four more boxes to the page whose
 * problem was that everything already looked equally important.
 */
function ReviewNarrativeLabel({ label, hint }: { label: string; hint: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 pt-2">
      <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-gray-400">{label}</h2>
      <p className="text-xs font-medium text-gray-400">{hint}</p>
    </div>
  );
}

/**
 * The detail under the scoreboard: what the period was made of, how execution
 * went, and what it taught. The period itself is owned by the page - this
 * section reads the window it is given rather than carrying a second picker.
 */
function WeeklyReviewSection({
  periodType,
  period,
}: {
  periodType: SalesRecapPeriod;
  period: SalesRecapRange;
}) {
  const { user } = useAuthContext();
  const [activities, setActivities] = useState<SalesActivityRecord[]>([]);
  const [objections, setObjections] = useState<ObjectionRecord[]>([]);
  const [opportunities, setOpportunities] = useState<CrmLiteOpportunity[]>([]);
  const [stakeholders, setStakeholders] = useState<StakeholderRecord[]>([]);
  const [actionOutcomes, setActionOutcomes] = useState<ActionOutcomeRecord[]>([]);
  const [opportunityOutcomes, setOpportunityOutcomes] = useState<OpportunityOutcomeRecord[]>([]);
  const [assets, setAssets] = useState<SalesAssetRecord[]>([]);
  const [accounts, setAccounts] = useState<AccountMemoryRecord[]>([]);
  const [quotes, setQuotes] = useState<QuoteRecord[]>([]);
  const [receivableRecords, setReceivableRecords] = useState<OrderReceivableRecord[]>([]);
  const [milestoneRecords, setMilestoneRecords] = useState<OrderMilestoneRecord[]>([]);
  // The two kernel collections the learning patterns need. Loaded here with
  // everything else rather than fetched by the panel, so the section cannot
  // draw from a workspace the rest of the page is not looking at.
  const [learningCommitments, setLearningCommitments] = useState<CommercialCommitment[]>([]);
  const [learningEvidence, setLearningEvidence] = useState<CommercialEvidence[]>([]);
  /** Which suggestion is being written, so its two buttons can disable. */
  const [applyingLink, setApplyingLink] = useState('');
  const [operatingContexts, setOperatingContexts] = useState<OperatingContextRecord[]>([]);
  const [loadingActivities, setLoadingActivities] = useState(true);
  const [recap, setRecap] = useState<SalesActivityRecap | null>(null);
  const [copyMessage, setCopyMessage] = useState('');
  const [executionCopyMessage, setExecutionCopyMessage] = useState('');
  const [commercialCopyMessage, setCommercialCopyMessage] = useState('');
  const [learningBriefMessage, setLearningBriefMessage] = useState('');
  const sampleDataActive = hasLocalSampleData();
  const dataUserId = sampleDataActive ? undefined : user?.id;

  const periodActivities = useMemo(
    () => filterSalesActivitiesByPeriod(activities, period),
    [activities, period]
  );
  const periodObjections = useMemo(
    () => objections.filter((objection) => isObjectionInPeriod(objection, period)),
    [objections, period]
  );
  const recommendedDealActions = useMemo(
    () => buildPeriodDealActions({
      opportunities,
      stakeholders,
      objections: periodObjections,
      activities: periodActivities,
      period,
    }),
    [opportunities, stakeholders, periodObjections, periodActivities, period]
  );
  const periodActionOutcomes = useMemo(
    () => getActionOutcomesInPeriod(actionOutcomes, period),
    [actionOutcomes, period]
  );
  const weeklyBusinessReview = useMemo(() => buildWeeklyBusinessReview({
    opportunities,
    quotes,
    receivableRecords,
    milestoneRecords,
    operatingContexts,
    activities,
    opportunityOutcomes,
    accounts,
    period,
  }), [accounts, activities, operatingContexts, opportunities, opportunityOutcomes, period, quotes, receivableRecords, milestoneRecords]);
  // Full activity history goes in (not periodActivities): quiet gaps before the
  // period and replies after a follow-up both matter for honest attribution.
  const periodFollowUpImpact = useMemo(() => buildFollowUpImpact({
    activities,
    opportunities,
    opportunityOutcomes,
    today: period.end,
    windowDays: Math.max(1, Math.round((Date.parse(`${period.end}T00:00:00Z`) - Date.parse(`${period.start}T00:00:00Z`)) / 86_400_000)),
  }), [activities, opportunities, opportunityOutcomes, period]);
  const actionOutcomeSummary = useMemo(
    () => analyzePipelineOutcomeLoop({ opportunities, stakeholders, objections, activities: periodActivities, outcomes: actionOutcomes }),
    [actionOutcomes, opportunities, stakeholders, objections, periodActivities]
  );
  const executionReview = useMemo(
    () => generateWeeklyExecutionReview({
      periodType,
      periodLabel: period.label,
      period,
      opportunities,
      actionOutcomes,
      stakeholders,
      objections,
      activities: periodActivities,
    }),
    [periodType, period, opportunities, actionOutcomes, stakeholders, objections, periodActivities]
  );
  const commercialReviewBrief = useMemo(
    () => buildCommercialReviewBrief({
      receivableRecords,
      milestoneRecords,
      periodLabel: period.label,
      activities,
      opportunities,
      accounts,
      quotes,
      executionReview,
    }),
    [period.label, activities, opportunities, accounts, quotes, executionReview, receivableRecords, milestoneRecords]
  );
  const playbookLearnings = useMemo(
    () => generateSalesPlaybookPatterns({
      opportunities,
      stakeholders,
      objections: periodObjections,
      activities: periodActivities,
      actionOutcomes: periodActionOutcomes,
      opportunityOutcomes,
      executionReview,
      limit: 5,
    }),
    [executionReview, opportunities, stakeholders, periodObjections, periodActivities, periodActionOutcomes, opportunityOutcomes]
  );
  const personalLearning = useMemo(
    () => analyzePersonalSalesLearning({ outcomes: opportunityOutcomes, opportunities, limit: 5 }),
    [opportunities, opportunityOutcomes],
  );

  /**
   * What the closed deals themselves show, as opposed to what was written on
   * their retros.
   *
   * Deliberately a second thing beside `personalLearning` above rather than a
   * merge of it. That one counts the reasons the operator typed - it answers
   * "what do I keep writing down". This one compares behaviour recorded before
   * the close against the outcome, and answers "what do my records contain".
   * Two different questions; folding them would mean neither could be checked.
   *
   * Memoised on the workspace, because it walks every closed deal once per
   * pattern and Review re-renders on every period change above it.
   */
  const bookLearning = useMemo(
    () => derivePersonalLearning({
      opportunities,
      opportunityOutcomes,
      activities,
      stakeholders,
      objections,
      quotes,
      commitments: learningCommitments,
      evidence: learningEvidence,
      // In the demo the sample data is the workspace. Anywhere else a demo
      // record must never reach a comparison about the seller's real history.
      includeSampleRecords: sampleDataActive,
    }),
    [
      activities, learningCommitments, learningEvidence, objections, opportunities,
      opportunityOutcomes, quotes, sampleDataActive, stakeholders,
    ],
  );
  /**
   * How much of this workspace's history is actually connected.
   *
   * The per-pattern counts come straight off `bookLearning` rather than being
   * recomputed: two answers to "is this pattern ready" on one page is exactly
   * the disagreement the kernel exists to prevent.
   */
  const dataReadiness = useMemo(
    () => buildCommercialDataReadiness({
      activities,
      opportunities,
      stakeholders,
      learning: bookLearning,
      evidenceCount: learningEvidence.length,
      commitmentsCount: learningCommitments.length,
      eventHistoryCount: 0,
      includeSampleRecords: sampleDataActive,
    }),
    [
      activities, bookLearning, learningCommitments.length, learningEvidence.length,
      opportunities, sampleDataActive, stakeholders,
    ],
  );

  /**
   * Past interactions that could be placed on a deal. Suggestions only - see
   * `suggestHistoricalLinks` for why nothing here is ever applied on its own.
   */
  const historicalLinks = useMemo(
    () => suggestHistoricalLinks({
      activities,
      opportunities: opportunities.map((opportunity) => ({
        id: opportunity.id,
        accountName: opportunity.accountName,
        opportunityName: opportunity.opportunityName,
        status: opportunity.status,
        createdAt: opportunity.createdAt,
      })),
      includeSampleRecords: sampleDataActive,
    }),
    [activities, opportunities, sampleDataActive],
  );

  const applyHistoricalLink = useCallback(async (activityId: string, opportunityId: string) => {
    const activity = activities.find((item) => item.id === activityId);
    const opportunity = opportunities.find((item) => item.id === opportunityId);
    if (!activity || !opportunity) return;
    setApplyingLink(activityId);
    try {
      // The canonical update path, the same one a manual link uses. There is no
      // second writer for suggested links.
      const updated = await updateSalesActivityLink(activity, {
        linkedOpportunityId: opportunity.id,
        linkedOpportunityName: opportunity.opportunityName,
        linkedAccountName: opportunity.accountName,
        linkStatus: 'Linked',
      }, dataUserId);
      setActivities((current) => current.map((item) => (item.id === updated.id ? updated : item)));
    } catch {
      // The suggestion stays on the list; a failed write is not a decision.
    } finally {
      setApplyingLink('');
    }
  }, [activities, dataUserId, opportunities]);

  const ignoreHistoricalLink = useCallback(async (activityId: string) => {
    const activity = activities.find((item) => item.id === activityId);
    if (!activity) return;
    setApplyingLink(activityId);
    try {
      const updated = await updateSalesActivityLink(activity, { linkStatus: 'Ignored' }, dataUserId);
      setActivities((current) => current.map((item) => (item.id === updated.id ? updated : item)));
    } catch {
      // Same as above: nothing is lost by asking again next week.
    } finally {
      setApplyingLink('');
    }
  }, [activities, dataUserId]);

  const assetNeeds = useMemo(
    () => analyzeAssetNeeds({ patterns: playbookLearnings, objections: periodObjections, assets, opportunities }),
    [assets, opportunities, periodObjections, playbookLearnings]
  );
  const refreshActivities = useCallback(async () => {
    const cachedData = getCachedSalesWorkspaceData(dataUserId);
    if (cachedData) {
      setActivities(cachedData.activities);
      setObjections(cachedData.objections);
      setOpportunities(selectQualifiedPipeline(cachedData.opportunities, disqualifiedLeadIds(cachedData.opportunityOutcomes)));
      setStakeholders(cachedData.stakeholders);
      setActionOutcomes(cachedData.actionOutcomes);
      setOpportunityOutcomes(cachedData.opportunityOutcomes.filter((outcome) => !isDisqualifiedLeadOutcome(outcome)));
      setAssets(cachedData.assets);
      setAccounts(cachedData.accounts);
      setQuotes(cachedData.quotes);
      setReceivableRecords(cachedData.receivableRecords || []);
      setMilestoneRecords(cachedData.milestoneRecords || []);
      setOperatingContexts(cachedData.operatingContext);
      setLearningCommitments(cachedData.commitments);
      setLearningEvidence(cachedData.evidence);
      setLoadingActivities(false);
      return;
    }

    setLoadingActivities(true);
    const workspaceData = await loadSalesWorkspaceData(dataUserId);
    setActivities(workspaceData.activities);
    setObjections(workspaceData.objections);
    setOpportunities(selectQualifiedPipeline(workspaceData.opportunities, disqualifiedLeadIds(workspaceData.opportunityOutcomes)));
    setStakeholders(workspaceData.stakeholders);
    setActionOutcomes(workspaceData.actionOutcomes);
    setOpportunityOutcomes(workspaceData.opportunityOutcomes.filter((outcome) => !isDisqualifiedLeadOutcome(outcome)));
    setAssets(workspaceData.assets);
    setAccounts(workspaceData.accounts);
    setQuotes(workspaceData.quotes);
    setReceivableRecords(workspaceData.receivableRecords || []);
    setMilestoneRecords(workspaceData.milestoneRecords || []);
    setOperatingContexts(workspaceData.operatingContext);
    setLearningCommitments(workspaceData.commitments);
    setLearningEvidence(workspaceData.evidence);
    setLoadingActivities(false);
  }, [dataUserId]);

  useEffect(() => {
    refreshActivities();
  }, [refreshActivities]);

  useEffect(() => {
    setRecap(null);
    setCopyMessage('');
    setExecutionCopyMessage('');
    setCommercialCopyMessage('');
  }, [periodType, period.start, period.end]);

  const generateRecap = () => {
    const nextRecap = periodType === 'week'
      ? generateWeeklySalesRecap(periodActivities, period)
      : generateMonthlySalesRecap(periodActivities, period);
    setRecap(nextRecap);
  };

  const copyRecap = async () => {
    if (!recap) return;
    const markdown = generateSalesRecapMarkdown(recap);
    try {
      await navigator.clipboard.writeText(markdown);
      setCopyMessage('Copied recap.');
    } catch {
      setCopyMessage(markdown);
    }
  };

  const copyExecutionReview = async () => {
    const markdown = generateExecutionReviewMarkdown(executionReview);
    try {
      await navigator.clipboard.writeText(markdown);
      setExecutionCopyMessage('Copied execution review.');
    } catch {
      setExecutionCopyMessage(markdown);
    }
  };

  const copyCommercialReviewBrief = async () => {
    try {
      await navigator.clipboard.writeText(commercialReviewBrief.markdown);
      setCommercialCopyMessage('Copied commercial brief.');
    } catch {
      setCommercialCopyMessage(commercialReviewBrief.markdown);
    }
  };

  return (
    <div className="flex w-full max-w-none flex-col gap-5">
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="max-w-2xl text-sm leading-6 text-gray-500">
            Summarize the week for review and sharing. Today remains the daily command center.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={copyCommercialReviewBrief}
            disabled={loadingActivities}
            className="inline-flex items-center gap-2 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
          >
            {loadingActivities ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
            Copy weekly brief
          </button>
            {/* No data-mode pill. One sync state, in the app header, for
                every page - see the note on Today. */}
        </div>
      </header>

      <section className="rounded-panel bg-white shadow-panel p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="text-base font-bold text-ink">What the period was made of</h2>
          <p className="text-xs font-semibold text-gray-500">{period.label}</p>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={generateRecap}
            disabled={loadingActivities}
            className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-4 py-2 text-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-60"
          >
            {loadingActivities ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Generate activity recap
          </button>
          <button
            type="button"
            onClick={refreshActivities}
            className="rounded-full border border-line bg-white px-3 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50"
          >
            Refresh activities
          </button>
          <Link
            to="/app/timeline?view=history"
            className="rounded-full border border-line bg-white px-3 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50"
          >
            Open activity calendar
          </Link>
          <span className="text-sm font-semibold text-gray-500">
            {periodActivities.length} activities in this period
          </span>
        </div>
      </section>

      <WeeklyBusinessReviewPanel
        review={weeklyBusinessReview}
        periodLabel={period.label}
        copyMessage={learningBriefMessage}
        onCopyLearningBrief={async () => {
          const markdown = generateCommercialLearningBriefMarkdown({
            objections,
            opportunityOutcomes,
            opportunities,
            activities,
            periodLabel: period.label,
          });
          try {
            await navigator.clipboard.writeText(markdown);
            setLearningBriefMessage('Learning Brief copied.');
          } catch {
            setLearningBriefMessage('Clipboard unavailable - brief could not be copied.');
          }
        }}
        onCopyRevenueRiskBrief={async () => {
          const markdown = generateRevenueRiskBriefMarkdown({
            opportunities,
            quotes,
            receivableRecords,
            milestoneRecords,
            activities,
            accounts,
            periodLabel: period.label,
          });
          try {
            await navigator.clipboard.writeText(markdown);
            setLearningBriefMessage('Revenue Risk Brief copied.');
          } catch {
            setLearningBriefMessage('Clipboard unavailable - brief could not be copied.');
          }
        }}
        onCopyFollowUpBrief={async () => {
          const markdown = generateFollowUpBriefMarkdown({
            activities,
            opportunities,
            opportunityOutcomes,
            periodLabel: period.label,
          });
          try {
            await navigator.clipboard.writeText(markdown);
            setLearningBriefMessage('Follow-up Brief copied.');
          } catch {
            setLearningBriefMessage('Clipboard unavailable - brief could not be copied.');
          }
        }}
        commitmentSlot={(
          <WeeklyCommitmentPanel
            suggestions={weeklyBusinessReview.nextWeekPriorities}
            activities={activities}
            userId={dataUserId}
            sampleDataActive={sampleDataActive}
          />
        )}
      />

      <ReviewFold
        title="How the period was worked"
        hint="Rhythm, the day-by-day timeline, follow-up impact and the commercial brief"
      >
        <ExecutionRhythmCharts activities={activities} opportunities={opportunities} />
        <FollowUpImpactPanel impact={periodFollowUpImpact} periodLabel={period.label} />
        <ActivityTimelinePanel activities={periodActivities} periodLabel={period.label} />
      </ReviewFold>

      <ReviewFold title="Full commercial brief" hint="The supporting reading behind this period’s priorities"><CommercialReviewBriefPanel
        brief={commercialReviewBrief}
        onCopy={copyCommercialReviewBrief}
        copyMessage={commercialCopyMessage}
        loading={loadingActivities}
      /></ReviewFold>

      {periodObjections.length > 0 && (
        <section className="rounded-lg border border-amber-200 bg-amber-50/70 p-5 shadow-sm">
          <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
            <div>
              <p className="text-sm font-bold text-amber-950">Objection movement in this period</p>
              <p className="mt-1 text-sm text-amber-800">
                {periodObjections.filter((item) => item.status === 'Open').length} open, {periodObjections.filter((item) => item.status === 'Resolved').length} resolved, {periodObjections.filter((item) => item.impact === 'High').length} high-impact.
              </p>
            </div>
            <Link to="/app/objections" className="inline-flex w-fit rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
              Open Objection Ledger
            </Link>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
            {periodObjections.slice(0, 4).map((objection) => (
              <div key={objection.id} className="rounded-lg bg-white p-3 ring-1 ring-amber-100">
                <p className="text-xs font-bold uppercase tracking-wide text-amber-700">{objection.accountName || 'No account'} / {objection.opportunityName || 'No opportunity'}</p>
                <p className="mt-1 text-sm font-bold text-ink">{objection.objectionText}</p>
                <p className="mt-1 text-xs font-semibold text-gray-500">{objection.objectionType} | {objection.impact} | {objection.status}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {recommendedDealActions.length > 0 && (
        <RecommendedDealActionsPanel actions={recommendedDealActions} />
      )}

      <ReviewFold
        title="What Memoire learned from it"
        hint="Outcomes of the actions you took, execution quality, playbook patterns and the assets you were missing"
      >
        {(periodActionOutcomes.length > 0 || actionOutcomeSummary.unresolvedCriticalActions.length > 0) && (
          <ActionOutcomesPanel
            periodOutcomes={periodActionOutcomes}
            unresolvedCriticalActions={actionOutcomeSummary.unresolvedCriticalActions}
          />
        )}

        {executionReview.executionSummary.recommendedActionsCount > 0 || executionReview.periodOutcomes.length > 0 ? (
          <ExecutionReviewPanel
            review={executionReview}
            onCopy={copyExecutionReview}
            copyMessage={executionCopyMessage}
          />
        ) : null}

        {playbookLearnings.length > 0 && (
          <SuggestedPlaybookLearningsPanel patterns={playbookLearnings} />
        )}

        <PersonalOutcomeLearningPanel learning={personalLearning} />

        <PersonalLearningPanel learning={bookLearning} />

        <CommercialLinkagePanel
          readiness={dataReadiness}
          review={historicalLinks}
          applying={applyingLink}
          onLink={applyHistoricalLink}
          onIgnore={ignoreHistoricalLink}
        />

        {assetNeeds.length > 0 && (
          <AssetNeedsPanel needs={assetNeeds} />
        )}
      </ReviewFold>

      {loadingActivities ? (
        <SkeletonScreen label="Loading your activity review">
          <div className="grid gap-4 xl:grid-cols-2">
            <SkeletonCard lines={4} />
            <SkeletonCard lines={4} />
          </div>
        </SkeletonScreen>
      ) : periodActivities.length === 0 ? (
        <EmptyReviewsState />
      ) : recap ? (
        <RecapContent recap={recap} onCopy={copyRecap} copyMessage={copyMessage} activities={periodActivities} />
      ) : (
        <div className="rounded-lg border border-dashed border-gray-300 bg-white p-8 text-center">
          <p className="text-sm font-bold text-ink">Activities are ready for review.</p>
          <p className="mt-2 text-sm text-gray-500">Generate a recap to see insights, next actions, objections, and follow-ups.</p>
        </div>
      )}
    </div>
  );
}

/**
 * A group of review panels behind one heading.
 *
 * Review had seventeen top-level sections, and a review nobody scrolls to the
 * end of is not a review. What a period summary owes the reader is two things -
 * what happened, and what to highlight - and both are answered by the scoreboard,
 * the metric row and the insight panels that stay open. Everything else is the
 * working behind them: worth keeping, worth being able to reach, not worth
 * making somebody scroll past every Monday.
 */
function ReviewFold({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <details className="rounded-lg border border-line bg-white shadow-sm">
      <summary className="cursor-pointer list-none px-5 py-3">
        <span className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-base font-bold text-ink">{title}</span>
          <span className="text-xs font-semibold text-gray-500">{hint}</span>
        </span>
      </summary>
      <div className="space-y-5 border-t border-line-soft p-5">{children}</div>
    </details>
  );
}

function ExecutionRhythmCharts({
  activities,
  opportunities,
}: {
  activities: SalesActivityRecord[];
  opportunities: CrmLiteOpportunity[];
}) {
  const touchSeries = useMemo(() => buildWeeklyTouchSeries(activities), [activities]);
  const winLoss = useMemo(() => buildWinLossByQuarter(opportunities), [opportunities]);
  const hasTouches = touchSeries.some((point) => point.count > 0);
  const hasOutcomes = winLoss.some((quarter) => quarter.won > 0 || quarter.lost > 0);
  if (!hasTouches && !hasOutcomes) return null;

  const thisWeek = touchSeries[touchSeries.length - 1]?.count ?? 0;
  const previousWeeks = touchSeries.slice(0, -1);
  const weeklyAverage = previousWeeks.length > 0
    ? previousWeeks.reduce((sum, point) => sum + point.count, 0) / previousWeeks.length
    : 0;

  return (
    <section className="grid gap-4 xl:grid-cols-2">
      {hasTouches && (
        <div className="rounded-panel bg-white shadow-panel p-5">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Follow-up rhythm</p>
          <h2 className="mt-1 text-lg font-bold text-ink">
            {thisWeek} customer touch{thisWeek === 1 ? '' : 'es'} this week
            {weeklyAverage > 0 && thisWeek < weeklyAverage ? ' - below your usual pace' : ''}
          </h2>
          <div className="mt-4">
            <Sparkline
              ariaLabel={`Customer touches per week over the last ${touchSeries.length} weeks`}
              points={touchSeries.map((point) => ({ label: point.weekLabel, value: point.count }))}
            />
          </div>
          <p className="mt-3 text-xs font-semibold text-gray-400">Recorded customer touches per week (week starting date).</p>
        </div>
      )}
      {hasOutcomes && (
        <div className="rounded-panel bg-white shadow-panel p-5">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Win / loss</p>
          <h2 className="mt-1 text-lg font-bold text-ink">How the last quarters closed</h2>
          <div className="mt-4 grid grid-cols-2 gap-4">
            <div>
              <MiniBarChart
                ariaLabel="Deals won per quarter"
                color="#2E7D32"
                height={80}
                items={winLoss.map((quarter) => ({ label: quarter.label, value: quarter.won, valueText: `${quarter.won} won` }))}
              />
              <p className="mt-1 text-center text-xs font-bold text-emerald-700">Won</p>
            </div>
            <div>
              <MiniBarChart
                ariaLabel="Deals lost per quarter"
                color="#DC2626"
                height={80}
                items={winLoss.map((quarter) => ({ label: quarter.label, value: quarter.lost, valueText: `${quarter.lost} lost` }))}
              />
              <p className="mt-1 text-center text-xs font-bold text-red-700">Lost</p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function ActivityTimelinePanel({ activities, periodLabel }: { activities: SalesActivityRecord[]; periodLabel: string }) {
  if (activities.length === 0) return null;
  const groups = new Map<string, SalesActivityRecord[]>();
  [...activities]
    .filter((activity) => isValidBusinessDate(activity.activityDate))
    .sort((left, right) => right.activityDate.localeCompare(left.activityDate) || right.createdAt.localeCompare(left.createdAt))
    .forEach((activity) => {
      const day = groups.get(activity.activityDate) || [];
      day.push(activity);
      groups.set(activity.activityDate, day);
    });
  if (groups.size === 0) return null;

  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-sm font-bold text-ink">Activity timeline</p>
          <p className="mt-1 text-sm text-gray-500">Every recorded customer touch in {periodLabel}, grouped by day.</p>
        </div>
        <Link to="/app/timeline?view=history" className="text-sm font-bold text-brand-blue hover:underline">
          Open full calendar
        </Link>
      </div>
      <div className="mt-4 space-y-4">
        {[...groups.entries()].map(([date, dayActivities]) => (
          <div key={date}>
            <p className="text-xs font-bold uppercase tracking-wide text-gray-400">{formatSafeBusinessDate(date)}</p>
            <ul className="mt-2 space-y-2">
              {dayActivities.map((activity) => (
                <li key={activity.id} className="flex flex-col gap-1 rounded-lg border border-line-soft bg-gray-50 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-gray-800" title={activity.summary || activity.rawNote}>
                      {activity.summary || activity.rawNote || 'Activity recorded'}
                    </p>
                    <p className="mt-0.5 text-xs text-gray-500">
                      {[activity.activityType, activity.linkedAccountName || activity.accountName].filter(Boolean).join(' · ') || 'Unlinked activity'}
                    </p>
                  </div>
                  {activity.nextAction ? (
                    <p className="shrink-0 text-xs font-semibold text-brand-blue" title={activity.nextAction}>
                      Next: {activity.nextAction.length > 44 ? `${activity.nextAction.slice(0, 44)}…` : activity.nextAction}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function CommercialReviewBriefPanel({
  brief,
  onCopy,
  copyMessage,
  loading,
}: {
  brief: CommercialReviewBrief;
  onCopy: () => void;
  copyMessage: string;
  loading: boolean;
}) {
  const fallbackMarkdown = copyMessage && copyMessage !== 'Copied commercial brief.' ? copyMessage : '';

  return (
    <section className="rounded-lg border border-blue-100 bg-blue-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-sm font-bold text-blue-950">Commercial Review Brief</p>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-blue-900/75">
            {brief.summary}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {copyMessage && (
            <span className="text-xs font-bold text-emerald-700">
              {copyMessage === 'Copied commercial brief.' ? copyMessage : 'Copy failed - brief shown below.'}
            </span>
          )}
          <button
            type="button"
            onClick={onCopy}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
            Copy commercial brief
          </button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {brief.metrics.map((metric) => (
          <CommercialMetricCard key={metric.label} metric={metric} />
        ))}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 xl:grid-cols-[1.2fr_1fr]">
        <div className="rounded-lg bg-white p-4 ring-1 ring-blue-100">
          <p className="text-xs font-bold uppercase tracking-wide text-gray-400">This review needs</p>
          <p className="mt-2 text-sm font-bold text-ink">{brief.nextActions[0] || 'Pick one commercial action and capture the outcome.'}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to="/app/opportunities" className="rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-xs font-bold text-brand-blue">Deal evidence</Link>
            <Link to="/app/quotes" className="rounded-full border border-amber-100 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-700">Quotes</Link>
            <Link to="/app/revenue" className="rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700">Revenue</Link>
          </div>
        </div>

        <div className="rounded-lg bg-white p-4 ring-1 ring-blue-100">
          <p className="text-xs font-bold uppercase tracking-wide text-gray-400">Top accounts</p>
          {brief.topAccounts.length ? (
            <ul className="mt-2 space-y-2 text-sm leading-5 text-gray-600">
              {brief.topAccounts.slice(0, 3).map((account) => (
                <li key={account}>- {account}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-gray-500">No stale account follow-up detected.</p>
          )}
        </div>
      </div>

      <details className="mt-4 rounded-lg bg-white p-4 ring-1 ring-blue-100">
        <summary className="cursor-pointer text-sm font-bold text-ink">More signals</summary>
        <div className="mt-3 grid grid-cols-1 gap-3 text-sm leading-6 text-gray-600 lg:grid-cols-2">
          <p>{brief.pipelineLine}</p>
          <p>{brief.quoteLine}</p>
          <p>{brief.revenueLine}</p>
          <p>{brief.paymentLine}</p>
        </div>
        {fallbackMarkdown && (
          <pre className="mt-4 max-h-80 overflow-auto rounded-lg bg-gray-950 p-4 text-xs leading-5 text-white">
            {fallbackMarkdown}
          </pre>
        )}
      </details>
    </section>
  );
}

function CommercialMetricCard({ metric }: { metric: CommercialReviewMetric }) {
  const toneClass = {
    blue: 'bg-blue-50 text-brand-blue',
    green: 'bg-emerald-50 text-emerald-700',
    amber: 'bg-amber-50 text-amber-700',
    red: 'bg-red-50 text-red-700',
  }[metric.tone];

  return (
    <div className="rounded-lg border border-line-soft bg-white p-4">
      <p className="text-xs font-bold uppercase tracking-wide text-gray-400">{metric.label}</p>
      <p className={`mt-2 inline-flex max-w-full rounded-full px-3 py-1 text-sm font-black ${toneClass}`}>{metric.value}</p>
    </div>
  );
}

function RecapContent({
  recap,
  onCopy,
  copyMessage,
  activities,
}: {
  recap: SalesActivityRecap;
  onCopy: () => void;
  copyMessage: string;
  activities: SalesActivityRecord[];
}) {
  const activityByDay = groupActivitiesByDate(activities);
  const accountCounts = recap.topAccounts;

  return (
    <div className="space-y-6">
      <section className="rounded-panel bg-white shadow-panel p-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-sm font-bold text-ink">{capitalize(recap.periodType)} recap</p>
            <h2 className="mt-1 text-2xl font-bold text-ink">{recap.periodLabel}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {copyMessage && <span className="text-xs font-bold text-emerald-700">{copyMessage === 'Copied recap.' ? copyMessage : 'Copy failed - recap shown in message.'}</span>}
            <button
              type="button"
              onClick={onCopy}
              className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Recap
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-6">
          <MetricCard label="Activities" value={recap.totalActivities} />
          <MetricCard label="Active days" value={recap.activeDays} />
          <MetricCard label="Accounts" value={recap.accountsTouched.length} />
          <MetricCard label="Opportunities" value={recap.opportunitiesTouched.length} />
          <MetricCard label="Next actions" value={recap.openNextActions.length} tone={recap.openNextActions.length > 0 ? 'blue' : 'amber'} />
          <MetricCard label="Objections" value={recap.objectionsCaptured.length} tone={recap.objectionsCaptured.length > 0 ? 'amber' : 'green'} />
        </div>
      </section>

      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel title="Recap insights" items={recap.insights} tone="blue" />
        <Panel title="Recommended actions" items={recap.recommendedActions} tone="amber" />
      </section>

      {/* Six panels of working out, folded.
          A review answers two questions - what happened, and what to highlight -
          and both are answered above by the metric row and the two insight
          panels. Everything here is the evidence behind those, which is worth
          having and is not worth scrolling past every week to reach the end of
          the page. Opening it is one click; being made to read it was the
          reason the page felt long. */}
      <details className="rounded-lg border border-line bg-white shadow-sm">
        <summary className="cursor-pointer list-none px-5 py-3">
          <span className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-base font-bold text-ink">The detail behind these numbers</span>
            <span className="text-xs font-semibold text-gray-500">
              Breakdowns, open next actions, objections and follow-ups
            </span>
          </span>
        </summary>
        <div className="space-y-5 border-t border-line-soft p-5">
          <section className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <BreakdownPanel title="By activity type" data={recap.activityTypeBreakdown} />
            <AccountBreakdownPanel accounts={accountCounts} />
            <BreakdownPanel title="By day" data={Object.fromEntries(Object.entries(activityByDay).map(([day, items]) => [day, items.length]))} />
          </section>

          <section className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <NextActionsPanel actions={recap.openNextActions} />
            <ObjectionsPanel objections={recap.objectionsCaptured} />
            <FollowUpsPanel followUps={recap.followUpsCaptured} />
          </section>
        </div>
      </details>
    </div>
  );
}

function RecommendedDealActionsPanel({ actions }: { actions: OpportunityRecommendedAction[] }) {
  return (
    <section className="rounded-lg border border-blue-100 bg-blue-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-sm font-bold text-blue-950">Recommended Deal Actions</p>
          <p className="mt-1 text-sm text-blue-800">
            Next-best-actions from opportunities touched in this period, related objections, and captured follow-ups.
          </p>
        </div>
        <Link to="/app/opportunities" className="inline-flex w-fit rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Open opportunities
        </Link>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
        {actions.slice(0, 6).map((action) => (
          <div key={action.id} className="rounded-lg bg-white p-3 ring-1 ring-blue-100">
            <div className="flex flex-wrap gap-2">
              <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${action.priority === 'High' ? 'bg-red-50 text-red-700' : action.priority === 'Medium' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
                {action.priority}
              </span>
              <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-bold text-brand-blue">{action.sourceType}</span>
              {action.suggestedDueDate && <span className="rounded-full bg-gray-50 px-2.5 py-1 text-xs font-bold text-gray-600">Due {formatSafeBusinessDate(action.suggestedDueDate)}</span>}
            </div>
            <p className="mt-2 text-xs font-bold uppercase tracking-wide text-gray-400">{action.accountName} / {action.opportunityName}</p>
            <p className="mt-1 text-sm font-bold text-ink">{action.title}</p>
            <p className="mt-1 text-xs leading-5 text-gray-500">{action.reason}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function PersonalOutcomeLearningPanel({ learning }: { learning: PersonalSalesLearningAnalysis }) {
  return (
    <section className="rounded-lg border border-indigo-100 bg-indigo-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-sm font-bold text-indigo-950">Personal learning from outcomes</p>
          <p className="mt-1 text-sm leading-6 text-indigo-900/75">
            Closed-loop learning from wins, losses, delays, and no-decision retros. Pattern language stays cautious until enough outcomes exist.
          </p>
        </div>
        <Link to="/app/opportunities" className="inline-flex w-fit rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Record outcome
        </Link>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
        <LearningFact label="Recurring pattern" value={learning.weeklyBriefSection.recurringPattern} />
        <LearningFact label="Behavior change" value={learning.weeklyBriefSection.suggestedBehaviorChange} />
        <LearningFact label="Apply to" value={learning.weeklyBriefSection.dealToApplyItTo} />
      </div>
      {learning.weeklyBriefSection.lowDataMessage && (
        <p className="mt-3 rounded-lg bg-white px-3 py-2 text-sm font-semibold text-indigo-800 ring-1 ring-indigo-100">
          {learning.weeklyBriefSection.lowDataMessage}. Individual retro notes are still visible after each outcome is recorded.
        </p>
      )}
    </section>
  );
}

function LearningFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white p-4 ring-1 ring-indigo-100">
      <p className="text-xs font-bold uppercase tracking-wide text-indigo-700">{label}</p>
      <p className="mt-2 text-sm font-semibold leading-6 text-gray-700">{value}</p>
    </div>
  );
}

function ActionOutcomesPanel({
  periodOutcomes,
  unresolvedCriticalActions,
}: {
  periodOutcomes: ActionOutcomeRecord[];
  unresolvedCriticalActions: OpportunityRecommendedAction[];
}) {
  const completed = periodOutcomes.filter((outcome) => outcome.status === 'Done');
  const dismissed = periodOutcomes.filter((outcome) => outcome.status === 'Dismissed');
  const improved = completed.filter((outcome) => outcome.outcomeType === 'Improved' || outcome.outcomeType === 'Resolved');
  const negativeOrUnclear = completed.filter((outcome) => ['Worsened', 'Still unclear', 'No change', 'Downgrade recommended'].includes(outcome.outcomeType));

  return (
    <section className="rounded-lg border border-emerald-100 bg-emerald-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-sm font-bold text-emerald-950">Action Outcomes</p>
          <p className="mt-1 text-sm text-emerald-800">
            What changed after recommended deal actions were completed, dismissed, or left unresolved.
          </p>
        </div>
        <Link to="/app/opportunities" className="inline-flex w-fit rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Open opportunities
        </Link>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard label="Completed" value={completed.length} tone={completed.length ? 'green' : 'blue'} />
        <MetricCard label="Improved/resolved" value={improved.length} tone={improved.length ? 'green' : 'blue'} />
        <MetricCard label="Unclear/worse" value={negativeOrUnclear.length} tone={negativeOrUnclear.length ? 'amber' : 'green'} />
        <MetricCard label="Dismissed" value={dismissed.length} tone={dismissed.length ? 'amber' : 'blue'} />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-2">
        {[...negativeOrUnclear, ...improved, ...dismissed].slice(0, 4).map((outcome) => (
          <div key={outcome.id} className="rounded-lg bg-white p-3 ring-1 ring-emerald-100">
            <div className="flex flex-wrap gap-2">
              <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${outcome.outcomeType === 'Improved' || outcome.outcomeType === 'Resolved' ? 'bg-emerald-50 text-emerald-700' : outcome.outcomeType === 'Worsened' || outcome.outcomeType === 'Downgrade recommended' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>
                {outcome.outcomeType}
              </span>
              <span className="rounded-full bg-gray-50 px-2.5 py-1 text-xs font-bold text-gray-600">{outcome.status}</span>
            </div>
            <p className="mt-2 text-xs font-bold uppercase tracking-wide text-gray-400">{outcome.accountName} / {outcome.opportunityName}</p>
            <p className="mt-1 text-sm font-bold text-ink">{outcome.actionTitle}</p>
            {outcome.outcomeNote && <p className="mt-1 text-xs leading-5 text-gray-500">{outcome.outcomeNote}</p>}
          </div>
        ))}
        {unresolvedCriticalActions.slice(0, 2).map((action) => (
          <div key={action.id} className="rounded-lg bg-white p-3 ring-1 ring-red-100">
            <span className="rounded-full bg-red-50 px-2.5 py-1 text-xs font-bold text-red-700">Unresolved critical</span>
            <p className="mt-2 text-xs font-bold uppercase tracking-wide text-gray-400">{action.accountName} / {action.opportunityName}</p>
            <p className="mt-1 text-sm font-bold text-ink">{action.title}</p>
            <p className="mt-1 text-xs leading-5 text-gray-500">{action.reason}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function ExecutionReviewPanel({
  review,
  onCopy,
  copyMessage,
}: {
  review: WeeklyExecutionReview;
  onCopy: () => void;
  copyMessage: string;
}) {
  const summary = review.executionSummary;
  const priorityMovements = review.dealMovement.filter((item) => item.movement !== 'Stable / monitor').slice(0, 5);

  return (
    <section className="rounded-lg border border-purple-100 bg-purple-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-sm font-bold text-purple-950">Execution Review</p>
          <p className="mt-1 text-sm text-purple-900/80">
            Weekly learning loop from action outcomes, MEDDIC gaps, stakeholders, objections, and stale deal signals.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {copyMessage && (
            <span className="text-xs font-bold text-emerald-700">
              {copyMessage === 'Copied execution review.' ? copyMessage : 'Copy failed - review shown in message.'}
            </span>
          )}
          <button
            type="button"
            onClick={onCopy}
            className="inline-flex items-center gap-2 rounded-full border border-purple-200 bg-white px-3 py-2 text-xs font-bold text-purple-900 hover:bg-purple-50"
          >
            <Copy className="h-3.5 w-3.5" />
            Copy {review.periodType === 'week' ? 'Weekly' : 'Monthly'} Execution Review
          </button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-6">
        {/* Deals needing action, not raw per-deal action permutations - the
            latter reached the hundreds on an imported pipeline and read as
            noise rather than a prioritised list. */}
        <MetricCard label="Deals needing action" value={summary.dealsNeedingActionCount} />
        <MetricCard label="Completed" value={summary.completedActionsCount} tone={summary.completedActionsCount ? 'green' : 'blue'} />
        <MetricCard label="Unresolved critical" value={summary.unresolvedCriticalActionsCount} tone={summary.unresolvedCriticalActionsCount ? 'amber' : 'green'} />
        <MetricCard label="Improved" value={summary.improvedOutcomeCount} tone={summary.improvedOutcomeCount ? 'green' : 'blue'} />
        <MetricCard label="Unclear" value={summary.unclearOutcomeCount} tone={summary.unclearOutcomeCount ? 'amber' : 'green'} />
        <MetricCard label="Worsened" value={summary.worsenedOutcomeCount} tone={summary.worsenedOutcomeCount ? 'amber' : 'green'} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="rounded-lg bg-white p-4 ring-1 ring-purple-100">
          <h3 className="text-sm font-bold text-ink">Deal Movement Summary</h3>
          {priorityMovements.length === 0 ? (
            <p className="mt-3 text-sm text-gray-500">No urgent deal movement detected for this period.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {priorityMovements.map((item) => (
                <div key={item.opportunityId} className="rounded-lg bg-gray-50 p-3">
                  <div className="flex flex-wrap gap-2">
                    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${movementBadgeClass(item.movement)}`}>
                      {item.movement}
                    </span>
                    <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-gray-600 ring-1 ring-gray-200">{item.meddicCategory}</span>
                  </div>
                  <p className="mt-2 text-xs font-bold uppercase tracking-wide text-gray-400">{item.accountName} / {item.opportunityName}</p>
                  <p className="mt-1 text-sm leading-6 text-gray-600">{item.reason}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-4">
          <MiniLearningPanel title="Execution Quality Signals" items={review.executionQualitySignals} />
          <MiniLearningPanel title="Personal Sales Learning" items={review.personalSalesLearning} />
          <MiniLearningPanel title="Next Week Focus" items={review.nextWeekFocus} />
        </div>
      </div>
    </section>
  );
}

function SuggestedPlaybookLearningsPanel({ patterns }: { patterns: SalesPlaybookPattern[] }) {
  return (
    <section className="rounded-lg border border-indigo-100 bg-indigo-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-sm font-bold text-indigo-950">Suggested Playbook Learnings</p>
          <p className="mt-1 text-sm text-indigo-900/75">
            Reusable sales patterns detected from this review period.
          </p>
        </div>
        <Link to="/app/playbook" className="inline-flex w-fit rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Open Playbook
        </Link>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        {patterns.slice(0, 5).map((pattern) => (
          <article key={pattern.id} className="rounded-lg bg-white p-3 ring-1 ring-indigo-100">
            <div className="flex flex-wrap gap-2">
              <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700">{pattern.category}</span>
              <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${pattern.severity === 'High' ? 'bg-red-50 text-red-700' : pattern.severity === 'Medium' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>{pattern.severity}</span>
              <span className="rounded-full bg-gray-50 px-2.5 py-1 text-xs font-bold text-gray-600">{pattern.frequency}x</span>
            </div>
            <p className="mt-2 text-sm font-bold text-ink">{pattern.title}</p>
            <p className="mt-1 text-xs leading-5 text-gray-500">{pattern.reusableAction}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function AssetNeedsPanel({ needs }: { needs: SalesAssetNeed[] }) {
  return (
    <section className="rounded-lg border border-cyan-100 bg-cyan-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-sm font-bold text-cyan-950">Asset Needs</p>
          <p className="mt-1 text-sm text-cyan-900/75">
            Repeated proof gaps, objections, and playbook patterns that should become reusable sales assets.
          </p>
        </div>
        <Link to="/app/assets" className="inline-flex w-fit rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Open Assets
        </Link>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        {needs.slice(0, 5).map((need) => (
          <article key={need.id} className="rounded-lg bg-white p-3 ring-1 ring-cyan-100">
            <div className="flex flex-wrap gap-2">
              <span className="rounded-full bg-cyan-50 px-2.5 py-1 text-xs font-bold text-cyan-700">{need.assetType}</span>
              <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${need.priority === 'High' ? 'bg-red-50 text-red-700' : need.priority === 'Medium' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
                {need.priority}
              </span>
            </div>
            <p className="mt-2 text-sm font-bold text-ink">{need.title}</p>
            <p className="mt-1 text-xs leading-5 text-gray-500">{need.reason}</p>
            {(need.relatedAccountName || need.relatedOpportunityName) && (
              <p className="mt-2 text-xs font-bold uppercase tracking-wide text-gray-400">
                {[need.relatedAccountName, need.relatedOpportunityName].filter(Boolean).join(' / ')}
              </p>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

function MiniLearningPanel({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="rounded-lg bg-white p-4 ring-1 ring-purple-100">
      <h3 className="text-sm font-bold text-ink">{title}</h3>
      <ul className="mt-3 space-y-2 text-sm leading-6 text-gray-600">
        {items.map((item) => (
          <li key={item}>- {item}</li>
        ))}
      </ul>
    </div>
  );
}

function movementBadgeClass(movement: ExecutionDealMovement) {
  if (movement === 'Improved') return 'bg-emerald-50 text-emerald-700';
  if (movement === 'Worsened' || movement === 'Consider downgrade') return 'bg-red-50 text-red-700';
  if (movement === 'Needs rescue' || movement === 'Still unclear') return 'bg-amber-50 text-amber-700';
  return 'bg-blue-50 text-brand-blue';
}

function MetricCard({ label, value, tone = 'blue' }: { label: string; value: number; tone?: 'blue' | 'green' | 'amber' }) {
  const toneClass = {
    blue: 'bg-blue-50 text-brand-blue',
    green: 'bg-emerald-50 text-emerald-700',
    amber: 'bg-amber-50 text-amber-700',
  }[tone];

  return (
    <div className="rounded-lg border border-line-soft bg-gray-50 p-4">
      <p className="text-xs font-bold uppercase tracking-wide text-gray-400">{label}</p>
      <p className={`mt-2 inline-flex rounded-full px-3 py-1 text-2xl font-black ${toneClass}`}>{value}</p>
    </div>
  );
}

function Panel({ title, items, tone }: { title: string; items: string[]; tone: 'blue' | 'amber' }) {
  const toneClass = tone === 'blue' ? 'border-blue-100 bg-blue-50/70 text-blue-950' : 'border-amber-100 bg-amber-50/70 text-amber-950';
  return (
    <section className={`rounded-lg border p-5 ${toneClass}`}>
      <h3 className="text-sm font-bold text-ink">{title}</h3>
      <ul className="mt-3 space-y-2 text-sm leading-6">
        {items.map((item) => (
          <li key={item}>- {item}</li>
        ))}
      </ul>
    </section>
  );
}

function BreakdownPanel({ title, data }: { title: string; data: Record<string, number> }) {
  const entries = Object.entries(data).sort((a, b) => b[1] - a[1]);
  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <h3 className="text-sm font-bold text-ink">{title}</h3>
      {entries.length === 0 ? (
        <p className="mt-3 text-sm text-gray-500">No data captured.</p>
      ) : (
        <div className="mt-3 space-y-2">
          {entries.map(([label, count]) => (
            <div key={label} className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2 text-sm">
              <span className="font-semibold text-gray-700">{label}</span>
              <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-gray-600 ring-1 ring-gray-200">{count}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function AccountBreakdownPanel({ accounts }: { accounts: { accountName: string; count: number }[] }) {
  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <h3 className="text-sm font-bold text-ink">By account</h3>
      {accounts.length === 0 ? (
        <p className="mt-3 text-sm text-gray-500">No account names captured.</p>
      ) : (
        <div className="mt-3 space-y-2">
          {accounts.map((item) => (
            <div key={item.accountName} className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2 text-sm">
              <span className="font-semibold text-gray-700">{item.accountName}</span>
              <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-gray-600 ring-1 ring-gray-200">{item.count}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function NextActionsPanel({ actions }: { actions: SalesActivityRecap['openNextActions'] }) {
  return (
    <ListPanel
      title="Open Next Actions"
      empty="No open next actions captured."
      items={actions.map((item) => ({
        id: item.activityId,
        title: item.nextAction,
        detail: [item.accountName, item.opportunityName || 'Unlinked', item.dueDate ? `Due ${formatSafeBusinessDate(item.dueDate)}` : ''].filter(Boolean).join(' | '),
      }))}
    />
  );
}

function ObjectionsPanel({ objections }: { objections: SalesActivityRecap['objectionsCaptured'] }) {
  return (
    <ListPanel
      title="Objections Captured"
      empty="No objection-related activities captured."
      items={objections.map((item) => ({
        id: item.activityId,
        title: item.summary,
        detail: [item.accountName, item.opportunityName || 'Unlinked', item.nextAction ? `Next: ${item.nextAction}` : ''].filter(Boolean).join(' | '),
      }))}
    />
  );
}

function FollowUpsPanel({ followUps }: { followUps: SalesActivityRecap['followUpsCaptured'] }) {
  return (
    <ListPanel
      title="Follow-ups Captured"
      empty="No follow-up activities captured."
      items={followUps.map((item) => ({
        id: item.activityId,
        title: item.summary,
        detail: [item.accountName, item.opportunityName || 'Unlinked', item.nextAction ? `Next: ${item.nextAction}` : ''].filter(Boolean).join(' | '),
      }))}
    />
  );
}

function ListPanel({
  title,
  empty,
  items,
}: {
  title: string;
  empty: string;
  items: { id: string; title: string; detail: string }[];
}) {
  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <h3 className="text-sm font-bold text-ink">{title}</h3>
      {items.length === 0 ? (
        <p className="mt-3 text-sm text-gray-500">{empty}</p>
      ) : (
        <div className="mt-3 space-y-2">
          {items.map((item) => (
            <div key={item.id} className="rounded-lg bg-gray-50 px-3 py-2">
              <p className="text-sm font-semibold text-gray-800">{item.title}</p>
              {item.detail && <p className="mt-1 text-xs font-semibold text-gray-500">{item.detail}</p>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function EmptyReviewsState() {
  return (
    <div className="rounded-lg border border-dashed border-gray-300 bg-white p-8 text-center">
      <p className="text-sm font-bold text-ink">No activities captured for this period.</p>
      <p className="mt-2 text-sm leading-6 text-gray-500">Capture activity before generating a recap.</p>
      <Link to="/app/capture" className="mt-4 inline-flex rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
        Capture activity
      </Link>
    </div>
  );
}

function getRecapRange(periodType: SalesRecapPeriod, anchorDate: Date): SalesRecapRange {
  if (periodType === 'month') {
    const start = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
    const end = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 0);
    return {
      start: toDateKey(start),
      end: toDateKey(end),
      label: new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(anchorDate),
    };
  }

  const start = startOfWeek(anchorDate);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return {
    start: toDateKey(start),
    end: toDateKey(end),
    label: `${formatShortDate(toDateKey(start))} - ${formatShortDate(toDateKey(end))}`,
  };
}

function shiftRecapAnchor(anchorDate: Date, periodType: SalesRecapPeriod, direction: -1 | 1) {
  const next = new Date(anchorDate);
  if (periodType === 'week') next.setDate(next.getDate() + direction * 7);
  // Not `setMonth`: on the 31st it overflows into the month after next, so the
  // arrow skipped a month going forward and would not move going back. See
  // addMonthsClamped in utils/safeDate.
  if (periodType === 'month') return addMonthsClamped(anchorDate, direction);
  return next;
}

function startOfWeek(date: Date) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const daysFromMonday = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - daysFromMonday);
  return start;
}

function toDateKey(date: Date) {
  return toLocalDateKey(date);
}

function formatShortDate(dateKey: string) {
  return new Date(`${dateKey}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function isObjectionInPeriod(objection: ObjectionRecord, period: SalesRecapRange) {
  const createdDate = timestampToLocalDateKey(objection.createdAt);
  const resolvedDate = objection.resolvedAt ? objection.resolvedAt.slice(0, 10) : '';
  return (
    (createdDate >= period.start && createdDate <= period.end) ||
    (resolvedDate >= period.start && resolvedDate <= period.end)
  );
}

function buildPeriodDealActions({
  opportunities,
  stakeholders,
  objections,
  activities,
  period,
}: {
  opportunities: CrmLiteOpportunity[];
  stakeholders: StakeholderRecord[];
  objections: ObjectionRecord[];
  activities: SalesActivityRecord[];
  period: SalesRecapRange;
}) {
  const touchedOpportunityIds = new Set(activities.map((activity) => activity.linkedOpportunityId).filter(Boolean));
  objections.forEach((objection) => {
    if (objection.opportunityId) touchedOpportunityIds.add(objection.opportunityId);
  });

  const touchedNames = new Set([
    ...activities.map((activity) => `${normalize(activity.linkedAccountName || activity.accountName)}::${normalize(activity.linkedOpportunityName || activity.opportunityName)}`),
    ...objections.map((objection) => `${normalize(objection.accountName)}::${normalize(objection.opportunityName)}`),
  ]);

  const periodOpportunities = opportunities.filter((opportunity) => {
    const updatedDate = timestampToLocalDateKey(opportunity.updatedAt);
    const nameKey = `${normalize(opportunity.accountName)}::${normalize(opportunity.opportunityName)}`;
    return (
      opportunity.status === 'Active' &&
      (
        touchedOpportunityIds.has(opportunity.id) ||
        touchedNames.has(nameKey) ||
        (updatedDate >= period.start && updatedDate <= period.end)
      )
    );
  });

  return generatePipelineOpportunityActions({
    opportunities: periodOpportunities,
    stakeholders,
    objections,
    activities,
    limit: 6,
  });
}

function groupActivitiesByDate(activities: SalesActivityRecord[]) {
  return activities.reduce<Record<string, SalesActivityRecord[]>>((groups, activity) => {
    if (!isValidBusinessDate(activity.activityDate)) return groups;
    groups[activity.activityDate] = groups[activity.activityDate] || [];
    groups[activity.activityDate].push(activity);
    return groups;
  }, {});
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** The canonical fold - see accountIdentity.ts. */
function normalize(value: string) {
  return normalizeEntityName(value);
}
