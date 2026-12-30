import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, FileText } from 'lucide-react';
import { useLocalDay } from '../../hooks/useLocalDay';
import type { SalesActivityRecord } from '../../services/salesActivityStore';
import type { SupplierCommitmentRecord } from '../../utils/supplierCommitments';
import { formatCurrencyAmount } from '../../utils/money';
import { formatSafeBusinessDate, isValidBusinessDate } from '../../utils/safeDate';
import { planItemHref } from '../../utils/reviewPlanStatus';
import type { selectQuoteFollowUps } from '../../utils/sellerFollowUp';
import { prepareQuotes, filterQuoteDecisions, type DecisionFilter, type PreparedQuote } from '../../utils/quotePreparation';
import { QuoteMessageEditor } from '../quotes/QuoteMessageEditor';

const filters = [
  ['all', 'All'], ['unscheduled', 'To plan'], ['planned', 'Planned'], ['revision', 'Expired'],
] as const;

function DealEvidence({item, today, ownerId}: {item: PreparedQuote; today: string; ownerId?: string}) {
  const {latest, suppliers} = item;
  if (!latest && !suppliers.length) return null;
  return <div className="mt-3 space-y-2 rounded-xl bg-slate-50 px-3 py-2 text-sm">
    {latest && <div>
      <Link data-quick-look-exempt="true" className="font-semibold text-brand-blue underline"
        to={`/app/timeline?view=history&activityId=${encodeURIComponent(latest.id)}`}
        state={ownerId && !latest.pendingSync ? {reviewActivityOwner: ownerId} : undefined}>
        Latest activity · {formatSafeBusinessDate(latest.activityDate)}
      </Link>
      <p className="mt-1 line-clamp-2">{latest.summary?.trim() || latest.activityType}</p>
    </div>}
    {suppliers.length > 0 && <div>
      <p className="font-semibold text-ink">Waiting on supplier</p>
      <ul>{suppliers.map(row => <li key={row.id} className="mt-1">
        {row.brand} · {row.label}
        {isValidBusinessDate(row.dueDate) && <span className={row.dueDate < today ? 'font-semibold text-red-700' : 'text-muted'}>
          {' · '}{row.dueDate < today ? 'Overdue' : 'Due'} {formatSafeBusinessDate(row.dueDate)}
        </span>}
      </li>)}</ul>
    </div>}
  </div>;
}

export function QuoteDecisionQueue({items, scope, activities, suppliers, sample, ownerId}: {
  items: ReturnType<typeof selectQuoteFollowUps>; scope: string; activities: SalesActivityRecord[];
  suppliers?: SupplierCommitmentRecord[]; sample: boolean; ownerId?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DecisionFilter>('all');
  const today = useLocalDay();
  if (!items.length) return null;
  const rows = prepareQuotes(items, activities, suppliers ?? [], sample, today);
  const matching = filterQuoteDecisions(rows, filter, query);
  const controls = rows.length > 1 || filter !== 'all' || query !== '';
  return <section aria-label="Quote decisions" className="min-w-0 rounded-panel bg-white p-4 shadow-panel sm:p-5">
    <div className="flex items-center gap-2">
      <FileText size={18} className="text-brand-blue" aria-hidden="true" />
      <h2 className="font-display text-lg font-bold text-ink">Quote decisions</h2>
      <span aria-live="polite" className="ml-auto rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold">
        {matching.length === rows.length ? rows.length : `${matching.length} of ${rows.length}`}
      </span>
    </div>
    {controls && <div className="mt-3 space-y-2">
      <input type="search" aria-label="Search quote decisions" placeholder="Account, deal, quote or supplier"
        className="min-h-11 w-full min-w-0 rounded-lg border border-line px-3 text-sm" value={query}
        onChange={event => {setQuery(event.target.value); setExpanded(false);}} />
      <div role="group" aria-label="Filter quote decisions" className="flex flex-wrap gap-1">
        {filters.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id}
          className="min-h-11 rounded-xl px-2.5 text-xs font-semibold text-muted aria-pressed:bg-navy aria-pressed:text-white"
          onClick={() => {setFilter(id); setExpanded(false);}}>
          {label} {filterQuoteDecisions(rows, id, query).length}
        </button>)}
      </div>
      {!matching.length && <p role="status" className="text-sm text-muted">No matching quotes.{' '}
        <button type="button" className="min-h-11 font-semibold text-brand-blue underline"
          onClick={() => {setQuery(''); setFilter('all');}}>Clear filters</button>
      </p>}
    </div>}
    <ul className="divide-y divide-line-soft">
      {matching.slice(0, expanded ? matching.length : 3).map(item => {
        const {quote, deal, origin, planned, expired} = item;
        return <li key={quote.id} className="min-w-0 py-4 text-sm last:pb-0 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-baseline justify-between gap-1">
            <h3 className="font-semibold text-ink">{quote.accountName}</h3>
            {Number.isFinite(quote.amount) && quote.currency && <span className="font-semibold tabular-nums">
              {formatCurrencyAmount(quote.amount, quote.currency)}
            </span>}
          </div>
          <p className="mt-1 text-muted">{deal.opportunityName} · {quote.quoteId}</p>
          <p className={expired ? 'mt-1 font-semibold text-red-700' : 'mt-1 font-semibold text-amber-800'}>
            {expired ? 'Expired' : quote.validUntil === today ? 'Expires today' : 'Valid through'} {formatSafeBusinessDate(quote.validUntil)}
          </p>
          {expired && <p className="mt-2 text-sm">Confirm revised terms before following up.</p>}
          <DealEvidence item={item} today={today} ownerId={ownerId} />
          {planned && <p className="mt-2 flex items-start gap-1 text-sm">
            <Check size={16} className="mt-0.5 shrink-0 text-emerald-700" aria-hidden="true"/>
            {planned.label} · {formatSafeBusinessDate(planned.date)}
          </p>}
          <div className="mt-2 flex flex-wrap items-center gap-x-4">
            {planned ? <Link data-quick-look-exempt="true" to={planItemHref(planned.id, planned.date)}
              state={{planItemScope: scope}}
              className="inline-flex min-h-11 items-center font-semibold text-brand-blue underline">Open saved follow-up</Link>
              : <Link data-quick-look-exempt="true" to={`/app/timeline?view=upcoming&date=${today}`}
                state={{reviewPlanDraft: {...origin,scope}}}
                className="inline-flex min-h-11 items-center rounded-full bg-navy px-4 font-semibold text-white">
                {expired ? 'Plan revision' : 'Plan quote follow-up'}
              </Link>}
            <Link data-quick-look-exempt="true" className="inline-flex min-h-11 items-center text-brand-blue underline"
              to={`/app/quotes?quoteId=${encodeURIComponent(quote.id)}`}>View quote</Link>
            <Link data-quick-look-exempt="true" className="inline-flex min-h-11 items-center text-brand-blue underline"
              to={`/app/opportunities?opportunityId=${encodeURIComponent(deal.id)}`}
              state={ownerId ? {reviewOpportunityOwner: ownerId} : undefined}>Open deal</Link>
          </div>
          {!expired && <QuoteMessageEditor quote={quote} scope={scope} today={today} />}
        </li>;
      })}
    </ul>
    {matching.length > 3 && <button type="button" aria-expanded={expanded}
      className="mt-2 min-h-11 text-sm font-semibold text-brand-blue" onClick={()=>setExpanded(!expanded)}>
      {expanded ? 'Show fewer' : `Show all ${matching.length} quotes`}
    </button>}
  </section>;
}
