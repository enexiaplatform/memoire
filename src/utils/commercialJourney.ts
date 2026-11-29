import type { ObjectionRecord } from '../services/objectionStore.ts';
import type { CrmLiteOpportunity } from '../services/opportunityStore.ts';
import type { QuoteRecord } from '../services/quoteStore.ts';
import type { SalesActivityRecord } from '../services/salesActivityStore.ts';
import { buildMoneyFlow, type MoneyFlowInput } from './moneyFlow.ts';
import { classifyOpportunitySilence } from './proactiveNudges.ts';
import { matchesOpportunityReference } from './accountIdentity.ts';
import { compareBusinessDateDesc,
  formatSafeBusinessDate, isValidBusinessDate, sanitizeBusinessDate, todayDateKey } from './safeDate.ts';

export const soloJourneyStages = ['Audience', 'Conversation', 'Offer', 'Sale', 'Fulfillment', 'Payment', 'Retention'] as const;

export type SoloJourneyStage = (typeof soloJourneyStages)[number];

export type CommercialJourneySnapshot = {
  position: string;
  positionSource: 'money-flow' | 'stage';
  soloPosition: SoloJourneyStage;
  retentionStatus: string | null;
  lastTouch: { date: string; summary: string } | null;
  daysQuiet: number | null;
  evidence: string;
  blocker: string;
  nextCommitment: { action: string; date: string } | null;
  moneyStatus: string;
  moneyReview: { label: string; href: string; suggestion: string | null } | null;
  riskStatus: string;
};

type JourneyInput = Pick<MoneyFlowInput, 'receivableRecords' | 'milestoneRecords'> & {
  opportunity: CrmLiteOpportunity;
  quotes: QuoteRecord[];
  activities: SalesActivityRecord[];
  objections: ObjectionRecord[];
  today?: string;
};

/**
 * The journey read-model (Commercial OS direction 7.3): where a deal sits
 * and why, derived entirely from existing state - stage, quote lifecycle,
 * captured touches, objections, commitments. No rigid pipeline is stored;
 * once a quote exists the money flow speaks for the journey tail
 * (Quoted -> PO -> Delivery -> Payment), otherwise the sales stage speaks
 * for the head. Renders the same for B2B and solo journeys because both
 * are just states over activities.
 */
export function buildCommercialJourneySnapshot(input: JourneyInput): CommercialJourneySnapshot {
  const today = sanitizeBusinessDate(input.today) || todayDateKey();
  const { opportunity } = input;

  const quotes = input.quotes.filter(quote => matchesOpportunityReference(opportunity, quote));
  const flow = buildMoneyFlow({ ...input, opportunities: [opportunity], quotes, today });
  const moneyThread = flow.threads.find(thread => thread.stage !== 'Opportunity') || null;
  const moneySource = moneyThread?.source;
  const collection = moneyThread?.stage === 'Pending payment' || moneyThread?.stage === 'Paid';
  const draft = moneyThread ? undefined : quotes.filter(quote => !quote.__deleted && quote.status === 'Draft')
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.id.localeCompare(b.id))[0];

  const activities = input.activities.filter(activity => activity.linkStatus !== 'Ignored'
    && isValidBusinessDate(activity.activityDate) && activity.activityDate <= today
    && matchesOpportunityReference(opportunity, { opportunityId: activity.linkedOpportunityId,
      accountName: activity.linkedAccountName || activity.accountName,
      opportunityName: activity.linkedOpportunityName || activity.opportunityName }));
  const silence = classifyOpportunitySilence(opportunity, activities, today);
  const lastTouchActivity = activities
    .sort((a, b) => compareBusinessDateDesc(a.activityDate, b.activityDate))[0] || null;

  const openObjection = input.objections
    .filter((objection) => objection.status === 'Open'
      && matchesOpportunityReference(opportunity, objection))
    .sort((a, b) => (a.impact === 'High' ? -1 : 1) - (b.impact === 'High' ? -1 : 1))[0] || null;

  const soloPosition = deriveSoloPosition(moneyThread?.stage || null, opportunity.stage);
  const retentionStatus = buildRetentionStatus(
    soloPosition,
    silence.daysQuiet,
    isValidBusinessDate(opportunity.nextActionDate),
  );

  return {
    position: moneyThread ? moneyThread.stage : opportunity.stage,
    positionSource: moneyThread ? 'money-flow' : 'stage',
    soloPosition,
    retentionStatus,
    lastTouch: lastTouchActivity
      ? { date: lastTouchActivity.activityDate, summary: lastTouchActivity.summary }
      : null,
    daysQuiet: silence.daysQuiet,
    evidence: opportunity.evidence || '',
    blocker: openObjection?.objectionText || opportunity.objectionDebt || '',
    nextCommitment: opportunity.nextAction || isValidBusinessDate(opportunity.nextActionDate)
      ? { action: opportunity.nextAction || 'Next action', date: opportunity.nextActionDate }
      : null,
    moneyStatus: moneyThread
      ? `${moneyThread.stage}${moneyThread.stuck ? ` - stuck: ${moneyThread.stuckReason}` : ''}`
      : draft ? 'Draft quotation' : 'No quote yet',
    moneyReview: moneySource && moneyThread ? {
      label: moneySource.kind === 'quote' ? 'Open quotation' : collection ? 'Open collection record' : 'Open order checkpoints',
      href: moneySource.kind === 'quote'
        ? `/app/quotes?quoteId=${encodeURIComponent(moneySource.id)}`
        : `/app/revenue?${new URLSearchParams(collection
          ? { view: 'collections', orderId: moneySource.id } : { orderId: moneySource.id })}`,
      suggestion: moneyThread.stage === 'Paid' ? null : moneyThread.nextAction,
    } : draft ? { label: 'Open draft quotation', href: `/app/quotes?quoteId=${encodeURIComponent(draft.id)}`, suggestion: null } : null,
    riskStatus: buildRiskStatus(silence.status, silence.daysQuiet, opportunity),
  };
}

/**
 * The solo-business journey head (direction 7.3): the same derived state
 * rendered in the solo operator's language - Audience -> Conversation ->
 * Offer -> Sale -> Fulfillment -> Payment -> Retention. Once money is in
 * motion the money-flow stage speaks; before that the sales stage does.
 * Derived only - no second pipeline is stored.
 */
function deriveSoloPosition(moneyStage: string | null, opportunityStage: string): SoloJourneyStage {
  if (moneyStage && moneyStage !== 'Opportunity') {
    const byMoney: Record<string, SoloJourneyStage> = {
      Quoted: 'Offer',
      'Pending PO': 'Sale',
      'Pending delivery': 'Fulfillment',
      'Pending payment': 'Payment',
      Paid: 'Retention',
    };
    return byMoney[moneyStage] || 'Offer';
  }
  const byStage: Record<string, SoloJourneyStage> = {
    Lead: 'Audience',
    Discovery: 'Conversation',
    Qualification: 'Conversation',
    'Technical discussion': 'Conversation',
    Demo: 'Conversation',
    Proposal: 'Offer',
    Negotiation: 'Offer',
    Procurement: 'Sale',
    Won: 'Sale',
  };
  return byStage[opportunityStage] || 'Conversation';
}

/**
 * Retention is a read-model over captured touches after the money landed:
 * quiet days past the payment say plainly whether the relationship is
 * being kept warm. Null unless the thread has actually been paid. A dated
 * next action counts as a plan (the silence classifier reports no quiet
 * days for planned deals), so the line says "planned" instead of guessing.
 */
function buildRetentionStatus(
  soloPosition: SoloJourneyStage,
  daysQuiet: number | null,
  hasPlannedNextTouch: boolean,
): string | null {
  if (soloPosition !== 'Retention') return null;
  if (hasPlannedNextTouch) return 'Paid - next touch planned.';
  if (daysQuiet === null) return 'Paid - no touch captured since; book a retention touch.';
  if (daysQuiet >= 14) return `Paid - quiet ${daysQuiet}d; book a retention touch.`;
  return `Paid - last touch ${daysQuiet}d ago.`;
}

function buildRiskStatus(
  silenceStatus: ReturnType<typeof classifyOpportunitySilence>['status'],
  daysQuiet: number | null,
  opportunity: CrmLiteOpportunity,
) {
  const parts: string[] = [];
  if (silenceStatus === 'silent') parts.push(`Going silent (quiet ${daysQuiet}d)`);
  else if (silenceStatus === 'at-risk') parts.push(`Silence risk (quiet ${daysQuiet}d)`);
  if (opportunity.forecastEvidenceCategory === 'Hope-based' || opportunity.forecastEvidenceCategory === 'Unsupported') {
    parts.push(`${opportunity.forecastEvidenceCategory} forecast`);
  }
  return parts.join('; ') || 'No active risk signal';
}

export function formatJourneyCommitment(commitment: CommercialJourneySnapshot['nextCommitment']) {
  if (!commitment) return 'No next commitment';
  return commitment.date ? `${commitment.action} - ${formatSafeBusinessDate(commitment.date)}` : commitment.action;
}
