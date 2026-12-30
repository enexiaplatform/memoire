import type { SalesActivityRecord } from '../services/salesActivityStore.ts';
import type { SupplierCommitmentRecord } from './supplierCommitments.ts';
import type { selectQuoteFollowUps } from './sellerFollowUp.ts';
import { isValidBusinessDate } from './safeDate.ts';
import { matchesSearchQuery } from './textSearch.ts';

type Decision = ReturnType<typeof selectQuoteFollowUps>[number];
type Evidence = { latest?: SalesActivityRecord; suppliers: SupplierCommitmentRecord[] };
export type PreparedQuote = Decision & Evidence & { expired: boolean };
export type DecisionFilter = 'all' | 'unscheduled' | 'planned' | 'revision';

// A shared principal, account or product name does not establish a deal link.
// Keep the recommendation order and scan the two potentially long journals once.
export function prepareQuotes(decisions: readonly Decision[], activities: readonly SalesActivityRecord[],
  promises: readonly SupplierCommitmentRecord[], sample: boolean, today: string): PreparedQuote[] {
  const byDeal = new Map<string, Evidence & { accountName: string }>();
  for (const {deal} of decisions) byDeal.set(deal.id, {accountName: deal.accountName, suppliers: []});
  const visible = (row: { isSample?: boolean; source?: string; __deleted?: boolean }) =>
    !row.__deleted && Boolean(row.isSample || row.source === 'demo') === sample;
  for (const row of activities) {
    const match = byDeal.get(row.linkedOpportunityId);
    const account = row.linkedAccountName || row.accountName;
    if (!match || !row.id || !visible(row) || row.linkStatus !== 'Linked' || (account && account !== match.accountName)
        || !isValidBusinessDate(row.activityDate) || row.activityDate > today) continue;
    const prev = match.latest;
    if (!prev || row.activityDate > prev.activityDate ||
        (row.activityDate === prev.activityDate && (row.createdAt || '') > (prev.createdAt || ''))) match.latest = row;
  }
  for (const row of promises) {
    if (row.linkedOpportunityId && visible(row) && row.party === 'supplier' && row.status === 'open') {
      byDeal.get(row.linkedOpportunityId)?.suppliers.push(row);
    }
  }
  const due = (row: SupplierCommitmentRecord) => isValidBusinessDate(row.dueDate) ? row.dueDate : '9999-12-31';
  for (const match of byDeal.values()) match.suppliers.sort((a,b) => due(a).localeCompare(due(b)));
  return decisions.map(item => {
    const {latest, suppliers} = byDeal.get(item.deal.id)!;
    return { ...item, latest, suppliers, expired: item.quote.validUntil < today };
  });
}

export function filterQuoteDecisions(rows: readonly PreparedQuote[], filter: DecisionFilter, query: string) {
  return rows.filter(({quote, deal, planned, expired, suppliers}) => {
    if ((filter === 'planned' && !planned) || (filter === 'unscheduled' && planned) ||
      (filter === 'revision' && !expired)) return false;
    return matchesSearchQuery([quote.accountName, quote.quoteId, deal.opportunityName, planned?.label,
      ...suppliers.map(row => row.brand)].join(' '), query);
  });
}
