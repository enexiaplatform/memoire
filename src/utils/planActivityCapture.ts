import type { CrmLiteOpportunity } from '../services/opportunityStore.ts';
import type { QuoteRecord } from '../services/quoteStore.ts';
import type { SalesActivityRecord } from '../services/salesActivityStore.ts';
import type { PlanItem, PlanRecord } from './weeklyPlan.ts';
import { sameAccount } from './accountIdentity.ts';
import { isOutOfOfficeChannel } from './activityChannel.ts';
import { planCompletionActivityOptions, planItemOpportunity } from './planCompletionLog.ts';
import { isValidBusinessDate } from './safeDate.ts';

type WorkspaceRow = { source?: string; isSample?: boolean; __deleted?: boolean };
const inWorkspace = (row: WorkspaceRow, sample: boolean) =>
  !row.__deleted && Boolean(row.isSample || row.source === 'demo') === sample;

/** A saved follow-up keeps its own deal, even when the customer has several quotes.
 * An expired or accepted quote can still have a real conversation to record. */
export function planCaptureContext(
  item: PlanItem, record: PlanRecord | undefined, quotes: QuoteRecord[],
  opportunities: CrmLiteOpportunity[], sample: boolean,
) {
  const deal = planItemOpportunity(item, opportunities);
  const origin = record?.reviewProposal;
  if (!origin?.proposalId.endsWith(':expiring')) return { deal };
  const [id] = origin.sourceRecordIds;
  const matches = quotes.filter(row => row.id === id && inWorkspace(row, sample));
  const [quote] = matches;
  if (!record || !inWorkspace(record, sample) || record.dismissed || origin.sourceRecordIds.length !== 1
    || origin.proposalId !== `${id}:expiring` || matches.length !== 1 || !quote.quoteId?.trim()
    || !deal || !inWorkspace(deal, sample)
    || opportunities.filter(row => row.id === deal.id && inWorkspace(row, sample)).length !== 1
    || quote.opportunityId !== deal.id || record.linkedOpportunityId !== deal.id
    || !sameAccount(deal.accountName, quote.accountName)
    || !sameAccount(deal.accountName, record.linkedAccountName || record.tag)) {
    return { error: 'The quote or its deal has changed. Review the saved follow-up before recording it.' };
  }
  return { deal, quote };
}

export function planCaptureDateProblem(date: string, today: string) {
  if (!isValidBusinessDate(date)) return 'Choose when the activity happened.';
  if (date > today) return 'Choose today or an earlier date.';
  return '';
}

/** An account-only note cannot prove which of two quotes the seller followed up on. */
export function planCaptureOptions(
  item: PlanItem, activities: SalesActivityRecord[], opportunities: CrmLiteOpportunity[],
  date: string, today: string, sample: boolean, quote?: QuoteRecord,
) {
  if (planCaptureDateProblem(date, today)) return [];
  return planCompletionActivityOptions({ ...item, date }, activities, opportunities, today)
    .filter(activity => inWorkspace(activity, sample) && (!quote || (
      activity.linkedOpportunityId === quote.opportunityId && activity.linkStatus === 'Linked'
      && !isOutOfOfficeChannel(activity.activityChannel)
    )));
}

/** Once the seller chooses an Activity, a refresh must never turn that choice
 * into a new write or silently substitute another Activity. */
export function resolvePlanCapture(
  selectedId: string | undefined, linked: SalesActivityRecord | undefined,
  options: readonly SalesActivityRecord[], expectedId?: string,
) {
  if (expectedId && linked?.id !== expectedId) {
    return { error: 'The linked Activity is unavailable. Refresh the plan before trying again.' };
  }
  if (!selectedId && !linked) return { create: true } as const;
  const activity = linked || options.find(row => row.id === selectedId);
  return activity && activity.id === selectedId
    ? { activity }
    : { error: 'The selected Activity has changed. Review the entry before linking it.' };
}
