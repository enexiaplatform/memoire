import { WorkspaceDataIssuesPanel } from '../../components/common/WorkspaceDataIssuesPanel';
import { MetricBasisNote } from '../../components/common/MetricBasisNote';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { normalizeEntityName } from '../../utils/accountIdentity.ts';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock3,
  ClipboardList,
  FileText,
  MessageCircle,
  NotebookPen,
  RefreshCw,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Target,
} from 'lucide-react';
import { dataOwnerForLogin } from '../../services/activeWorkspaceScope';
import { useAuthContext } from '../../auth/authContext';
import { useEscapeToClose } from '../../hooks/useEscapeToClose';
import { DemoJourneyCard } from '../../components/demo/DemoJourneyCard';
import { SkeletonScreen, SkeletonCard } from '../../components/common/Skeleton';
import { PageContainer, PageHeader } from '../../components/layout/PageFrame';
import { isDemoWorkspaceActive, isFounderWorkspaceEnabled, isSupabaseConfigured } from '../../lib/demoMode';
import type { AccountMemoryRecord } from '../../services/accountStore';
import { opportunityToFormInput, updateOpportunity, type CrmLiteOpportunity } from '../../services/opportunityStore';
import type { OperatingContextRecord } from '../../services/operatingContextStore';
import { type SalesActivityRecord } from '../../services/salesActivityStore';
import { type ObjectionRecord } from '../../services/objectionStore';
import {
  advanceQuoteCommercialProgress,
  getNextCommercialProgressAction,
  getQuoteRisk,
  getQuoteWorkspaceHref,
  quoteRiskTone,
  summarizeQuotes,
  type QuoteRecord,
} from '../../services/quoteStore';
import { type ExpenseRecord } from '../../services/expenseStore';
import { type StakeholderRecord } from '../../services/stakeholderStore';
import { type ActionOutcomeRecord } from '../../services/actionOutcomeStore';
import { type OpportunityOutcomeRecord } from '../../services/opportunityOutcomeStore';
import {
  clearAllNudges,
  clearDismissedNudges,
  dismissNudge,
  loadNudges,
  loadNudgesForUser,
  markNudgeDone,
  snoozeNudge,
  type NudgeRecord,
} from '../../services/nudgeStore';
import { type SalesAssetRecord } from '../../services/salesAssetStore';
import { getCachedSalesWorkspaceData, loadSalesWorkspaceData, WORKSPACE_REFRESHED_EVENT } from '../../services/workspaceData';
import { FollowUpComposerPanel } from '../v31/FollowUpComposerPanel';
import { DealQuickLookDrawer } from './DealQuickLookDrawer';
import { FollowUpImpactPanel } from './FollowUpImpactPanel';
import { buildFollowUpImpact } from '../../utils/followUpImpact';
import { MorningBriefCard } from './MorningBriefCard';
import { AutomationBriefCard } from './AutomationBriefCard';
import { BusinessCockpitStrip } from './BusinessCockpitStrip';
import { MoneyInMotionPanel, TodayMetricCards } from './TodayPicture';
import { loadPlanItemsForWorkspace, PLAN_ITEMS_UPDATED_EVENT } from '../../services/planItemStore';
import { derivePlanCommitments } from '../../domain/commercialKernel/derivePlanCommitments';
import { buildPlanBoard, type PlanRecord } from '../../utils/weeklyPlan';
import { opportunityStages } from '../../services/opportunityStore';
import { loadOrderReceivablesForWorkspace } from '../../services/orderReceivableStore';
import { loadOrderCostsForWorkspace } from '../../services/orderCostStore';
import type { OrderCostRecord } from '../../utils/orderMargin';
import { loadOrderMilestonesForWorkspace } from '../../services/orderMilestoneStore';
import { loadSupplierCommitmentsForWorkspace } from '../../services/supplierCommitmentStore';
import { loadWeeklyCommitmentsForWorkspace } from '../../services/weeklyCommitmentStore';
import type { WeeklyCommitmentSnapshot } from '../../utils/weeklyCommitment';
import { buildOrderBook, type OrderMilestoneRecord } from '../../utils/orderToCash';
import { buildReceivables, type OrderReceivableRecord } from '../../utils/receivables';
import { buildOwnObligations } from '../../utils/ownObligations';
import { supplierCommitmentsAsOwnObligations, type SupplierCommitmentRecord } from '../../utils/supplierCommitments';
import { buildMoneyFlow } from '../../utils/moneyFlow';
import {
  greetingFor,
  summariseMoneyInMotion,
  summariseOpenPipeline,
  summariseOverdueCash,
  summariseSilence,
  summariseWeekPromises,
} from '../../utils/todayPicture';
import { getUserPersonalName } from '../../utils/userDisplay';
import { MicroPill, Panel } from '../../components/ui/daylight';
import { darkPillClass, delay, ghostPillClass, tintSurface, type DaylightTone } from '../../components/ui/daylightStyles';
import { CommercialRiskPanel } from '../threads/CommercialRiskPanel';
import { ThreadQuickLook } from '../threads/ThreadQuickLook';
import { QuoteDecisionQueue } from './QuoteDecisionQueue';
import { selectQuoteFollowUps } from '../../utils/sellerFollowUp';
import { readReviewPlanOrigin, type ReviewPlanHandoff } from '../../utils/reviewPlanDraft';
import { useCommercialThreads } from '../threads/useCommercialThreads';
import { buildBusinessCockpit, nudgeEntityHref } from '../../utils/businessCockpit';
import { buildMorningBrief } from '../../utils/morningBrief';
import { buildReviveFollowUpContext } from '../../utils/followUpFromOpportunity';
import type { FollowUpContext } from '../../types/v31';
import {
  buildTodayCommandCenter,
  type AccountTouchItem,
  type AtRiskOpportunityItem,
  type CommandActionItem,
  type CommandCenter,
  type CommandExecutionSummary,
  type CommandPriority,
  type DailyTimeblockItem,
  type RecentActivityItem,
} from '../../utils/salesCommandCenter';
import { buildRevenueView, type RevenueActionItem, type RevenueViewSummary } from '../../utils/revenueView';
import { formatBaseCurrencyAmount, formatCompactBaseAmount, formatCurrencyAmount, getReportingCurrency } from '../../utils/money';
import { buildPipelineHealthSummary, buildRevenueHorizon } from '../../utils/pipelineInsights';
import { SegmentBar } from '../../components/charts/SegmentBar';
import { MiniBarChart } from '../../components/charts/MiniBarChart';
import { hasLocalSampleData } from '../../utils/dataMode';
import { formatSafeBusinessDate, isBusinessDateInRange, isBusinessDateOverdue, todayDateKey, toLocalDateKey } from '../../utils/safeDate.ts';
import { loadSampleDataset } from '../../utils/sampleData';
import { analyzeMeddicLitePipeline } from '../../utils/meddicLite';
import { generatePipelineOpportunityActions, type OpportunityRecommendedAction } from '../../utils/opportunityActionPlan';
import { analyzePipelineOutcomeLoop } from '../../utils/actionOutcomeLoop';
import { generateWeeklyExecutionReview, getCurrentExecutionWeekRange } from '../../utils/weeklyExecutionReview';
import {
  generateSalesPlaybookPatterns,
  getTopSalesPlaybookPattern,
  type SalesPlaybookPattern,
} from '../../utils/salesPlaybook';
import { summarizeAssetGaps } from '../../utils/salesAssetSuggestions';
import { buildCaptureNudges, type CaptureNudge } from '../../utils/captureNudges';
import {
  dismissTrialActivationChecklist,
  loadTrialActivationChecklistState,
} from '../../utils/trialActivationChecklist';
import { buildFirstWeekPath, type FirstWeekPath } from '../../utils/firstWeekPath';
import { firstRunUserKey, readFirstRunState, shouldOpenFirstRun } from '../../utils/firstRun';
import { buildLivePipelineHealth } from '../../utils/livePipelineHealth';
import { generateInterviewScriptText } from '../../utils/demoFeedback';
import { markDemoJourneyStepComplete } from '../../utils/demoJourney';
import {
  clearDailyExecutionDecision,
  loadDailyExecutionState,
  saveDailyExecutionDecision,
  type DailyExecutionStatus,
} from '../../utils/dailyExecution';
import { buildUnifiedTodayCommandCenter, type TodayCommandAction } from '../../utils/todayCommandCenter.ts';
import { buildLeadQueue, buildLeadSignals, disqualifiedLeadIds, selectQualifiedPipeline, type LeadSignal } from '../../utils/leadQueue.ts';
import { loadAccountHygienePreferences } from '../../utils/accountHygiene.ts';
import {
  buildProactiveNudges,
  formatNudgeDueDate,
  formatNudgeMoney,
  type ProactiveNudgeCenter,
} from '../../utils/proactiveNudges.ts';
import { formatCount } from '../../utils/numberFormat';

type DashboardData = {
  activities: SalesActivityRecord[];
  opportunities: CrmLiteOpportunity[];
  accounts: AccountMemoryRecord[];
  objections: ObjectionRecord[];
  stakeholders: StakeholderRecord[];
  actionOutcomes: ActionOutcomeRecord[];
  assets: SalesAssetRecord[];
  quotes: QuoteRecord[];
  expenses: ExpenseRecord[];
  operatingContext: OperatingContextRecord[];
  opportunityOutcomes: OpportunityOutcomeRecord[];
};

type DashboardInsights = ReturnType<typeof buildDashboardInsights>;
type DashboardLoadOptions = { force?: boolean };
type DashboardCommercialAction = {
  title: string;
  accountName: string;
  label: string;
  reason: string;
  href: string;
  priority: CommandPriority;
  amountLabel: string;
  source: RevenueActionItem['source'];
};

/**
 * Today, and the reference reading of Today.
 *
 * `variant` is not a feature flag: it is which of two questions this component
 * is answering. "today" answers what a seller opens the app to ask - what is
 * the state of the business, what should I do, what is about to go wrong - in
 * three sections and nothing else. "reference" is everything Memoire derives
 * *about* those three, which used to hang off Today in two collapsed drawers -
 * one for the rest of the watch-list, one for everything else the product
 * tracks - and made the daily surface a warehouse. That reading is weekly, so it is embedded in
 * Review > Learning & Analytics; it stays in this component because it is built
 * from exactly the same derivations, and splitting the file would mean either
 * loading the workspace twice or threading thirty props through a boundary.
 */
export function TodayPage({ variant = 'today' }: { variant?: 'today' | 'reference' } = {}) {
  const { user, session, profile, loading: authLoading, isAuthenticated } = useAuthContext();
  const sampleDataActive = hasLocalSampleData();
  /** Is there actually a cloud copy behind this workspace, or only this browser? */
  const cloudBacked = isAuthenticated && isSupabaseConfigured;
  const dailyExecutionScope = sampleDataActive ? 'demo' : user?.id ? `user-${user.id}` : 'guest';
  const [data, setData] = useState<DashboardData>({
    activities: [],
    opportunities: [],
    accounts: [],
    objections: [],
    stakeholders: [],
    actionOutcomes: [],
    assets: [],
    quotes: [],
    expenses: [],
    operatingContext: [],
    opportunityOutcomes: [],
  });
  const [loading, setLoading] = useState(() => !getCachedSalesWorkspaceData(sampleDataActive ? undefined : user?.id));
  /**
   * Why the workspace is empty, when it is empty because the load failed.
   *
   * `loadDashboardData` deliberately *rejects* rather than hand back a partial
   * workspace - "a red pill above a screen reading 0 accounts is still a screen
   * that says the business is gone". The catch below swallowed that, left
   * `data` at its initial empty value and set `loading` to false, so the
   * first-run guard read "no records" and sent an operator with 27 deals to the
   * welcome screen: "Record it once. Nothing goes quiet after that." The
   * protection against showing a fragment turned into a larger untruth than the
   * fragment. A failed load is not an empty workspace and must never be read as
   * one.
   */
  const [loadError, setLoadError] = useState('');
  const [message, setMessage] = useState('');
  // The First Week Path strip reuses the trial-checklist dismissal flag rather
  // than adding a second one, so anyone who dismissed onboarding guidance
  // before the consolidation stays dismissed.
  const [trialChecklistState, setTrialChecklistState] = useState(() => loadTrialActivationChecklistState());
  const [validationMessage, setValidationMessage] = useState('');
  const [demoSandboxPromptOpen, setDemoSandboxPromptOpen] = useState(false);
  const [setupToolsOpen, setSetupToolsOpen] = useState(false);
  const [workspaceSyncing, setWorkspaceSyncing] = useState(false);
  const [commercialProgressMessage, setCommercialProgressMessage] = useState('');
  const [dailyExecutionState, setDailyExecutionState] = useState(() => loadDailyExecutionState(dailyExecutionScope));
  const [dailyExecutionMessage, setDailyExecutionMessage] = useState('');
  const [lastDailyExecutionActionId, setLastDailyExecutionActionId] = useState('');
  // The First Week Path asks whether a commitment was made and then kept. Plan
  // items are where dated promises live today, so Today loads them once and the
  // strip reads them - the commitment strips below load the same records and
  // stay in step through PLAN_ITEMS_UPDATED_EVENT.
  const [firstWeekPlanRecords, setFirstWeekPlanRecords] = useState<PlanRecord[]>([]);
  const [nudgeState, setNudgeState] = useState<NudgeRecord[]>(() => loadNudges());
  const [nudgeMessage, setNudgeMessage] = useState('');
  const [followUpContext, setFollowUpContext] = useState<FollowUpContext | null>(null);
  const [followUpOpportunity, setFollowUpOpportunity] = useState<CrmLiteOpportunity | null>(null);
  const [quickLookOpportunity, setQuickLookOpportunity] = useState<CrmLiteOpportunity | null>(null);
  /**
   * The records the order book and the plan board read beyond the workspace:
   * receipts, terms typed at quoting time, the ticked road to cash, and what is
   * owed to principals. Loaded here so "Overdue cash" and "Promises kept" are
   * the numbers Money > Collections and Plan print, computed by the same
   * engines from the same rows, rather than cheaper estimates of them. Null
   * until they arrive, and the cards wait rather than reading zero.
   */
  const [loadedPicture, setPictureRecords] = useState<{
    scope: string;
    receivables: OrderReceivableRecord[];
    costs: OrderCostRecord[];
    milestones: OrderMilestoneRecord[];
    supplierCommitments: SupplierCommitmentRecord[];
    /** Weeks confirmed in Review - the first-week path's fifth step. */
    weeklyReviews: WeeklyCommitmentSnapshot[];
  } | null>(null);

  const pictureRecords = loadedPicture?.scope === dailyExecutionScope ? loadedPicture : null;

  const refreshDashboard = useCallback(async (options: DashboardLoadOptions = {}) => {
    const sampleActive = hasLocalSampleData();
    const dataUserId = sampleActive ? undefined : user?.id;

    // Cache-first: render an already-loaded workspace instantly instead of
    // flashing the skeleton every time the seller returns to Today. Review
    // packs still refresh in the background.
    if (!options.force) {
      const cachedData = getCachedSalesWorkspaceData(dataUserId);
      if (cachedData) {
        setData(cachedData);
        setTrialChecklistState(loadTrialActivationChecklistState());
        setLoading(false);
        setMessage('Command center ready');
        return;
      }
    }

    if (options.force) setWorkspaceSyncing(true);
    if (!options.force) setLoading(true);
    setMessage(options.force ? 'Refreshing cloud workspace...' : '');

    try {
      const nextData = await loadDashboardData(dataUserId, options);

      setData(nextData);
      setLoadError('');
      setMessage('Command center ready');
      setTrialChecklistState(loadTrialActivationChecklistState());
    } catch (error) {
      if (import.meta.env.DEV) {
        console.debug('[Dashboard] load failed', { message: error instanceof Error ? error.message : 'Unknown error' });
      }
      // The engine's own words, because it knows which of the two things
      // happened: the cloud did not answer, or it answered and this browser
      // holds too little to stand in. "Your local copy is preserved" claimed
      // the second while the screen showed neither.
      setLoadError(error instanceof Error && error.message
        ? error.message
        : 'Memoire could not load this workspace. Nothing has been changed.');
      setMessage('Workspace could not be loaded.');
    } finally {
      setLoading(false);
      setWorkspaceSyncing(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (!authLoading) {
      refreshDashboard();
    }
  }, [authLoading, isAuthenticated, refreshDashboard]);

  // Today may have been drawn from the browser copy so it could appear at once
  // rather than after the slowest of sixteen cloud round trips. When the real
  // answer lands, take it - by then it is a warm cache hit, so this costs a
  // render and no network.
  useEffect(() => {
    const onRefreshed = () => { void refreshDashboard(); };
    window.addEventListener(WORKSPACE_REFRESHED_EVENT, onRefreshed);
    return () => window.removeEventListener(WORKSPACE_REFRESHED_EVENT, onRefreshed);
  }, [refreshDashboard]);

  useEffect(() => {
    if (sampleDataActive) {
      markDemoJourneyStepComplete('review-today', 'Today daily command center reviewed');
    }
  }, [sampleDataActive]);
  useEffect(() => {
    let cancelled = false;
    if (authLoading) return;
    if (!user || sampleDataActive) {
      setNudgeState(loadNudges());
      return;
    }
    loadNudgesForUser(user.id)
      .then((records) => {
        if (!cancelled) setNudgeState(records);
      })
      .catch(() => {
        if (!cancelled) setNudgeState(loadNudges(user.id));
      });
    return () => {
      cancelled = true;
    };
  }, [authLoading, sampleDataActive, user]);
  useEffect(() => {
    setDailyExecutionState(loadDailyExecutionState(dailyExecutionScope));
    setDailyExecutionMessage('');
    setLastDailyExecutionActionId('');
  }, [dailyExecutionScope]);
  const revenueView = useMemo(() => buildRevenueView({
    opportunities: data.opportunities,
    quotes: data.quotes,
    receivableRecords: pictureRecords?.receivables,
    milestoneRecords: pictureRecords?.milestones,
  }), [data.opportunities, data.quotes, pictureRecords]);
  const accountHygienePreferences = useMemo(() => loadAccountHygienePreferences(user?.id), [user?.id]);
  // The legacy command-center model only feeds the Supporting-execution fold
  // and the demo prompt - keep its heavy scan off the initial render path.
  const commandCenterNeeded = variant === 'reference' || demoSandboxPromptOpen;
  const commandCenter = useMemo(() => (commandCenterNeeded ? buildTodayCommandCenter({
    ...data,
    commercialActions: revenueView.actionItems,
    executionDecisions: dailyExecutionState.decisions,
  }) : null), [commandCenterNeeded, dailyExecutionState.decisions, data, revenueView.actionItems]);
  // The dated promises this workspace already holds - Plan board items and the
  // ones made inside a capture. Handed to the nudge engine so a deal with a
  // booked follow-up is not called silent: Today was showing the commitment in
  // Coming up and, on the same screen, a Critical nudge saying nothing was
  // scheduled for that customer.
  const plannedCommitments = useMemo(
    () => derivePlanCommitments({
      activities: data.activities,
      planItems: firstWeekPlanRecords,
      includeSampleRecords: sampleDataActive,
    }),
    [data.activities, firstWeekPlanRecords, sampleDataActive],
  );
  /**
   * The qualified pipeline, and the leads beside it.
   *
   * Since Leads became its own destination (2026-09-16), every figure on Today
   * that is about the pipeline - the open value, deals going silent, the moves
   * that defend or rescue a deal, the watch-list - reads the qualified book
   * only. A lead counted in open pipeline is a guess added to a forecast, and a
   * lead on the deal watch-list is asked for a champion it could not yet have.
   *
   * Leads reach Today as their own exceptions, from the same queue the Leads
   * page draws, so the two can never disagree about which leads need something.
   * Everything that is about the whole book rather than the pipeline - money,
   * the plan board, the quick look - still reads every record.
   */
  const disqualifiedLeads = useMemo(() => disqualifiedLeadIds(data.opportunityOutcomes), [data.opportunityOutcomes]);
  const pipelineOpportunities = useMemo(
    () => selectQualifiedPipeline(data.opportunities, disqualifiedLeads),
    [data.opportunities, disqualifiedLeads],
  );
  const leadSignals = useMemo(() => buildLeadSignals(buildLeadQueue({
    opportunities: data.opportunities,
    activities: data.activities,
    stakeholders: data.stakeholders,
    objections: data.objections,
    accounts: data.accounts,
    opportunityOutcomes: data.opportunityOutcomes,
    plannedCommitments,
  })), [data.accounts, data.activities, data.objections, data.opportunities, data.opportunityOutcomes, data.stakeholders, plannedCommitments]);
  // Readiness comes from the live pipeline, not the latest saved brief - the
  // same reading Opportunities and a freshly generated brief would give.
  const livePipelineHealth = useMemo(() => buildLivePipelineHealth({
    opportunities: pipelineOpportunities,
    objections: data.objections,
    stakeholders: data.stakeholders,
    activities: data.activities,
    actionOutcomes: data.actionOutcomes,
    salesAssets: data.assets,
    opportunityOutcomes: data.opportunityOutcomes,
  }), [data.actionOutcomes, data.activities, data.assets, data.objections, data.opportunityOutcomes, data.stakeholders, pipelineOpportunities]);
  // The review signal the deeper reading shows, read from the live pipeline.
  // It came from the latest saved Pipeline Defense brief until the brief was
  // removed; no workspace had saved one, so it always said "no brief yet".
  const pipelineReviewSignal = useMemo(() => buildLiveReviewSignal(livePipelineHealth), [livePipelineHealth]);
  const todayCenter = useMemo(() => buildUnifiedTodayCommandCenter({
    revenueActions: revenueView.actionItems,
    opportunities: pipelineOpportunities,
    activities: data.activities,
    stakeholders: data.stakeholders,
    objections: data.objections,
    accounts: data.accounts,
    quotes: data.quotes,
    expenses: data.expenses,
    accountPreferences: accountHygienePreferences,
    opportunityOutcomes: data.opportunityOutcomes,
    pipelineHealth: livePipelineHealth,
    leadSignals,
  }), [accountHygienePreferences, data.accounts, data.activities, data.expenses, data.objections, data.opportunityOutcomes, data.quotes, data.stakeholders, leadSignals, livePipelineHealth, pipelineOpportunities, revenueView.actionItems]);
  const proactiveNudges = useMemo(() => buildProactiveNudges({
    receivableRecords: pictureRecords?.receivables,
    milestoneRecords: pictureRecords?.milestones,
    revenueActions: revenueView.actionItems,
    opportunities: pipelineOpportunities,
    activities: data.activities,
    objections: data.objections,
    accounts: data.accounts,
    stakeholders: data.stakeholders,
    quotes: data.quotes,
    accountPreferences: accountHygienePreferences,
    opportunityOutcomes: data.opportunityOutcomes,
    operatingContexts: data.operatingContext,
    persistedNudges: nudgeState,
    plannedCommitments,
    // This page renders the capture inbox above, and ranks the same captures in
    // "what Memoire would start with". A third card in the watch-list was the
    // same note a third time, with a third opinion about how urgent it is.
    captureInboxShown: true,
  }), [accountHygienePreferences, data.accounts, data.activities, data.objections, data.operatingContext, data.opportunityOutcomes, data.quotes, data.stakeholders, nudgeState, pipelineOpportunities, plannedCommitments, revenueView.actionItems, pictureRecords]);
  const decidedActionIds = useMemo(() => (
    new Set(dailyExecutionState.decisions.map((decision) => decision.actionId))
  ), [dailyExecutionState.decisions]);
  const commercialAction = useMemo(() => (
    buildDashboardCommercialAction(revenueView, decidedActionIds)
  ), [decidedActionIds, revenueView]);
  const activeRevenueAction = useMemo(() => (
    revenueView.actionItems.find((action) => (
      action.source === 'Quote' && !decidedActionIds.has(`commercial-${action.id}`)
    )) || null
  ), [decidedActionIds, revenueView.actionItems]);
  const followUpImpact = useMemo(() => buildFollowUpImpact({
    activities: data.activities,
    opportunities: pipelineOpportunities,
    opportunityOutcomes: data.opportunityOutcomes,
  }), [data.activities, data.opportunityOutcomes, pipelineOpportunities]);
  const businessCockpit = useMemo(() => buildBusinessCockpit({
    commercialRiskItems: todayCenter.commercialRiskItems,
    nudges: proactiveNudges.allActiveNudges,
    opportunities: pipelineOpportunities,
    quotes: data.quotes,
    // The touches, so "which deals are hot?" is answered from movement rather
    // than from the alarm feed.
    activities: data.activities,
    captureInboxCount: todayCenter.captureInbox.length,
    captureInboxHref: todayCenter.captureInbox[0]?.href,
  }), [data.activities, data.quotes, pipelineOpportunities, proactiveNudges.allActiveNudges, todayCenter.captureInbox, todayCenter.commercialRiskItems]);
  // Built after the cockpit so it can be told what the cockpit already said.
  const morningBrief = useMemo(() => buildMorningBrief({
    nudges: proactiveNudges.todayNudges,
    activities: data.activities,
    waitingFollowUps: followUpImpact.dealsWaiting,
    // Retention is low urgency and lives below the Today nudge cap, so count
    // it from all active nudges - not the capped todayNudges the brief reads.
    retentionCount: proactiveNudges.allActiveNudges.filter((nudge) => nudge.title === 'Paid customer going quiet').length,
    claimedNudgeIds: businessCockpit.filter((answer) => answer.actionable).map((answer) => answer.nudgeId).filter(Boolean) as string[],
    claimedAccounts: businessCockpit.filter((answer) => answer.actionable).map((answer) => answer.accountName).filter(Boolean) as string[],
  }), [businessCockpit, data.activities, followUpImpact.dealsWaiting, proactiveNudges.allActiveNudges, proactiveNudges.todayNudges]);
  // Only the reference reading needs these, and the scan is expensive - Today
  // itself must not pay for a derivation it no longer draws.
  const dashboardInsights = useMemo(() => (
    variant === 'reference' ? buildDashboardInsights(data) : null
  ), [variant, data]);
  // The Commercial Kernel view of the same workspace: threads derived from the
  // records already loaded, and the deterministic recommendations about them.
  const { threads: commercialThreads, rankedRecommendations: kernelRecommendations, attentionError, attentionLoading,
    attentionUnavailable, attentionRetrying, retryAttention, attentionScope, attentionSources, workspaceName, workspace: kernelWorkspace,
    planItems: kernelPlanItems } = useCommercialThreads();
  const canPlan = !authLoading && ((!sampleDataActive && session && dataOwnerForLogin(session.user.id) === user?.id)
    || (!session && isDemoWorkspaceActive()));
  const quoteFollowUps = canPlan && !attentionLoading && !attentionError && !attentionUnavailable && kernelWorkspace && attentionSources
    ? selectQuoteFollowUps(kernelRecommendations, kernelWorkspace, kernelPlanItems, attentionSources, sampleDataActive)
    : [];
  const verifiedFollowUp = !attentionLoading && !attentionError && !attentionUnavailable
    ? kernelRecommendations.find(item => item.verifiedPrerequisiteId && !kernelPlanItems.some(row => row.reviewProposal?.proposalId === item.id))
    : undefined;

  const followUpOrigin = verifiedFollowUp && verifiedFollowUp.opportunityId
    && canPlan
    && readReviewPlanOrigin({ proposalId: verifiedFollowUp.id, sourceRecordIds: verifiedFollowUp.sourceRecordIds });
  const followUpDraft = followUpOrigin && followUpOrigin.sourceRecordIds.every(id => typeof attentionSources?.get(id) === 'string')
    ? { ...followUpOrigin, scope: attentionScope } : undefined;

  // The quietest threads are the point of a control tower - a thread that has
  // been moving does not need watching.
  const quietestThreads = useMemo(() => (
    commercialThreads
      .filter((thread) => thread.status === 'active' || thread.status === 'waiting')
      .sort((left, right) => (right.daysSinceActivity ?? 0) - (left.daysSinceActivity ?? 0))
      .slice(0, 4)
  ), [commercialThreads]);

  const firstWeekPath = useMemo(() => buildFirstWeekPath({
    activities: data.activities,
    opportunities: data.opportunities,
    weeklyReviews: pictureRecords?.weeklyReviews || [],
    commitments: firstWeekPlanRecords,
  }), [data, firstWeekPlanRecords, pictureRecords]);

  // The picture. Each figure is another surface's number, read by that
  // surface's engine - see utils/todayPicture.ts for why none of them is new.
  const todayKey = todayDateKey();
  const pipelinePicture = useMemo(
    () => summariseOpenPipeline(pipelineOpportunities, opportunityStages),
    [pipelineOpportunities],
  );
  const silencePicture = useMemo(() => summariseSilence({
    opportunities: pipelineOpportunities,
    activities: data.activities,
    commitments: plannedCommitments,
    today: todayKey,
  }), [data.activities, pipelineOpportunities, plannedCommitments, todayKey]);
  const [cashLoadError, setCashLoadError] = useState('');
  const { cashPicture, cashCalculationError } = useMemo(() => {
    if (!pictureRecords) return { cashPicture: null, cashCalculationError: '' };
    try {
    const book = buildOrderBook({
      opportunities: data.opportunities,
      quotes: data.quotes,
      milestoneRecords: pictureRecords.milestones,
      costRecords: pictureRecords.costs,
      receivableRecords: pictureRecords.receivables,
      outcomes: data.opportunityOutcomes,
      today: todayKey,
    });
    return { cashPicture: summariseOverdueCash(buildReceivables({ orders: book.orders, records: pictureRecords.receivables, today: todayKey })), cashCalculationError: '' };
    } catch (error) {
      return { cashPicture: null, cashCalculationError: error instanceof Error ? error.message : 'Resolve the collection data before using cash figures.' };
    }
  }, [data.opportunities, data.opportunityOutcomes, data.quotes, pictureRecords, todayKey]);
  const promisesPicture = useMemo(() => summariseWeekPromises(buildPlanBoard({
    periodType: 'week',
    opportunities: data.opportunities,
    obligations: buildOwnObligations({
      expenses: data.expenses,
      quotes: data.quotes,
      supplierObligations: supplierCommitmentsAsOwnObligations({ records: pictureRecords?.supplierCommitments || [] }),
    }).obligations,
    activities: data.activities,
    records: firstWeekPlanRecords,
    today: todayKey,
  })), [data.activities, data.expenses, data.opportunities, data.quotes, firstWeekPlanRecords, pictureRecords, todayKey]);
  const moneyInMotion = useMemo(
    () => summariseMoneyInMotion(buildMoneyFlow({ opportunities: data.opportunities, quotes: data.quotes, receivableRecords: pictureRecords?.receivables, milestoneRecords: pictureRecords?.milestones, today: todayKey })),
    [data.opportunities, data.quotes, pictureRecords, todayKey],
  );


  useEffect(() => {
    let active = true;
    void loadPlanItemsForWorkspace(sampleDataActive ? undefined : user?.id, sampleDataActive).then((records) => {
      if (active) setFirstWeekPlanRecords(records);
    });
    const onUpdate = (event: Event) => {
      const detail = (event as CustomEvent<PlanRecord[]>).detail;
      if (Array.isArray(detail)) setFirstWeekPlanRecords(detail);
    };
    window.addEventListener(PLAN_ITEMS_UPDATED_EVENT, onUpdate);
    return () => { active = false; window.removeEventListener(PLAN_ITEMS_UPDATED_EVENT, onUpdate); };
  }, [sampleDataActive, user?.id]);

  useEffect(() => {
    if (variant === 'reference' || authLoading) return;
    let active = true;
    setCashLoadError('');
    const dataUserId = sampleDataActive ? undefined : user?.id;
    void Promise.all([
      loadOrderReceivablesForWorkspace(dataUserId, sampleDataActive),
      loadOrderCostsForWorkspace(dataUserId, sampleDataActive),
      loadOrderMilestonesForWorkspace(dataUserId, sampleDataActive),
      loadSupplierCommitmentsForWorkspace(dataUserId, sampleDataActive),
      loadWeeklyCommitmentsForWorkspace(dataUserId, sampleDataActive),
    ]).then(([receivables, costs, milestones, supplierCommitments, weeklyReviews]) => {
      if (active) setPictureRecords({ scope: dailyExecutionScope, receivables, costs, milestones, supplierCommitments, weeklyReviews });
    }).catch(error => {
      if (active) { setPictureRecords(null); setCashLoadError(error instanceof Error ? error.message : 'The collection data could not be loaded.'); }
    });
    return () => { active = false; };
  }, [authLoading, dailyExecutionScope, sampleDataActive, user?.id, variant]);

  const handleLoadDemoSandbox = async () => {
    loadSampleDataset();
    const nextData = await loadDashboardData();
    setData(nextData);
    setMessage(isAuthenticated
      ? 'Demo is local only and was not saved to your cloud account.'
      : 'Demo is local only.');
    setDemoSandboxPromptOpen(false);
  };


  // Dismissing the first-week strip is the same intent as dismissing the trial
  // checklist - both are the onboarding guidance - so it reuses that state
  // rather than adding a second flag.
  const handleDismissFirstWeekPath = () => {
    setTrialChecklistState(dismissTrialActivationChecklist());
  };

  const handleDailyExecutionDecision = (action: CommandActionItem, status: DailyExecutionStatus) => {
    setDailyExecutionState((current) => (
      saveDailyExecutionDecision(dailyExecutionScope, current, action.id, status)
    ));
    setLastDailyExecutionActionId(action.id);
    setDailyExecutionMessage(status === 'Done'
      ? `${action.title} completed for today. Next action is ready.`
      : `${action.title} moved to the 16:30 closeout.`);
  };

  const persistNudgeState = (record: NudgeRecord, messageText: string) => {
    setNudgeState((current) => [record, ...current.filter((item) => item.id !== record.id)]);
    setNudgeMessage(messageText);
  };

  const nudgeUserId = sampleDataActive ? undefined : user?.id;
  const handleMarkNudgeDone = (nudge: NudgeRecord) => {
    persistNudgeState(markNudgeDone(nudge, nudgeUserId), 'Nudge marked done.');
  };
  const handleDraftFollowUp = (nudge: NudgeRecord) => {
    const opportunity = data.opportunities.find((item) => item.id === nudge.entityId)
      || data.opportunities.find((item) => item.opportunityName === nudge.opportunityName && item.accountName === nudge.accountName);
    setFollowUpOpportunity(opportunity || null);
    if (opportunity) {
      setFollowUpContext(buildReviveFollowUpContext(opportunity, data.activities));
      return;
    }
    setFollowUpContext({
      accountName: nudge.accountName || 'Needs confirmation',
      opportunityName: nudge.opportunityName || '',
      nextAction: nudge.recommendedAction,
      goal: 'revive_stale_deal',
      tone: 'consultative',
      length: 'medium',
    });
  };
  const handleDraftFollowUpFromImpact = (event: { opportunityId: string; accountName: string; opportunityName: string }) => {
    const opportunity = data.opportunities.find((item) => item.id === event.opportunityId);
    setFollowUpOpportunity(opportunity || null);
    if (opportunity) {
      setFollowUpContext(buildReviveFollowUpContext(opportunity, data.activities));
      return;
    }
    setFollowUpContext({
      accountName: event.accountName,
      opportunityName: event.opportunityName,
      nextAction: 'Send the next follow-up before this deal goes quiet again',
      goal: 'revive_stale_deal',
      tone: 'consultative',
      length: 'medium',
    });
  };
  const handleDismissNudge = (nudge: NudgeRecord) => {
    persistNudgeState(dismissNudge(nudge, nudgeUserId), 'Nudge dismissed.');
  };
  const handleSnoozeNudgeTomorrow = (nudge: NudgeRecord) => {
    persistNudgeState(snoozeNudge(nudge, addDaysKey(1), nudgeUserId), 'Nudge snoozed until tomorrow.');
  };
  const handleSnoozeNudgeNextWeek = (nudge: NudgeRecord) => {
    persistNudgeState(snoozeNudge(nudge, addDaysKey(7), nudgeUserId), 'Nudge snoozed until next week.');
  };
  const handleClearDismissedNudges = () => {
    setNudgeState(clearDismissedNudges(nudgeUserId));
    setNudgeMessage('Dismissed local nudges cleared.');
  };
  const handleClearAllNudgeState = () => {
    setNudgeState(clearAllNudges(nudgeUserId));
    setNudgeMessage('All local nudge state cleared. Active risks can reappear if still relevant.');
  };

  const handleRestoreDailyExecution = (actionId: string) => {
    setDailyExecutionState((current) => (
      clearDailyExecutionDecision(dailyExecutionScope, current, actionId)
    ));
    setDailyExecutionMessage('Action restored to today.');
    setLastDailyExecutionActionId('');
  };

  const handleUndoDailyExecution = () => {
    if (!lastDailyExecutionActionId) return;
    handleRestoreDailyExecution(lastDailyExecutionActionId);
  };

  const handleAdvanceQuote = (quote: QuoteRecord) => {
    const action = getNextCommercialProgressAction(quote);
    const updated = advanceQuoteCommercialProgress(quote);
    if (!action || !updated) return;
    setData((current) => ({
      ...current,
      quotes: current.quotes.map((item) => (item.id === updated.id ? updated : item)),
    }));
    setCommercialProgressMessage(`${quote.accountName}: ${action.successMessage}.`);
  };

  const handleCopyInterviewScript = async () => {
    try {
      await navigator.clipboard.writeText(generateInterviewScriptText());
      setValidationMessage('Interview script copied.');
    } catch {
      setValidationMessage('Clipboard failed. Open Feedback Log to copy the interview script manually.');
    }
  };

  // Today is home base: any alarm that targets a deal opens the in-place quick
  // look instead of ejecting the user to the Opportunities tab. Runs in the
  // capture phase so it fires before react-router's Link navigation. Links that
  // must actually leave (the drawer's "Open full record") opt out via
  // data-quick-look-exempt.
  const handleTodayLinkCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as HTMLElement).closest?.('a');
    if (!anchor || anchor.dataset.quickLookExempt === 'true') return;
    // Any deal link, wherever the id sits in the query and whatever else rides
    // along with it. The old pattern demanded `?opportunityId=<id>` and nothing
    // more, so a link that carried a second parameter - or wrote the id
    // second - fell through and ejected the operator to the Opportunities tab,
    // which is the exact behaviour this interception exists to prevent.
    const href = anchor.getAttribute('href') || '';
    if (!href.startsWith('/app/opportunities?')) return;
    const opportunityId = new URLSearchParams(href.slice(href.indexOf('?') + 1)).get('opportunityId');
    if (!opportunityId) return;
    const opportunity = data.opportunities.find((item) => item.id === opportunityId);
    if (!opportunity) return;
    event.preventDefault();
    event.stopPropagation();
    setQuickLookOpportunity(opportunity);
  };

  // A brand-new account arrives here, and Today is built for a workspace that
  // has records: without this it opened as a column of empty modules under a
  // headline promising nothing would go silent, with no answer to "silent about
  // what". The welcome is one screen and one keystroke from over, and the
  // decision to show it is `shouldOpenFirstRun` - a workspace with any record is
  // already underway and is never sent there, whatever the stored flag says.
  //
  // Gated on the load having finished, because "no records yet" and "the cloud
  // has not answered yet" look identical mid-flight, and only one of them is a
  // new user.
  // The reference reading, embedded elsewhere. It renders no page frame, no
  // header and no first-run redirect: it is a section inside somebody else's
  // page, and the surface that hosts it owns those.
  if (variant === 'reference') {
    if (loading) {
      return <p className="rounded-panel bg-white shadow-panel p-5 text-sm font-semibold text-gray-500">Loading the deeper reading...</p>;
    }
    if (!todayCenter.hasMeaningfulData) {
      return (
        <p className="rounded-panel bg-white shadow-panel p-5 text-sm leading-6 text-gray-500">
          Nothing to analyse yet. Capture a customer conversation and this fills in.
        </p>
      );
    }
    return (
      <div className="flex flex-col gap-4">
        {/* The watch-list read three other ways. Each is derived from the same
            records as the alarms on Today, with the rule and the threshold
            behind them shown - which is reference, not a first action. */}
        <CommercialRiskPanel key={attentionScope} recommendations={kernelRecommendations} attention loadError={attentionError}
          loading={attentionLoading} unavailable={attentionUnavailable} retrying={attentionRetrying} onRetryEvidence={retryAttention}
          workspaceName={workspaceName} reviewSources={attentionSources} title="Commercial attention" />
        {commercialThreads.length > 0 && (
          <section aria-label="Commercial threads">
            <div className="mb-2 flex items-baseline justify-between">
              <h3 className="text-sm font-bold text-ink">Commercial threads</h3>
              <span className="text-xs text-gray-400">Quietest first</span>
            </div>
            <div className="grid gap-3 xl:grid-cols-2">
              {quietestThreads.map((thread) => (
                <ThreadQuickLook key={thread.id} thread={thread} compact />
              ))}
            </div>
          </section>
        )}
        <ForecastDefenseReadiness center={todayCenter} />
        <PipelineGlanceSection opportunities={data.opportunities} activities={data.activities} />
        <TodayPipelineReadiness center={todayCenter} />
        <TodayCommercialRisk items={todayCenter.commercialRiskItems} />
        <TodayCaptureInbox items={todayCenter.captureInbox} />

        {dashboardInsights && commandCenter && (
          <>
            <FollowUpImpactPanel impact={followUpImpact} onDraftFollowUp={handleDraftFollowUpFromImpact} />
            <StartHerePanel
              commandCenter={commandCenter}
              signal={pipelineReviewSignal}
              commercialAction={commercialAction}
              sampleDataActive={sampleDataActive}
              onOpenDemoSandbox={() => setDemoSandboxPromptOpen(true)}
            />
            <DailyOperatingPlan
              blocks={commandCenter.dailyTimeblocks}
              message={dailyExecutionMessage}
              canUndo={Boolean(lastDailyExecutionActionId)}
              execution={commandCenter.dailyExecution}
              onDecision={handleDailyExecutionDecision}
              onRestore={handleRestoreDailyExecution}
              onUndo={handleUndoDailyExecution}
            />
            <TodayFocus commandCenter={commandCenter} />
            <DashboardPrimaryWork commandCenter={commandCenter} signal={pipelineReviewSignal} />
            {/* Supporting execution detail: the quote checkpoint is a step in
                the money spine, reached from the deeper reading rather than
                from the daily page. */}
            <QuoteFollowUpCard
              quotes={data.quotes}
              revenueView={revenueView}
              activeTopAction={activeRevenueAction}
              progressMessage={commercialProgressMessage}
              onAdvanceQuote={handleAdvanceQuote}
            />
            <ThisWeekSummary commandCenter={commandCenter} />
            <CaptureNudgePanel nudges={dashboardInsights.captureNudges} />
            <WeeklyExecutionHealth
              review={dashboardInsights.weeklyExecutionReview}
              activeOpportunityCount={dashboardInsights.activeOpportunityCount}
            />
            <TopSalesPattern pattern={dashboardInsights.topSalesPattern} />
            <AssetGaps
              gapSummary={dashboardInsights.assetGapSummary}
              assetCount={data.assets.length}
              objectionCount={data.objections.length}
              patternCount={dashboardInsights.playbookPatterns.length}
            />
            <PriorityActionList items={commandCenter.priorityActions} />
            <CriticalDealActions
              actions={dashboardInsights.criticalDealActions}
              outcomeLoop={dashboardInsights.outcomeLoop}
            />
            <OpenObjectionSignals objections={data.objections} />
            <MeddicRiskSignal summary={dashboardInsights.meddicSummary} />
            <section className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <AtRiskOpportunities items={commandCenter.atRiskOpportunities} />
              <AccountsNeedingTouch items={commandCenter.accountsNeedingTouch} />
            </section>
            <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_360px]">
              <RecentActivityFeed items={commandCenter.recentActivities} />
              <QuickActions />
            </section>
          </>
        )}
      </div>
    );
  }

  if (!authLoading && !loading && shouldOpenFirstRun({
    userKey: firstRunUserKey(user),
    hasAnyRecord: data.activities.length > 0 || data.opportunities.length > 0 || data.accounts.length > 0,
    sampleDataActive,
    state: readFirstRunState(),
    loadFailed: Boolean(loadError),
  })) {
    return <Navigate to="/app/start" replace />;
  }

  const pictureReady = !loading && !loadError && todayCenter.hasMeaningfulData;
  const firstMove = pictureReady ? todayCenter.topActions[0] : undefined;

  return (
    <PageContainer density="compact" onClickCapture={handleTodayLinkCapture}>
      <PageHeader
        size="compact"
        eyebrow={new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}
        // Daylight opens Today on the person and the day rather than on the
        // product's promise. The name is only ever one they gave: a greeting
        // that falls back to the email address is worse than none.
        title={greetingFor(new Date(), sampleDataActive ? '' : getUserPersonalName(user, profile))}
        // The page title is a sentence, which is right on the page and useless in
        // a tab strip. This is what the tab, the history entry and the screen
        // reader's navigation announcement say.
        documentTitle="Today"
        // The brief is the hero's sentence, and only once there is a workspace to
        // brief on: drawn mid-load it would announce "no deals are at risk" about
        // records that have not arrived yet.
        actions={
          /*
           * One quiet control, and a message only when there is one.
           *
           * This corner held a green "Cloud sync" button, a data-mode pill and a
           * status chip - three ways of saying the same thing about
           * connectivity, on the surface whose first screen is supposed to be
           * the state of the business. The app header now carries sync for
           * every page; what is left here is the reload, and a real problem
           * still says so.
           */
          <>
            {message && !message.startsWith('Command center ready') ? (
              <span className="rounded-full bg-tint-amber-pill px-3 py-1.5 text-xs font-bold text-tint-amber-solid">
                {message}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => refreshDashboard({ force: true })}
              disabled={workspaceSyncing}
              className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-[11px] border border-line bg-white text-tint-neutral-ink transition hover:-translate-y-px hover:text-ink disabled:cursor-not-allowed disabled:opacity-60"
              title={cloudBacked ? 'Reload from cloud' : 'Reload from the records in this browser'}
              aria-label={cloudBacked ? 'Reload from cloud' : 'Reload from the records in this browser'}
            >
              <RefreshCw className={`h-4 w-4 ${workspaceSyncing ? 'animate-spin' : ''}`} />
            </button>
            {pictureReady && (
              <Link to="/app/ask" data-quick-look-exempt="true" className={ghostPillClass}>
                <MessageCircle className="h-[15px] w-[15px]" />
                Ask Memoire
              </Link>
            )}
            {/* Starting the day is opening the first move. A deal opens in the
                quick look like every other deal link on Today. */}
            {firstMove && (
              <Link to={firstMove.href} className={darkPillClass}>
                Start the day
                <ArrowRight className="h-[15px] w-[15px]" />
              </Link>
            )}
          </>
        }
      />

      {pictureReady && <MorningBriefCard brief={morningBrief} />}
      {pictureReady && <AutomationBriefCard userId={user?.id} sampleDataActive={sampleDataActive} />}

      {loadError ? (
        /* An honest failure, not an empty page. Drawing the command tower with
           every module blank under the headline "Nothing in your business goes
           silent" says the business is gone; this says the load did not
           finish, and offers the one button that can change that. */
        <section
          role="alert"
          className="rounded-panel bg-tint-amber-bg px-5 py-5 text-sm text-tint-amber-ink shadow-panel"
        >
          <h2 className="font-display text-base font-bold">Today could not be loaded</h2>
          <p className="mt-2 leading-6">{loadError}</p>
          <p className="mt-2 leading-6">
            Nothing has been changed, and no record has been lost. Your workspace is still in your account.
          </p>
          <button
            type="button"
            onClick={() => { void refreshDashboard({ force: true }); }}
            className={`mt-4 ${darkPillClass}`}
          >
            Try again
          </button>
        </section>
      ) : loading ? (
        <SkeletonScreen label="Loading your Today command center">
          <div className="space-y-4">
            <SkeletonCard lines={2} />
            <div className="grid gap-4 xl:grid-cols-2">
              <SkeletonCard lines={3} />
              <SkeletonCard lines={3} />
            </div>
            <SkeletonCard lines={4} />
          </div>
        </SkeletonScreen>
      ) : (
        <>
          {demoSandboxPromptOpen && (
            <DemoSandboxPrompt
              hasExistingData={Boolean(commandCenter?.hasAnyData)}
              isAuthenticated={isAuthenticated}
              onCancel={() => setDemoSandboxPromptOpen(false)}
              onLoad={handleLoadDemoSandbox}
            />
          )}
          {quickLookOpportunity && (
            <DealQuickLookDrawer
              moneyRecords={{receivableRecords:pictureRecords?.receivables||[],milestoneRecords:pictureRecords?.milestones||[]}}
              opportunity={quickLookOpportunity}
              activities={data.activities}
              quotes={data.quotes}
              objections={data.objections}
              onClose={() => setQuickLookOpportunity(null)}
              onDraftFollowUp={() => {
                setFollowUpOpportunity(quickLookOpportunity);
                setFollowUpContext(buildReviveFollowUpContext(quickLookOpportunity, data.activities));
                setQuickLookOpportunity(null);
              }}
            />
          )}
          {followUpContext && (
            <FollowUpComposerPanel
              initialContext={followUpContext}
              onClose={() => { setFollowUpContext(null); setFollowUpOpportunity(null); }}
              onActivityLogged={() => { void refreshDashboard(); }}
              onScheduleNextAction={followUpOpportunity ? async (nextAction, nextActionDate) => {
                await updateOpportunity(followUpOpportunity, {
                  ...opportunityToFormInput(followUpOpportunity),
                  nextAction,
                  nextActionDate,
                }, nudgeUserId);
                void refreshDashboard();
              } : undefined}
            />
          )}
          {!todayCenter.hasMeaningfulData ? (
            <TodayCommandEmptyState onOpenDemoSandbox={() => setDemoSandboxPromptOpen(true)} />
          ) : (
            <>
              {/* Three questions, in the order a seller actually asks them:
                  what is the state of the business, what should I do about it,
                  and what is about to go wrong. Nothing else is on this page.

                  Everything that used to be a fourth, fifth or twentieth panel
                  here was a second reading of one of those three, and each has
                  moved to the surface that owns its question: the promises to
                  Plan, the weekly analysis and the whole deeper reading to
                  Review > Learning & Analytics, the qualification detail to the
                  deal itself. Two collapsed drawers were where those readings
                  had accumulated, and a drawer labelled "everything else" is an
                  information architecture decision deferred rather than
                  taken. */}
              {/* The picture: four numbers, each another surface's own. */}
              <TodayMetricCards
                pipeline={pipelinePicture}
                silence={silencePicture}
                cash={cashLoadError ? null : cashPicture}
                promises={promisesPicture}
              />
              {(cashLoadError || cashCalculationError) && <p role="alert" className="text-sm text-red-700">{cashLoadError || cashCalculationError}</p>}

              {/* The moves are the page's one Level 1 object, so they take the
                  wide column. Beside them, the cockpit's five questions and
                  where quoted money is sitting - the context a move is decided
                  in, not a second list of things to do. */}
              <div className="grid grid-cols-1 gap-[18px] xl:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)] xl:items-start">
                <div className="flex min-w-0 flex-col gap-[18px]">
                  <TodayTopThreeActions actions={todayCenter.topActions} dealCount={pipelinePicture.dealCount} verifiedFollowUp={verifiedFollowUp} followUpDraft={followUpDraft} />
                  <QuoteDecisionQueue key={attentionScope} items={quoteFollowUps} scope={attentionScope}
                    activities={kernelWorkspace?.activities || []} suppliers={pictureRecords?.supplierCommitments}
                    sample={sampleDataActive} ownerId={user?.id} />
                  {/* Lead exceptions compete for the three moves on rank, and on a
                      busy book overdue money rightly wins. They are not allowed to
                      vanish for that: whatever did not make the three is named
                      here, one line each, from the same queue Leads draws. */}
                  <TodayLeadExceptions
                    signals={leadSignals}
                    shownActionIds={todayCenter.topActions.map((action) => action.id)}
                  />
                </div>
                <div className="flex min-w-0 flex-col gap-[18px]">
                  <details className="rounded-panel bg-white p-4 shadow-panel"><summary className="min-h-11 cursor-pointer font-semibold">Context for the three moves · business questions and money</summary><BusinessCockpitStrip
                    answers={businessCockpit}
                    onOpenDeal={(opportunityId) => {
                      const opportunity = data.opportunities.find((item) => item.id === opportunityId);
                      if (opportunity) setQuickLookOpportunity(opportunity);
                    }}
                  />
                  <MoneyInMotionPanel motion={moneyInMotion} /></details>
                </div>
              </div>

              <MetricBasisNote /><WorkspaceDataIssuesPanel workspace={kernelWorkspace} />
              <ProactiveNudgesPanel
                center={proactiveNudges}
                message={nudgeMessage}
                onDraftFollowUp={handleDraftFollowUp}
                onMarkDone={handleMarkNudgeDone}
                onDismiss={handleDismissNudge}
                onSnoozeTomorrow={handleSnoozeNudgeTomorrow}
                onSnoozeNextWeek={handleSnoozeNudgeNextWeek}
                onClearDismissed={handleClearDismissedNudges}
                onClearAll={handleClearAllNudgeState}
                onOpenDeal={(opportunityId) => {
                  const opportunity = data.opportunities.find((item) => item.id === opportunityId);
                  if (opportunity) setQuickLookOpportunity(opportunity);
                }}
              />

              {/* First-week guidance on a real workspace only: while the loop is
                  not yet established and not dismissed. Folds away for good once
                  all three are done. The demo has its own DemoJourneyCard, so the
                  strip stays off the showcase. */}
              {!sampleDataActive && !firstWeekPath.complete && !trialChecklistState.dismissedAt && (
                <FirstWeekPathStrip
                  path={firstWeekPath}
                  onDismiss={handleDismissFirstWeekPath}
                />
              )}
              {sampleDataActive && <DemoJourneyCard compact />}
            </>
          )}
          {/* Onboarding is the First Week Path strip above and nothing else.
              The Sales Operating Setup CTA, the pipeline-review habit card, the
              trial checklist and the first-review CTA all used to live in this
              drawer, each teaching a different "first thing to do". Demo
              guidance survives, but only inside demo mode where it belongs. */}
          {sampleDataActive && (
            <details
              className="rounded-panel bg-white shadow-panel p-4"
              onToggle={(event) => setSetupToolsOpen(event.currentTarget.open)}
            >
              <summary className="cursor-pointer text-sm font-bold text-ink">
                Demo guidance
              </summary>
              {setupToolsOpen && (
                <div className="mt-4 flex flex-col gap-4">
                  <DemoCommercializationCta onOpenDemoSandbox={() => setDemoSandboxPromptOpen(true)} />
                  {isFounderWorkspaceEnabled && (
                    <ValidationCta message={validationMessage} onCopyInterviewScript={handleCopyInterviewScript} />
                  )}
                </div>
              )}
            </details>
          )}
        </>
      )}
    </PageContainer>
  );
}

export const DashboardPage = TodayPage;

/**
 * Today's deeper reading, as a section of somebody else's page.
 *
 * Mounted by Review > Learning & Analytics. Kept as a named export rather than
 * a prop passed at the call site so the hosting surface never has to know that
 * Today and this are one component.
 */
export function TodayReferenceSections() {
  return <TodayPage variant="reference" />;
}

function buildDashboardInsights(data: DashboardData) {
  const period = getCurrentExecutionWeekRange();
  const periodActivities = data.activities.filter((activity) => isBusinessDateInRange(activity.activityDate, period.start, period.end));
  const weeklyExecutionReview = generateWeeklyExecutionReview({
    periodType: 'week',
    periodLabel: period.label,
    period,
    opportunities: data.opportunities,
    actionOutcomes: data.actionOutcomes,
    stakeholders: data.stakeholders,
    objections: data.objections,
    activities: periodActivities,
  });
  const playbookPatterns = generateSalesPlaybookPatterns({
    opportunities: data.opportunities,
    stakeholders: data.stakeholders,
    objections: data.objections,
    activities: data.activities,
    actionOutcomes: data.actionOutcomes,
    opportunityOutcomes: data.opportunityOutcomes,
    limit: 10,
  });
  const outcomeLoop = analyzePipelineOutcomeLoop({
    opportunities: data.opportunities,
    stakeholders: data.stakeholders,
    objections: data.objections,
    activities: data.activities,
    outcomes: data.actionOutcomes,
  });
  const criticalDealActions = generatePipelineOpportunityActions({
    opportunities: data.opportunities,
    stakeholders: data.stakeholders,
    objections: data.objections,
    activities: data.activities,
    limit: 8,
  })
    .filter((action) => action.priority === 'High')
    .filter((action) => !outcomeLoop.latestCompletedActions.some((outcome) => (
      outcome.opportunityId === action.opportunityId && outcome.actionTitle === action.title
    )))
    .slice(0, 5);

  return {
    activeOpportunityCount: data.opportunities.filter((opportunity) => opportunity.status === 'Active').length,
    weeklyExecutionReview,
    playbookPatterns,
    topSalesPattern: getTopSalesPlaybookPattern(playbookPatterns),
    assetGapSummary: summarizeAssetGaps({
      patterns: playbookPatterns,
      objections: data.objections,
      assets: data.assets,
      opportunities: data.opportunities,
    }),
    outcomeLoop,
    criticalDealActions,
    captureNudges: buildCaptureNudges({
      opportunities: data.opportunities,
      activities: data.activities,
      objections: data.objections,
      stakeholders: data.stakeholders,
      actionOutcomes: data.actionOutcomes,
      limit: 5,
    }),
    meddicSummary: analyzeMeddicLitePipeline({
      opportunities: data.opportunities,
      stakeholders: data.stakeholders,
      objections: data.objections,
      activities: data.activities,
    }),
  };
}

type LiveReviewSignal = {
  dealsNeedingReview: number;
  rescueDowngradeCandidates: number;
  topReason: string;
  href: string;
};

/** How much of the live pipeline a review would have to talk about, and why. */
function buildLiveReviewSignal(health: ReturnType<typeof buildLivePipelineHealth>): LiveReviewSignal {
  const gap = health.topMissingEvidenceGaps[0];
  return {
    dealsNeedingReview: health.items.filter((item) => item.decision !== 'Defend' || item.missingContext.length > 0).length,
    rescueDowngradeCandidates: health.rescueDeals + health.downgradeCandidates,
    topReason: gap
      ? `${gap.label} is missing on ${gap.count} ${gap.count === 1 ? 'deal' : 'deals'}.`
      : 'Every live deal has its evidence recorded.',
    href: '/app/opportunities',
  };
}

function buildDashboardCommercialAction(
  revenueView: RevenueViewSummary,
  decidedActionIds: Set<string> = new Set(),
): DashboardCommercialAction | null {
  const topAction = revenueView.actionItems.find((action) => (
    !decidedActionIds.has(`commercial-${action.id}`)
  )) || null;
  if (topAction) {
    const amountLabel = formatCurrencyAmount(topAction.amount, topAction.currency);
    return {
      title: topAction.nextAction || `Review ${topAction.label}`,
      accountName: topAction.accountName,
      label: topAction.label,
      reason: `${topAction.risk}: ${amountLabel} needs a commercial decision.`,
      href: topAction.href,
      priority: revenueRiskPriority(topAction.risk),
      amountLabel,
      source: topAction.source,
    };
  }

  if (revenueView.pendingPo > 0 && decidedActionIds.size === 0) {
    const amountLabel = formatBaseCurrencyAmount(revenueView.pendingPo);
    return {
      title: 'Confirm pending PO owners',
      accountName: 'Commercial desk',
      label: 'Pending PO',
      reason: `${amountLabel} is accepted but still waiting for PO confirmation.`,
      href: '/app/revenue',
      priority: 'High',
      amountLabel,
      source: 'Quote',
    };
  }

  return null;
}

function revenueRiskPriority(risk: RevenueActionItem['risk']): CommandPriority {
  if (risk === 'Quote expired' || risk === 'Delivery overdue' || risk === 'Payment overdue') return 'Critical';
  if (risk === 'Quote expiring' || risk === 'Payment term missing') return 'High';
  if (risk === 'Waiting on PO' || risk === 'Waiting on delivery' || risk === 'Waiting on payment' || risk === 'Weak pipeline') return 'High';
  return 'Medium';
}

function PipelineGlanceSection({
  opportunities,
  activities,
}: {
  opportunities: CrmLiteOpportunity[];
  activities: SalesActivityRecord[];
}) {
  const health = useMemo(() => buildPipelineHealthSummary(opportunities, activities), [activities, opportunities]);
  const horizon = useMemo(() => buildRevenueHorizon(opportunities), [opportunities]);
  if (health.activeCount === 0) return null;

  return (
    <section className="grid gap-4 xl:grid-cols-2">
      <div className="rounded-panel bg-white shadow-panel p-5">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Pipeline health</p>
        <h2 className="mt-1 text-xl font-bold text-ink">
          {health.quietValueBase > 0
            ? `${formatCompactBaseAmount(health.quietValueBase)} is going quiet`
            : 'Every active deal has a heartbeat'}
        </h2>
        <div className="mt-4">
          <SegmentBar
            ariaLabel={`Pipeline health: ${health.buckets.healthy.count} healthy, ${health.buckets.atRisk.count} at risk, ${health.buckets.silent.count} silent`}
            segments={[
              { label: 'Healthy', value: health.buckets.healthy.count, color: '#2E7D32', detail: formatCompactBaseAmount(health.buckets.healthy.valueBase) },
              { label: 'At risk', value: health.buckets.atRisk.count, color: '#F59E0B', detail: formatCompactBaseAmount(health.buckets.atRisk.valueBase) },
              { label: 'Silent', value: health.buckets.silent.count, color: '#DC2626', detail: formatCompactBaseAmount(health.buckets.silent.valueBase) },
            ]}
          />
        </div>
        {health.concentration && health.concentration.topAccountShare >= 40 && (
          <p className="mt-3 rounded-lg border border-amber-100 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
            Concentration risk: {health.concentration.topAccountName} holds {health.concentration.topAccountShare}% of your active pipeline value.
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-gray-400">
            {health.activeCount} active deals / {formatCompactBaseAmount(health.activeValueBase)} total (Base: {getReportingCurrency()})
          </p>
          {health.quietValueBase > 0 && (
            <Link
              to="/app/opportunities?filter=goingSilent"
              className="rounded-full bg-navy px-3 py-1.5 text-xs font-bold text-white hover:bg-navy/90"
            >
              Rescue the quiet deals
            </Link>
          )}
        </div>
      </div>
      {horizon.length > 0 && (
        <div className="rounded-panel bg-white shadow-panel p-5">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Expected revenue</p>
          <h2 className="mt-1 text-xl font-bold text-ink">When the money lands</h2>
          <div className="mt-4">
            <MiniBarChart
              ariaLabel="Expected revenue by close horizon: weighted by probability against full value"
              items={horizon.map((bucket) => ({
                label: bucket.label,
                value: bucket.weightedValueBase,
                secondaryValue: bucket.rawValueBase,
                valueText: `weighted ${formatCompactBaseAmount(bucket.weightedValueBase)}`,
                secondaryText: `full ${formatCompactBaseAmount(bucket.rawValueBase)} (${bucket.count} deals)`,
              }))}
            />
          </div>
          <p className="mt-3 text-xs font-semibold text-gray-400">
            Solid bar: value weighted by probability. Pale bar: full value. (Base: {getReportingCurrency()})
          </p>
        </div>
      )}
    </section>
  );
}

function ForecastDefenseReadiness({ center }: { center: ReturnType<typeof buildUnifiedTodayCommandCenter> }) {
  return (
    <section className="rounded-2xl border border-brand-blue/20 bg-gradient-to-br from-blue-50 via-white to-emerald-50 p-5 shadow-sm">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Forecast-defense readiness</p>
          <h2 className="mt-2 text-2xl font-black text-ink">Know what you can defend before review starts.</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-gray-600">
            The score reflects whether each deal has a manager-ready position, evidence, money, date, objection context, and next action.
          </p>
        </div>
        <Link to="/app/opportunities" className="inline-flex shrink-0 rounded-full bg-navy px-4 py-2.5 text-sm font-bold text-white">
          Review deal evidence
        </Link>
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <Metric label="Review readiness" value={`${center.readinessScore}%`} tone={center.readinessScore >= 75 ? 'green' : center.readinessScore >= 45 ? 'amber' : 'red'} />
        <Metric label="Defendable deals" value={center.defendableDeals} tone={center.defendableDeals ? 'green' : 'blue'} />
        <Metric label="Rescue deals" value={center.rescueDeals} tone={center.rescueDeals ? 'amber' : 'green'} />
        <Metric label="Downgrade candidates" value={center.downgradeCandidates} tone={center.downgradeCandidates ? 'red' : 'green'} />
        <Metric label="Overdue actions" value={center.overdueActions} tone={center.overdueActions ? 'red' : 'green'} />
        <Metric label="Evidence gaps" value={center.missingEvidenceGaps.length} tone={center.missingEvidenceGaps.length ? 'amber' : 'green'} />
      </div>
      <div className="mt-4 rounded-xl border border-amber-100 bg-white/80 p-4">
        <p className="text-xs font-bold uppercase tracking-wide text-amber-700">Top 3 missing evidence gaps</p>
        {center.missingEvidenceGaps.length > 0 ? (
          <ol className="mt-2 grid gap-2 text-sm font-semibold text-gray-700 md:grid-cols-3">
            {center.missingEvidenceGaps.slice(0, 3).map((gap, index) => <li key={gap.label}>{index + 1}. {gap.label} ({gap.count})</li>)}
          </ol>
        ) : (
          <p className="mt-2 text-sm font-semibold text-emerald-700">No material evidence gap detected in the active brief.</p>
        )}
      </div>
      {center.importedAccountsHidden > 0 && (
        <p className="mt-3 text-xs font-semibold text-gray-500">{formatCount(center.importedAccountsHidden)} imported accounts are available in search but hidden from active work.</p>
      )}
      {(center.learningNudge || center.learningLowDataMessage) && (
        <div className="mt-3 rounded-xl border border-indigo-100 bg-indigo-50/80 p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-indigo-700">Personal learning from outcomes</p>
          <p className="mt-1 text-sm font-semibold leading-6 text-indigo-950">
            {center.learningNudge || center.learningLowDataMessage}
          </p>
        </div>
      )}
    </section>
  );
}

/**
 * The judgement Today exists to deliver, and the one thing on the page allowed
 * to look like it.
 *
 * It was a normal white card with a 14px heading, sitting third in a column of
 * seven other normal white cards - so the ranked recommendation the whole
 * commercial engine exists to produce carried exactly the visual weight of the
 * capture inbox. Level 1 here means typography and space rather than more
 * chrome: no outer card shell at all, a heading at the size of a page title,
 * and each move given room to be read as a sentence.
 *
 * The ranking is the canonical one and is not re-derived here. There is
 * deliberately no score on screen: the rank is the answer, and "why now" is
 * what makes it checkable.
 */
/**
 * The status is the colour of the whole row. Critical reads red and High reads
 * amber - the ranking's own urgency, not a second opinion about it - and
 * everything calmer sits on the neutral ground.
 */
function moveTone(urgency: TodayCommandAction['urgency']): DaylightTone {
  if (urgency === 'Critical') return 'red';
  if (urgency === 'High') return 'amber';
  return 'neutral';
}

const moveButtonClass: Record<DaylightTone, { solid: string; ghost: string }> = {
  red: { solid: 'bg-tint-red-solid text-white shadow-[0_8px_16px_-10px_rgba(185,28,28,0.9)]', ghost: 'border border-[#F5C2C2] bg-white text-tint-red-ink' },
  amber: { solid: 'bg-tint-amber-solid text-white shadow-[0_8px_16px_-10px_rgba(180,83,9,0.9)]', ghost: 'border border-[#F3DDA8] bg-white text-tint-amber-ink' },
  green: { solid: 'bg-tint-green-solid text-white', ghost: 'border border-[#CDEBDB] bg-white text-tint-green-ink' },
  neutral: { solid: 'bg-ink text-white', ghost: 'border border-line-strong bg-white text-gray-700' },
  blue: { solid: 'bg-brand-blue text-white', ghost: 'border border-line bg-white text-tint-blue-ink' },
  violet: { solid: 'bg-spectrum-purple text-white', ghost: 'border border-line bg-white text-tint-violet-ink' },
  cyan: { solid: 'bg-tint-cyan-ink text-white', ghost: 'border border-line bg-white text-tint-cyan-ink' },
};

/**
 * The lead exceptions that did not make the three moves.
 *
 * Exceptions, not a count of leads: each line is one signal's headline - what
 * happened - and a link to the queue filtered to exactly those leads. Renders
 * nothing when every lead signal is already a move, or when there are none.
 */
function TodayLeadExceptions({ signals, shownActionIds }: { signals: LeadSignal[]; shownActionIds: string[] }) {
  const remaining = signals.filter((signal) => !shownActionIds.includes(`lead-${signal.kind}`));
  if (remaining.length === 0) return null;
  return (
    <Panel aria-label="Leads that need you" className="min-w-0 animate-rise px-5 py-4 sm:px-6" style={delay(260)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-[15px] font-bold text-ink">Leads that need you</h2>
        <Link to="/app/leads" data-quick-look-exempt="true" className="text-[12.5px] font-semibold text-brand-blue hover:underline">
          Open Leads
        </Link>
      </div>
      <ul className="mt-2.5 flex flex-col gap-1.5">
        {remaining.map((signal) => (
          <li key={signal.kind}>
            <Link
              to={signal.href}
              data-quick-look-exempt="true"
              className={`flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 transition hover:translate-x-[2px] ${tintSurface[signal.urgency === 'High' ? 'amber' : 'neutral'].ground}`}
            >
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold text-ink">{signal.headline}</span>
                <span className="block truncate text-xs text-tint-neutral-ink">{signal.action}</span>
              </span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-tint-neutral-ink" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function TodayTopThreeActions({ actions, dealCount, verifiedFollowUp, followUpDraft }: {
  actions: TodayCommandAction[];
  dealCount: number;
  followUpDraft?: ReviewPlanHandoff;
  verifiedFollowUp?: { accountName: string; question?: string; reasonText: string; href: string };
}) {
  return (
    <Panel aria-label="Your moves" className="min-w-0 animate-rise px-5 py-5 sm:px-6 sm:py-[22px]" style={delay(220)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 className="font-display text-[19px] font-bold tracking-[-0.015em] text-ink">Your 3 moves</h2>
          <p className="mt-0.5 text-xs text-muted">What Memoire would start with, ranked across money, deals, leads and capture</p>
        </div>
        {dealCount > 0 && (
          <Link to="/app/opportunities" data-quick-look-exempt="true" className="text-[12.5px] font-semibold text-brand-blue hover:underline">
            See all {formatCount(dealCount)} {dealCount === 1 ? 'deal' : 'deals'}
          </Link>
        )}
      </div>
      {actions.length === 0 ? (
        <p className="mt-4 rounded-2xl bg-tint-green-bg px-[18px] py-4 text-sm font-semibold text-tint-green-ink">
          No urgent action found. Capture a sales update to refresh Today.
        </p>
      ) : (
        <ol className="mt-4 flex flex-col gap-[11px]">
          {actions.map((action, index) => {
            const tone = moveTone(action.urgency);
            const surface = tintSurface[tone];
            return (
              <li
                key={action.id}
                className={`rounded-2xl px-4 py-4 transition duration-200 hover:translate-x-[3px] sm:px-[18px] ${surface.ground}`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 truncate text-[15.5px] font-bold text-ink" title={`${action.accountName} / ${action.opportunityName}`}>
                        {action.accountName}
                      </span>
                      <MicroPill tone={tone === 'neutral' ? 'neutral' : tone} solid={tone !== 'neutral'}>{action.urgency}</MicroPill>
                      <span className="rounded-full bg-white/80 px-2 py-[3px] text-[10px] font-bold uppercase tracking-[0.07em] text-tint-neutral-ink">
                        {action.source}
                      </span>
                      {action.mergedCount && action.mergedCount > 1 && (
                        <span className="rounded-full bg-white/80 px-2 py-[3px] text-[10px] font-bold uppercase tracking-[0.07em] text-tint-amber-solid">
                          {action.mergedCount} deals
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm font-semibold leading-5 text-ink">{action.title}</p>
                    {/* Why now, in the open. The move is only checkable if the
                        reason it is ranked first is on the same card as the rank. */}
                    <p className={`mt-1 text-[13px] leading-5 ${surface.ink}`}>
                      <span className="font-bold">Why now: </span>{action.reason}
                    </p>
                    {action.basis && (
                      <details className="mt-1.5">
                        <summary className="cursor-pointer text-xs font-semibold text-tint-neutral-ink hover:text-ink">What this is based on</summary>
                        <p className="mt-1 text-xs leading-5 text-tint-neutral-ink">{action.basis}</p>
                      </details>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-4 sm:shrink-0 sm:justify-end">
                    <div className="min-w-0 text-left sm:max-w-[190px] sm:text-right">
                      {/* "650,000,000 VND · 25,000 USD": the deal's own money
                          reads as the figure, and its reporting-currency
                          equivalent sits under it rather than wrapping mid-dot. */}
                      {action.moneyLabel && (() => {
                        const [own, ...converted] = action.moneyLabel.split(' · ');
                        return (
                          <>
                            <span className="block whitespace-nowrap font-display text-[17px] font-extrabold leading-tight tracking-[-0.02em] text-ink">
                              {own}
                            </span>
                            {converted.length > 0 && (
                              <span className="block font-mono text-[11px] font-semibold text-tint-neutral-ink">{converted.join(' · ')}</span>
                            )}
                          </>
                        );
                      })()}
                      <span className={`mt-0.5 block text-[11.5px] ${surface.ink}`}>
                        {action.dueDate ? `Due ${action.dueDateLabel}` : action.dueDateLabel}
                      </span>
                    </div>
                    <Link
                      to={action.href}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-[18px] py-2.5 font-display text-[13px] font-semibold transition hover:-translate-y-px ${
                        index === 0 ? moveButtonClass[tone].solid : moveButtonClass[tone].ghost
                      }`}
                    >
                      Open <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {verifiedFollowUp && <section aria-label="Verified evidence follow-up" className="mt-4 space-y-1 border-t border-line-soft pt-3 text-sm">
        <h3 className="font-semibold text-ink">Follow-up after verified evidence</h3>
        <p className="break-words">{verifiedFollowUp.question}</p>
        <p className="break-words text-muted">{verifiedFollowUp.reasonText}</p>
        <div className="flex flex-wrap items-center gap-x-4">
          {followUpDraft && <Link to={`/app/timeline?view=upcoming&date=${todayDateKey()}`}
            state={{ reviewPlanDraft: followUpDraft }} data-quick-look-exempt="true"
            className="inline-flex min-h-11 items-center font-semibold text-brand-blue underline">
            Plan follow-up
          </Link>}
          <Link to={verifiedFollowUp.href} data-quick-look-exempt="true"
            className="inline-flex min-h-11 items-center font-semibold text-brand-blue underline">
            Review evidence<span className="sr-only"> for {verifiedFollowUp.accountName}</span>
          </Link>
        </div>
      </section>}
    </Panel>
  );
}

/**
 * The watch-list, one card per customer.
 *
 * Grouping is by account rather than by deal on purpose: the same customer's
 * trouble arrives labelled with slightly different opportunity names ("QC
 * workflow" and "QC workflow delivery" were two rows for one conversation), and
 * an operator ringing that customer wants everything they owe them in one
 * place, not sorted by which record raised it.
 */
type NudgeAccountGroup = {
  key: string;
  accountName: string;
  /** Set when every alarm in the group points at one deal, so it can be opened. */
  opportunityId?: string;
  nudges: NudgeRecord[];
};

function groupNudgesByAccount(nudges: NudgeRecord[]): NudgeAccountGroup[] {
  const groups = new Map<string, { accountName: string; nudges: NudgeRecord[]; dealIds: Set<string> }>();
  for (const nudge of nudges) {
    const accountName = nudge.accountName?.trim() || 'Needs confirmation';
    // Canonical, or one customer's alarms are split into two cards on the
    // dashboard because two of them spelled the account differently.
    const key = normalizeEntityName(accountName);
    const group = groups.get(key) || { accountName, nudges: [], dealIds: new Set<string>() };
    group.nudges.push(nudge);
    if (nudge.entityType === 'opportunity' && nudge.entityId) {
      group.dealIds.add(nudge.entityId.replace(/^opportunity-/, ''));
    }
    groups.set(key, group);
  }
  return [...groups.entries()].map(([key, group]) => ({
    key,
    accountName: group.accountName,
    // Only when the whole group is about one deal. Two deals under one customer
    // means "the deal" is ambiguous, and opening an arbitrary one of them is
    // worse than not offering the button.
    opportunityId: group.dealIds.size === 1 ? [...group.dealIds][0] : undefined,
    nudges: group.nudges,
  }));
}

function ProactiveNudgesPanel({
  center,
  message,
  onDraftFollowUp,
  onMarkDone,
  onDismiss,
  onSnoozeTomorrow,
  onSnoozeNextWeek,
  onClearDismissed,
  onClearAll,
  onOpenDeal,
}: {
  center: ProactiveNudgeCenter;
  message: string;
  onDraftFollowUp: (nudge: NudgeRecord) => void;
  onMarkDone: (nudge: NudgeRecord) => void;
  onDismiss: (nudge: NudgeRecord) => void;
  onSnoozeTomorrow: (nudge: NudgeRecord) => void;
  onSnoozeNextWeek: (nudge: NudgeRecord) => void;
  onClearDismissed: () => void;
  onClearAll: () => void;
  onOpenDeal?: (opportunityId: string) => void;
}) {
  return (
    <Panel aria-label="Watch-list" className="animate-rise px-5 py-5 sm:px-6 sm:py-[22px]" style={delay(380)}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="font-display text-[11px] font-bold uppercase tracking-[0.22em] text-brand-blue-dark">Proactive Nudges</p>
          <h2 className="mt-1 font-display text-[19px] font-bold tracking-[-0.015em] text-ink">The few things that could embarrass you in review.</h2>
        </div>
        <span className="text-xs font-semibold text-muted">Capped at five · never changes CRM data</span>
      </div>
      {message && <p className="mt-3 rounded-xl bg-tint-blue-bg px-3 py-2 text-sm font-semibold text-tint-blue-ink">{message}</p>}
      {center.todayNudges.length === 0 ? (
        <p className="mt-4 rounded-2xl bg-tint-green-bg px-4 py-4 text-sm font-semibold text-tint-green-ink">
          No active proactive nudge right now. Capture updates and the watch-list will refresh the signal.
        </p>
      ) : (
        /* One card per customer, not per alarm.
           A struggling account raises several at once - Summit Diagnostics was
           carrying a payment alarm, a silence alarm and a downgrade flag, and
           the panel drew each as a full card with its own heading, money line,
           date chip and five buttons. The customer's name appeared three times
           in one panel and the operator had to work out for themselves that it
           was one conversation. Grouping says it once and lists what is wrong
           underneath; every action stays exactly where it was. */
        <div className="mt-4 grid gap-3 xl:grid-cols-2">
          {groupNudgesByAccount(center.todayNudges).map((group) => (
            <article key={group.key} className="rounded-2xl bg-canvas p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="font-display text-base font-bold text-ink">{group.accountName}</h3>
                  <p className="mt-0.5 text-xs font-semibold text-muted">
                    {group.nudges.length === 1 ? '1 thing to answer' : `${group.nudges.length} things to answer`}
                  </p>
                </div>
                {group.opportunityId && onOpenDeal && (
                  <button
                    type="button"
                    onClick={() => onOpenDeal(group.opportunityId as string)}
                    className="rounded-full border border-line bg-white px-3 py-1.5 font-display text-xs font-semibold text-brand-blue-dark transition hover:-translate-y-px"
                  >
                    Open the deal
                  </button>
                )}
              </div>

              {/* Divided rows, not nested cards. A card inside a card pays for
                  the same border and padding twice and made the grouped panel
                  taller than the ungrouped one it replaced. */}
              <div className="mt-3 flex flex-col divide-y divide-line">
                {group.nudges.map((nudge) => (
                  <div key={nudge.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <NudgeUrgencyBadge urgency={nudge.urgency} />
                      <MicroPill tone={nudge.source === 'outcome-learning' ? 'violet' : 'blue'}>{nudge.source}</MicroPill>
                      <span className="ml-auto text-xs font-semibold text-muted">{formatNudgeDueDate(nudge)}</span>
                    </div>
                    {/* An alarm's title is a door: it lands on the exact record
                        that raised it, never on a page top. */}
                    {nudgeEntityHref(nudge) ? (
                      <Link
                        to={nudgeEntityHref(nudge)}
                        className="mt-2 block text-sm font-bold text-ink underline-offset-2 hover:text-brand-blue-dark hover:underline"
                      >
                        {nudge.title}
                      </Link>
                    ) : (
                      <p className="mt-2 text-sm font-bold text-ink">{nudge.title}</p>
                    )}
                    {/* Only where it adds something: the account is the card's
                        heading, so repeating it per row is the noise this
                        grouping removed. */}
                    {nudge.opportunityName && (
                      <p className="mt-0.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-muted">{nudge.opportunityName}</p>
                    )}
                    {/* Some pipeline-defense nudges carry a whole review answer
                        as their reason; the row points at the risk, the full
                        answer lives in Pipeline Defense. */}
                    {/* The reason is why the alarm fired; the recommendation is
                        what to do about it. On a watch-list the second is the
                        one you act on, so the reason is a hover away and the
                        recommendation is the line that reads. */}
                    <p className="mt-1 line-clamp-1 text-xs leading-5 text-muted" title={nudge.reason}>{nudge.reason}</p>
                    <p className="mt-1 text-sm font-semibold text-ink">
                      {nudge.recommendedAction}
                      {formatNudgeMoney(nudge) && (
                        <span className="ml-2 font-mono text-xs font-bold text-tint-neutral-ink">{formatNudgeMoney(nudge)}</span>
                      )}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                      {nudge.entityType === 'opportunity' && (
                        <button type="button" onClick={() => onDraftFollowUp(nudge)} className="rounded-full bg-ink px-3.5 py-1.5 font-display text-xs font-semibold text-white transition hover:-translate-y-px">
                          Draft follow-up
                        </button>
                      )}
                      <button type="button" onClick={() => onMarkDone(nudge)} className="rounded-full bg-tint-green-solid px-3.5 py-1.5 font-display text-xs font-semibold text-white transition hover:-translate-y-px">
                        Mark done
                      </button>
                      {/* py-1 is the whole fix: these read as quiet text links and
                          were 16px tall, which is a miss on a thumb. They keep the
                          quiet look and become a 24px target, the WCAG 2.5.8 floor. */}
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-muted">
                        <button type="button" onClick={() => onDismiss(nudge)} className="py-1 underline-offset-2 hover:text-ink hover:underline">
                          Dismiss
                        </button>
                        <button type="button" onClick={() => onSnoozeTomorrow(nudge)} className="py-1 underline-offset-2 hover:text-ink hover:underline">
                          Snooze tomorrow
                        </button>
                        <button type="button" onClick={() => onSnoozeNextWeek(nudge)} className="py-1 underline-offset-2 hover:text-ink hover:underline">
                          Snooze next week
                        </button>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        {center.hiddenImportedAccountCount > 0 ? (
          <p className="text-xs font-semibold text-muted">
            {formatCount(center.hiddenImportedAccountCount)} imported accounts are still searchable but do not create urgent nudges.
          </p>
        ) : <span />}
        <span className="flex flex-wrap items-center gap-3 text-xs font-semibold text-muted">
          {/* "Local nudge state" is what the code calls it. What the reader is
              deciding is whether the ones they waved away should come back. */}
          <button type="button" onClick={onClearDismissed} className="underline-offset-2 hover:text-gray-700 hover:underline">
            Bring back the ones I dismissed
          </button>
          <button type="button" onClick={onClearAll} className="underline-offset-2 hover:text-red-700 hover:underline">
            Reset every nudge on this device
          </button>
        </span>
      </div>
    </Panel>
  );
}

function NudgeUrgencyBadge({ urgency }: { urgency: NudgeRecord['urgency'] }) {
  const label = urgency.charAt(0).toUpperCase() + urgency.slice(1);
  const tone: DaylightTone = urgency === 'critical' ? 'red' : urgency === 'high' ? 'amber' : urgency === 'medium' ? 'blue' : 'neutral';
  return <MicroPill tone={tone} solid={urgency === 'critical'}>{label}</MicroPill>;
}

function TodayPipelineReadiness({ center }: { center: ReturnType<typeof buildUnifiedTodayCommandCenter> }) {
  const visibleCategories = ['Defend now', 'Rescue before review', 'Downgrade / de-risk', 'Missing evidence'];
  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Pipeline Review Readiness</p><h2 className="mt-1 text-xl font-bold text-ink">The forecast position, without the theatre.</h2></div>
        <Link to="/app/opportunities" className="rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">Open deals</Link>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {center.pipelineReadiness.groups.filter((group) => visibleCategories.includes(group.category)).map((group) => (
          <div key={group.category} className="rounded-lg border border-line bg-gray-50 p-4">
            <p className="text-sm font-bold text-ink">{group.category}</p>
            <p className="mt-1 text-2xl font-black text-ink">{group.items.length}</p>
            <p className="mt-2 line-clamp-2 text-xs leading-5 text-gray-500">{group.items[0]?.pipelineReviewAnswer || 'No deal in this category.'}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function TodayCommercialRisk({ items }: { items: RevenueActionItem[] }) {
  const stuckMoney = items.reduce((total, item) => total + item.baseAmount, 0);
  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Commercial Risk</p><h2 className="mt-1 text-xl font-bold text-ink">Stuck money and follow-ups.</h2><p className="mt-1 text-sm text-gray-500">Detail only—Today owns the priority order.</p></div>
        <Link to="/app/revenue" className="rounded-full border border-blue-100 bg-blue-50 px-4 py-2 text-sm font-bold text-brand-blue">Commercial risk detail</Link>
      </div>
      <p className="mt-4 text-lg font-black text-ink">{formatBaseCurrencyAmount(stuckMoney)}</p>
      <div className="mt-3 divide-y divide-gray-100">
        {items.length === 0 ? <p className="py-3 text-sm text-gray-500">No commercial risk needs follow-up.</p> : items.slice(0, 4).map((item) => (
          <Link key={item.id} to={item.href} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-bold text-ink">{item.nextAction}</p>
              <p className="mt-1 text-xs text-gray-500">{item.accountName || 'Needs confirmation'} / {item.label || 'Needs confirmation'} · {item.risk}</p>
              {item.reason && <p className="mt-1 text-xs leading-5 text-gray-500">{item.reason}</p>}
            </div>
            <span className="text-xs font-bold text-gray-700">{formatCurrencyAmount(item.amount, item.currency)}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function TodayCaptureInbox({ items }: { items: ReturnType<typeof buildUnifiedTodayCommandCenter>['captureInbox'] }) {
  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Capture Inbox</p><h2 className="mt-1 text-xl font-bold text-ink">Turn recent notes into linked evidence.</h2></div>
        <Link to="/app/capture" className="rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">Capture a sales update</Link>
      </div>
      <div className="mt-3 divide-y divide-gray-100">
        {items.length === 0 ? <p className="py-3 text-sm text-gray-500">No capture needs linking or confirmation.</p> : items.slice(0, 5).map((item) => (
          <Link key={item.id} to={item.href} className="block py-3">
            <div className="flex flex-wrap items-center gap-2"><Badge label={item.reason} tone="amber" /><span className="text-xs font-semibold text-gray-400">{item.activityDateLabel}</span></div>
            <p className="mt-2 text-sm font-bold text-ink">{item.summary}</p>
            <p className="mt-1 text-xs text-gray-500">{item.accountName} / {item.opportunityName}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}

/**
 * The empty workspace shows exactly one path in: quick setup when it has never
 * run, otherwise capture the first activity. Everything else (import, demo)
 * stays one step behind it - a new customer should never face a wall of CTAs.
 */
function TodayCommandEmptyState({ onOpenDemoSandbox }: { onOpenDemoSandbox: () => void }) {
  return (
    <section className="animate-rise rounded-panel bg-white p-6 shadow-panel sm:p-7">
      <p className="font-display text-[11px] font-bold uppercase tracking-[0.22em] text-brand-blue-dark">Start here</p>
      <h2 className="mt-2 font-display text-2xl font-extrabold tracking-[-0.02em] text-ink">Capture one real customer interaction.</h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-tint-neutral-ink">
        Paste a note, an email thread, or type what happened. That one capture starts the loop below. There is nothing to
        configure first.
      </p>
      <ol className="mt-4 max-w-2xl space-y-1.5 text-sm leading-6 text-tint-neutral-ink">
        <li><span className="font-bold text-ink">1.</span> Capture a customer update - a note or a pasted email.</li>
        <li><span className="font-bold text-ink">2.</span> Memoire structures it into account, deal, next commitment, and date.</li>
        <li><span className="font-bold text-ink">3.</span> When anything goes quiet, Today tells you and drafts the follow-up.</li>
      </ol>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Link to="/app/capture" className="inline-flex items-center rounded-full bg-brand-blue px-5 py-2.5 font-display text-sm font-semibold text-white shadow-btn-blue transition hover:-translate-y-px">Capture your first activity</Link>
        <button type="button" onClick={onOpenDemoSandbox} className={ghostPillClass}>
          See it working with demo data
        </button>
        <Link to="/app/opportunities?import=csv" className="text-sm font-semibold text-muted underline-offset-2 hover:text-ink hover:underline">
          Have a pipeline already? Import a CSV
        </Link>
      </div>
    </section>
  );
}

/**
 * A compact first-week guide: three loop milestones with the next one as the
 * primary action. Renders only while the loop is unfinished (the caller checks
 * `complete`), so an operating workspace never sees it.
 */
function FirstWeekPathStrip({ path, onDismiss }: { path: FirstWeekPath; onDismiss: () => void }) {
  return (
    <section aria-label="First week path" className="animate-rise rounded-panel bg-white p-5 shadow-panel">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <p className="font-display text-[11px] font-bold uppercase tracking-[0.22em] text-brand-blue-dark">Your first week</p>
          <span className="rounded-full bg-tint-green-pill px-2.5 py-1 font-display text-xs font-bold text-tint-green-solid">{path.done}/{path.total} done</span>
        </div>
        <button type="button" onClick={onDismiss} className="min-h-[24px] self-start text-xs font-semibold text-muted underline-offset-2 hover:text-ink hover:underline sm:self-auto">
          Dismiss
        </button>
      </div>
      <div className="mt-3 flex flex-col gap-3 lg:flex-row lg:items-stretch">
        {path.steps.map((step, index) => {
          const isNext = path.nextStep?.id === step.id;
          return (
            <div
              key={step.id}
              className={`flex-1 rounded-2xl p-3.5 ${
                step.done ? 'bg-tint-green-bg' : isNext ? 'bg-tint-blue-bg' : 'bg-canvas'
              }`}
            >
              <div className="flex items-center gap-2">
                <span className={`inline-flex h-5 w-5 items-center justify-center rounded-md text-[11px] font-black ${
                  step.done ? 'bg-tint-green-solid text-white' : isNext ? 'bg-brand-blue text-white' : 'bg-chip text-tint-neutral-ink'
                }`}>
                  {step.done ? '✓' : index + 1}
                </span>
                <p className={`text-sm font-bold ${step.done ? 'text-tint-green-ink' : 'text-ink'}`}>{step.label}</p>
              </div>
              {!step.done && isNext && (
                <>
                  <p className="mt-2 text-xs leading-5 text-tint-neutral-ink">{step.hint}</p>
                  <Link to={step.href} className={`mt-3 ${darkPillClass} px-3.5 py-1.5 text-xs`}>
                    {step.cta}
                  </Link>
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function StartHerePanel({
  commandCenter,
  signal,
  commercialAction,
  sampleDataActive,
  onOpenDemoSandbox,
}: {
  commandCenter: CommandCenter;
  signal: LiveReviewSignal;
  commercialAction: DashboardCommercialAction | null;
  sampleDataActive: boolean;
  onOpenDemoSandbox: () => void;
}) {
  const activeBlock = getActiveTimeblock(commandCenter.dailyTimeblocks);
  const urgentCommercialAction = commercialAction?.priority === 'Critical' ? commercialAction : null;
  const topAction =
    urgentCommercialAction ||
    activeBlock?.actions[0] ||
    commercialAction ||
    commandCenter.overdueActions[0] ||
    commandCenter.todayActions[0] ||
    commandCenter.priorityActions[0] ||
    null;
  const topActionIsCommercial = Boolean(topAction && commercialAction && topAction === commercialAction);
  const selectedCommercialAction = topActionIsCommercial ? commercialAction : null;
  const topRisk = commandCenter.atRiskOpportunities[0] || null;
  const primaryHref = topAction?.href || activeBlock?.href || topRisk?.href || '/app/capture?mode=quick';
  const primaryLabel = topActionIsCommercial
    ? 'Review commercial risk'
    : activeBlock?.id === 'pipeline-defense'
    ? 'Review deal evidence'
    : activeBlock?.id === 'capture-closeout'
      ? 'Capture update'
      : 'Open supporting detail';

  if (sampleDataActive) {
    return (
      <section className="rounded-2xl border border-blue-100 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Supporting demo path</p>
            <h2 className="mt-2 text-2xl font-black text-ink">Explore the demo in this order.</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/app/opportunities" className="rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
              1. Review pipeline
            </Link>
            <Link to="/app/capture?mode=quick" className="rounded-full border border-line bg-white px-4 py-2 text-sm font-bold text-gray-700">
              2. Capture activity
            </Link>
            <Link to="/app/reviews" className="rounded-full border border-blue-100 bg-blue-50 px-4 py-2 text-sm font-bold text-brand-blue">
              3. Run the weekly review
            </Link>
          </div>
        </div>
      </section>
    );
  }

  if (!commandCenter.hasAnyData) {
    return (
      <section className="rounded-2xl border border-blue-100 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Supporting setup</p>
            <h2 className="mt-2 text-2xl font-black text-ink">Bring in your first deal.</h2>
            <p className="mt-1 text-sm text-gray-500">Import a CSV, add one opportunity, or explore with demo data before your first review.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/app/opportunities?import=csv" className="rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
              Import CSV
            </Link>
            <Link to="/app/opportunities?new=1" className="rounded-full border border-line bg-white px-4 py-2 text-sm font-bold text-gray-700">
              Add opportunity
            </Link>
            <button type="button" onClick={onOpenDemoSandbox} className="rounded-full border border-blue-100 bg-blue-50 px-4 py-2 text-sm font-bold text-brand-blue">
              Try demo first
            </button>
            <Link to="/app/settings" className="rounded-full border border-emerald-100 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-700">
              Set sales context
            </Link>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-blue-100 bg-white p-5 shadow-sm">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_360px]">
        <div className="flex flex-col justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Supporting context</p>
              {activeBlock && <Badge label={`${activeBlock.startTime}-${activeBlock.endTime}`} tone={activeBlock.priority === 'Critical' ? 'red' : activeBlock.priority === 'High' ? 'amber' : 'blue'} />}
              {selectedCommercialAction && <Badge label="Commercial risk" tone={selectedCommercialAction.priority === 'Critical' ? 'red' : 'amber'} />}
            </div>
            <h2 className="mt-2 text-2xl font-black text-ink">
              {selectedCommercialAction ? selectedCommercialAction.title : activeBlock?.focus || topAction?.title || (topRisk ? `Review ${topRisk.accountName}` : 'No additional supporting signal.')}
            </h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-gray-500">
              {selectedCommercialAction ? selectedCommercialAction.reason : activeBlock?.reason || topAction?.reason || topRisk?.reason || 'Capture the next customer touch or prepare your next pipeline review.'}
            </p>
            {selectedCommercialAction && (
              <p className="mt-2 text-xs font-bold uppercase tracking-wide text-cyan-700">
                {selectedCommercialAction.accountName} / {selectedCommercialAction.label} / {selectedCommercialAction.amountLabel}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to={primaryHref} className="rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
              {primaryLabel}
            </Link>
            <Link to="/app/opportunities" className="rounded-full border border-line bg-white px-4 py-2 text-sm font-bold text-gray-700">
              Review deals
            </Link>
            <Link to="/app/reviews" className="rounded-full border border-blue-100 bg-blue-50 px-4 py-2 text-sm font-bold text-brand-blue">
              Weekly review
            </Link>
          </div>
        </div>

        <div className="rounded-xl border border-blue-100 bg-blue-50/70 p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-brand-blue">Deal evidence</p>
          <p className="mt-2 text-sm font-bold text-ink">
            {signal.dealsNeedingReview > 0
              ? `${signal.dealsNeedingReview} deal(s) need review`
              : 'No defense block is urgent'}
          </p>
          <p className="mt-1 line-clamp-2 text-xs leading-5 text-blue-900/75">{signal.topReason}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Metric label="Review" value={signal.dealsNeedingReview} tone={signal.dealsNeedingReview ? 'amber' : 'green'} />
            <Metric label="Rescue" value={signal.rescueDowngradeCandidates} tone={signal.rescueDowngradeCandidates ? 'red' : 'green'} />
          </div>
        </div>
      </div>
    </section>
  );
}

function DashboardPrimaryWork({
  commandCenter,
  signal,
}: {
  commandCenter: CommandCenter;
  signal: LiveReviewSignal;
}) {
  const actionMap = new Map<string, CommandActionItem>();
  [...commandCenter.overdueActions, ...commandCenter.todayActions, ...commandCenter.priorityActions].forEach((action) => {
    if (!actionMap.has(action.id)) actionMap.set(action.id, action);
  });
  const topActions = Array.from(actionMap.values()).slice(0, 3);

  return (
    <section className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_360px]">
      <div className="rounded-panel bg-white shadow-panel p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Supporting action signals</p>
            <h2 className="mt-1 text-xl font-bold text-ink">Reference only—Today owns the rank.</h2>
          </div>
          <Link to="/app/capture?mode=quick" className="inline-flex w-fit rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
            Capture update
          </Link>
        </div>

        {topActions.length === 0 ? (
          <p className="mt-4 rounded-lg bg-gray-50 p-4 text-sm font-semibold text-gray-600">
            No urgent action right now. Capture the next customer touch or review your active deals.
          </p>
        ) : (
          <div className="mt-4 divide-y divide-gray-100">
            {topActions.map((action) => (
              <Link key={action.id} to={action.href} className="flex flex-col gap-2 py-3 hover:text-brand-blue sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap gap-2">
                    <PriorityBadge priority={action.priority} />
                    {action.dueDate && <Badge label={`Due ${formatSafeBusinessDate(action.dueDate)}`} tone={isBusinessDateOverdue(action.dueDate) ? 'red' : 'blue'} />}
                  </div>
                  <h3 className="mt-2 text-sm font-bold text-ink">{action.title}</h3>
                  <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-gray-400">
                    {action.accountName}{action.opportunityName ? ` / ${action.opportunityName}` : ''}
                  </p>
                </div>
                <ArrowRight className="hidden h-4 w-4 shrink-0 text-gray-400 sm:block" />
              </Link>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-blue-100 bg-blue-50/70 p-5 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Evidence drill-down</p>
        <h2 className="mt-1 text-xl font-bold text-ink">Where the evidence is short</h2>
        <p className="mt-2 text-sm leading-6 text-blue-900/75">{signal.topReason}</p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Metric label="Review" value={signal.dealsNeedingReview} tone={signal.dealsNeedingReview ? 'amber' : 'green'} />
          <Metric label="Rescue" value={signal.rescueDowngradeCandidates} tone={signal.rescueDowngradeCandidates ? 'red' : 'green'} />
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link to={signal.href} className="inline-flex rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
            Open deals
          </Link>
          <Link to="/app/reviews" className="inline-flex rounded-full border border-blue-100 bg-white px-4 py-2 text-sm font-bold text-brand-blue">
            Weekly Brief
          </Link>
        </div>
      </div>
    </section>
  );
}

function DailyOperatingPlan({
  blocks,
  message,
  canUndo,
  execution,
  onDecision,
  onRestore,
  onUndo,
}: {
  blocks: DailyTimeblockItem[];
  message: string;
  canUndo: boolean;
  execution: CommandExecutionSummary;
  onDecision: (action: CommandActionItem, status: DailyExecutionStatus) => void;
  onRestore: (actionId: string) => void;
  onUndo: () => void;
}) {
  const activeBlock = getActiveTimeblock(blocks);
  const activeBlockId = activeBlock?.id || '';
  const firstAction = activeBlock?.actions[0];
  const overridingAction = firstAction && (
    firstAction.executionStatus === 'Deferred' ||
    (firstAction.source === 'Quote' && firstAction.priority === 'Critical')
  )
    ? firstAction
    : null;
  const activeHref = overridingAction?.href || activeBlock?.href || '/app/today';
  const activeFocus = overridingAction?.title || activeBlock?.focus || '';
  const activePriority = overridingAction?.priority || activeBlock?.priority || 'Medium';

  return (
    <section className="rounded-xl border border-emerald-100 bg-emerald-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-700">Today's timeblocks</p>
          <h2 className="mt-1 text-xl font-bold text-ink">Work the current block first.</h2>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-emerald-900/75">
            Memoire turns sales-flow checkpoints, account memory, and forecast risk into one calm daily rhythm.
          </p>
        </div>
        <Link to="/app/opportunities" className="inline-flex w-fit rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Review deal evidence
        </Link>
      </div>

      {activeBlock && (
        <div className="mt-4 grid gap-4 rounded-xl border border-emerald-200 bg-white p-4 shadow-sm lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <Link to={activeHref} className="min-w-0 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
            <div className="flex flex-wrap items-center gap-2">
              <Badge label={firstAction?.executionStatus === 'Deferred' ? 'Later' : 'Do now'} tone={activePriority === 'Critical' ? 'red' : activePriority === 'High' ? 'amber' : 'green'} />
              <span className="text-xs font-black uppercase tracking-wide text-emerald-700">
                {activeBlock.startTime}-{activeBlock.endTime}
              </span>
              <PriorityBadge priority={activePriority} />
            </div>
            <h3 className="mt-2 truncate text-lg font-black text-ink">{activeFocus}</h3>
            <p className="mt-1 line-clamp-2 text-sm leading-6 text-gray-500">
              {firstAction?.reason || activeBlock.reason}
            </p>
            {firstAction?.title !== activeFocus && (
              <p className="mt-2 truncate text-xs font-bold uppercase tracking-wide text-emerald-700">
                {firstAction ? firstAction.title : 'Create one evidence-producing action.'}
              </p>
            )}
          </Link>
          <div className="flex flex-wrap items-center gap-2 lg:justify-end">
            <span className="rounded-full bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
              {activeBlock.title}
            </span>
            {firstAction && (
              <button
                type="button"
                onClick={() => onDecision(firstAction, 'Done')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                title="Complete this action for today"
              >
                <CheckCircle2 className="h-4 w-4" />
                Done
              </button>
            )}
            {firstAction && firstAction.executionStatus !== 'Deferred' && (
              <button
                type="button"
                onClick={() => onDecision(firstAction, 'Deferred')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50"
                title="Move this action to the 16:30 closeout"
              >
                <Clock3 className="h-4 w-4" />
                Later
              </button>
            )}
            <Link
              to={activeHref}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-100 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
              title="Open action"
              aria-label={`Open ${activeFocus}`}
            >
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      )}

      {message && (
        <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs font-semibold text-emerald-900">
          <span>{message}</span>
          {canUndo && (
            <button
              type="button"
              onClick={onUndo}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-bold text-emerald-800 hover:bg-emerald-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Undo
            </button>
          )}
        </div>
      )}

      {execution.items.length > 0 && (
        <details className="group mt-3 rounded-lg border border-emerald-200 bg-white">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
              <span className="shrink-0 text-xs font-bold text-ink">Today progress</span>
              <span className="truncate text-xs text-gray-500">
                {execution.doneCount} done · {execution.deferredCount} later
              </span>
            </div>
            <ChevronDown className="h-4 w-4 shrink-0 text-gray-400 transition group-open:rotate-180" />
          </summary>
          <div className="space-y-2 border-t border-emerald-100 px-3 py-2">
            {execution.items.map((item) => (
              <div key={item.action.id} className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2">
                  <Badge
                    label={item.status === 'Done' ? 'Done' : 'Later'}
                    tone={item.status === 'Done' ? 'green' : 'amber'}
                  />
                  <p className="truncate text-xs font-semibold text-gray-700" title={item.action.title}>
                    {item.action.title}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRestore(item.action.id)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-emerald-700 hover:bg-emerald-50"
                  title={`Restore ${item.action.title}`}
                  aria-label={`Restore ${item.action.title}`}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </details>
      )}

      <div className="mt-4 grid grid-cols-1 gap-3 xl:grid-cols-4">
        {blocks.map((block) => {
          const supportingActions = block.actions
            .filter((action) => action.title !== block.focus)
            .slice(0, 2);

          return (
            <Link
              key={block.id}
              to={block.href}
              className={`flex min-h-[210px] flex-col rounded-lg border bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-md ${
                block.id === activeBlockId ? 'border-emerald-400 ring-2 ring-emerald-200' : 'border-emerald-100'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-black uppercase tracking-wide text-emerald-700">
                      {block.startTime}-{block.endTime}
                    </p>
                    {block.id === activeBlockId && <Badge label="Now" tone="green" />}
                  </div>
                  <h3 className="mt-2 text-base font-bold text-ink">{block.title}</h3>
                </div>
                <PriorityBadge priority={block.priority} />
              </div>
              <p className="mt-3 text-sm font-semibold leading-6 text-gray-800">{block.focus}</p>
              <p className="mt-2 line-clamp-3 text-xs leading-5 text-gray-500">{block.reason}</p>
              <div className="mt-auto pt-3">
                {supportingActions.length > 0 ? (
                  <div className="space-y-1.5">
                    {supportingActions.map((action) => (
                      <p key={action.id} className="truncate rounded-md bg-gray-50 px-2.5 py-1.5 text-xs font-semibold text-gray-600" title={action.title}>
                        {action.title}
                      </p>
                    ))}
                  </div>
                ) : block.actions.length === 0 ? (
                  <p className="rounded-md bg-gray-50 px-2.5 py-1.5 text-xs font-semibold text-gray-600">
                    No queued action. Use this block to create evidence.
                  </p>
                ) : null}
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

function getActiveTimeblock(blocks: DailyTimeblockItem[], date = new Date()) {
  if (blocks.length === 0) return null;
  const currentMinutes = date.getHours() * 60 + date.getMinutes();
  const active = blocks.find((block) => {
    const start = timeToMinutes(block.startTime);
    const end = timeToMinutes(block.endTime);
    return currentMinutes >= start && currentMinutes < end;
  });

  if (active) return active;

  const upcoming = blocks.find((block) => currentMinutes < timeToMinutes(block.startTime));
  return upcoming || blocks[blocks.length - 1];
}

function timeToMinutes(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return (Number.isFinite(hours) ? hours : 0) * 60 + (Number.isFinite(minutes) ? minutes : 0);
}

function QuoteFollowUpCard({
  quotes,
  revenueView,
  activeTopAction,
  progressMessage,
  onAdvanceQuote,
}: {
  quotes: QuoteRecord[];
  revenueView: RevenueViewSummary;
  activeTopAction: RevenueActionItem | null;
  progressMessage: string;
  onAdvanceQuote: (quote: QuoteRecord) => void;
}) {
  const summary = summarizeQuotes(quotes);
  const revenueQuote = activeTopAction?.source === 'Quote'
    ? quotes.find((quote) => `quote-${quote.id}` === activeTopAction.id) || null
    : null;
  const focusQuote = revenueQuote;
  const progressAction = focusQuote ? getNextCommercialProgressAction(focusQuote) : null;
  const risk = focusQuote ? getQuoteRisk(focusQuote) : null;
  const atRiskLabel = formatBaseCurrencyAmount(revenueView.atRiskRevenue, true);

  if (quotes.length === 0) {
    return (
      <section className="rounded-panel bg-white shadow-panel p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <ReceiptText className="h-4 w-4 text-brand-blue" />
              <h2 className="text-lg font-bold text-ink">Quote follow-ups</h2>
            </div>
            <p className="mt-1 text-sm text-gray-500">Create one quote to track expiry, PO risk, and payment terms.</p>
          </div>
          <Link to="/app/quotes" className="inline-flex w-fit rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
            Create quote
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-cyan-100 bg-cyan-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <ReceiptText className="h-4 w-4 text-cyan-700" />
            <h2 className="text-lg font-bold text-ink">Commercial follow-ups</h2>
          </div>
          <p className="mt-1 text-sm text-cyan-900/75">
            {activeTopAction
              ? `${activeTopAction.accountName}: ${activeTopAction.nextAction}`
              : 'No quote follow-up is blocking today.'}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:min-w-[360px]">
          <Metric label="At risk" value={atRiskLabel} tone={revenueView.atRiskRevenue ? 'amber' : 'green'} />
          <Metric label="Pending PO" value={summary.pendingPo} tone={summary.pendingPo ? 'blue' : 'green'} />
          <Metric label="Expiring" value={summary.expiringSoon} tone={summary.expiringSoon ? 'amber' : 'green'} />
        </div>
        <div className="flex flex-wrap gap-2">
          {focusQuote && progressAction ? (
            <>
              {progressAction.kind === 'schedule-delivery' || progressAction.kind === 'record-payment' ? (
                <Link
                  to={progressAction.kind === 'record-payment' ? `/app/cash-collection?opportunityId=${encodeURIComponent(focusQuote.opportunityId || '')}` : getQuoteWorkspaceHref(focusQuote)}
                  className="inline-flex w-fit shrink-0 items-center gap-2 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white"
                >
                  <CalendarDays className="h-4 w-4" />
                  {progressAction.label}
                </Link>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onAdvanceQuote(focusQuote)}
                    className="inline-flex w-fit shrink-0 items-center gap-2 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {progressAction.label}
                  </button>
                  <Link
                    to={getQuoteWorkspaceHref(focusQuote)}
                    className="inline-flex w-fit shrink-0 rounded-full border border-cyan-200 bg-white px-4 py-2 text-sm font-bold text-cyan-700"
                  >
                    Open quote
                  </Link>
                </>
              )}
            </>
          ) : (
            <>
              <Link to={focusQuote ? getQuoteWorkspaceHref(focusQuote) : '/app/quotes'} className="inline-flex w-fit shrink-0 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
                {focusQuote ? 'Open quote' : 'Open quotes'}
              </Link>
              <Link to="/app/revenue" className="inline-flex w-fit shrink-0 rounded-full border border-cyan-200 bg-white px-4 py-2 text-sm font-bold text-cyan-700">
                Open revenue view
              </Link>
            </>
          )}
        </div>
      </div>
      {focusQuote && risk && risk !== 'None' && (
        <div className="mt-3">
          <Badge label={risk} tone={quoteRiskTone(risk)} />
        </div>
      )}
      {progressMessage && (
        <div role="status" className="mt-3 inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-sm font-bold text-emerald-700">
          <CheckCircle2 className="h-4 w-4" />
          {progressMessage}
        </div>
      )}
    </section>
  );
}

function TodayFocus({ commandCenter }: { commandCenter: CommandCenter }) {
  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-ink">Today Focus</h2>
          <p className="text-sm text-gray-500">Start with must-win work, time-sensitive actions, and deals that need defense.</p>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <FocusCard
          title="Today's actions"
          value={commandCenter.todayActions.length}
          href="/app/timeline?view=history"
          tone={commandCenter.todayActions.length ? 'blue' : 'green'}
          helper={commandCenter.todayActions[0]?.title || 'No actions due today.'}
        />
        <FocusCard
          title="Overdue actions"
          value={commandCenter.overdueActions.length}
          href="/app/timeline?view=history"
          tone={commandCenter.overdueActions.length ? 'red' : 'green'}
          helper={commandCenter.overdueActions[0]?.title || 'No overdue actions.'}
        />
        <FocusCard
          title="At-risk opportunities"
          value={commandCenter.atRiskOpportunities.length}
          href="/app/opportunities"
          tone={commandCenter.atRiskOpportunities.length ? 'amber' : 'green'}
          helper={commandCenter.atRiskOpportunities[0]?.reason || 'Pipeline risk is quiet.'}
        />
        <FocusCard
          title="Operating priorities"
          value={commandCenter.operatingActions.length}
          href="/app/operating-system"
          tone={commandCenter.operatingActions.some((action) => action.priority === 'Critical' || action.priority === 'High') ? 'amber' : 'green'}
          helper={commandCenter.operatingActions[0]?.title || 'No must-win action is waiting.'}
        />
      </div>
    </section>
  );
}

function ThisWeekSummary({ commandCenter }: { commandCenter: CommandCenter }) {
  const summary = commandCenter.thisWeekSummary;

  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <div className="flex items-center gap-2">
        <CalendarDays className="h-4 w-4 text-brand-blue" />
        <h2 className="text-lg font-bold text-ink">This Week Summary</h2>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Metric label="Activities" value={summary.activitiesThisWeek} />
        <Metric label="Accounts touched" value={summary.accountsTouchedThisWeek} />
        <Metric label="Opp movement" value={summary.opportunitiesWithMovement} />
        <Metric label="Open actions" value={summary.openNextActions} tone={summary.openNextActions ? 'amber' : 'green'} />
        <Metric label="Objections" value={summary.objectionsCaptured} tone={summary.objectionsCaptured ? 'red' : 'green'} />
      </div>
    </section>
  );
}

function WeeklyExecutionHealth({
  review,
  activeOpportunityCount,
}: {
  review: DashboardInsights['weeklyExecutionReview'];
  activeOpportunityCount: number;
}) {
  const summary = review.executionSummary;
  const dealsNeedingRescue = review.dealMovement.filter((item) => item.movement === 'Needs rescue' || item.movement === 'Consider downgrade');

  if (
    activeOpportunityCount === 0
    && summary.completedActionsCount === 0
    && summary.unresolvedCriticalActionsCount === 0
  ) {
    return null;
  }

  return (
    <section className="rounded-lg border border-purple-100 bg-purple-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-purple-700" />
            <h2 className="text-lg font-bold text-ink">Weekly Execution Health</h2>
          </div>
          <p className="mt-1 text-sm text-purple-900/75">
            Deal execution learning for {review.periodLabel}: completed actions, unresolved critical work, unclear outcomes, and rescue signals.
          </p>
        </div>
        <Link to="/app/reviews" className="inline-flex shrink-0 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Open Weekly Brief
        </Link>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Completed actions" value={summary.completedActionsCount} tone={summary.completedActionsCount ? 'green' : 'blue'} />
        <Metric label="Unresolved critical" value={summary.unresolvedCriticalActionsCount} tone={summary.unresolvedCriticalActionsCount ? 'red' : 'green'} />
        <Metric label="Unclear outcomes" value={summary.unclearOutcomeCount} tone={summary.unclearOutcomeCount ? 'amber' : 'green'} />
        <Metric label="Deals needing rescue" value={dealsNeedingRescue.length} tone={dealsNeedingRescue.length ? 'amber' : 'green'} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        {review.executionQualitySignals.slice(0, 2).map((signal) => (
          <article key={signal} className="rounded-lg bg-white p-3 ring-1 ring-purple-100">
            <Badge label="Signal" tone="amber" />
            <p className="mt-2 text-sm leading-6 text-gray-700">{signal}</p>
          </article>
        ))}
        {review.nextWeekFocus.slice(0, 2).map((focus) => (
          <article key={focus} className="rounded-lg bg-white p-3 ring-1 ring-purple-100">
            <Badge label="Focus" tone="blue" />
            <p className="mt-2 text-sm leading-6 text-gray-700">{focus}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function CaptureNudgePanel({ nudges }: { nudges: CaptureNudge[] }) {
  return (
    <section className="rounded-lg border border-emerald-100 bg-emerald-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <NotebookPen className="h-4 w-4 text-emerald-700" />
            <h2 className="text-lg font-bold text-ink">Capture Nudges</h2>
          </div>
          <p className="mt-1 text-sm text-emerald-900/75">
            Fast prompts for sales updates that would improve deal memory today.
          </p>
        </div>
        <Link to="/app/capture?mode=quick" className="inline-flex shrink-0 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Quick Capture
        </Link>
      </div>

      {nudges.length === 0 ? (
        <p className="mt-4 rounded-lg bg-white p-3 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-100">
          No urgent capture nudges right now. Use Quick Capture after the next customer touch.
        </p>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {nudges.map((nudge) => (
            <Link key={nudge.id} to={nudge.href} className="rounded-lg bg-white p-4 ring-1 ring-emerald-100 hover:ring-emerald-300">
              <div className="flex flex-wrap gap-2">
                <Badge label={nudge.priority} tone={nudge.priority === 'High' ? 'red' : nudge.priority === 'Medium' ? 'amber' : 'green'} />
                <Badge label={nudge.sourceType} tone="blue" />
              </div>
              <p className="mt-2 text-xs font-bold uppercase tracking-wide text-gray-400">{nudge.accountName} / {nudge.opportunityName || 'No opportunity'}</p>
              <h3 className="mt-1 text-sm font-bold text-ink">{nudge.title}</h3>
              <p className="mt-1 text-xs leading-5 text-gray-500">{nudge.reason}</p>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

function TopSalesPattern({ pattern }: { pattern?: SalesPlaybookPattern }) {
  if (!pattern) return null;

  return (
    <section className="rounded-lg border border-indigo-100 bg-indigo-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-indigo-700" />
            <h2 className="text-lg font-bold text-ink">Top Sales Pattern</h2>
          </div>
          <p className="mt-1 text-sm text-indigo-900/75">
            Highest-priority reusable learning detected from your current pipeline memory.
          </p>
        </div>
        <Link to="/app/playbook" className="inline-flex shrink-0 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Open Playbook
        </Link>
      </div>
      <article className="mt-4 rounded-lg bg-white p-4 ring-1 ring-indigo-100">
        <div className="flex flex-wrap gap-2">
          <Badge label={pattern.category} tone="blue" />
          <Badge label={pattern.severity} tone={playbookSeverityTone(pattern)} />
          <Badge label={`${pattern.frequency}x`} tone="gray" />
        </div>
        <h3 className="mt-3 text-base font-bold text-ink">{pattern.title}</h3>
        <p className="mt-2 text-sm leading-6 text-gray-600">{pattern.whyItMatters}</p>
        <p className="mt-3 rounded-lg bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-900">
          {pattern.suggestedPlaybookResponse}
        </p>
      </article>
    </section>
  );
}

function AssetGaps({
  gapSummary,
  assetCount,
  objectionCount,
  patternCount,
}: {
  gapSummary: DashboardInsights['assetGapSummary'];
  assetCount: number;
  objectionCount: number;
  patternCount: number;
}) {
  if (!gapSummary.topMissingAsset && assetCount === 0 && objectionCount === 0 && patternCount === 0) return null;

  return (
    <section className="rounded-lg border border-cyan-100 bg-cyan-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-cyan-700" />
            <h2 className="text-lg font-bold text-ink">Asset Gaps</h2>
          </div>
          <p className="mt-1 text-sm text-cyan-900/75">
            Reusable proof, response, and proposal assets that would help current deal risks.
          </p>
        </div>
        <Link to="/app/assets" className="inline-flex shrink-0 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Open Assets
        </Link>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-[1.2fr_220px]">
        <article className="rounded-lg bg-white p-4 ring-1 ring-cyan-100">
          <Badge label={gapSummary.topMissingAsset?.priority || 'Low'} tone={gapSummary.topMissingAsset?.priority === 'High' ? 'red' : gapSummary.topMissingAsset?.priority === 'Medium' ? 'amber' : 'blue'} />
          <h3 className="mt-3 text-base font-bold text-ink">
            {gapSummary.topMissingAsset?.title || 'No urgent asset gap detected'}
          </h3>
          <p className="mt-2 text-sm leading-6 text-gray-600">
            {gapSummary.topMissingAsset?.reason || 'Create assets from Playbook patterns as reusable sales proof accumulates.'}
          </p>
        </article>
        <article className="rounded-lg bg-white p-4 ring-1 ring-cyan-100">
          <p className="text-xs font-bold uppercase tracking-wide text-gray-400">Repeated objections without asset</p>
          <p className={`mt-2 inline-flex rounded-full px-3 py-1 text-2xl font-black ${gapSummary.repeatedObjectionsWithoutAsset ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
            {gapSummary.repeatedObjectionsWithoutAsset}
          </p>
          <p className="mt-3 text-sm leading-6 text-gray-600">{assetCount} saved assets available.</p>
        </article>
      </div>
    </section>
  );
}

function PriorityActionList({ items }: { items: CommandActionItem[] }) {
  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <ClipboardList className="h-4 w-4 text-brand-blue" />
            <h2 className="text-lg font-bold text-ink">Priority Action List</h2>
          </div>
          <p className="mt-1 text-sm text-gray-500">Combined next actions from activities, opportunities, and pipeline risk signals.</p>
        </div>
        <Link to="/app/capture" className="inline-flex items-center gap-2 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Capture Activity
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>

      {items.length === 0 ? (
        <EmptyPanel title="No priority actions right now." helper="Add an opportunity next action or capture an activity with a follow-up." href="/app/capture" cta="Capture activity" />
      ) : (
        <div className="mt-4 space-y-3">
          {items.map((item) => (
            <ActionItem key={item.id} item={item} />
          ))}
        </div>
      )}
    </section>
  );
}

function OpenObjectionSignals({ objections }: { objections: ObjectionRecord[] }) {
  const openHighImpact = objections.filter((objection) => objection.status === 'Open' && objection.impact === 'High');
  const open = objections.filter((objection) => objection.status === 'Open');
  if (open.length === 0) return null;

  return (
    <section className="rounded-lg border border-amber-200 bg-amber-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-700" />
            <h2 className="text-lg font-bold text-ink">Open Objection Signals</h2>
          </div>
          <p className="mt-1 text-sm text-amber-800">
            {openHighImpact.length > 0
              ? `${openHighImpact.length} high-impact objection${openHighImpact.length === 1 ? '' : 's'} need attention before review.`
              : `${open.length} open objection${open.length === 1 ? '' : 's'} captured in the ledger.`}
          </p>
        </div>
        <Link to="/app/objections" className="inline-flex shrink-0 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Open Objection Ledger
        </Link>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {(openHighImpact.length > 0 ? openHighImpact : open).slice(0, 3).map((objection) => (
          <article key={objection.id} className="rounded-lg bg-white p-3 ring-1 ring-amber-100">
            <p className="text-xs font-bold uppercase tracking-wide text-amber-700">{objection.accountName || 'No account'} / {objection.opportunityName || 'No opportunity'}</p>
            <h3 className="mt-1 text-sm font-bold text-ink">{objection.objectionText}</h3>
            <p className="mt-1 text-xs font-semibold text-gray-500">{objection.objectionType} | {objection.impact} impact</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function CriticalDealActions({
  actions,
  outcomeLoop,
}: {
  actions: OpportunityRecommendedAction[];
  outcomeLoop: DashboardInsights['outcomeLoop'];
}) {
  if (actions.length === 0 && outcomeLoop.latestCompletedActions.length === 0 && outcomeLoop.negativeOrUnclearOutcomes.length === 0) return null;

  return (
    <section className="rounded-lg border border-red-100 bg-red-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-red-700" />
            <h2 className="text-lg font-bold text-ink">Critical Deal Actions</h2>
          </div>
          <p className="mt-1 text-sm text-red-800">
            Top next-best-actions plus recent outcomes from MEDDIC gaps, stakeholder risk, objections, stale actions, and competition signals.
          </p>
        </div>
        <Link to="/app/opportunities" className="inline-flex shrink-0 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Open opportunities
        </Link>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-3">
        <Metric label="Unresolved critical" value={actions.length} tone={actions.length ? 'red' : 'green'} />
        <Metric label="Completed actions" value={outcomeLoop.latestCompletedActions.length} tone={outcomeLoop.latestCompletedActions.length ? 'green' : 'blue'} />
        <Metric label="Negative/unclear" value={outcomeLoop.negativeOrUnclearOutcomes.length} tone={outcomeLoop.negativeOrUnclearOutcomes.length ? 'amber' : 'green'} />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {actions.map((action) => (
          <CriticalDealActionCard key={action.id} action={action} />
        ))}
        {outcomeLoop.negativeOrUnclearOutcomes.slice(0, Math.max(0, 3 - actions.length)).map((outcome) => (
          <article key={outcome.id} className="rounded-lg bg-white p-3 ring-1 ring-amber-100">
            <div className="flex flex-wrap gap-2">
              <Badge label={outcome.outcomeType} tone={outcome.outcomeType === 'Worsened' || outcome.outcomeType === 'Downgrade recommended' ? 'red' : 'amber'} />
              <Badge label={outcome.status} tone="gray" />
            </div>
            <p className="mt-2 text-xs font-bold uppercase tracking-wide text-gray-400">{outcome.accountName} / {outcome.opportunityName}</p>
            <h3 className="mt-1 text-sm font-bold text-ink">{outcome.actionTitle}</h3>
            {outcome.outcomeNote && <p className="mt-1 text-xs leading-5 text-gray-500">{outcome.outcomeNote}</p>}
          </article>
        ))}
        {actions.length === 0 && outcomeLoop.latestCompletedActions.slice(0, 3).map((outcome) => (
          <article key={outcome.id} className="rounded-lg bg-white p-3 ring-1 ring-emerald-100">
            <div className="flex flex-wrap gap-2">
              <Badge label={outcome.outcomeType} tone={outcome.outcomeType === 'Improved' || outcome.outcomeType === 'Resolved' ? 'green' : 'blue'} />
              <Badge label="Completed" tone="green" />
            </div>
            <p className="mt-2 text-xs font-bold uppercase tracking-wide text-gray-400">{outcome.accountName} / {outcome.opportunityName}</p>
            <h3 className="mt-1 text-sm font-bold text-ink">{outcome.actionTitle}</h3>
            {outcome.outcomeNote && <p className="mt-1 text-xs leading-5 text-gray-500">{outcome.outcomeNote}</p>}
          </article>
        ))}
      </div>
    </section>
  );
}

function CriticalDealActionCard({ action }: { action: OpportunityRecommendedAction }) {
  return (
    <article className="rounded-lg bg-white p-3 ring-1 ring-red-100">
      <div className="flex flex-wrap gap-2">
        <Badge label={action.priority} tone={action.priority === 'High' ? 'red' : action.priority === 'Medium' ? 'amber' : 'green'} />
        <Badge label={action.sourceType} tone={action.sourceType === 'Objection' || action.sourceType === 'Competition' ? 'amber' : 'blue'} />
      </div>
      <p className="mt-2 text-xs font-bold uppercase tracking-wide text-gray-400">{action.accountName} / {action.opportunityName}</p>
      <h3 className="mt-1 text-sm font-bold text-ink">{action.title}</h3>
      <p className="mt-1 text-xs leading-5 text-gray-500">{action.reason}</p>
      {action.suggestedDueDate && <p className="mt-2 text-xs font-bold text-red-700">Suggested due: {action.suggestedDueDate}</p>}
    </article>
  );
}

function MeddicRiskSignal({ summary }: { summary: DashboardInsights['meddicSummary'] }) {
  const totalRisk = summary.missingChampionCount + summary.missingEconomicBuyerCount + summary.decisionProcessGapCount + summary.unsupportedCount + summary.hopeBasedCount;
  if (summary.totalOpportunities === 0 || totalRisk === 0) return null;

  return (
    <section className="rounded-lg border border-blue-100 bg-blue-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-brand-blue" />
            <h2 className="text-lg font-bold text-ink">MEDDIC-lite Risk Signal</h2>
          </div>
          <p className="mt-1 text-sm text-blue-900/75">
            {summary.missingChampionCount} missing champion, {summary.missingEconomicBuyerCount} missing economic buyer, {summary.decisionProcessGapCount} unclear decision process.
          </p>
        </div>
        <Link to="/app/opportunities" className="inline-flex shrink-0 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
          Review Opportunities
        </Link>
      </div>
      {summary.topRisks.length > 0 && (
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {summary.topRisks.slice(0, 3).map((item) => (
            <article key={item.opportunityId} className="rounded-lg bg-white p-3 ring-1 ring-blue-100">
              <div className="flex flex-wrap gap-2">
                <Badge label={item.category} tone={item.category === 'Unsupported' || item.category === 'Hope-based' ? 'red' : 'amber'} />
              </div>
              <p className="mt-2 text-xs font-bold uppercase tracking-wide text-gray-400">{item.accountName}</p>
              <h3 className="mt-1 text-sm font-bold text-ink">{item.opportunityName}</h3>
              {item.gaps.length > 0 && (
                <p className="mt-1 text-xs leading-5 text-gray-500">{item.gaps.join('; ')}</p>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function ActionItem({ item }: { item: CommandActionItem }) {
  return (
    <article className="rounded-lg border border-line-soft bg-gray-50 p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex flex-wrap gap-2">
            <PriorityBadge priority={item.priority} />
            <Badge label={item.source} />
            {item.dueDate && <Badge label={`Due ${formatSafeBusinessDate(item.dueDate)}`} tone={isBusinessDateOverdue(item.dueDate) ? 'red' : 'blue'} />}
          </div>
          <h3 className="mt-2 text-base font-bold text-ink">{item.title}</h3>
          <p className="mt-1 text-sm leading-6 text-gray-600">{item.reason}</p>
          <p className="mt-2 text-xs font-bold uppercase tracking-wide text-gray-400">
            {item.accountName}{item.opportunityName ? ` / ${item.opportunityName}` : ''}
          </p>
        </div>
        <Link to={item.href} className="inline-flex shrink-0 items-center gap-2 rounded-full border border-line bg-white px-3 py-1.5 text-sm font-bold text-gray-700 hover:text-brand-blue">
          Open
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </article>
  );
}

function AtRiskOpportunities({ items }: { items: AtRiskOpportunityItem[] }) {
  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 text-amber-600" />
        <h2 className="text-lg font-bold text-ink">At-Risk Opportunities</h2>
      </div>
      {items.length === 0 ? (
        <EmptyPanel title="No at-risk opportunities detected." helper="Keep opportunity evidence and next actions current." href="/app/opportunities" cta="Open opportunities" />
      ) : (
        <div className="mt-4 space-y-3">
          {items.slice(0, 6).map((item) => (
            <article key={item.id} className="rounded-lg border border-amber-100 bg-amber-50/60 p-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wide text-amber-700">{item.accountName}</p>
                  <h3 className="mt-1 text-base font-bold text-ink">{item.opportunityName}</h3>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Badge label={item.forecastEvidenceCategory} tone={forecastTone(item.forecastEvidenceCategory)} />
                    <Badge label={item.decisionRecommendation} tone={decisionTone(item.decisionRecommendation)} />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link to={item.href} className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-gray-700 ring-1 ring-amber-100">Open Opportunity</Link>
                  <Link to={item.href} className="rounded-full bg-navy px-3 py-1.5 text-xs font-bold text-white">Check its evidence</Link>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                <MiniFact label="Missing context" value={item.missingContext} />
                <MiniFact label="Objection debt" value={item.objectionDebt} />
                <MiniFact label="Next action" value={item.nextAction} />
                <MiniFact label="Reason" value={item.reason} />
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function AccountsNeedingTouch({ items }: { items: AccountTouchItem[] }) {
  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <div className="flex items-center gap-2">
        <BookOpen className="h-4 w-4 text-brand-blue" />
        <h2 className="text-lg font-bold text-ink">Accounts Needing Touch</h2>
      </div>
      {items.length === 0 ? (
        <EmptyPanel title="No accounts need a touch right now." helper="Capture activity after customer interactions so account memory stays fresh." href="/app/capture" cta="Capture activity" />
      ) : (
        <div className="mt-4 space-y-3">
          {items.slice(0, 8).map((item) => (
            <article key={item.id} className="rounded-lg border border-line-soft bg-gray-50 p-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div>
                  <h3 className="text-base font-bold text-ink">{item.accountName}</h3>
                  <p className="mt-1 text-sm leading-6 text-gray-600">{item.reason}</p>
                  <p className="mt-2 text-xs font-bold uppercase tracking-wide text-gray-400">
                    Last activity: {item.lastActivityDate} | Active opportunities: {item.activeOpportunityCount}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Link to={item.href} className="rounded-full border border-line bg-white px-3 py-1.5 text-xs font-bold text-gray-700">Open Account</Link>
                  <Link to={`/app/capture?mode=quick&account=${encodeURIComponent(item.accountName)}`} className="rounded-full bg-navy px-3 py-1.5 text-xs font-bold text-white">Quick Capture</Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function RecentActivityFeed({ items }: { items: RecentActivityItem[] }) {
  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-ink">Recent Activity Feed</h2>
          <p className="mt-1 text-sm text-gray-500">Latest captured sales activity across accounts and opportunities.</p>
        </div>
        <Link to="/app/timeline?view=history" className="text-sm font-bold text-brand-blue">Open Calendar</Link>
      </div>
      {items.length === 0 ? (
        <EmptyPanel title="No recent activity captured." helper="Capture your next customer touch to build the feed." href="/app/capture" cta="Capture activity" />
      ) : (
        <div className="mt-4 space-y-3">
          {items.map((item) => (
            <article key={item.id} className="rounded-lg border border-line-soft bg-gray-50 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge label={item.type} />
                <span className="text-xs font-bold text-gray-400">{item.date}</span>
              </div>
              <h3 className="mt-2 text-sm font-bold text-ink">{item.accountName}</h3>
              <p className="mt-1 text-sm leading-6 text-gray-600">{item.summary}</p>
              {item.linkedOpportunityName && (
                <p className="mt-1 text-xs font-bold text-brand-blue">Linked: {item.linkedOpportunityName}</p>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function QuickActions() {
  const actions = [
    { label: 'Quick Capture', href: '/app/capture?mode=quick', icon: <NotebookPen className="h-4 w-4" /> },
    { label: 'Add Opportunity', href: '/app/opportunities', icon: <Target className="h-4 w-4" /> },
    { label: 'Add Account', href: '/app/accounts', icon: <BookOpen className="h-4 w-4" /> },
    { label: 'Open Plan', href: '/app/timeline?view=upcoming', icon: <CalendarCheck className="h-4 w-4" /> },
    { label: 'Weekly Review', href: '/app/reviews', icon: <ClipboardList className="h-4 w-4" /> },
  ];

  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <h2 className="text-lg font-bold text-ink">Quick Actions</h2>
      <div className="mt-4 space-y-2">
        {actions.map((action) => (
          <Link
            key={action.href}
            to={action.href}
            className="flex items-center justify-between rounded-lg border border-line-soft bg-gray-50 px-3 py-2 text-sm font-bold text-gray-700 hover:bg-blue-50 hover:text-brand-blue"
          >
            <span className="flex items-center gap-2">{action.icon}{action.label}</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        ))}
      </div>
    </section>
  );
}

function ValidationCta({ message, onCopyInterviewScript }: { message: string; onCopyInterviewScript: () => void }) {
  return (
    <section className="rounded-xl border border-emerald-100 bg-emerald-50/70 p-5 shadow-sm">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-700">Validation mode</p>
          <h2 className="mt-2 text-xl font-bold text-ink">Validate Memoire with a real user</h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-emerald-950">
            Use the demo, capture feedback locally, and decide the next roadmap bet from real conversations instead of instinct.
          </p>
          {message && <p className="mt-2 text-sm font-semibold text-emerald-700">{message}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/app/validation-feedback" className="rounded-full border border-emerald-200 bg-white px-4 py-2 text-sm font-bold text-emerald-800">
            Open Feedback Log
          </Link>
          <button type="button" onClick={onCopyInterviewScript} className="rounded-full border border-emerald-200 bg-white px-4 py-2 text-sm font-bold text-emerald-800">
            Copy Interview Script
          </button>
        </div>
      </div>
    </section>
  );
}

function DemoCommercializationCta({ onOpenDemoSandbox }: { onOpenDemoSandbox: () => void }) {
  return (
    <section className="rounded-xl border border-indigo-100 bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-brand-blue" />
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Memoire in 5 minutes</p>
          </div>
          <h2 className="mt-2 text-xl font-bold text-ink">Run the pipeline review demo</h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-gray-600">
            Memoire does not replace your CRM. It helps you review and defend your pipeline with a private, read-only working copy.
          </p>
          <p className="mt-2 max-w-3xl text-xs font-semibold leading-5 text-gray-500">
            {/* "AI assist is optional where configured" stood here until
                2026-08-11, two months after the AI was removed. Same false
                claim as the legal page and the Boundaries tab, on a third
                surface - see scripts/verify-trust-boundary-contract.mjs. */}
            Local-first by default. CSV import stays in your browser. No CRM writeback. Nothing is sent to an AI service.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onOpenDemoSandbox} className="rounded-full border border-blue-100 bg-blue-50 px-4 py-2 text-sm font-bold text-brand-blue">
            Load Demo Sandbox
          </button>
        </div>
      </div>
    </section>
  );
}


function DemoSandboxPrompt({
  hasExistingData,
  isAuthenticated,
  onCancel,
  onLoad,
}: {
  hasExistingData: boolean;
  isAuthenticated: boolean;
  onCancel: () => void;
  onLoad: () => void;
}) {
  useEscapeToClose(onCancel);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy/30 px-4">
      <section role="dialog" aria-modal="true" aria-label="Load demo sandbox" className="w-full max-w-xl rounded-panel bg-white shadow-panel p-6 shadow-xl">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Demo sandbox</p>
        <h2 className="mt-2 text-2xl font-bold text-ink">Load realistic sample data?</h2>
        <p className="mt-3 text-sm leading-6 text-gray-600">
          Demo data is stored locally in this browser and will not sync to your account. It includes healthy, weak, hope-based, and unsupported opportunities so you can see how Memoire separates risk levels.
        </p>
        {hasExistingData && (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">
            You already have workspace data. Loading demo data may mix with your local workspace.
          </p>
        )}
        {isAuthenticated && (
          <p className="mt-3 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-800">
            You are signed in, but demo data will remain local only and will not be saved to your cloud account.
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-full border border-line bg-white px-4 py-2 text-sm font-bold text-gray-700">
            Cancel
          </button>
          <button type="button" onClick={onLoad} className="rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
            Load demo sandbox
          </button>
        </div>
      </section>
    </div>
  );
}

function FocusCard({
  title,
  value,
  helper,
  href,
  tone,
}: {
  title: string;
  value: number;
  helper: string;
  href: string;
  tone: 'blue' | 'green' | 'amber' | 'red';
}) {
  return (
    <Link to={href} className="rounded-panel bg-white shadow-panel p-4 transition hover:-translate-y-0.5 hover:shadow-md">
      <p className="text-xs font-bold uppercase tracking-wide text-gray-400">{title}</p>
      <p className={`mt-3 inline-flex rounded-full px-3 py-1 text-2xl font-black ${toneClass(tone)}`}>{value}</p>
      <p className="mt-3 line-clamp-2 text-sm leading-6 text-gray-600">{helper}</p>
    </Link>
  );
}

function Metric({ label, value, tone = 'blue' }: { label: string; value: string | number; tone?: 'blue' | 'green' | 'amber' | 'red' }) {
  return (
    <div className="rounded-lg border border-line-soft bg-gray-50 p-3">
      <p className="text-xs font-bold uppercase tracking-wide text-gray-400">{label}</p>
      <p className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-lg font-black ${toneClass(tone)}`}>{value}</p>
    </div>
  );
}

function MiniFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white/80 p-3 ring-1 ring-gray-100">
      <p className="text-xs font-bold uppercase tracking-wide text-gray-400">{label}</p>
      <p className="mt-1 text-sm leading-6 text-gray-700">{value}</p>
    </div>
  );
}

function EmptyPanel({ title, helper, href, cta }: { title: string; helper: string; href: string; cta: string }) {
  return (
    <div className="mt-4 rounded-lg border border-dashed border-line bg-gray-50 p-5 text-center">
      <p className="text-sm font-bold text-ink">{title}</p>
      <p className="mt-1 text-sm text-gray-500">{helper}</p>
      <Link to={href} className="mt-3 inline-flex rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
        {cta}
      </Link>
    </div>
  );
}

function Badge({ label, tone = 'blue' }: { label: string; tone?: 'blue' | 'green' | 'amber' | 'red' | 'gray' | 'purple' }) {
  const toneMap = {
    blue: 'border-blue-100 bg-blue-50 text-brand-blue',
    green: 'border-emerald-100 bg-emerald-50 text-emerald-700',
    amber: 'border-amber-100 bg-amber-50 text-amber-700',
    red: 'border-red-100 bg-red-50 text-red-700',
    gray: 'border-line bg-gray-50 text-gray-600',
    purple: 'border-indigo-100 bg-indigo-50 text-indigo-700',
  }[tone];

  return <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${toneMap}`}>{label}</span>;
}

function PriorityBadge({ priority }: { priority: CommandPriority }) {
  const tone = priority === 'Critical' ? 'red' : priority === 'High' ? 'amber' : priority === 'Medium' ? 'blue' : 'green';
  return <Badge label={priority} tone={tone} />;
}

function addDaysKey(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return toLocalDateKey(date);
}

function toneClass(tone: 'blue' | 'green' | 'amber' | 'red') {
  return {
    blue: 'bg-blue-50 text-brand-blue',
    green: 'bg-emerald-50 text-emerald-700',
    amber: 'bg-amber-50 text-amber-700',
    red: 'bg-red-50 text-red-700',
  }[tone];
}

function forecastTone(category: string) {
  if (category === 'Defensible') return 'green';
  if (category === 'Weak but recoverable') return 'amber';
  return 'red';
}

function decisionTone(decision: string) {
  if (decision === 'Defend') return 'green';
  if (decision === 'Monitor') return 'blue';
  if (decision === 'Deprioritize') return 'gray';
  return 'red';
}

function playbookSeverityTone(pattern: SalesPlaybookPattern) {
  if (pattern.severity === 'High') return 'red';
  if (pattern.severity === 'Medium') return 'amber';
  return 'green';
}

async function loadDashboardData(userId?: string | null, options: DashboardLoadOptions = {}): Promise<DashboardData> {
  return loadSalesWorkspaceData(userId, options);
}
