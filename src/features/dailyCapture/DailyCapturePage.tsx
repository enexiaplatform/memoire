import { WorkspaceScopeChangedError } from '../../services/localWorkspaceOwner';
import {ExternalObservationIntake} from './ExternalObservationIntake';
import { useCallback, useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams, useNavigate } from 'react-router-dom';
import { useReviewOpportunityLink } from '../../hooks/useReviewOpportunityLink';
import { ReviewOpportunityLinkNotice } from '../../components/ReviewOpportunityLinkNotice';
import { AlertTriangle, ArrowLeft, Building2, CalendarDays, Check, ChevronDown, Clipboard, Clock, Copy, Link2 as LinkIcon, Loader2, Lock, Mail, Mic, MicOff, NotebookPen, Save, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { useAuthContext } from '../../auth/authContext';
import { useSpeechDictation } from '../../hooks/useSpeechDictation';
import { SuggestInput } from '../../components/common/SuggestInput';
import { normalizeEntityName, sameAccount } from '../../utils/accountIdentity';
import { editCaptureDraft,applyCaptureActionCorrection } from '../../utils/captureDraftEdit';
import { getReportingCurrency } from '../../utils/money';
import { hasLocalSampleData } from '../../utils/dataMode';
import { classifySalesActivity, type ClassifiedSalesActivity, type SalesActivityType } from '../../utils/salesActivityClassifier';
import { matchKnownAccount, parseCapture } from '../../domain/commercialKernel/parseCapture';
import { mergePlanCommitments } from '../../domain/commercialKernel/derivePlanCommitments';
import {
  isPreselectable,
  resolveCommercialScope,
  type CaptureOrigin,
  type CommercialScope,
} from '../../domain/commercialKernel/resolveCommercialScope';
import type { CommercialCommitment } from '../../domain/commercialKernel/types';
import type { CommercialEvidence } from '../../domain/commercialKernel/commercialEvidence';
import { commitCapturedFacts } from '../../domain/commercialKernel/commitCapturedFacts';
import type { CapturedFact, ReviewableChangeSet } from '../../domain/commercialKernel/capturedFacts';
import { recordCaptureFactMetrics } from '../../services/captureFactMetrics';
import { CaptureBarLead, CaptureReviewPanel } from './CaptureReviewPanel';
import {
  deleteSalesActivity,
  saveSalesActivity,
  updateSalesActivityLink,
  type SalesActivityLinkTarget, type SalesActivityRecord,
} from '../../services/salesActivityStore';
import { updateOpportunity, type CrmLiteOpportunity } from '../../services/opportunityStore';
import { createLead } from '../../services/leadCommands';
import { extractLeadNeedSentences, leadSources, type LeadSource } from '../../utils/leadQueue';
import { type AccountMemoryRecord } from '../../services/accountStore';
import type { StakeholderRecord } from '../../services/stakeholderStore';
import type { ObjectionRecord } from '../../services/objectionStore';
import { getCachedSalesWorkspaceData, loadSalesWorkspaceData } from '../../services/workspaceData';
import { ActivityOpportunityLinkPanel } from '../opportunities/ActivityOpportunityLinkPanel';
import { applyOpportunityUpdateSuggestion, suggestOpportunityLinks, type OpportunityUpdateSuggestion } from '../../utils/activityOpportunityLinker';
import { suggestQuoteStateChanges, type QuoteStateSuggestion } from '../../utils/quoteStateSuggestions';
import { updateQuote, type QuoteRecord } from '../../services/quoteStore';
import { confirmExistingPlanActivity, PLAN_COMPLETION_CHANGED, type PlanCompletionOutcome } from '../../services/planCompletionClient';
import { loadPlanItemsForWorkspace, savePlanItem } from '../../services/planItemStore';
import {
  findClosablePlanItems,
  getCaptureScheduledEntries,
  planItemDoneRecord,
} from '../../utils/capturePlanReconciliation';
import type { PlanItem, PlanRecord } from '../../utils/weeklyPlan';
import { applyActivityLogChoice, isExcludedFromActivityLedger } from '../../utils/activityLogChoice';
import { assessCaptureDepth } from '../../utils/captureDepth';
import {
  ACTIVITY_CHANNELS,
  ACTIVITY_CHANNEL_VALUES,
  activityChannelSpec,
  inferActivityChannel,
  type ActivityChannel,
} from '../../utils/activityChannel';

/**
 * The label the quick form's "How" control shows for an unset channel.
 *
 * `QuickSelect` renders a plain option list and has no notion of an empty
 * value, so the absence needs a word. It is mapped back to `''` on the way out
 * - the string never reaches a record.
 */
const NOT_STATED_CHANNEL = 'Not stated';
import { trackProductEvent } from '../../utils/productAnalytics';
import { markPipelineReviewHabitStepComplete } from '../../utils/pipelineReviewHabit';
import { markTrialActivationChecklistItemComplete } from '../../utils/trialActivationChecklist';
import { markDemoJourneyStepComplete } from '../../utils/demoJourney';
import { formatSafeBusinessDate, isValidBusinessDate, sanitizeBusinessDate, todayDateKey } from '../../utils/safeDate.ts';
import { planItemHref } from '../../utils/reviewPlanStatus';
import {
  buildEmailThreadIngestion,
  buildIngestionSourceTags,
  composeIngestionParserText,
  type IngestedSourceItem,
} from '../../utils/ingestionSource.ts';
import {
  addCaptureAccountAlias,
  buildCaptureCorrectionEvents,
  clearLocalCaptureCorrectionMemory,
  deleteCaptureAccountAlias,
  deleteCaptureCorrection,
  loadCaptureAccountAliases,
  loadCaptureCorrections,
  recordCaptureCorrections,
  type CaptureAccountAlias,
  type CaptureCorrectionEvent,
} from '../../services/captureCorrectionMemoryStore';
import { PageContainer, PageHeader } from '../../components/layout/PageFrame';
import { TopBar } from '../../components/layout/TopBarSlot';
import { GradientEdge, MicroPill, Monogram, Panel, StatusChip } from '../../components/ui/daylight';
import { delay, ghostPillClass, monogramInitials, primaryPillClass } from '../../components/ui/daylightStyles';
import { useEntitlement } from '../../hooks/useEntitlement';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';
type CaptureMode = 'note' | 'quick' | 'email';
type QuickInteractionType =
  | 'Customer meeting'
  | 'Dealer call'
  | 'Proposal sent'
  | 'Objection received'
  | 'Procurement update'
  | 'Technical discussion'
  | 'Follow-up'
  | 'Internal review'
  | 'Payment / invoice update'
  | 'Delivery update'
  | 'Partnership discussion'
  | 'Content published'
  | 'Experiment / learning'
  | 'Business decision';
type QuickSignalType =
  | 'Buying signal'
  | 'Risk signal'
  | 'Objection'
  | 'Stakeholder update'
  | 'Timeline update'
  | 'Competitor signal'
  | 'Procurement signal'
  | 'No major change';
type QuickCaptureForm = {
  accountName: string;
  opportunityName: string;
  interactionType: QuickInteractionType;
  whatHappened: string;
  nextAction: string;
  dueDate: string;
  signalType: QuickSignalType;
  activityDate: string;
  /**
   * Where the operator was. Blank by default: the quick form is meant to be
   * three fields and a sentence, and pre-selecting a channel would put a wrong
   * value on every touch made by somebody who never opened the control.
   */
  activityChannel: ActivityChannel | '';
};
type EmailThreadCaptureForm = {
  sourceType: 'pasted-email' | 'pasted-thread';
  subject: string;
  sender: string;
  recipients: string;
  body: string;
  sourceDate: string;
  accountHint: string;
  opportunityHint: string;
};

// How many just-captured touches Capture shows inline before deferring to the
// Activity timeline - enough to confirm what landed, not a second ledger.
const RECENT_CAPTURE_LIMIT = 5;

const activityTypes: SalesActivityType[] = [
  'Customer meeting',
  'Follow-up',
  'Demo / technical discussion',
  'Quote / proposal',
  'Tender / procurement',
  'Internal coordination',
  'Objection handling',
  'Admin / CRM',
  'Other',
];

const quickInteractionTypes: QuickInteractionType[] = [
  'Customer meeting',
  'Dealer call',
  'Proposal sent',
  'Objection received',
  'Procurement update',
  'Technical discussion',
  'Follow-up',
  'Internal review',
  'Payment / invoice update',
  'Delivery update',
  'Partnership discussion',
  'Content published',
  'Experiment / learning',
  'Business decision',
];

const quickSignalTypes: QuickSignalType[] = [
  'Buying signal',
  'Risk signal',
  'Objection',
  'Stakeholder update',
  'Timeline update',
  'Competitor signal',
  'Procurement signal',
  'No major change',
];

const quickTemplates: {
  id: string;
  label: string;
  interactionType: QuickInteractionType;
  signalType: QuickSignalType;
  whatHappenedPrompt: string;
  nextActionPrompt: string;
}[] = [
  {
    id: 'customer-meeting',
    label: 'After customer meeting',
    interactionType: 'Customer meeting',
    signalType: 'Stakeholder update',
    whatHappenedPrompt: 'Who joined, what changed, and what signal did you hear?',
    nextActionPrompt: 'What must you send, confirm, or schedule next?',
  },
  {
    id: 'dealer-call',
    label: 'After dealer call',
    interactionType: 'Dealer call',
    signalType: 'Timeline update',
    whatHappenedPrompt: 'What did the dealer report about the account, timeline, or blocker?',
    nextActionPrompt: 'What follow-up should you or the dealer do?',
  },
  {
    id: 'proposal-sent',
    label: 'After proposal sent',
    interactionType: 'Proposal sent',
    signalType: 'Procurement signal',
    whatHappenedPrompt: 'What proposal or quote was sent, and what decision step is expected?',
    nextActionPrompt: 'What proof, clarification, or follow-up is needed?',
  },
  {
    id: 'objection-received',
    label: 'After objection received',
    interactionType: 'Objection received',
    signalType: 'Objection',
    whatHappenedPrompt: 'What objection did they raise, who raised it, and how serious is it?',
    nextActionPrompt: 'What proof or response must be prepared?',
  },
  {
    id: 'procurement-update',
    label: 'After procurement update',
    interactionType: 'Procurement update',
    signalType: 'Procurement signal',
    whatHappenedPrompt: 'What changed in procurement, tender, PO, or approval path?',
    nextActionPrompt: 'What procurement step must be confirmed next?',
  },
  {
    id: 'technical-discussion',
    label: 'After technical discussion',
    interactionType: 'Technical discussion',
    signalType: 'Buying signal',
    whatHappenedPrompt: 'What technical criteria, validation need, or proof request came up?',
    nextActionPrompt: 'What technical document, demo, or answer is needed?',
  },
  {
    id: 'internal-review',
    label: 'After internal pipeline review',
    interactionType: 'Internal review',
    signalType: 'Risk signal',
    whatHappenedPrompt: 'What risk or gap did the review expose?',
    nextActionPrompt: 'What must be clarified before the next review?',
  },
  // Whole-business templates (Business Activity OS): money, delivery,
  // partnership, marketing, and learning activity land in the same ledger.
  {
    id: 'payment-update',
    label: 'Payment / invoice update',
    interactionType: 'Payment / invoice update',
    signalType: 'Timeline update',
    whatHappenedPrompt: 'What changed on the invoice, payment, or PO - amount, status, or date?',
    nextActionPrompt: 'What must you send, chase, or confirm to keep the money moving?',
  },
  {
    id: 'delivery-update',
    label: 'Delivery / fulfillment update',
    interactionType: 'Delivery update',
    signalType: 'Timeline update',
    whatHappenedPrompt: 'What was delivered, installed, or scheduled - and did the customer confirm?',
    nextActionPrompt: 'What delivery step or customer confirmation comes next?',
  },
  {
    id: 'partnership-discussion',
    label: 'After partnership discussion',
    interactionType: 'Partnership discussion',
    signalType: 'Stakeholder update',
    whatHappenedPrompt: 'Who did you talk to, and what commercial opportunity or referral came up?',
    nextActionPrompt: 'What must you send or agree to move the partnership forward?',
  },
  {
    id: 'content-published',
    label: 'Content published',
    interactionType: 'Content published',
    signalType: 'No major change',
    whatHappenedPrompt: 'What did you publish, where, and which offer or audience does it serve?',
    nextActionPrompt: 'What follow-up or measurement comes next?',
  },
  {
    id: 'experiment-learning',
    label: 'Experiment / learning result',
    interactionType: 'Experiment / learning',
    signalType: 'No major change',
    whatHappenedPrompt: 'What did you test or learn, and what did the result say about the business?',
    nextActionPrompt: 'What decision or next experiment follows from this?',
  },
];

export function DailyCapturePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, session } = useAuthContext();
  // Capture is the entry point of the whole loop, so it is where an ended
  // trial has to be felt. Reading, Plan, Orders and export all stay open.
  const entitlement = useEntitlement();
  const [searchParams] = useSearchParams();
  const searchParamsKey = searchParams.toString();
  const [rawNote, setRawNote] = useState('');
  const [activityDate, setActivityDate] = useState(() => getQueryDate(searchParams) || todayKey());
  /**
   * One question on every device: what happened?
   *
   * This used to open the Quick form on anything under 768px, on the reasoning
   * that capture happens away from a desk - in a lobby, in a car park, between
   * two meetings - and a phone should get the thirty-second form rather than a
   * dozen fields. The premise was right and the conclusion was measured wrong:
   * the Quick form is 1,672px tall on a 375px screen, roughly four and a half
   * phone screens of labelled inputs, while the note composer is a box you can
   * start typing in immediately and a parser that fills those same fields in
   * for you to correct.
   *
   * So the fastest thing on a phone turns out to be the same thing as the
   * fastest thing at a desk. An explicit `?mode=` in the link still always
   * wins, because those links were written for a specific job.
   */
  const [captureMode, setCaptureMode] = useState<CaptureMode>(() => {
    const mode = searchParams.get('mode');
    if (mode === 'quick') return 'quick';
    if (mode === 'email') return 'email';
    return 'note';
  });
  const [quickTemplateId, setQuickTemplateId] = useState(quickTemplates[0].id);
  const [quickForm, setQuickForm] = useState<QuickCaptureForm>(() => createInitialQuickCaptureForm(searchParams));
  const [emailForm, setEmailForm] = useState<EmailThreadCaptureForm>(() => createInitialEmailThreadCaptureForm(searchParams));
  const [activities, setActivities] = useState<SalesActivityRecord[]>([]);
  const [opportunities, setOpportunities] = useState<CrmLiteOpportunity[]>([]);
  const [accounts, setAccounts] = useState<AccountMemoryRecord[]>([]);
  const [stakeholders, setStakeholders] = useState<StakeholderRecord[]>([]);
  const [objections, setObjections] = useState<ObjectionRecord[]>([]);
  const [quotes, setQuotes] = useState<QuoteRecord[]>([]);
  const [ledgerCommitments, setLedgerCommitments] = useState<CommercialCommitment[]>([]);
  const [evidenceRecords, setEvidenceRecords] = useState<CommercialEvidence[]>([]);
  /**
   * The deal the operator has confirmed this note is about, when they have
   * overridden what Memoire proposed. Null means "use whatever the resolver
   * says", which is the case for almost every capture.
   */
  const [scopeOverrideId, setScopeOverrideId] = useState<string | null>(null);
  const [scopeCorrected, setScopeCorrected] = useState(false);
  /**
   * "This is a new lead", confirmed by the operator.
   *
   * Never inferred. A note that names a customer with no open deal is common -
   * post-sale work, a courtesy call, somebody else's account - and creating a
   * lead for every one of them would fill the queue with records nobody
   * decided to open. So the scope panel offers it, and the lead is created at
   * save time only when this is on.
   */
  const [leadDraft, setLeadDraft] = useState<{ enabled: boolean; source: LeadSource | ''; detail: string }>({ enabled: false, source: '', detail: '' });
  const [dismissedQuoteSuggestions, setDismissedQuoteSuggestions] = useState<string[]>([]);
  const [quoteSuggestionMessage, setQuoteSuggestionMessage] = useState('');
  const [lastSavedActivity, setLastSavedActivity] = useState<SalesActivityRecord | null>(null);
  const [planRecords, setPlanRecords] = useState<PlanRecord[]>([]);
  const [planFeedback, setPlanFeedback] = useState<{
    owner: string; activityId: string; planId: string; date: string; status: 'saving' | 'pending' | 'confirmed' | 'conflict' | 'failed';
  } | null>(null);
  const [planCloseDismissed, setPlanCloseDismissed] = useState(false);
  const [markedDoneKeys, setMarkedDoneKeys] = useState<string[]>([]);
  const [loadingActivities, setLoadingActivities] = useState(true);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [message, setMessage] = useState('');
  const [structuredDraft, setStructuredDraft] = useState<ClassifiedSalesActivity | null>(null);
  const [originalParsedDraft, setOriginalParsedDraft] = useState<ClassifiedSalesActivity | null>(null);
  const [captureCorrections, setCaptureCorrections] = useState<CaptureCorrectionEvent[]>([]);
  const [accountAliases, setAccountAliases] = useState<CaptureAccountAlias[]>([]);
  const [newAlias, setNewAlias] = useState('');
  const [newAliasAccount, setNewAliasAccount] = useState('');
  const [copiedId, setCopiedId] = useState('');
  /**
   * Whether this capture counts as business activity.
   *
   * Ticked, because that is what Capture is for - it is the front door to the
   * activity ledger, and every figure on Activity is derived from what lands
   * here. Untick it for the notes that are yours rather than a customer's: the
   * record is still saved and still listed below, it just stays out of Activity
   * and out of everything counted from it. The mirror of the opt-in tick on
   * Today, and the reason it is opt-out here rather than opt-in.
   */
  const [logToActivity, setLogToActivity] = useState(true);
  const sampleDataActive = hasLocalSampleData();
  const dataUserId = sampleDataActive ? undefined : user?.id;
  const { status: reviewOpportunityLink, retry: retryOpportunity, opportunity: linkedReviewOpportunity } =
    useReviewOpportunityLink(dataUserId, session?.access_token);
  useEffect(() => {
    if (!linkedReviewOpportunity) return;
    setQuickForm(current => ({
      ...current,
      accountName: current.accountName || linkedReviewOpportunity.accountName,
      opportunityName: current.opportunityName || linkedReviewOpportunity.opportunityName,
    }));
  }, [linkedReviewOpportunity]);

  const resetNoteDerivedState = useCallback(() => {
    setStructuredDraft(null);
    setOriginalParsedDraft(null);
    setSaveState('idle');
    setMessage('');
  }, []);
  const dictation = useSpeechDictation(useCallback((chunk: string) => {
    resetNoteDerivedState();
    setRawNote((current) => (current.trim() ? `${current.trimEnd()} ${chunk}` : chunk));
  }, [resetNoteDerivedState]));

  // Suggestions so Capture attaches touches to an existing account instead of a
  // slightly different typed name (which would fragment into a new candidate).
  const accountNameSuggestions = useMemo(
    () => Array.from(new Set(accounts.map((account) => account.accountName).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [accounts],
  );
  const opportunityNameSuggestions = useMemo(
    () => Array.from(new Set(opportunities.map((opportunity) => opportunity.opportunityName).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [opportunities],
  );

  useEffect(() => {
    setCaptureCorrections(loadCaptureCorrections(user?.id));
    setAccountAliases(loadCaptureAccountAliases(user?.id));
  }, [user?.id]);

  // One product, one voice: templates keep a single neutral order for everyone.
  const lensOrderedTemplates = quickTemplates;

  const emailSourceItem = useMemo(() => {
    if (emailForm.body.trim().length < 8) return null;
    return buildEmailThreadIngestion({
      sourceType: emailForm.sourceType,
      subject: emailForm.subject,
      sender: emailForm.sender,
      recipients: emailForm.recipients,
      body: emailForm.body,
      sourceDate: emailForm.sourceDate,
      accountHint: emailForm.accountHint,
      opportunityHint: emailForm.opportunityHint,
      userId: user?.id,
    });
  }, [emailForm, user?.id]);
  const activeSourceItem: IngestedSourceItem | null = captureMode === 'email' ? emailSourceItem : null;
  const activeActivityDate = captureMode === 'email'
    ? sanitizeBusinessDate(emailForm.sourceDate) || activityDate
    : activityDate;
  const activeCaptureText = captureMode === 'email' && emailSourceItem
    ? composeIngestionParserText(emailSourceItem, {
      accountHint: emailForm.accountHint,
      opportunityHint: emailForm.opportunityHint,
    })
    : rawNote.trim();

  const localPreview = useMemo(() => {
    const parsed = captureMode !== 'quick' && activeCaptureText.trim().length >= 8
      ? classifySalesActivity(activeCaptureText, activeActivityDate, {
        accounts,
        opportunities,
        corrections: captureCorrections,
        aliases: accountAliases,
        ...(activeSourceItem ? { source: activeSourceItem } : {}),
      })
      : null;
    if (!parsed) return null;
    const scope = resolveCommercialScope({ accountName: parsed.accountName, rawNote: activeCaptureText, captureDate: activeActivityDate, opportunities, origin: { kind: 'global' } });
    return { ...parsed, opportunityName: isPreselectable(scope) ? scope.opportunityName : '' };
  }, [accountAliases, accounts, activeActivityDate, activeCaptureText, activeSourceItem, captureCorrections, captureMode, opportunities]);
  const preview = structuredDraft || localPreview;
  const needsConfirmation = !preview?.accountName;
  // Nothing at all came out of the rules. The grid below then reads as eight
  // rows of "Not captured", which looks like the product is broken rather than
  // like a note it could not parse - and the rules are English-shaped, so this
  // is the ordinary case for most of the world's notes, not an edge one.
  const parsedNothing = Boolean(preview)
    && !preview?.accountName
    && !preview?.contactName
    && !preview?.opportunityName
    && !preview?.nextAction
    && !preview?.dueDate
    && preview?.activityType === 'Other';

  const refreshActivities = async () => {
    const cachedData = getCachedSalesWorkspaceData(dataUserId);
    if (cachedData) {
      setActivities(cachedData.activities);
      setOpportunities(cachedData.opportunities);
      setAccounts(cachedData.accounts);
      setStakeholders(cachedData.stakeholders);
      setObjections(cachedData.objections);
      setQuotes(cachedData.quotes);
      setLedgerCommitments(cachedData.commitments);
      setEvidenceRecords(cachedData.evidence);
      setLoadingActivities(false);
      return;
    }

    setLoadingActivities(true);
    const workspaceData = await loadSalesWorkspaceData(dataUserId);
    setActivities(workspaceData.activities);
    setOpportunities(workspaceData.opportunities);
    setAccounts(workspaceData.accounts);
    setStakeholders(workspaceData.stakeholders);
    setObjections(workspaceData.objections);
    setQuotes(workspaceData.quotes);
    setLedgerCommitments(workspaceData.commitments);
    setEvidenceRecords(workspaceData.evidence);
    setLoadingActivities(false);
  };

  useEffect(() => {
    refreshActivities();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataUserId]);

  // The plan's own records, so a saved capture can offer to tick off the open
  // item it just satisfied - the backward half of "record it once".
  useEffect(() => {
    let cancelled = false;
    void loadPlanItemsForWorkspace(dataUserId, sampleDataActive).then((records) => {
      if (!cancelled) setPlanRecords(records);
    });
    return () => { cancelled = true; };
  }, [dataUserId, sampleDataActive]);

  useEffect(() => {
    const mode = searchParams.get('mode');
    const nextMode: CaptureMode = mode === 'quick' ? 'quick' : mode === 'email' ? 'email' : 'note';
    const queryDate = getQueryDate(searchParams);
    if (nextMode === 'quick') {
      setCaptureMode('quick');
      setQuickForm((current) => ({
        ...current,
        accountName: searchParams.get('account') || current.accountName,
        opportunityName: searchParams.get('opportunity') || current.opportunityName,
        activityDate: queryDate || current.activityDate,
      }));
      if (queryDate) setActivityDate(queryDate);
    } else if (nextMode === 'email') {
      setCaptureMode('email');
      setEmailForm((current) => ({
        ...current,
        sourceDate: queryDate || current.sourceDate,
        accountHint: searchParams.get('account') || current.accountHint,
        opportunityHint: searchParams.get('opportunity') || current.opportunityHint,
      }));
      if (queryDate) setActivityDate(queryDate);
    }
  }, [searchParams, searchParamsKey]);

  /**
   * There is no post-save linker any more, and that is the point.
   *
   * Until 4.1 the writer discarded whatever scope the operator had confirmed,
   * so a repair ran afterwards: it re-derived the deal from the saved record
   * and linked when exactly one matched. Two linkers, and the weaker one ran
   * last - which is how a note the operator had deliberately *not* filed
   * against a deal ("several are open here, pick one") still ended up on the
   * first deal that matched by name.
   *
   * The scope is now carried into `saveSalesActivity` itself, so the record is
   * written linked or account-level in one step, by the answer on screen.
   */

  /**
   * Where the operator was standing when they opened Capture.
   *
   * Typed, and derived from the URL once rather than read inside the resolver:
   * a resolver that reaches into route state behaves differently in a test than
   * in the product, and this one has to be testable without a React tree.
   *
   * An opportunity id in the link is the strongest evidence there is - the
   * operator chose that deal with a click - so it is passed as an id rather
   * than a name, which is what the pre-4.1 links carried and what could not be
   * turned back into a deal without guessing.
   */
  const captureOrigin = useMemo<CaptureOrigin>(() => {
    const opportunityId = searchParams.get('opportunityId');
    if (opportunityId) return { kind: 'opportunity', opportunityId };
    const account = searchParams.get('account');
    if (account) return { kind: 'account', accountName: account };
    return { kind: 'global' };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParamsKey]);

  const scopeOpportunities = useMemo(
    () => (linkedReviewOpportunity
      ? [linkedReviewOpportunity, ...opportunities.filter(opportunity => opportunity.id !== linkedReviewOpportunity.id)]
      : opportunities).map((opportunity) => ({
      id: opportunity.id,
      accountName: opportunity.accountName,
      opportunityName: opportunity.opportunityName,
      status: opportunity.status,
      createdAt: opportunity.createdAt,
    })),
    [opportunities, linkedReviewOpportunity],
  );

  /**
   * Which commercial thread the note in the box is about.
   *
   * Recomputed as the note is typed, which is cheap: the account index is built
   * from the same list the page already holds and the resolver reads a handful
   * of fields. Nothing here scans the workspace per fact.
   */
  const resolvedScope = useMemo<CommercialScope>(() => {
    const noteText = captureMode === 'quick'
      ? `${quickForm.accountName} ${quickForm.opportunityName} ${quickForm.whatHappened}`
      : activeCaptureText;
    const readFromNote = captureMode === 'quick'
      ? (quickForm.accountName || preview?.accountName || '')
      : (preview?.accountName || '');
    // The entity resolver returns its best reading of the *text* - "Met Rohto
    // QC" gives "Rohto QC" - and a deal belongs to a customer on the books, not
    // to a phrase. Same matcher the fact parser uses, imported rather than
    // written a second time.
    const accountName = matchKnownAccount(noteText, readFromNote, { accounts }) || readFromNote;
    return resolveCommercialScope({
      accountName,
      rawNote: noteText,
      captureDate: activeActivityDate,
      opportunities: scopeOpportunities,
      origin: captureOrigin,
    });
  }, [
    accounts, activeActivityDate, activeCaptureText, captureMode, captureOrigin,
    preview?.accountName, quickForm.accountName, quickForm.opportunityName,
    quickForm.whatHappened, scopeOpportunities,
  ]);

  /**
   * The scope that will actually be written: the operator's correction if they
   * made one, otherwise the resolver's answer - and only when the resolver was
   * confident enough to preselect. `multiple_matches` deliberately writes no
   * link at all until somebody chooses.
   */
  const activeScope = useMemo<CommercialScope>(() => {
    if (scopeCorrected && !scopeOverrideId) return { ...resolvedScope, opportunityId: null, opportunityName: '' };
    if (!scopeOverrideId) {
      return isPreselectable(resolvedScope)
        ? resolvedScope
        : { ...resolvedScope, opportunityId: null, opportunityName: '' };
    }
    const chosen = resolvedScope.candidates.find((item) => item.opportunityId === scopeOverrideId);
    if (!chosen) return { ...resolvedScope, opportunityId: null, opportunityName: '' };
    return {
      ...resolvedScope,
      opportunityId: chosen.opportunityId,
      opportunityName: chosen.opportunityName,
      resolution: 'exact',
    };
  }, [resolvedScope, scopeOverrideId, scopeCorrected]);

  const scopeLinkTarget = activeScope.opportunityId
    ? {
      linkedOpportunityId: activeScope.opportunityId,
      linkedOpportunityName: activeScope.opportunityName,
      linkedAccountName: activeScope.accountName,
    }
    : undefined;

  const leadNeedSentences = useMemo(
    () => extractLeadNeedSentences(captureMode === 'quick' ? quickForm.whatHappened : activeCaptureText),
    [activeCaptureText, captureMode, quickForm.whatHappened],
  );

  const chooseScope = useCallback((opportunityId: string | null) => {
    setScopeOverrideId(opportunityId);
    setScopeCorrected(true);
    const name = opportunityId ? resolvedScope.candidates.find(item => item.opportunityId === opportunityId)?.opportunityName || '' : '';
    if (preview) setStructuredDraft({ ...preview, opportunityName: name });
    setQuickForm(current => ({ ...current, opportunityName: name }));
    // Picking a deal answers the question the lead option was asking.
    if (opportunityId) setLeadDraft((current) => ({ ...current, enabled: false }));
  }, [preview, resolvedScope.candidates]);

  /**
   * The link the save writes: the confirmed deal, or - when the operator said
   * this is a new lead - a lead created now, from what the note already says.
   *
   * The lead carries the customer, the deal name the note gave, the next step
   * and its date, the source the operator picked, and the buying signals as
   * evidence of need. It does not carry the person: the fact review that opens
   * after the save proposes them, and creating them here as well would propose
   * a person who already exists.
   */
  const resolveSaveLinkTarget = async (fromNote: {
    opportunityName?: string;
    nextAction?: string;
    dueDate?: string;
  }) => {
    if (!leadDraft.enabled || activeScope.opportunityId || !activeScope.accountName) return scopeLinkTarget;
    const created = await createLead({
      accountName: activeScope.accountName,
      opportunityName: fromNote.opportunityName,
      leadSource: leadDraft.source,
      leadSourceDetail: leadDraft.detail,
      nextAction: fromNote.nextAction,
      nextActionDate: fromNote.dueDate,
      // The sentences that say what they might need, as written - shown in the
      // scope panel before saving, so nothing lands in Evidence unseen.
      evidence: leadNeedSentences.join(' '),
      currency: getReportingCurrency(),
    }, dataUserId, { source: sampleDataActive ? 'demo' : 'user', isSample: sampleDataActive });
    setOpportunities((current) => [created.opportunity, ...current]);
    setLeadDraft({ enabled: false, source: '', detail: '' });
    return {
      linkedOpportunityId: created.opportunity.id,
      linkedOpportunityName: created.opportunity.opportunityName,
      linkedAccountName: created.opportunity.accountName,
    };
  };

  const saveCapture = async (activity: ClassifiedSalesActivity, linkTarget: SalesActivityLinkTarget | undefined) => {
    try {
      return await saveSalesActivity({ ...activity, opportunityName: linkTarget?.linkedOpportunityName || '' }, dataUserId, {
        source: sampleDataActive ? 'demo' : 'user',
        isSample: sampleDataActive,
      }, linkTarget);
    } catch (error) {
      setSaveState('error');
      setMessage(error instanceof Error ? error.message : 'The activity could not be saved. Your draft is still open.');
      return null;
    }
  };

  const handleSave = async () => {
    // Guarded here rather than only on the buttons: both Save buttons and any
    // future call site funnel through this function, and a disabled button is
    // a courtesy while this is the rule.
    if (!entitlement.canWrite) {
      setMessage('Your trial has ended, so new captures are paused. Your existing work is still here to read and export - subscribe in Settings to start capturing again.');
      setSaveState('error');
      return;
    }
    const captureText = activeCaptureText.trim();
    if (captureText.length < 8 || !preview) {
      setMessage('Capture a short sales activity first.');
      setSaveState('error');
      return;
    }
    if (!isValidBusinessDate(activeActivityDate) || (preview.dueDate && !isValidBusinessDate(preview.dueDate)) || preview.nextActions?.some((action) => action.dueDate && !isValidBusinessDate(action.dueDate))) {
      setMessage('Needs date correction before this activity can be saved.');
      setSaveState('error');
      return;
    }

    setSaveState('saving');
    setMessage('Saving activity...');
    const classified: ClassifiedSalesActivity = {
      ...withCaptureSourceMetadata(preview, activeSourceItem),
      rawNote: captureText,
      activityDate: activeActivityDate,
      tags: applyActivityLogChoice(
        mergeSourceTags(normalizeTags(['rule-parsed', ...preview.tags]), activeSourceItem),
        logToActivity,
      ),
    };
    const corrections = buildCaptureCorrectionEvents({
      original: originalParsedDraft || localPreview || classified,
      corrected: classified,
      source: 'local-fallback',
      rawNote: captureText,
      userId: user?.id,
    });
    // Tagged at birth like every other record the demo sandbox can create, so
    // "clear sample data" actually reaches it. This is the primary demo path:
    // untagged, every capture a visitor made while trying the product stayed in
    // their real workspace the moment they signed in on the same browser.
    let linkTarget = scopeLinkTarget;
    try {
      linkTarget = await resolveSaveLinkTarget(preview);
    } catch {
      // The note is the thing being saved. A lead that could not be created
      // must not cost the operator the capture; it is saved against the
      // customer and the reason is said out loud.
      setMessage('Could not create the lead - the note is saved with the customer instead.');
    }
    const result = await saveCapture(classified, linkTarget);
    if (!result) return;
    const memory = recordCaptureCorrections(corrections, user?.id);
    setCaptureCorrections(memory.corrections);
    setAccountAliases(memory.aliases);
    setActivities((current) => [result.record, ...current.filter((item) => item.id !== result.record.id)]);
    setLastSavedActivity(result.record);
    openReviewForCapture(result.record,originalParsedDraft || localPreview || undefined);
    setRawNote('');
    setEmailForm(createInitialEmailThreadCaptureForm(searchParams));
    setStructuredDraft(null);
    setOriginalParsedDraft(null);
    setSaveState(result.warning ? 'error' : 'saved');
    setMessage(result.warning || (result.mode === 'cloud' ? 'Synced to your account.' : 'Saved locally in this browser.'));
    markTrialActivationChecklistItemComplete('capture-update');
    markPipelineReviewHabitStepComplete('capturedUpdatesAt');
    if (activeSourceItem?.sourceType === 'pasted-email' || activeSourceItem?.sourceType === 'pasted-thread') {
      markDemoJourneyStepComplete('paste-evidence', 'Pasted email/thread evidence captured');
    }
    setPlanCloseDismissed(false);
    setMarkedDoneKeys([]);
  };

  const handleQuickSave = async () => {
    if (!isValidBusinessDate(quickForm.activityDate) || (quickForm.dueDate && !isValidBusinessDate(quickForm.dueDate))) {
      setMessage('Needs date correction before this activity can be saved.');
      setSaveState('error');
      return;
    }
    const built = buildQuickCaptureActivity(quickForm);
    if (!built) {
      setMessage('Add an account and a short update before saving quick capture.');
      setSaveState('error');
      return;
    }
    const prepared: ClassifiedSalesActivity = {
      ...built,
      tags: applyActivityLogChoice(built.tags, logToActivity),
    };

    setSaveState('saving');
    setMessage('Saving quick capture...');
    let linkTarget = scopeLinkTarget;
    try {
      linkTarget = await resolveSaveLinkTarget({
        opportunityName: quickForm.opportunityName,
        nextAction: quickForm.nextAction,
        dueDate: quickForm.dueDate,
      });
    } catch {
      setMessage('Could not create the lead - the note is saved with the customer instead.');
    }
    const result = await saveCapture(prepared, linkTarget);
    if (!result) return;
    setActivities((current) => [result.record, ...current.filter((item) => item.id !== result.record.id)]);
    setLastSavedActivity(result.record);
    openReviewForCapture(result.record);
    setQuickForm((current) => ({
      ...current,
      whatHappened: '',
      nextAction: '',
      dueDate: '',
      signalType: current.signalType === 'No major change' ? 'No major change' : current.signalType,
    }));
    setRawNote('');
    setStructuredDraft(null);
    setSaveState(result.warning ? 'error' : 'saved');
    setMessage(result.warning || describeQuickCaptureSave(result.mode, prepared));
    markTrialActivationChecklistItemComplete('capture-update');
    markPipelineReviewHabitStepComplete('capturedUpdatesAt');
    setPlanCloseDismissed(false);
    setMarkedDoneKeys([]);
  };

  const applyQuickTemplate = (templateId: string) => {
    const template = quickTemplates.find((item) => item.id === templateId) || quickTemplates[0];
    setQuickTemplateId(template.id);
    setQuickForm((current) => ({
      ...current,
      interactionType: template.interactionType,
      signalType: template.signalType,
    }));
  };

  const resetParserState = () => {
    setStructuredDraft(null);
    setOriginalParsedDraft(null);
    setSaveState('idle');
    setMessage('');
  };

  const updateEmailForm = (patch: Partial<EmailThreadCaptureForm>) => {
    setEmailForm((current) => ({ ...current, ...patch }));
    resetParserState();
  };

  const updateDraft = <Key extends keyof ClassifiedSalesActivity>(key: Key, value: ClassifiedSalesActivity[Key]) => {
    if (!preview) return;
    if (!originalParsedDraft) setOriginalParsedDraft(cloneClassifiedDraft(preview));
    setStructuredDraft({
      ...editCaptureDraft(preview,key,value),
      rawNote: activeCaptureText.trim(),
      activityDate: activeActivityDate,
      ...(key === 'activityType' && preview.summary.startsWith(preview.activityType)
        ? { summary: `${String(value)}${preview.summary.slice(preview.activityType.length)}` } : {}),
    });
    setSaveState('idle');
    setMessage('');
  };

  const handleAddAlias = () => {
    const next = addCaptureAccountAlias({
      alias: newAlias,
      canonicalAccountName: newAliasAccount,
      source: 'manual',
      userId: user?.id,
    });
    setAccountAliases(next);
    if (next.some((item) => item.alias.toLowerCase() === newAlias.trim().toLowerCase())) {
      setNewAlias('');
      setNewAliasAccount('');
    }
  };

  const handleDelete = async (activity: SalesActivityRecord) => {
    await deleteSalesActivity(activity, dataUserId);
    setActivities((current) => current.filter((item) => item.id !== activity.id));
    if (lastSavedActivity?.id === activity.id) setLastSavedActivity(null);
  };

  const handleLinkActivity = async (
    activity: SalesActivityRecord,
    opportunity: CrmLiteOpportunity,
    applyUpdates: boolean,
    updateSuggestion: OpportunityUpdateSuggestion
  ) => {
    const linkedActivity = await updateSalesActivityLink(activity, {
      linkedOpportunityId: opportunity.id,
      linkedOpportunityName: opportunity.opportunityName,
      linkedAccountName: opportunity.accountName,
      linkStatus: 'Linked',
    }, dataUserId);

    setActivities((current) => current.map((item) => item.id === linkedActivity.id ? linkedActivity : item));
    if (lastSavedActivity?.id === linkedActivity.id) setLastSavedActivity(linkedActivity);

    if (applyUpdates) {
      const result = await updateOpportunity(opportunity, applyOpportunityUpdateSuggestion(opportunity, updateSuggestion), dataUserId);
      setOpportunities((current) => current.map((item) => item.id === result.opportunity.id ? result.opportunity : item));
      setMessage(result.warning || 'Activity linked and opportunity updated.');
      setSaveState(result.warning ? 'error' : 'saved');
      return;
    }

    setMessage('Activity linked to opportunity.');
    setSaveState('saved');
  };

  const handleIgnoreActivityLink = async (activity: SalesActivityRecord) => {
    const updated = await updateSalesActivityLink(activity, { linkStatus: 'Ignored' }, dataUserId);
    setActivities((current) => current.map((item) => item.id === updated.id ? updated : item));
    if (lastSavedActivity?.id === updated.id) setLastSavedActivity(updated);
    setMessage('Link suggestion ignored.');
    setSaveState('saved');
  };

  const handleUnlinkActivity = async (activity: SalesActivityRecord) => {
    const updated = await updateSalesActivityLink(activity, { linkStatus: 'Unlinked' }, dataUserId);
    setActivities((current) => current.map((item) => item.id === updated.id ? updated : item));
    if (lastSavedActivity?.id === updated.id) setLastSavedActivity(updated);
    setMessage('Activity unlinked.');
    setSaveState('saved');
  };

  const handleCopy = async (activity: SalesActivityRecord) => {
    const summary = formatActivitySummary(activity);
    try {
      await navigator.clipboard.writeText(summary);
      setCopiedId(activity.id);
      window.setTimeout(() => setCopiedId(''), 1600);
    } catch {
      setMessage(summary);
      setSaveState('error');
    }
  };

  /**
   * Every promise that is actually open, by the same derivation the rest of the
   * product uses.
   *
   * The capture review used to check for duplicate promises against an empty
   * list, because the stored ledger has one writer and is empty on almost every
   * workspace. So a note repeating "I'll send the quote by Friday" - which the
   * Plan was already carrying from yesterday's note - proposed it again as new.
   * `mergePlanCommitments` is the same call Today, Plan and the policy engine
   * make; a capture-only index of promises would be a second answer to a
   * question the product already answers once.
   */
  const openCommitments = useMemo(
    () => mergePlanCommitments(ledgerCommitments, {
      activities,
      planItems: planRecords,
      includeSampleRecords: sampleDataActive,
    }).filter((commitment) => commitment.status === 'open'),
    [activities, ledgerCommitments, planRecords, sampleDataActive],
  );

  /**
   * What Memoire read out of the note, waiting to be confirmed.
   *
   * This replaced three bespoke "also spotted" handlers that each called a
   * store directly from this component. One parser, one review model, one
   * dispatcher - so a record created from a note is created by the same command
   * as one typed by hand, and Delta cannot tell the two apart.
   */
  const [reviewSet, setReviewSet] = useState<ReviewableChangeSet | null>(null);
  const [committing, setCommitting] = useState(false);
  const [reviewMessage, setReviewMessage] = useState('');
  const [committedFactIds, setCommittedFactIds] = useState<string[]>([]);


  /**
   * Reads the note that was just saved and opens the review.
   *
   * Deliberately after the activity is stored: the interaction itself is the
   * raw record and the operator already confirmed it on the form above. What
   * needs a second look is what Memoire *derived* from it, and none of that is
   * written until the review is saved.
   */
  const openReviewForCapture = useCallback((record: SalesActivityRecord,original?:ClassifiedSalesActivity) => {
    const parsedSet = parseCapture({
      rawCapture: record.rawNote,
      confirmedActivityAccount: record.accountName,
      captureDate: record.activityDate,
      // The scope the operator confirmed above the Save button. Every accepted
      // fact inherits it, so nobody is asked which deal this is seven times.
      ...(record.linkStatus === 'Linked' && record.linkedOpportunityId
        ? {
          scope: {
            accountName: record.linkedAccountName || record.accountName,
            opportunityId: record.linkedOpportunityId,
            opportunityName: record.linkedOpportunityName,
          },
        }
        : {}),
      context: {
        accounts: accounts.map((account) => ({ id: account.id, accountName: account.accountName })),
        opportunities: opportunities.map((opportunity) => ({
          id: opportunity.id,
          accountName: opportunity.accountName,
          opportunityName: opportunity.opportunityName,
          productOrSolution: opportunity.productOrSolution,
          stage: opportunity.stage,
          currency: opportunity.currency,
          estimatedValue: opportunity.estimatedValue,
        })),
        objections: objections.map((objection) => ({
          id: objection.id,
          accountName: objection.accountName,
          opportunityId: objection.opportunityId,
          objectionText: objection.objectionText,
          status: objection.status,
        })),
        stakeholders: stakeholders.map((stakeholder) => ({
          id: stakeholder.id,
          accountName: stakeholder.accountName,
          name: stakeholder.name,
        })),
        openCommitments: openCommitments.map((commitment) => ({
          id: commitment.id,
          accountName: commitment.accountName,
          opportunityId: commitment.opportunityId,
          commitmentText: commitment.commitmentText,
        })),
        evidence: evidenceRecords.map((record) => ({
          id: record.id,
          accountName: record.accountName,
          opportunityId: record.opportunityId,
          category: record.category,
          direction: record.direction,
          summary: record.summary,
        })),
        reportingCurrency: getReportingCurrency(),
      },
    });

    const changeSet=applyCaptureActionCorrection(parsedSet,original,record);
    // Counts only, on this device. See services/captureFactMetrics.ts for why
    // nothing here leaves the browser.
    recordCaptureFactMetrics({
      parsed: true,
      // Counts only, on this device: which of the four resolutions happened,
      // and how many facts carried a deal. No customer or deal name leaves the
      // browser - see services/captureFactMetrics.ts.
      scopeResolution: record.linkStatus === 'Linked' && record.linkedOpportunityId
        ? (scopeCorrected ? 'corrected' : resolvedScope.resolution)
        : (resolvedScope.resolution === 'multiple_matches' ? 'multiple_matches' : 'unresolved'),
      opportunityScopedFacts: changeSet.facts.filter((fact) => fact.target.opportunityId).length,
      accountOnlyFacts: changeSet.facts.filter((fact) => !fact.target.opportunityId).length,
      foundNothing: changeSet.facts.length === 0,
      unsupported: changeSet.unsupported.length,
      proposed: changeSet.facts.filter((fact) => fact.status === 'proposed').map((fact) => fact.kind),
      alreadyRecorded: changeSet.facts.filter((fact) => fact.status === 'already_recorded').map((fact) => fact.kind),
    });

    setCommittedFactIds([]);
    setReviewMessage('');
    setReviewSet(changeSet.facts.length > 0 || changeSet.unsupported.length > 0 ? changeSet : null);
    // The setters are listed because they are stable and the compiler checks
    // the list against what it infers rather than against what changes.
  }, [
    accounts, evidenceRecords, objections, openCommitments, opportunities, resolvedScope.resolution,
    scopeCorrected, stakeholders, setCommittedFactIds, setReviewMessage, setReviewSet,
  ]);

  const handleCommitFacts = useCallback(async (accepted: CapturedFact[]) => {
    if (!reviewSet || !lastSavedActivity) return;
    setCommitting(true);
    setReviewMessage('');

    const ignored = reviewSet.facts
      .filter((fact) => fact.status !== 'already_recorded' && !accepted.some((item) => item.id === fact.id));
    const editedKinds = accepted
      .filter((fact) => {
        const original = reviewSet.facts.find((item) => item.id === fact.id);
        return original ? JSON.stringify({ ...original, status: 'x' }) !== JSON.stringify({ ...fact, status: 'x' }) : false;
      })
      .map((fact) => fact.kind);

    const result = await commitCapturedFacts(
      { ...reviewSet, facts: accepted },
      {
        scope: { userId: user?.id || null, sampleDataActive },
        userId: dataUserId,
        opportunities,
        sourceActivityId: lastSavedActivity.id,
        captureDate: lastSavedActivity.activityDate,
        isSample: sampleDataActive,
      },
      committedFactIds,
    );

    const saved = result.outcomes.filter((outcome) => outcome.ok);
    setCommittedFactIds((current) => [...current, ...saved.map((outcome) => outcome.factId)]);

    recordCaptureFactMetrics({
      saved: saved.length > 0,
      saveFailures: result.outcomes.length - saved.length,
      accepted: accepted.filter((fact) => saved.some((outcome) => outcome.factId === fact.id)).map((fact) => fact.kind),
      edited: editedKinds,
      ignored: ignored.map((fact) => fact.kind),
    });

    // Honest about a partial save: the storage is not transactional, so the
    // ones that landed are named and the ones that did not stay retryable.
    if (result.retryable.length > 0) {
      setReviewMessage(`Saved ${saved.length}. ${result.retryable.length} could not be saved - try again and only those will be retried.`);
      setReviewSet((current) => (current ? { ...current, facts: result.retryable } : current));
    } else {
      setReviewMessage(`Saved ${saved.length} ${saved.length === 1 ? 'item' : 'items'} to your records.`);
      setReviewSet(null);
    }

    setCommitting(false);
  }, [committedFactIds, dataUserId, lastSavedActivity, opportunities, reviewSet, sampleDataActive, user?.id,
    setCommitting, setCommittedFactIds, setReviewMessage, setReviewSet]);

  // What the just-saved capture did to the plan, both directions: the dated
  // actions that landed on it by themselves, and the open items this touch may
  // have just closed. Both read the same rules the plan board uses.
  const planScheduledEntries = useMemo(
    () => (lastSavedActivity ? getCaptureScheduledEntries(lastSavedActivity) : []),
    [lastSavedActivity],
  );
  const closablePlanItems = useMemo(
    () => (lastSavedActivity
      ? findClosablePlanItems({ activity: lastSavedActivity, opportunities, records: planRecords })
        .filter((closable) => !markedDoneKeys.includes(closableKey(closable.item)))
      : []),
    [lastSavedActivity, opportunities, planRecords, markedDoneKeys],
  );

  useEffect(() => {
    const onCompletion = (event: Event) => {
      const outcome = (event as CustomEvent<PlanCompletionOutcome | undefined>).detail;
      if (outcome?.status === 'confirmed') {
        const record = outcome.record;
        setPlanRecords(current => [record, ...current.filter(row => row.id !== record.id)]);
        setPlanFeedback(current => current && current.owner === dataUserId && current.planId === record.id
          && current.activityId === record.completionActivityId ? { ...current, date: record.date, status: 'confirmed' } : current);
      } else if (outcome?.status === 'conflict') {
        setPlanFeedback(current => current && current.owner === dataUserId && current.planId === outcome.planId
          && current.activityId === outcome.activityId && current.status !== 'confirmed' ? { ...current, status: 'conflict' } : current);
        void loadPlanItemsForWorkspace(dataUserId, sampleDataActive).then(setPlanRecords).catch(() => {});
      }
    };
    window.addEventListener(PLAN_COMPLETION_CHANGED, onCompletion);
    return () => window.removeEventListener(PLAN_COMPLETION_CHANGED, onCompletion);
  }, [dataUserId, sampleDataActive]);

  const handleMarkPlanItemDone = useCallback(async (item: PlanItem) => {
    if (!lastSavedActivity) return;
    const record = planItemDoneRecord(item, planRecords, {
      source: sampleDataActive ? 'demo' : 'user',
      isSample: sampleDataActive,
      activityId: lastSavedActivity.id,
    });
    if (!record) return;
    if (dataUserId && !sampleDataActive) {
      const attempt = { owner: dataUserId, activityId: lastSavedActivity.id, planId: record.id, date: record.date, status: 'saving' } as const;
      setPlanFeedback(attempt);
      try {
        const result = await confirmExistingPlanActivity(
          dataUserId, item, record, lastSavedActivity.id, planRecords.find(row => row.id === record.id),
        );
        setPlanFeedback(current => current === attempt ? { ...attempt, status: result.status } : current);
      } catch (error) {
        const failure = error instanceof WorkspaceScopeChangedError ? null : { ...attempt, status: 'failed' } as const;
        setPlanFeedback(current => current === attempt ? failure : current);
      }
      return;
    }
    setPlanRecords(savePlanItem(record));
    setMarkedDoneKeys((current) => [...current, closableKey(item)]);
    trackProductEvent('commitment_completed');
  }, [dataUserId, lastSavedActivity, planRecords, sampleDataActive]);

  const currentPlanFeedback = planFeedback?.owner === dataUserId
    && planFeedback?.activityId === lastSavedActivity?.id ? planFeedback : null;

  // Quote state is not a fact read out of the note - it is an existing quote
  // advancing its own lifecycle - so it stays its own suggestion rather than
  // being bent into the fact model.
  const quoteStateSuggestions = (lastSavedActivity ? suggestQuoteStateChanges(lastSavedActivity, quotes) : [])
    .filter((suggestion) => !dismissedQuoteSuggestions.includes(`${suggestion.quoteRecordId}:${suggestion.kind}`));

  const applyQuoteStateSuggestion = (suggestion: QuoteStateSuggestion) => {
    const quote = quotes.find((item) => item.id === suggestion.quoteRecordId);
    if (!quote) return;
    if (suggestion.kind === 'payment-paid') {
      navigate(quote.opportunityId ? `/app/cash-collection?opportunityId=${encodeURIComponent(quote.opportunityId)}` : `/app/quotes?quoteId=${encodeURIComponent(quote.id)}`);
      return;
    }
    const { id, createdAt, updatedAt, ...input } = quote;
    void id; void createdAt; void updatedAt;
    const updated = updateQuote(quote, { ...input, ...suggestion.patch });
    setQuotes((current) => current.map((item) => (item.id === updated.id ? updated : item)));
    setDismissedQuoteSuggestions((current) => [...current, `${suggestion.quoteRecordId}:${suggestion.kind}`]);
    setQuoteSuggestionMessage(`${suggestion.actionLabel}: ${suggestion.quoteLabel}. Money flow updated.`);
  };

  const noteFieldId = useId();

  /**
   * What pressing Save will do, before it is pressed - the composing half of the
   * Daylight "What this changes" card. Stated from the draft on screen: the touch
   * it adds, where it is filed, whether the next step reaches the Plan, and that
   * everything else read from the note waits for a tick in the review.
   */
  const composingConsequences = useMemo(() => {
    if (!preview) return ['Nothing yet. Write what happened and this says what saving it will do.'];
    const sentences = [
      `Saving adds one ${preview.activityChannel==='Desk work'?'work record':'touch'} to ${preview.accountName || 'this workspace'}'s history, dated ${formatSafeBusinessDate(activeActivityDate)}${logToActivity ? '.' : ', kept out of Activity.'}`,
    ];
    if (activeScope.opportunityName) sentences.push(`It is filed under ${activeScope.opportunityName}.`);
    else if (leadDraft.enabled && activeScope.accountName) sentences.push(`It creates a new lead for ${activeScope.accountName} and files the note under it.`);
    if (preview.nextAction && preview.dueDate) sentences.push(`The next step lands on your Plan for ${formatSafeBusinessDate(preview.dueDate)}.`);
    sentences.push('Then Memoire lists the people, promises and objections it read, for you to accept one at a time.');
    return sentences;
  }, [activeActivityDate, activeScope.accountName, activeScope.opportunityName, leadDraft.enabled, logToActivity, preview]);

  const discardNote = () => {
    setRawNote('');
    setEmailForm(createInitialEmailThreadCaptureForm(searchParams));
    resetNoteDerivedState();
    setScopeOverrideId(null);
    setScopeCorrected(false);
    setLeadDraft({ enabled: false, source: '', detail: '' });
  };
  const hasDraft = captureMode === 'email' ? emailForm.body.trim().length > 0 : rawNote.trim().length > 0;

  if (reviewOpportunityLink === 'checking' || reviewOpportunityLink === 'unavailable') {
    return <PageContainer>
      <ReviewOpportunityLinkNotice checking={reviewOpportunityLink === 'checking'} onRetry={retryOpportunity} />
    </PageContainer>;
  }

  return (
    <PageContainer>
      {/* The bar while composing. While a review is open the review owns the
          bar instead - its Save saves the ticked facts, and two Saves in one bar
          would be a coin toss about which record each one writes. */}
      {!reviewSet && (
        <TopBar
          lead={<CaptureBarLead />}
          status={<StatusChip tone="neutral" icon={<Lock className="h-3.5 w-3.5" aria-hidden="true" />} className="hidden md:inline-flex">No CRM writeback</StatusChip>}
          actions={captureMode === 'quick' ? undefined : (
            <>
              <button type="button" onClick={discardNote} disabled={!hasDraft} className={`${ghostPillClass} hidden sm:inline-flex`}>
                Discard
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saveState === 'saving' || !entitlement.canWrite}
                className={`${primaryPillClass} hidden sm:inline-flex`}
              >
                {saveState === 'saving' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" strokeWidth={2.4} />}
                {captureMode === 'email' ? 'Save evidence' : 'Save Activity'}
              </button>
            </>
          )}
          ownsPrimary={captureMode !== 'quick'}
        />
      )}

      <PageHeader
        eyebrow="Capture"
        title={reviewSet ? 'Check what Memoire read' : 'Paste the note. Keep the memory.'}
        documentTitle="Capture"
        description={reviewSet
          ? 'Your note is saved as written. Tick what should become a record - nothing below is recorded until you save it.'
          : 'Write it the way you would say it. Memoire reads it into commercial facts you confirm before anything is saved.'}
        /*
         * No data-mode pill. The app header carries sync state on every page,
         * and this is the one surface where a second status chip competes with
         * the only thing that matters: getting the sentence down before the
         * moment passes.
         */
      />

      <ExternalObservationIntake key={(dataUserId||'local')+sampleDataActive} scope={{userId:dataUserId||null,sampleDataActive}}/>
      {/* The review closes itself once everything ticked is saved, which also
          took its confirmation away with it - the count of what landed was set
          and then unmounted in the same moment. It is said here instead. */}
      {!reviewSet && reviewMessage && (
        <p role="status" className="rounded-[13px] bg-tint-green-bg px-4 py-2.5 text-sm font-semibold text-tint-green-ink">{reviewMessage}</p>
      )}

      {!reviewSet && captureMode === 'note' && !rawNote.trim() && (
        <Link to="/app/reviews?intake=supplier"
          className="inline-flex min-h-11 items-center self-start text-sm font-semibold text-brand-blue underline">
          Receive a supplier statement
        </Link>
      )}

      {!reviewSet && lastSavedActivity && linkedReviewOpportunity && location.state?.reviewReturn && (
        <Link to="/app/reviews" state={{ reviewReturn: location.state.reviewReturn }}
          className="inline-flex min-h-11 items-center font-semibold text-brand-blue underline">
          Return to Review follow-up
        </Link>
      )}

      {reviewSet && (
        <CaptureReviewPanel
          changeSet={reviewSet}
          saving={committing}
          message={reviewMessage}
          scopeCandidates={resolvedScope.candidates}
          onSave={handleCommitFacts}
          onDismiss={() => { setReviewSet(null); setReviewMessage(''); }}
        />
      )}

      {/*
        * One input, and two ways in for the cases it does not suit.
        *
        * These were three buttons of equal weight - Quick, Note, Email - which
        * asked the seller to pick a data-ingestion architecture before telling
        * Memoire what happened. All three still exist and all three still work
        * the same way; what changed is that the question "what happened?" is
        * answered by typing, and the other two are offered as alternatives to
        * that rather than as rivals to it.
        *
        * `?mode=quick` and `?mode=email` still land directly on their panel,
        * because the links that carry them were written for a specific job.
        */}
      {!reviewSet && (captureMode === 'note' ? (
        <div className="-mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span className="font-semibold text-muted">Or:</span>
          <button
            type="button"
            onClick={() => setCaptureMode('quick')}
            className="font-bold text-brand-blue hover:underline"
          >
            fill in quick details
          </button>
          <button
            type="button"
            onClick={() => setCaptureMode('email')}
            className="font-bold text-brand-blue hover:underline"
          >
            paste an email or thread
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setCaptureMode('note')}
          className="-mt-1 inline-flex w-fit items-center gap-1.5 text-xs font-bold text-brand-blue hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to writing what happened
        </button>
      ))}

      {!reviewSet && captureMode === 'quick' && (
        <QuickCapturePanel
          form={quickForm}
          templates={lensOrderedTemplates}
          selectedTemplateId={quickTemplateId}
          saveState={saveState}
          message={message}
          logToActivity={logToActivity}
          onLogToActivityChange={setLogToActivity}
          onTemplateSelect={applyQuickTemplate}
          onChange={setQuickForm}
          onSave={handleQuickSave}
          accountSuggestions={accountNameSuggestions}
          opportunityRecords={opportunities}
        />
      )}

      {!reviewSet && captureMode === 'note' && (
      <section className="grid items-start gap-[18px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]" aria-label="Capture a note">
        <Panel as="div" className="flex animate-rise flex-col overflow-hidden focus-within:ring-2 focus-within:ring-brand-blue/30" style={delay(60)}>
          <div className="flex items-center justify-between gap-2 border-b border-line px-5 pb-[13px] pt-4">
            <label htmlFor={noteFieldId} className="font-display text-[15px] font-bold text-ink">Raw note</label>
            {dictation.supported ? (
              <button
                type="button"
                onClick={() => (dictation.listening ? dictation.stop() : dictation.start())}
                aria-label={dictation.listening ? 'Stop dictation' : 'Dictate note'}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition-colors ${
                  dictation.listening
                    ? 'bg-tint-red-bg text-tint-red-solid'
                    : 'bg-chip text-tint-neutral-ink hover:text-brand-blue'
                }`}
              >
                {dictation.listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                {dictation.listening ? 'Stop dictation' : 'Dictate'}
              </button>
            ) : (
              <MicroPill tone="neutral" className="!normal-case !tracking-normal !text-[11px]">Type · paste</MicroPill>
            )}
          </div>
          <textarea
            id={noteFieldId}
            value={rawNote}
            onChange={(event) => {
              resetNoteDerivedState();
              setRawNote(event.target.value);
            }}
            placeholder="Example: Met the buyer today. Need to clarify the tender timeline next week."
            className="min-h-[260px] w-full resize-y border-0 bg-transparent px-5 py-[18px] text-sm leading-[1.75] text-ink outline-none placeholder:text-muted focus-visible:outline-none"
          />
          {dictation.listening && (
            <span className="flex items-center gap-2 px-5 pb-3 text-xs font-semibold text-tint-red-solid">
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" aria-hidden />
              Listening... speak your note. Audio stays in your browser's speech service.
            </span>
          )}
          {dictation.error && (
            <span className="block px-5 pb-3 text-xs font-semibold text-tint-amber-ink">{dictation.error}</span>
          )}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-[13px]">
            <span className="text-[11.5px] text-muted">{rawNote.length} characters · parsed on this device</span>
            <label className="flex items-center gap-2 text-[11.5px] font-semibold text-tint-neutral-ink">
              Activity date
              <input
                type="date"
                value={activityDate}
                onChange={(event) => {
                  setActivityDate(event.target.value);
                  setStructuredDraft(null);
                  setOriginalParsedDraft(null);
                }}
                className="rounded-full border border-line bg-white px-3 py-1.5 text-[12px] text-ink outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/10"
              />
            </label>
          </div>
        </Panel>

        <div className="flex min-w-0 flex-col gap-3.5">
          <Panel as="div" className="animate-rise px-5 py-[18px]" style={delay(100)}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-[15px] font-bold text-ink">Resolved to</h2>
              {preview && (needsConfirmation
                ? <MicroPill tone="amber" className="!normal-case !tracking-normal !text-[11px]">Needs confirmation</MicroPill>
                : <MicroPill tone="green" className="!normal-case !tracking-normal !text-[11px]">Rule-based preview · all editable</MicroPill>)}
            </div>

            {preview ? (
              <ResolvedPreviewRows preview={preview} accounts={accounts} />
            ) : (
              <p className="mt-3 text-[13px] leading-6 text-muted">
                Start writing. Memoire reads the customer, the person, the next step and its date as you type - on this
                device, by rule.
              </p>
            )}

            <div className="mt-3.5">
              <CaptureScopePanel
                scope={activeScope}
                resolution={resolvedScope.resolution}
                corrected={scopeCorrected}
                onChoose={chooseScope}
                leadDraft={leadDraft}
                onLeadDraftChange={setLeadDraft}
                needSentences={leadNeedSentences}
              />
            </div>

            {preview && (
              <details className="group mt-3.5 rounded-[13px] bg-tint-blue-bg" open={needsConfirmation || parsedNothing}>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
                  <span>
                    <span className="block text-[11px] font-bold uppercase tracking-[0.12em] text-tint-blue-ink">Confirm and correct</span>
                    <span className="mt-0.5 block text-xs text-tint-blue-ink">This reviewed structured draft is exactly what Save Activity will store.</span>
                  </span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-tint-blue-ink transition-transform group-open:rotate-180" aria-hidden="true" />
                </summary>
                <div className="px-4 pb-4">
                  <UnparsedNoteNotice show={parsedNothing} />
                  <StructuredPreviewEditor preview={preview} onChange={updateDraft} accountSuggestions={accountNameSuggestions} opportunitySuggestions={opportunityNameSuggestions} />
                  {opportunities.length > 0 && (
                    <PreviewOpportunitySuggestions preview={previewToRecord(preview)} opportunities={opportunities} />
                  )}
                </div>
              </details>
            )}

            <div className="mt-3.5">
              <LogToActivityChoice checked={logToActivity} onChange={setLogToActivity} />
            </div>
            {/* A trust property, not the hero of the workflow. The claim is
                unchanged and still on screen; it is the size of a footnote,
                which is what it is. The icon is a shield rather than a robot:
                the whole point of the sentence is that there is no robot. */}
            <p className="mt-3 flex items-start gap-1.5 text-xs leading-5 text-muted">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span><span className="font-bold text-tint-neutral-ink">On-device parsing.</span> Structured by rules on this device - nothing is sent to an AI service. Confirm or correct every field before saving.</span>
            </p>
            {message && (
              <p className={`mt-3 rounded-[13px] px-3 py-2 text-sm font-semibold ${
                saveState === 'saved' ? 'bg-tint-green-bg text-tint-green-ink' : 'bg-tint-amber-bg text-tint-amber-ink'
              }`}>
                {message}
              </p>
            )}
            {/* The bar carries Save from `sm` up. On a phone it has no room, so
                the button sits where the thumb already is. */}
            <button
              type="button"
              onClick={handleSave}
              disabled={saveState === 'saving' || !entitlement.canWrite}
              className={`${primaryPillClass} mt-3.5 w-full sm:hidden`}
            >
              {saveState === 'saving' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save Activity
            </button>
          </Panel>

          <GradientEdge className="animate-rise" innerClassName="px-[18px] py-4" style={delay(160)}>
            <div className="flex items-center gap-2">
              <Sparkles className="h-[15px] w-[15px] text-brand-blue" aria-hidden="true" />
              <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-brand-blue">What this changes</h3>
            </div>
            <ul className="mt-2.5 space-y-1.5">
              {composingConsequences.map((sentence) => (
                <li key={sentence} className="text-[13px] leading-[1.6] text-ink [text-wrap:pretty]">{sentence}</li>
              ))}
            </ul>
          </GradientEdge>
        </div>
      </section>
      )}

      {!reviewSet && captureMode === 'email' && (
      <section className="animate-rise rounded-panel bg-white p-5 shadow-panel">
        <div className="mb-4 flex items-start gap-3 rounded-lg border border-blue-100 bg-blue-50/60 p-3">
          <Mail className="mt-0.5 h-4 w-4 shrink-0 text-brand-blue" />
          <div>
            <p className="text-sm font-bold text-blue-950">Paste Email / Thread</p>
            <p className="mt-1 text-xs leading-5 text-blue-800">
              Memoire keeps source metadata, parses only a safe excerpt on this device, and routes this through the same confirm-and-correct flow. Calendar ingestion coming later; no Gmail, Calendar, Zalo, or CRM sync is added here.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_260px]">
          <div className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <label className="block">
                <span className="text-sm font-bold text-navy">Subject optional</span>
                <input
                  type="text"
                  value={emailForm.subject}
                  onChange={(event) => updateEmailForm({ subject: event.target.value })}
                  placeholder="e.g. Q2 renewal quote"
                  className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/10"
                />
              </label>
              <label className="block">
                <span className="text-sm font-bold text-navy">Sender optional</span>
                <input
                  type="text"
                  value={emailForm.sender}
                  onChange={(event) => updateEmailForm({ sender: event.target.value })}
                  placeholder="Name and address, as the mail client shows them"
                  className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/10"
                />
              </label>
              <label className="block">
                <span className="text-sm font-bold text-navy">Recipients optional</span>
                <input
                  type="text"
                  value={emailForm.recipients}
                  onChange={(event) => updateEmailForm({ recipients: event.target.value })}
                  placeholder="To / Cc copied from thread"
                  className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/10"
                />
              </label>
              <label className="block">
                <span className="text-sm font-bold text-navy">Source date optional</span>
                <input
                  type="date"
                  value={emailForm.sourceDate}
                  onChange={(event) => {
                    updateEmailForm({ sourceDate: event.target.value });
                    if (sanitizeBusinessDate(event.target.value)) setActivityDate(event.target.value);
                  }}
                  className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/10"
                />
              </label>
              <label className="block">
                <span className="text-sm font-bold text-navy">Account hint optional</span>
                <input
                  type="text"
                  value={emailForm.accountHint}
                  onChange={(event) => updateEmailForm({ accountHint: event.target.value })}
                  placeholder="Only if the thread is ambiguous"
                  list="capture-account-hint-list"
                  autoComplete="off"
                  className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/10"
                />
                {accountNameSuggestions.length > 0 && (
                  <datalist id="capture-account-hint-list">
                    {accountNameSuggestions.map((option) => <option key={option} value={option} />)}
                  </datalist>
                )}
              </label>
              <label className="block">
                <span className="text-sm font-bold text-navy">Opportunity hint optional</span>
                <input
                  type="text"
                  value={emailForm.opportunityHint}
                  onChange={(event) => updateEmailForm({ opportunityHint: event.target.value })}
                  placeholder="Existing deal/project only"
                  className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/10"
                />
              </label>
            </div>
            <label className="block">
              <span className="text-sm font-bold text-navy">Email/thread body</span>
              <textarea
                value={emailForm.body}
                onChange={(event) => updateEmailForm({ body: event.target.value })}
                placeholder="Paste the email or copied thread here. Memoire will extract account, contacts, next action, due date, timeline, risk, buying signal, and commercial evidence without inventing opportunity names."
                className="mt-2 min-h-[190px] w-full resize-y rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm leading-6 text-gray-900 outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/10"
              />
            </label>
          </div>

          <div className="space-y-4">
            <label className="block">
              <span className="text-sm font-bold text-navy">Source type</span>
              <select
                value={emailForm.sourceType}
                onChange={(event) => updateEmailForm({ sourceType: event.target.value as EmailThreadCaptureForm['sourceType'] })}
                className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/10"
              >
                <option value="pasted-email">Pasted email</option>
                <option value="pasted-thread">Pasted thread</option>
              </select>
            </label>
            <button
              type="button"
              onClick={handleSave}
              disabled={saveState === 'saving' || !entitlement.canWrite}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-navy px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saveState === 'saving' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save Reviewed Evidence
            </button>
            <LogToActivityChoice checked={logToActivity} onChange={setLogToActivity} />
            {/* Same footnote treatment as the note composer: a trust property
                stated once, quietly, beside the thing it is about. */}
            <p className="flex items-start gap-1.5 text-xs leading-5 text-gray-400">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span><span className="font-bold text-gray-500">On-device parsing.</span> Pasted emails are structured by rules on this device - nothing is sent to an AI service. Confirm or correct every field before saving.</span>
            </p>
            <div className="rounded-lg border border-amber-100 bg-amber-50 p-3 text-xs font-semibold leading-5 text-amber-800">
              Long thread guard: saved cards use structured evidence plus source excerpt/hash, not the full raw thread.
            </div>
            {message && (
              <p className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                saveState === 'saved' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
              }`}>
                {message}
              </p>
            )}
          </div>
        </div>

        {preview && (
          <div className="mt-5 rounded-lg border border-blue-100 bg-blue-50/60 p-4">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-brand-blue">Confirm and correct</p>
                <p className="mt-1 text-xs text-blue-800">This reviewed structured draft is exactly what Save Reviewed Evidence will store.</p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs font-bold">
                <span className="rounded-full bg-amber-100 px-2.5 py-1 text-amber-700">
                  Rule-based preview
                </span>
                <span className="rounded-full bg-white px-2.5 py-1 text-blue-700 ring-1 ring-blue-200">{emailSourceItem?.sourceLabel || 'Source aware'}</span>
                {needsConfirmation && <span className="rounded-full bg-white px-2.5 py-1 text-amber-700 ring-1 ring-amber-200">Needs confirmation</span>}
              </div>
            </div>
            <UnparsedNoteNotice show={parsedNothing} />
            <StructuredPreviewEditor preview={preview} onChange={updateDraft} accountSuggestions={accountNameSuggestions} opportunitySuggestions={opportunityNameSuggestions} />
            {opportunities.length > 0 && (
              <PreviewOpportunitySuggestions preview={previewToRecord(preview)} opportunities={opportunities} />
            )}
          </div>
        )}
      </section>
      )}

      {lastSavedActivity && lastSavedActivity.linkStatus !== 'Ignored' && !activeCaptureText.trim()
        && (captureMode !== 'quick' || (!quickForm.whatHappened.trim() && !quickForm.nextAction.trim()
          && quickForm.accountName === lastSavedActivity.accountName)) && (
        <ActivityOpportunityLinkPanel
          activity={lastSavedActivity}
          opportunities={opportunities}
          onLink={(opportunity, applyUpdates, updateSuggestion) => handleLinkActivity(lastSavedActivity, opportunity, applyUpdates, updateSuggestion)}
          onIgnore={() => handleIgnoreActivityLink(lastSavedActivity)}
          onUnlink={() => handleUnlinkActivity(lastSavedActivity)}
        />
      )}

      {currentPlanFeedback && (
        <div role="status" className="rounded-panel bg-tint-blue-bg px-4 py-3 text-sm text-tint-blue-ink">
          <p>{{
            saving: 'Saving Plan completion…',
            pending: 'Plan completion saved on this device, waiting for workspace confirmation.',
            confirmed: 'Plan completion confirmed.',
            conflict: 'The Activity link could not be confirmed. Review the latest item in Plan.',
            failed: 'Could not save the completion to this device. Free storage and try again.',
          }[currentPlanFeedback.status]}</p>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 font-semibold underline">
            <Link to={currentPlanFeedback.status === 'confirmed'
              ? planItemHref(currentPlanFeedback.planId, currentPlanFeedback.date)
              : `/app/timeline?view=upcoming&date=${encodeURIComponent(currentPlanFeedback.date)}`}>Review in Plan</Link>
            {currentPlanFeedback.status === 'confirmed' && (
              <Link to={`/app/timeline?view=history&activityId=${encodeURIComponent(currentPlanFeedback.activityId)}`}>View linked activity</Link>
            )}
          </div>
        </div>
      )}

      {lastSavedActivity && !planCloseDismissed && (planScheduledEntries.length > 0 || closablePlanItems.length > 0) && (
        <section className="rounded-panel bg-tint-green-bg px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-emerald-600" />
              <p className="text-sm font-bold text-emerald-950">Your plan is in step</p>
            </div>
            <button
              type="button"
              onClick={() => setPlanCloseDismissed(true)}
              className="rounded-full p-1 text-emerald-400 hover:bg-emerald-100 hover:text-emerald-700"
              aria-label="Dismiss plan sync"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {planScheduledEntries.length > 0 && (
            <div className="mt-2">
              <p className="text-xs leading-6 text-emerald-800">
                Added to your <Link to="/app/timeline?view=upcoming" className="font-bold underline hover:text-emerald-950">Plan</Link> automatically — you wrote it once, it landed on the day:
              </p>
              <ul className="mt-1 space-y-1">
                {planScheduledEntries.map((entry, index) => (
                  <li key={`${entry.dueDate}-${entry.label}-${index}`} className="flex items-center gap-2 text-xs text-emerald-900">
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                      {entry.weekdayLabel.slice(0, 3)} {entry.dueDateLabel}
                    </span>
                    <span className="font-medium">{entry.label}</span>
                    {entry.overdue && <span className="rounded bg-red-50 px-1 py-0.5 text-[10px] font-bold text-red-700">Overdue</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {closablePlanItems.length > 0 && (
            <div className="mt-3 border-t border-emerald-100 pt-3">
              <p className="text-xs leading-6 text-emerald-800">
                This touch looks like it closed something you had planned. Tick it off here — no need to hunt for it on the board:
              </p>
              <ul className="mt-1.5 space-y-1.5">
                {closablePlanItems.map((closable) => (
                  <li key={closableKey(closable.item)} className="flex flex-col gap-2 rounded-lg bg-white px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-gray-900">
                        <span className="mr-1 rounded bg-emerald-50 px-1 py-0.5 text-[10px] font-bold text-emerald-700">{closable.item.tag}</span>
                        {closable.item.label}
                      </p>
                      <p className="mt-0.5 text-[11px] text-gray-500">{closable.reason}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleMarkPlanItemDone(closable.item)}
                      className="shrink-0 rounded-full bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                    >
                      Mark done
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {quoteStateSuggestions.length > 0 && (
        <section className="rounded-panel bg-white px-5 py-4 shadow-panel">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-brand-blue" />
            <p className="text-sm font-bold text-navy">A quote on this account can move on</p>
          </div>
          <p className="mt-0.5 text-xs text-gray-500">Nothing changes until you confirm.</p>
          <div className="mt-3 space-y-2">
            {quoteStateSuggestions.map((suggestion) => (
              <CaptureSpotRow
                key={`${suggestion.quoteRecordId}:${suggestion.kind}`}
                tone="emerald"
                tag="Quote"
                title={suggestion.actionLabel}
                detail={`${suggestion.reason} Quote: ${suggestion.quoteLabel}`}
                actionLabel={suggestion.actionLabel}
                onAct={() => applyQuoteStateSuggestion(suggestion)}
                onIgnore={() => setDismissedQuoteSuggestions((current) => [...current, `${suggestion.quoteRecordId}:${suggestion.kind}`])}
              />
            ))}
          </div>
        </section>
      )}

      {quoteSuggestionMessage && (
        <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-100">{quoteSuggestionMessage}</p>
      )}

      <section className="rounded-panel bg-white p-5 shadow-panel">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-lg font-bold text-navy">Capture Learning Memory</h2>
            <p className="mt-1 text-sm text-gray-500">Local suggestions learned from fields you corrected before saving.</p>
          </div>
          {(captureCorrections.length > 0 || accountAliases.length > 0) && (
            <button
              type="button"
              onClick={() => {
                clearLocalCaptureCorrectionMemory(user?.id);
                setCaptureCorrections([]);
                setAccountAliases([]);
              }}
              className="rounded-full border border-red-200 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-50"
            >
              Clear all local memory
            </button>
          )}
        </div>

        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-gray-500">Account aliases</p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              {/* A placeholder is not a label: it is gone the moment there is a
                  value in the box, and a screen reader announces these two as
                  "edit text, blank" either way. */}
              <input aria-label="Alias" value={newAlias} onChange={(event) => setNewAlias(event.target.value)} placeholder="Alias, e.g. PME" className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm" />
              <input aria-label="Canonical account name" value={newAliasAccount} onChange={(event) => setNewAliasAccount(event.target.value)} placeholder="Canonical account" className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm" />
              <button type="button" onClick={handleAddAlias} disabled={!newAlias.trim() || !newAliasAccount.trim()} className="rounded-full bg-navy px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Add</button>
            </div>
            <div className="mt-3 space-y-2">
              {accountAliases.length === 0 ? <p className="text-sm text-gray-500">No aliases learned yet.</p> : accountAliases.slice(0, 10).map((alias) => (
                <div key={alias.id} className="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2 text-sm">
                  <span><strong>{alias.alias}</strong> → {alias.canonicalAccountName}</span>
                  <button type="button" onClick={() => setAccountAliases(deleteCaptureAccountAlias(alias.id, user?.id))} className="text-xs font-bold text-red-700">Delete</button>
                </div>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-gray-500">Recent corrections</p>
            <div className="mt-2 space-y-2">
              {captureCorrections.length === 0 ? <p className="text-sm text-gray-500">No corrections recorded yet.</p> : captureCorrections.slice(0, 10).map((correction) => (
                <div key={correction.id} className="rounded-lg bg-gray-50 px-3 py-2 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <p><strong>{correction.fieldName}</strong>: {correction.originalValue || 'Blank'} → {correction.correctedValue || 'Blank'}</p>
                    <button type="button" onClick={() => setCaptureCorrections(deleteCaptureCorrection(correction.id, user?.id))} className="shrink-0 text-xs font-bold text-red-700">Delete</button>
                  </div>
                  <p className="mt-1 text-xs text-gray-500">{correction.source} · {new Date(correction.createdAt).toLocaleDateString()}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-panel bg-white p-5 shadow-panel">
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-bold text-navy">Just captured</h2>
            <p className="mt-1 text-sm text-gray-500">Your last few touches, to confirm they landed. The whole ledger lives on Activity.</p>
          </div>
          <button
            type="button"
            onClick={refreshActivities}
            className="rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 hover:bg-gray-50"
          >
            Refresh
          </button>
        </div>

        {loadingActivities ? (
          <div className="rounded-lg border border-gray-100 bg-gray-50 p-6 text-sm font-semibold text-gray-500">
            Loading activities...
          </div>
        ) : activities.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-8 text-center">
            <Clipboard className="mx-auto h-6 w-6 text-gray-400" />
            <p className="mt-3 text-sm font-bold text-navy">No activities captured yet.</p>
            <p className="mt-1 text-sm text-gray-500">
              Try: "Met the buyer today. Need to clarify the tender timeline next week."
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Only the most recent few - the whole ledger is the Activity page's
                job, so Capture stays a place to capture rather than a second
                timeline scrolling on forever. */}
            {activities.slice(0, RECENT_CAPTURE_LIMIT).map((activity) => (
              <ActivityCard
                key={activity.id}
                activity={activity}
                copied={copiedId === activity.id}
                onCopy={() => handleCopy(activity)}
                onDelete={() => handleDelete(activity)}
              />
            ))}
            {/* Activity is `/app/activity`. This link said "in Activity" and
                went to `/app/timeline`, which the navigation calls Plan - so an
                operator checking that their capture had reached Activity was
                sent to a different page and reasonably concluded it had not.
                One destination, named the way the rail names it. */}
            <Link
              to="/app/activity"
              className="flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50/60 px-4 py-2.5 text-sm font-bold text-brand-blue hover:bg-gray-50"
            >
              {activities.length > RECENT_CAPTURE_LIMIT
                ? `See all ${activities.length} in Activity`
                : 'Open Activity'}
            </Link>
          </div>
        )}
      </section>
    </PageContainer>
  );
}

/**
 * The one decision Capture asks the operator to make about a note, and the
 * answer it assumes.
 *
 * Ticked by default because a capture *is* an activity - that is the whole
 * shape of the product, and asking permission every time to do the obvious
 * thing would be the same mistake as an opt-in save button. The unticked case
 * is real and narrow: notes to yourself, a thought about a supplier, the thing
 * typed here because this was the nearest text box. Those still save; they just
 * stop counting as work done for a customer.
 */
function LogToActivityChoice({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <div className={`rounded-[13px] px-3 py-2.5 ${checked ? 'bg-tint-neutral-bg' : 'bg-tint-amber-bg'}`}>
      <label className="flex cursor-pointer items-start gap-2">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0"
        />
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 text-xs font-bold text-gray-700">
            <NotebookPen className="h-3.5 w-3.5 shrink-0 text-brand-blue" />
            Log this to Activity
          </span>
          <span className="mt-0.5 block text-[11px] leading-4 text-gray-500">
            {checked
              ? 'Counts as work done, on Activity and in every figure derived from it.'
              : 'Saved and listed here, but kept out of Activity and out of every figure it feeds.'}
          </span>
        </span>
      </label>
    </div>
  );
}

function QuickCapturePanel({
  form,
  templates,
  selectedTemplateId,
  saveState,
  message,
  logToActivity,
  onLogToActivityChange,
  onTemplateSelect,
  onChange,
  onSave,
  accountSuggestions,
  opportunityRecords,
}: {
  logToActivity: boolean;
  onLogToActivityChange: (next: boolean) => void;
  form: QuickCaptureForm;
  templates: typeof quickTemplates;
  selectedTemplateId: string;
  saveState: SaveState;
  message: string;
  onTemplateSelect: (templateId: string) => void;
  onChange: (form: QuickCaptureForm) => void;
  onSave: () => void;
  accountSuggestions?: string[];
  opportunityRecords?: CrmLiteOpportunity[];
}) {
  const template = quickTemplates.find((item) => item.id === selectedTemplateId) || quickTemplates[0];
  const update = <Key extends keyof QuickCaptureForm>(key: Key, value: QuickCaptureForm[Key]) => {
    onChange({ ...form, [key]: value });
  };
  const dictation = useSpeechDictation((chunk) => {
    onChange({
      ...form,
      whatHappened: form.whatHappened.trim() ? `${form.whatHappened.trimEnd()} ${chunk}` : chunk,
    });
  });

  // Live typeahead over the workspace: type a few letters and the customer or
  // deal is one click away, diacritic-insensitive - "dp" finds "DP Lab",
  // "euvi" finds "Euvipharm". Picking a deal fills its account in too, so a
  // 30-second capture lands already linked instead of as loose text.
  const accountOptions = useMemo(() => {
    const query = normalizeEntityName(form.accountName);
    return (accountSuggestions || [])
      .filter((name) => !query || normalizeEntityName(name).includes(query))
      .filter((name) => normalizeEntityName(name) !== query)
      .slice(0, 6)
      .map((name) => ({
        key: `account-${name}`,
        primary: name,
        onPick: () => onChange({ ...form, accountName: name }),
      }));
  }, [accountSuggestions, form, onChange]);

  const opportunityOptions = useMemo(() => {
    const account = normalizeEntityName(form.accountName);
    const query = normalizeEntityName(form.opportunityName);
    return (opportunityRecords || [])
      .filter((opportunity) => opportunity.status === 'Active')
      .filter((opportunity) => !account || normalizeEntityName(opportunity.accountName).includes(account))
      .filter((opportunity) => !query
        || normalizeEntityName(`${opportunity.opportunityName} ${opportunity.accountName}`).includes(query))
      .filter((opportunity) => normalizeEntityName(opportunity.opportunityName) !== query)
      .slice(0, 6)
      .map((opportunity) => ({
        key: opportunity.id,
        primary: opportunity.opportunityName || 'Untitled deal',
        secondary: opportunity.accountName,
        onPick: () => onChange({
          ...form,
          opportunityName: opportunity.opportunityName,
          accountName: form.accountName.trim() ? form.accountName : opportunity.accountName,
        }),
      }));
  }, [form, onChange, opportunityRecords]);

  return (
    <section className="animate-rise rounded-panel bg-white p-5 shadow-panel">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <NotebookPen className="h-4 w-4 text-emerald-700" />
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-700">Quick Capture</p>
          </div>
          <h2 className="mt-2 text-xl font-bold text-navy">30-second sales update</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-emerald-900/75">
            Use this immediately after a meeting, dealer call, proposal, objection, or procurement update. It saves as a normal sales activity.
          </p>
        </div>
        <div className="w-full shrink-0 space-y-2 sm:w-[280px]">
          <button
            type="button"
            onClick={onSave}
            disabled={saveState === 'saving'}
            className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-navy px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saveState === 'saving' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save Quick Capture
          </button>
          <LogToActivityChoice checked={logToActivity} onChange={onLogToActivityChange} />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {templates.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onTemplateSelect(item.id)}
            className={`rounded-full border px-3 py-1.5 text-xs font-bold ${
              selectedTemplateId === item.id
                ? 'border-emerald-600 bg-emerald-600 text-white'
                : 'border-emerald-200 bg-white text-emerald-800 hover:bg-emerald-50'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
        <SuggestInput
          tone="emerald"
          label="Account"
          value={form.accountName}
          placeholder="Your customer's company"
          onChange={(value) => update('accountName', value)}
          options={accountOptions}
        />
        <SuggestInput
          tone="emerald"
          label="Opportunity optional"
          value={form.opportunityName}
          placeholder="Deal or project name"
          onChange={(value) => update('opportunityName', value)}
          options={opportunityOptions}
        />
        <QuickSelect label="Interaction type" value={form.interactionType} options={quickInteractionTypes} onChange={(value) => update('interactionType', value as QuickInteractionType)} />
        <QuickSelect label="Signal type" value={form.signalType} options={quickSignalTypes} onChange={(value) => update('signalType', value as QuickSignalType)} />
        {/* Sits beside interaction type rather than inside it: "Technical
            discussion" is the subject and says nothing about whether it took a
            day of driving or twenty minutes on a screen. "Not stated" is a real
            answer and stays the default. */}
        <QuickSelect
          label="How optional"
          value={form.activityChannel || NOT_STATED_CHANNEL}
          options={[NOT_STATED_CHANNEL, ...ACTIVITY_CHANNEL_VALUES]}
          onChange={(value) => update('activityChannel', value === NOT_STATED_CHANNEL ? '' : (value as ActivityChannel))}
        />
        <QuickInput label="Activity date" type="date" value={form.activityDate} placeholder="" onChange={(value) => update('activityDate', value)} />
        <QuickInput label="Due date optional" type="date" value={form.dueDate} placeholder="" onChange={(value) => update('dueDate', value)} />
        <QuickTextArea
          label="What happened?"
          value={form.whatHappened}
          placeholder={template.whatHappenedPrompt}
          onChange={(value) => update('whatHappened', value)}
          trailing={dictation.supported ? (
            <button
              type="button"
              onClick={(event) => {
                event.preventDefault();
                if (dictation.listening) dictation.stop();
                else dictation.start();
              }}
              aria-label={dictation.listening ? 'Stop dictation' : 'Dictate update'}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${
                dictation.listening
                  ? 'bg-red-50 text-red-700 ring-red-200'
                  : 'bg-white text-emerald-800 ring-emerald-200 hover:bg-emerald-50'
              }`}
            >
              {dictation.listening ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
              {dictation.listening ? 'Stop' : 'Dictate'}
            </button>
          ) : undefined}
        />
        <QuickTextArea
          label="Next action"
          value={form.nextAction}
          placeholder={template.nextActionPrompt}
          onChange={(value) => update('nextAction', value)}
        />
      </div>

      {message && (
        <p className={`mt-4 rounded-lg px-3 py-2 text-sm font-semibold ${
          saveState === 'saved' ? 'bg-white text-emerald-700 ring-1 ring-emerald-100' : 'bg-white text-amber-700 ring-1 ring-amber-100'
        }`}>
          {message}
        </p>
      )}
    </section>
  );
}

function QuickInput({
  label,
  value,
  placeholder,
  type = 'text',
  onChange,
  suggestions,
}: {
  label: string;
  value: string;
  placeholder: string;
  type?: string;
  onChange: (value: string) => void;
  suggestions?: string[];
}) {
  const listId = useId();
  const hasSuggestions = Boolean(suggestions && suggestions.length);
  return (
    <label className="block rounded-lg bg-white px-3 py-2 ring-1 ring-emerald-100">
      <span className="text-xs font-bold uppercase tracking-wide text-emerald-700">{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        list={hasSuggestions ? listId : undefined}
        autoComplete="off"
        className="mt-1 w-full bg-transparent text-sm font-semibold text-emerald-950 outline-none placeholder:text-emerald-300"
      />
      {hasSuggestions && (
        <datalist id={listId}>
          {suggestions!.map((option) => <option key={option} value={option} />)}
        </datalist>
      )}
    </label>
  );
}

/**
 * A text field with a live dropdown over the workspace's own records - the
 * quick-capture answer to "does it suggest accounts and deals?". Unlike the
 * native datalist (invisible until the exact prefix matches, and blind to
 * Vietnamese diacritics), this one is always one keystroke away and matches
 * anywhere in the name.
 */
function QuickSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="block rounded-lg bg-white px-3 py-2 ring-1 ring-emerald-100">
      <span className="text-xs font-bold uppercase tracking-wide text-emerald-700">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 w-full bg-transparent text-sm font-semibold text-emerald-950 outline-none"
      >
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  );
}

function QuickTextArea({
  label,
  value,
  placeholder,
  onChange,
  trailing,
}: {
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  trailing?: ReactNode;
}) {
  return (
    <label className="block rounded-lg bg-white px-3 py-2 ring-1 ring-emerald-100 md:col-span-2">
      <span className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wide text-emerald-700">{label}</span>
        {trailing}
      </span>
      <textarea
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        rows={3}
        className="mt-1 w-full resize-y bg-transparent text-sm font-semibold leading-6 text-emerald-950 outline-none placeholder:text-emerald-300"
      />
    </label>
  );
}

/**
 * Says the rules read nothing, instead of showing eight rows of "Not captured".
 *
 * The parser is written around English sentence shapes - "Called X at Y",
 * "need to send the quote by Friday". A note in any other language comes back
 * empty, and the panel then presents that as a grid of blank fields under a
 * heading claiming the note has been structured. The operator cannot tell
 * whether the product failed, their note was wrong, or nothing was there.
 *
 * The note itself is never at risk: it is stored verbatim either way. What is
 * missing is only the structure, and the fields below are how it gets added.
 */
function UnparsedNoteNotice({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
      <p className="text-xs font-bold text-amber-900">Nothing could be read out of this note.</p>
      <p className="mt-0.5 text-xs leading-5 text-amber-900">
        The parsing rules recognise English sentence patterns, so a note written another way comes back
        empty. Your note is saved exactly as typed — fill in the customer and the next step below and it
        counts the same as one Memoire read for itself.
      </p>
    </div>
  );
}

function StructuredPreviewEditor({
  preview,
  onChange,
  accountSuggestions,
  opportunitySuggestions,
}: {
  preview: ClassifiedSalesActivity;
  onChange: <Key extends keyof ClassifiedSalesActivity>(key: Key, value: ClassifiedSalesActivity[Key]) => void;
  accountSuggestions?: string[];
  opportunitySuggestions?: string[];
}) {
  const depth = assessCaptureDepth(preview);

  return (
    <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
      {/* A nudge, never a block. A capture refused for being short is a capture
          that does not happen, and an empty ledger is worse than a thin one.
          Only fires when the note is short *and* the rules read nothing out of
          it - eleven words naming a person and a date is a complete record. */}
      {depth.thin && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold leading-5 text-amber-900 ring-1 ring-amber-100 md:col-span-2">
          {depth.hint}
        </p>
      )}
      <div className="rounded-lg bg-white px-3 py-2 ring-1 ring-blue-100">
        <span className="text-xs font-bold uppercase tracking-wide text-blue-500">Source</span>
        <p className="mt-1 text-sm font-semibold text-blue-950">Rule-based · {depth.words} words</p>
      </div>
      <label className="block rounded-lg bg-white px-3 py-2 ring-1 ring-blue-100">
        <span className="text-xs font-bold uppercase tracking-wide text-blue-500">Type</span>
        <select
          value={preview.activityType}
          onChange={(event) => onChange('activityType', event.target.value as SalesActivityType)}
          className="mt-1 w-full bg-transparent text-sm font-semibold text-blue-950 outline-none"
        >
          {activityTypes.map((type) => <option key={type} value={type}>{type}</option>)}
        </select>
      </label>
      {/* "Type" says what the touch was about; "How" says where the operator
          was. Two fields because they are independent - a demo can be on-site
          or on a screen - and because "Out of office" has to be sayable at all.
          Pre-filled from the note when the rules recognised a word for it, and
          left blank rather than defaulted when they did not. */}
      <label className="block rounded-lg bg-white px-3 py-2 ring-1 ring-blue-100 md:col-span-2">
        <span className="text-xs font-bold uppercase tracking-wide text-blue-500">How</span>
        <select
          value={preview.activityChannel || ''}
          onChange={(event) => onChange('activityChannel', (event.target.value || '') as ActivityChannel | '')}
          className="mt-1 w-full bg-transparent text-sm font-semibold text-blue-950 outline-none"
        >
          <option value="">Not stated</option>
          {ACTIVITY_CHANNELS.map((spec) => (
            <option key={spec.channel} value={spec.channel}>{spec.channel}</option>
          ))}
        </select>
        <p className="mt-0.5 text-xs font-medium text-blue-500">
          {activityChannelSpec(preview.activityChannel)?.hint || 'Optional. A visit, a call, a screen, or a day you were not selling.'}
        </p>
      </label>
      <PreviewInput label="Account" value={preview.accountName} placeholder="Not captured" onChange={(value) => onChange('accountName', value)} suggestions={accountSuggestions} />
      <PreviewInput label="Opportunity" value={preview.opportunityName} placeholder="Not captured" onChange={(value) => onChange('opportunityName', value)} suggestions={opportunitySuggestions} />
      <PreviewInput label="Contact" value={preview.contactName || ''} placeholder="Not captured" onChange={(value) => onChange('contactName', value)} />
      <PreviewInput label="Stakeholder" value={preview.stakeholderName || ''} placeholder="Not captured" onChange={(value) => onChange('stakeholderName', value)} />
      <PreviewInput label="Stakeholder role" value={preview.stakeholderRole || ''} placeholder="Optional role" onChange={(value) => onChange('stakeholderRole', value)} />
      <PreviewInput label="Due date" value={preview.dueDate} placeholder="YYYY-MM-DD" onChange={(value) => onChange('dueDate', value)} />
      <PreviewTextArea label="Summary" value={preview.summary} onChange={(value) => onChange('summary', value)} />
      <PreviewTextArea label="Next action" value={preview.nextAction} onChange={(value) => onChange('nextAction', value)} />
      {preview.nextActions && preview.nextActions.length > 0 && (
        <div className="rounded-lg bg-white px-3 py-2 ring-1 ring-blue-100 md:col-span-2">
          <span className="text-xs font-bold uppercase tracking-wide text-blue-500">Next actions detected</span>
          <div className="mt-2 space-y-2">
            {preview.nextActions.map((action, index) => (
              <div key={`${action.title}-${index}`} className="rounded-md bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-950">
                {index + 1}. {action.title}
                {action.dueDate ? <span className="text-blue-700"> | Due {formatSafeBusinessDate(action.dueDate)}</span> : null}
              </div>
            ))}
          </div>
        </div>
      )}
      <PreviewInput
        label="Competitors"
        value={(preview.competitors || []).join(', ')}
        placeholder="e.g. Incumbent Vendor"
        onChange={(value) => onChange('competitors', parseList(value))}
      />
      <PreviewInput
        label="Buying signal"
        value={(preview.buyingSignals || []).join(', ')}
        placeholder="e.g. Budget approved"
        onChange={(value) => onChange('buyingSignals', parseList(value))}
      />
      <PreviewInput
        label="Risk / objection"
        value={(preview.risks || []).join(', ')}
        placeholder="e.g. Competitor still active"
        onChange={(value) => onChange('risks', parseList(value))}
      />
      <PreviewInput
        label="Timeline signal"
        value={(preview.timelineSignals || []).join(', ')}
        placeholder="e.g. Next quarter"
        onChange={(value) => onChange('timelineSignals', parseList(value))}
      />
      <PreviewInput
        label="Tags"
        value={preview.tags.join(', ')}
        placeholder="follow-up, risk-signal"
        onChange={(value) => onChange('tags', parseTags(value))}
      />
    </div>
  );
}

function PreviewInput({
  label,
  value,
  placeholder,
  onChange,
  suggestions,
}: {
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  suggestions?: string[];
}) {
  const listId = useId();
  const hasSuggestions = Boolean(suggestions && suggestions.length);
  return (
    <label className="block rounded-lg bg-white px-3 py-2 ring-1 ring-blue-100">
      <span className="text-xs font-bold uppercase tracking-wide text-blue-500">{label}</span>
      <input
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        list={hasSuggestions ? listId : undefined}
        autoComplete="off"
        className="mt-1 w-full bg-transparent text-sm font-semibold text-blue-950 outline-none placeholder:text-blue-300"
      />
      {hasSuggestions && (
        <datalist id={listId}>
          {suggestions!.map((option) => <option key={option} value={option} />)}
        </datalist>
      )}
    </label>
  );
}

function PreviewTextArea({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="block rounded-lg bg-white px-3 py-2 ring-1 ring-blue-100 md:col-span-2">
      <span className="text-xs font-bold uppercase tracking-wide text-blue-500">{label}</span>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={2}
        className="mt-1 w-full resize-y bg-transparent text-sm font-semibold leading-6 text-blue-950 outline-none"
      />
    </label>
  );
}

function ActivityCard({
  activity,
  copied,
  onCopy,
  onDelete,
}: {
  activity: SalesActivityRecord;
  copied: boolean;
  onCopy: () => void;
  onDelete: () => void;
}) {
  return (
    <article className="rounded-2xl bg-tint-neutral-bg p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-bold text-brand-blue">
              {activity.activityType}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-gray-50 px-2.5 py-1 text-xs font-bold text-gray-600">
              <CalendarDays className="h-3.5 w-3.5" />
              {formatSafeBusinessDate(activity.activityDate)}
            </span>
            <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${
              activity.storageMode === 'cloud' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
            }`}>
              {activity.storageMode === 'cloud' ? 'Cloud' : 'Local'}
            </span>
            {/* Said out loud on the card, because a capture that is deliberately
                not counted looks identical to one that is - and the operator who
                unticked the box three notes ago is exactly the person who needs
                reminding which of these Activity can see. */}
            {isExcludedFromActivityLedger(activity) && (
              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-700">
                Not in Activity
              </span>
            )}
          </div>
          <h3 className="mt-3 text-base font-bold text-navy">{activity.summary}</h3>
          <p className="mt-2 text-xs font-bold text-gray-500">
            Link: {activity.linkStatus === 'Linked'
              ? `${activity.linkedAccountName || 'Account'} / ${activity.linkedOpportunityName || 'Opportunity'}`
              : activity.linkStatus}
          </p>
          <div className="mt-3 grid grid-cols-1 gap-2 text-sm md:grid-cols-2">
            <ActivityFact label="Account" value={activity.linkedAccountName || activity.accountName || 'Not captured'} />
            <ActivityFact label="Opportunity" value={activity.linkedOpportunityName || activity.opportunityName || 'Not captured'} />
            <ActivityFact label="Contact" value={activity.contactName || activity.stakeholderName || 'Not captured'} />
            <ActivityFact label="Next action" value={activity.nextAction || 'Not captured'} />
            <ActivityFact label="Due date" value={formatSafeBusinessDate(activity.dueDate)} />
          </div>
          <ActivitySignals activity={activity} />
          {/* Tags are machine-made and can arrive as one unbroken token
              ("source-label:Pasted_email:_Orion_Pharma..."), which in a chip
              that could not wrap widened the whole document and left every page
              in the app scrolling sideways on a phone. */}
          {activity.tags.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {activity.tags.map((tag) => (
                <span key={tag} className="max-w-full break-all rounded-full bg-gray-100 px-2.5 py-1 text-xs font-bold text-gray-600">
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={onCopy}
            className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 hover:bg-gray-50"
          >
            <Copy className="h-3.5 w-3.5" />
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="inline-flex items-center gap-1.5 rounded-full border border-red-100 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        </div>
      </div>
    </article>
  );
}

function PreviewOpportunitySuggestions({ preview, opportunities }: { preview: SalesActivityRecord; opportunities: CrmLiteOpportunity[] }) {
  const suggestions = suggestOpportunityLinks(preview, opportunities);
  if (suggestions.length === 0) return null;

  return (
    <div className="mt-4 rounded-lg border border-blue-100 bg-white p-3">
      <p className="text-xs font-bold uppercase tracking-wide text-brand-blue">Likely opportunity links</p>
      <div className="mt-2 space-y-2">
        {suggestions.slice(0, 3).map((suggestion) => (
          <div key={suggestion.opportunity.id} className="rounded-lg bg-blue-50/70 px-3 py-2 text-sm">
            <p className="font-bold text-blue-950">{suggestion.opportunity.accountName} / {suggestion.opportunity.opportunityName}</p>
            <p className="mt-1 text-xs font-semibold text-blue-700">{suggestion.confidence} confidence | {suggestion.reason}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function previewToRecord(preview: ReturnType<typeof classifySalesActivity>): SalesActivityRecord {
  return {
    ...preview,
    id: 'preview',
    linkedOpportunityId: '',
    linkedOpportunityName: '',
    linkedAccountName: '',
    linkStatus: 'Unlinked',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    storageMode: 'local',
  };
}

function cloneClassifiedDraft(draft: ClassifiedSalesActivity): ClassifiedSalesActivity {
  return {
    ...draft,
    tags: [...draft.tags],
    competitors: [...(draft.competitors || [])],
    buyingSignals: [...(draft.buyingSignals || [])],
    risks: [...(draft.risks || [])],
    timelineSignals: [...(draft.timelineSignals || [])],
    nextActions: (draft.nextActions || []).map((action) => ({ ...action })),
  };
}

function parseTags(value: string) {
  return normalizeTags(value.split(','));
}

function parseList(value: string) {
  return Array.from(new Set(value.split(',').map((item) => item.trim()).filter(Boolean))).slice(0, 12);
}

function normalizeTags(tags: string[]) {
  return Array.from(new Set(tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))).slice(0, 8);
}

function ActivityFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-gray-50 px-3 py-2">
      <span className="text-xs font-bold uppercase tracking-wide text-gray-400">{label}</span>
      <p className="mt-1 font-semibold text-gray-800">{value}</p>
    </div>
  );
}

function ActivitySignals({ activity }: { activity: SalesActivityRecord }) {
  const rows = [
    { label: 'Competitors', values: activity.competitors || [] },
    { label: 'Buying signals', values: activity.buyingSignals || [] },
    { label: 'Risks', values: activity.risks || [] },
    { label: 'Timeline', values: activity.timelineSignals || [] },
  ].filter((row) => row.values.length > 0);

  if (rows.length === 0 && (!activity.nextActions || activity.nextActions.length === 0)) return null;

  return (
    <div className="mt-3 space-y-2">
      {activity.nextActions && activity.nextActions.length > 0 && (
        <div className="rounded-lg bg-gray-50 px-3 py-2">
          <span className="text-xs font-bold uppercase tracking-wide text-gray-400">Next actions</span>
          <ul className="mt-1 space-y-1 text-sm font-semibold text-gray-800">
            {activity.nextActions.map((action, index) => (
              <li key={`${action.title}-${index}`}>
                {index + 1}. {action.title}{action.dueDate ? ` | Due ${formatSafeBusinessDate(action.dueDate)}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      {rows.map((row) => (
        <div key={row.label} className="flex flex-wrap gap-2">
          <span className="text-xs font-bold uppercase tracking-wide text-gray-400">{row.label}</span>
          {row.values.map((value) => (
            <span key={value} className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-bold text-gray-700">
              {value}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function closableKey(item: PlanItem) {
  return item.derivedKey || item.id;
}

/**
 * One compact row in the "Memoire also spotted" group - a labelled extraction
 * with its confirm/ignore pair, so three kinds of side-suggestion read as one
 * scannable list rather than three full-width coloured cards.
 */
function CaptureSpotRow({
  tone,
  tag,
  title,
  detail,
  actionLabel,
  onAct,
  onIgnore,
}: {
  tone: 'blue' | 'emerald' | 'amber';
  tag: string;
  title: string;
  detail: string;
  actionLabel: string;
  onAct: () => void;
  onIgnore: () => void;
}) {
  const tagClass = {
    blue: 'bg-blue-50 text-brand-blue',
    emerald: 'bg-emerald-50 text-emerald-700',
    amber: 'bg-amber-50 text-amber-700',
  }[tone];
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-gray-100 bg-gray-50/60 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-xs font-semibold text-gray-900">
          <span className={`mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${tagClass}`}>{tag}</span>
          {title}
        </p>
        <p className="mt-0.5 text-[11px] leading-4 text-gray-500">{detail}</p>
      </div>
      <div className="flex shrink-0 gap-1.5">
        <button type="button" onClick={onAct} className="rounded-full bg-navy px-3 py-1.5 text-xs font-bold text-white hover:bg-navy/90">
          {actionLabel}
        </button>
        <button type="button" onClick={onIgnore} className="rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-600 hover:bg-gray-50">
          Ignore
        </button>
      </div>
    </div>
  );
}

function formatActivitySummary(activity: SalesActivityRecord) {
  return [
    `Activity: ${activity.activityType}`,
    `Date: ${formatSafeBusinessDate(activity.activityDate)}`,
    activity.accountName ? `Account: ${activity.accountName}` : '',
    activity.opportunityName ? `Opportunity: ${activity.opportunityName}` : '',
    `Summary: ${activity.summary}`,
    activity.nextAction ? `Next action: ${activity.nextAction}` : '',
    activity.dueDate ? `Due: ${formatSafeBusinessDate(activity.dueDate)}` : '',
    activity.contactName || activity.stakeholderName ? `Contact: ${activity.contactName || activity.stakeholderName}` : '',
    activity.competitors?.length ? `Competitors: ${activity.competitors.join(', ')}` : '',
    activity.buyingSignals?.length ? `Buying signals: ${activity.buyingSignals.join(', ')}` : '',
    activity.timelineSignals?.length ? `Timeline: ${activity.timelineSignals.join(', ')}` : '',
    activity.nextActions?.length ? `Next actions:\n${activity.nextActions.map((action, index) => `${index + 1}. ${action.title}${action.dueDate ? ` (${formatSafeBusinessDate(action.dueDate)})` : ''}`).join('\n')}` : '',
    activity.tags.length > 0 ? `Tags: ${activity.tags.join(', ')}` : '',
  ].filter(Boolean).join('\n');
}

function createInitialQuickCaptureForm(searchParams: URLSearchParams): QuickCaptureForm {
  return {
    accountName: searchParams.get('account') || '',
    opportunityName: searchParams.get('opportunity') || '',
    interactionType: 'Customer meeting',
    whatHappened: '',
    nextAction: '',
    dueDate: '',
    signalType: 'No major change',
    activityDate: getQueryDate(searchParams) || todayKey(),
    activityChannel: '',
  };
}

function createInitialEmailThreadCaptureForm(searchParams: URLSearchParams): EmailThreadCaptureForm {
  return {
    sourceType: 'pasted-email',
    subject: '',
    sender: '',
    recipients: '',
    body: '',
    sourceDate: getQueryDate(searchParams) || '',
    accountHint: searchParams.get('account') || '',
    opportunityHint: searchParams.get('opportunity') || '',
  };
}

function withCaptureSourceMetadata(activity: ClassifiedSalesActivity, sourceItem: IngestedSourceItem | null): ClassifiedSalesActivity {
  if (!sourceItem) return activity;
  return {
    ...activity,
    sourceType: sourceItem.sourceType,
    sourceLabel: sourceItem.sourceLabel,
    sourceTimestamp: sourceItem.sourceTimestamp,
    sourceHash: sourceItem.safeHash,
    originalExcerpt: sourceItem.originalExcerpt,
    tags: mergeSourceTags(activity.tags, sourceItem),
  };
}

function mergeSourceTags(tags: string[], sourceItem: IngestedSourceItem | null) {
  if (!sourceItem) return tags;
  return Array.from(new Set([
    ...tags.filter((tag) => !tag.startsWith('source:') && !tag.startsWith('source-label:') && !tag.startsWith('source-hash:')),
    ...buildIngestionSourceTags(sourceItem),
  ]));
}

function buildQuickCaptureActivity(form: QuickCaptureForm): ClassifiedSalesActivity | null {
  const accountName = form.accountName.trim();
  const whatHappened = form.whatHappened.trim();
  const nextAction = form.nextAction.trim();
  if (!accountName || (!whatHappened && !nextAction) || !isValidBusinessDate(form.activityDate)) return null;

  const activityType = quickInteractionToActivityType(form.interactionType);
  const dueDate = sanitizeBusinessDate(form.dueDate);
  const rawNote = [
    `${form.interactionType} - ${accountName}${form.opportunityName.trim() ? ` / ${form.opportunityName.trim()}` : ''}`,
    whatHappened ? `What happened: ${whatHappened}` : '',
    nextAction ? `Next action: ${nextAction}${dueDate ? ` by ${dueDate}` : ''}` : '',
    form.signalType !== 'No major change' ? `Signal: ${form.signalType}` : '',
  ].filter(Boolean).join('\n');

  return {
    accountName,
    opportunityName: form.opportunityName.trim(),
    contactName: '',
    stakeholderName: '',
    stakeholderRole: '',
    competitors: form.signalType === 'Competitor signal' ? ['Competitor signal captured'] : [],
    buyingSignals: form.signalType === 'Buying signal' ? ['Buying signal captured'] : [],
    risks: ['Risk signal', 'Objection', 'Competitor signal'].includes(form.signalType) ? [form.signalType] : [],
    timelineSignals: ['Timeline update', 'Procurement signal'].includes(form.signalType) ? [form.signalType] : [],
    nextActions: nextAction ? [{
      title: nextAction,
      ...(dueDate ? { dueDate } : {}),
      sourceText: nextAction,
    }] : [],
    activityType,
    // What the operator picked wins. Only when they left it alone do the rules
    // read the sentence, so a note saying "cold called them" is not filed as a
    // plain phone call just because nobody touched the dropdown.
    activityChannel: form.activityChannel || inferActivityChannel(`${form.interactionType} ${whatHappened}`),
    summary: whatHappened || nextAction,
    nextAction,
    dueDate,
    tags: normalizeTags(['quick-capture', form.interactionType, form.signalType]),
    rawNote,
    activityDate: sanitizeBusinessDate(form.activityDate),
    sourceType: 'quick-capture',
    sourceLabel: `Quick capture: ${form.interactionType}`,
    sourceTimestamp: sanitizeBusinessDate(form.activityDate),
    sourceHash: '',
    originalExcerpt: rawNote.slice(0, 600),
  };
}

/**
 * What the operator is told after a quick capture, including the one thing the
 * confirmation used to leave out.
 *
 * A next action with no date is recorded on the touch and shown in Activity,
 * and then nothing ever asks for it again: `derivePlanCommitments` only makes a
 * commitment out of a *dated* promise, on the deliberate principle that a
 * promise the product can watch is one with a day on it. That principle is
 * sound and this is the gap it leaves - the operator types "Send the TDS", the
 * app says "saved", and the plan panel one click away says "nothing is promised
 * right now".
 *
 * For a product whose whole claim is that nothing goes silent, saying "saved"
 * and stopping is the wrong half of the truth. So the confirmation names it,
 * and says the one thing that fixes it.
 */
function describeQuickCaptureSave(
  mode: 'local' | 'cloud',
  activity: ClassifiedSalesActivity,
): string {
  const saved = mode === 'cloud' ? 'Quick capture synced to your account.' : 'Quick capture saved locally.';
  const hasNextAction = Boolean((activity.nextAction || '').trim());
  const hasDate = Boolean((activity.dueDate || '').trim());
  if (!hasNextAction || hasDate) return saved;
  return `${saved} Your next step has no date, so it is on this touch but nothing will chase it - give it a due date and it lands on your plan.`;
}

function quickInteractionToActivityType(interactionType: QuickInteractionType): SalesActivityType {
  if (interactionType === 'Payment / invoice update') return 'Payment / invoice';
  if (interactionType === 'Delivery update') return 'Delivery / fulfillment';
  if (interactionType === 'Partnership discussion') return 'Partnership';
  if (interactionType === 'Content published') return 'Marketing / content';
  if (interactionType === 'Experiment / learning') return 'Learning / research';
  if (interactionType === 'Business decision') return 'Internal coordination';
  if (interactionType === 'Proposal sent') return 'Quote / proposal';
  if (interactionType === 'Objection received') return 'Objection handling';
  if (interactionType === 'Procurement update') return 'Tender / procurement';
  if (interactionType === 'Technical discussion') return 'Demo / technical discussion';
  if (interactionType === 'Internal review') return 'Internal coordination';
  if (interactionType === 'Follow-up') return 'Follow-up';
  return 'Customer meeting';
}

function getQueryDate(searchParams: URLSearchParams) {
  const value = searchParams.get('date') || '';
  return sanitizeBusinessDate(value);
}

function todayKey() {
  return todayDateKey();
}

/**
 * Which commercial thread this note will be filed against.
 *
 * The whole design goal is that the seller reads this and thinks "yes, that is
 * the conversation I mean" - not "I need to tag this for analytics". So it sits
 * directly above Save, states the answer as a sentence, and offers correction
 * in one click rather than sending anybody to a linking panel afterwards.
 *
 * The four resolutions read differently on purpose. A guess presented in the
 * same voice as a certainty is how a product teaches people to stop reading it.
 */
function CaptureScopePanel({
  scope,
  resolution,
  corrected,
  onChoose,
  leadDraft,
  onLeadDraftChange,
  needSentences,
}: {
  scope: CommercialScope;
  resolution: CommercialScope['resolution'];
  corrected: boolean;
  onChoose: (opportunityId: string | null) => void;
  leadDraft: { enabled: boolean; source: LeadSource | ''; detail: string };
  onLeadDraftChange: (next: { enabled: boolean; source: LeadSource | ''; detail: string }) => void;
  /** What the note says they might need - becomes the lead's Evidence. */
  needSentences: string[];
}) {
  const [picking, setPicking] = useState(false);
  const sourceId = useId();
  const detailId = useId();

  if (!scope.accountName) return null;

  const needsChoice = resolution === 'multiple_matches' && !corrected;

  return (
    <div className={`rounded-[13px] p-3 ${needsChoice ? 'bg-tint-amber-bg' : 'bg-tint-neutral-bg'}`}>
      <div className="flex items-start gap-2">
        <LinkIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-blue" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-wide text-gray-500">Filing this under</p>
          <p className="mt-0.5 truncate text-sm font-bold text-navy">{scope.accountName}</p>
          {scope.opportunityId ? (
            <p className="truncate text-sm text-gray-700">↳ {scope.opportunityName}</p>
          ) : leadDraft.enabled ? (
            <p className="text-sm font-semibold text-tint-blue-ink">↳ A new lead, created when you save</p>
          ) : (
            <p className="text-sm text-gray-600">
              {needsChoice
                ? 'Several deals are open here — pick one, or leave it with the customer.'
                : 'The customer, not a specific deal.'}
            </p>
          )}
        </div>
      </div>

      {scope.candidates.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setPicking((open) => !open)}
            aria-expanded={picking}
            className="mt-2 text-xs font-bold text-brand-blue"
          >
            {picking ? 'Close' : scope.opportunityId ? 'Change deal' : 'Choose a deal'}
          </button>

          {picking && (
            <ul className="mt-2 space-y-1">
              {scope.candidates.map((candidate) => (
                <li key={candidate.opportunityId}>
                  <button
                    type="button"
                    onClick={() => { onChoose(candidate.opportunityId); setPicking(false); }}
                    className={`w-full rounded-md border px-2.5 py-1.5 text-left text-sm ${
                      candidate.opportunityId === scope.opportunityId
                        ? 'border-brand-blue bg-white font-bold text-navy'
                        : 'border-gray-200 bg-white text-gray-700'
                    }`}
                  >
                    <span className="block truncate">{candidate.opportunityName}</span>
                    {/* Closed deals are offered because post-sale work is real
                        work. They are never preselected, which is the part that
                        keeps a new interaction off a deal that is finished. */}
                    {!candidate.isOpen && (
                      <span className="text-[11px] text-gray-500">Closed — post-sale work only</span>
                    )}
                  </button>
                </li>
              ))}
              <li>
                <button
                  type="button"
                  onClick={() => { onChoose(null); setPicking(false); }}
                  className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-left text-sm text-gray-700"
                >
                  Keep it with the customer
                </button>
              </li>
            </ul>
          )}
        </>
      )}

      {/* The Capture -> Lead door. Offered whenever no deal is chosen, because
          that is exactly when a note can be the start of one - and only
          offered: nothing is created until the operator turns it on and saves. */}
      {!scope.opportunityId && (
        <div className="mt-3 border-t border-white/70 pt-3">
          <button
            type="button"
            aria-pressed={leadDraft.enabled}
            onClick={() => onLeadDraftChange({ ...leadDraft, enabled: !leadDraft.enabled })}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition ${
              leadDraft.enabled ? 'bg-brand-blue text-white' : 'bg-white text-brand-blue-dark ring-1 ring-line hover:ring-line-strong'
            }`}
          >
            {leadDraft.enabled ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : null}
            {leadDraft.enabled ? 'Creating as a lead' : 'Create as a lead'}
          </button>
          {!leadDraft.enabled && resolution === 'unresolved' && (
            <p className="mt-1.5 text-[11.5px] leading-4 text-gray-500">
              No open deal with {scope.accountName}. If this conversation could become one, save it as a lead.
            </p>
          )}
          {leadDraft.enabled && (
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label htmlFor={sourceId} className="block text-[11px] font-bold uppercase tracking-wide text-gray-500">Source</label>
                <select
                  id={sourceId}
                  value={leadDraft.source}
                  onChange={(event) => onLeadDraftChange({ ...leadDraft, source: event.target.value as LeadSource | '' })}
                  className="mt-1 w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/10"
                >
                  <option value="">Not stated</option>
                  {leadSources.map((source) => <option key={source} value={source}>{source}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor={detailId} className="block text-[11px] font-bold uppercase tracking-wide text-gray-500">Source detail</label>
                <input
                  id={detailId}
                  value={leadDraft.detail}
                  onChange={(event) => onLeadDraftChange({ ...leadDraft, detail: event.target.value })}
                  placeholder="The event or who referred"
                  className="mt-1 w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/10"
                />
              </div>
              <div className="rounded-lg bg-white px-3 py-2 sm:col-span-2">
                <p className="text-[11px] font-bold uppercase tracking-wide text-gray-500">Need, from your note</p>
                {needSentences.length > 0 ? (
                  <ul className="mt-1 space-y-0.5 text-[12.5px] leading-5 text-ink">
                    {needSentences.map((sentence) => <li key={sentence}>“{sentence}”</li>)}
                  </ul>
                ) : (
                  <p className="mt-1 text-[12.5px] leading-5 text-gray-500">
                    Nothing in the note says what they need yet - the lead will show Need as missing.
                  </p>
                )}
              </div>
              <p className="text-[11.5px] leading-4 text-gray-500 sm:col-span-2">
                The lead takes the customer, the next step and its date from the note, and these sentences as its evidence.
                The people and promises it names are proposed for you to accept after saving.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * What the rules read out of the note, as the rows the Daylight "Resolved to"
 * panel draws: the customer, the person, the next step and its day, the
 * signals. Read-only - the fields themselves are corrected in "Confirm and
 * correct" below, which writes the same draft these rows read.
 */
function ResolvedPreviewRows({ preview, accounts }: { preview: ClassifiedSalesActivity; accounts: AccountMemoryRecord[] }) {
  const accountName = (preview.accountName || '').trim();
  const known = accountName ? accounts.some((account) => sameAccount(account.accountName, accountName)) : false;
  const person = (preview.contactName || preview.stakeholderName || '').trim();
  const extraActions = Math.max(0, (preview.nextActions?.length || 0) - 1);
  const risks = [...(preview.risks || []), ...(preview.competitors || []).map((name) => `Competitor: ${name}`)];
  const buying = preview.buyingSignals || [];
  const timeline = preview.timelineSignals || [];

  return (
    <ul className="mt-3.5 flex flex-col gap-[9px]">
      <ResolvedRow
        ground="bg-tint-neutral-bg"
        tile={accountName ? <Monogram name={accountName} size={30} /> : <RowIcon className="bg-chip text-tint-neutral-ink"><Building2 className="h-[15px] w-[15px]" /></RowIcon>}
        title={accountName || 'No customer read yet'}
        detail={accountName ? (known ? 'Matched an existing account' : 'Not an account yet - saved as the name written') : 'Name the customer, or set it under Confirm and correct'}
        pill={<MicroPill tone="cyan">Customer</MicroPill>}
      />
      {person && (
        <ResolvedRow
          ground="bg-tint-neutral-bg"
          tile={<RowIcon style={{ background: 'linear-gradient(135deg,#7B1FA2,#C2185B)' }} className="font-display text-[11px] font-bold text-white">{monogramInitials(person)}</RowIcon>}
          title={preview.stakeholderRole ? `${person} — ${preview.stakeholderRole}` : person}
          detail="Named in the note"
          pill={<MicroPill tone="violet">Person</MicroPill>}
        />
      )}
      {preview.nextAction && (
        <ResolvedRow
          ground={preview.dueDate ? 'bg-tint-green-bg' : 'bg-tint-neutral-bg'}
          tile={<RowIcon className={preview.dueDate ? 'bg-tint-green-solid text-white' : 'bg-chip text-tint-neutral-ink'}><Clock className="h-[15px] w-[15px]" strokeWidth={2.4} /></RowIcon>}
          title={preview.nextAction}
          detail={preview.dueDate
            ? `Due ${formatSafeBusinessDate(preview.dueDate)} · lands on your Plan${extraActions > 0 ? ` · ${extraActions} more next ${extraActions === 1 ? 'step' : 'steps'}` : ''}`
            : 'No date read, so it stays off the Plan until it has one'}
          detailTone={preview.dueDate ? 'text-tint-green-ink' : 'text-tint-neutral-ink'}
          pill={<MicroPill tone="green" solid={Boolean(preview.dueDate)}>Next step</MicroPill>}
        />
      )}
      {risks.length > 0 && (
        <ResolvedRow
          ground="bg-tint-red-bg"
          tile={<RowIcon className="bg-tint-red-solid text-white"><AlertTriangle className="h-[15px] w-[15px]" strokeWidth={2.4} /></RowIcon>}
          title={risks.join('; ')}
          detail="A risk the deal carries from here"
          detailTone="text-tint-red-ink"
          pill={<MicroPill tone="red" solid>Risk</MicroPill>}
        />
      )}
      {(buying.length > 0 || timeline.length > 0) && (
        <ResolvedRow
          ground="bg-tint-amber-bg"
          tile={<RowIcon className="bg-tint-amber-solid text-white"><Sparkles className="h-[15px] w-[15px]" strokeWidth={2.4} /></RowIcon>}
          title={[...buying, ...timeline].join('; ')}
          detail={buying.length > 0 ? 'Buying signal' : 'Timeline signal'}
          detailTone="text-tint-amber-ink"
          pill={<MicroPill tone="amber">Signal</MicroPill>}
        />
      )}
      <ResolvedRow
        ground="bg-tint-neutral-bg"
        tile={<RowIcon className="bg-chip text-tint-neutral-ink"><NotebookPen className="h-[15px] w-[15px]" /></RowIcon>}
        title={preview.activityType}
        detail={preview.activityChannel ? preview.activityChannel : 'How it happened is not stated'}
        pill={<MicroPill tone="neutral">Touch</MicroPill>}
      />
    </ul>
  );
}

function ResolvedRow({
  ground,
  tile,
  title,
  detail,
  detailTone = 'text-tint-neutral-ink',
  pill,
}: {
  ground: string;
  tile: ReactNode;
  title: string;
  detail: string;
  detailTone?: string;
  pill: ReactNode;
}) {
  return (
    <li className={`flex items-center gap-3 rounded-xl px-[13px] py-[11px] ${ground}`}>
      {tile}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-ink" title={title}>{title}</span>
        <span className={`block text-[11.5px] ${detailTone}`}>{detail}</span>
      </span>
      {pill}
    </li>
  );
}

function RowIcon({ children, className = '', style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <span aria-hidden="true" className={`inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] ${className}`} style={style}>
      {children}
    </span>
  );
}
