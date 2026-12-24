import type { RankedRecommendation } from '../domain/commercialKernel/rankRecommendations.ts';
import type { ResolvedThread } from '../domain/commercialKernel/deriveThreads.ts';
import type { SalesWorkspaceData } from '../services/workspaceData.ts';
import type { QuoteRecord } from '../services/quoteStore.ts';
import type { PlanRecord } from './weeklyPlan.ts';
import { readReviewPlanOrigin } from './reviewPlanDraft.ts';
import { isValidBusinessDate } from './safeDate.ts';

type Book = Pick<SalesWorkspaceData, 'quotes' | 'threads' | 'opportunities'>;
type Source = { isSample?: boolean; source?: string; __deleted?: boolean };
const visible = (row: Source, sample: boolean) =>
  !row.__deleted && Boolean(row.isSample || row.source === 'demo') === sample;

// This is transient compare-and-write input. It never becomes part of the saved Plan item.
export function followUpGuard(ids: readonly string[], book: Book) {
  if (ids.length !== 1) return;
  const [id] = ids;
  const thread = book.threads.find(row => row.id === id);
  if (thread) return { kind: 'thread' as const, id, version: thread.updatedAt, title: thread.title,
    status: thread.status, waiting: thread.currentWaitingParty, money: thread.currentMoneyState };
  const quote = book.quotes.find(row => row.id === id);
  if (quote) return { kind: 'quote' as const, id, version: quote.updatedAt, reference: quote.quoteId,
    status: quote.status, until: quote.validUntil };
}
export type FollowUpGuard = ReturnType<typeof followUpGuard>;

export function threadSnapshot(ids: readonly string[], threads: readonly ResolvedThread[]) {
  // Derived threads can be closed by an opportunity edit or superseded by a new
  // commitment without changing their title. Exclude synthetic clock values.
  const cited = new Set(ids);
  return JSON.stringify(threads.filter(row => cited.has(row.id)).map(row => [
    row.id, row.derived, row.accountId, row.accountName, row.opportunityId, row.status, row.archivedAt,
    row.currentMoneyState, row.currentWaitingParty, row.openCommitmentCount, row.nextCommitment?.id,
    row.nextCommitment?.currentDueDate, row.lastEventSummary, row.daysSinceActivity,
  ]).sort(([a], [b]) => String(a).localeCompare(String(b))));
}

// Keep ambiguous identifiers out of both the queue and the Plan editor.
function uniqueBy<T extends Source>(rows: readonly T[], sample: boolean, key: (row: T) => string | undefined) {
  const index = new Map<string, T | null>();
  for (const row of rows) {
    const id = key(row);
    if (id && visible(row, sample)) index.set(id, index.has(id) ? null : row);
  }
  return index;
}

function quoteIndex(book: Book, sample: boolean) {
  return {
    quotes: uniqueBy(book.quotes, sample, row => row.id),
    deals: uniqueBy(book.opportunities, sample, row => row.id),
  };
}

export function quoteForFollowUp(item: RankedRecommendation, book: Book, sample: boolean) {
  return matchQuote(item, quoteIndex(book, sample));
}

function matchQuote(item: RankedRecommendation, index: ReturnType<typeof quoteIndex>) {
  if (item.reasonCode !== 'QUOTE_EXPIRING' || item.sourceRecordIds.length !== 1 || !item.opportunityId) return;
  const [id] = item.sourceRecordIds;
  if (item.id !== id + ':expiring') return;
  return resolveQuote(id, item.opportunityId, item.accountName, index);
}

function resolveQuote(id: string, dealId: string, account: string, index: ReturnType<typeof quoteIndex>) {
  const quote = index.quotes.get(id);
  if (!quote || !dealId || !account?.trim() || quote.opportunityId !== dealId || account !== quote.accountName
    || !quote.quoteId?.trim() || !isValidBusinessDate(quote.validUntil)
    || (quote.status !== 'Sent' && quote.status !== 'Revised')) return;
  const deal = index.deals.get(dealId);
  if (!deal || deal.status !== 'Active' || deal.accountName !== quote.accountName) return;
  return {quote, deal};
}

export function quoteForSavedPlan(plan: PlanRecord, book: Book, sample: boolean) {
  const origin = plan.reviewProposal;
  if (plan.done || plan.dismissed || !visible(plan, sample) || !origin || origin.sourceRecordIds.length !== 1) return;
  const [id] = origin.sourceRecordIds;
  if (origin.proposalId !== id + ':expiring' || !plan.linkedOpportunityId || !plan.linkedAccountName) return;
  return resolveQuote(id, plan.linkedOpportunityId, plan.linkedAccountName, quoteIndex(book, sample))?.quote;
}

export function selectQuoteFollowUps(
  ranked: readonly RankedRecommendation[], book: Book, plans: readonly PlanRecord[],
  sources: ReadonlyMap<string, string | null>, sample: boolean,
) {
  const seen = new Set<string>();
  const index = quoteIndex(book, sample);
  const byProposal = uniqueBy(plans, sample, row => row.reviewProposal?.proposalId);
  return ranked.flatMap(item => {
    if (item.reasonCode !== 'QUOTE_EXPIRING' || seen.has(item.id)) return [];
    const context = matchQuote(item, index);
    const origin = readReviewPlanOrigin({ proposalId: item.id, sourceRecordIds: item.sourceRecordIds });
    if (!context || !origin || typeof sources.get(context.quote.id) !== 'string') return [];
    const planned = byProposal.get(item.id);
    if (planned === null) return [];
    if (planned && (planned.done || planned.dismissed || planned.linkedOpportunityId !== item.opportunityId
      || (planned.linkedAccountName && planned.linkedAccountName !== context.quote.accountName)
      || planned.reviewProposal?.sourceRecordIds.length !== 1 || planned.reviewProposal.sourceRecordIds[0] !== context.quote.id)) return [];
    seen.add(item.id);
    return [{...context, origin, planned}];
  });
}

export function quoteAction(quote: QuoteRecord, today: string) {
  return quote.validUntil < today
    ? `Check revised terms for expired quote ${quote.quoteId} before contacting the customer`
    : `Ask ${quote.accountName} for a decision on quote ${quote.quoteId}`;
}

export function quoteMessage(quote: QuoteRecord, today: string, language: 'en' | 'vi') {
  if (quote.validUntil < today || !isValidBusinessDate(quote.validUntil)
    || !['Sent', 'Revised'].includes(quote.status) || !quote.quoteId?.trim()) return '';
  const [y,m,d] = quote.validUntil.split('-');
  return language === 'vi'
    ? `Chào anh/chị,\n\nEm xin phép hỏi thêm về báo giá ${quote.quoteId}, có hiệu lực đến ngày ${d}/${m}/${y}. Anh/chị có cần em bổ sung thông tin nào để hoàn tất việc xem xét không ạ? Nếu được, anh/chị cho em xin thời gian dự kiến phản hồi để em tiện theo dõi.\n\nEm cảm ơn anh/chị.`
    : `Hello,\n\nI'm following up on quote ${quote.quoteId}, valid through ${quote.validUntil}. Is there anything else you need to review it? Could you let me know when you expect to make a decision?\n\nThank you.`;
}
