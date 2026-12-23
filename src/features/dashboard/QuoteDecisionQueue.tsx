import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, Copy, FileText } from 'lucide-react';
import type { QuoteRecord } from '../../services/quoteStore';
import { formatSafeBusinessDate, todayDateKey } from '../../utils/safeDate';
import { planItemHref } from '../../utils/reviewPlanStatus';
import { quoteMessage, type selectQuoteFollowUps } from '../../utils/sellerFollowUp';

type Queue = ReturnType<typeof selectQuoteFollowUps>;

function MessageEditor({quote, today}: {quote: QuoteRecord; today: string}) {
  const [language, setLanguage] = useState<'en' | 'vi'>('en');
  const [drafts, setDrafts] = useState(() => ({
    en: quoteMessage(quote, today, 'en'), vi: quoteMessage(quote, today, 'vi'),
  }));
  const [notice, setNotice] = useState('');
  const text = drafts[language];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice('Copied. Review before sending.');
    } catch {
      setNotice('Select the text and copy it manually.');
    }
  };
  return <details className="mt-1 text-sm">
    <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1 font-semibold text-brand-blue">
      Draft customer message <ChevronDown size={15} aria-hidden="true" />
    </summary>
    <div className="space-y-2 rounded-xl border border-line bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted">Private draft · Nothing sent</span>
        <select aria-label="Message language" className="min-h-11 rounded-lg border border-line bg-white px-2"
          value={language} onChange={event => { setLanguage(event.target.value === 'vi' ? 'vi' : 'en'); setNotice(''); }}>
          <option value="en">English</option><option value="vi">Tiếng Việt</option>
        </select>
      </div>
      <textarea aria-label="Customer message" rows={7} className="block w-full rounded-lg border border-line p-3"
        value={text} onChange={event => { setDrafts({...drafts, [language]: event.target.value}); setNotice(''); }}/>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!text.trim()} onClick={copy}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-navy px-4 text-sm font-semibold text-white disabled:opacity-50">
          <Copy size={14} aria-hidden="true"/> Copy message
        </button>
        <span role="status" className="text-xs text-muted">{notice}</span>
      </div>
    </div>
  </details>;
}

export function QuoteDecisionQueue({items, scope}: {items: Queue; scope: string}) {
  const [expanded, setExpanded] = useState(false);
  if (!items.length) return null;
  const today = todayDateKey();
  return <section aria-label="Quote decisions" className="min-w-0 rounded-panel bg-white p-5 shadow-panel">
    <div className="flex items-center gap-2">
      <FileText size={18} className="text-brand-blue" aria-hidden="true" />
      <h2 className="font-display text-lg font-bold text-ink">Quote decisions</h2>
      <span className="ml-auto rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold">{items.length}</span>
    </div>
    <ul className="divide-y divide-line-soft">
      {items.slice(0, expanded ? items.length : 3).map(({quote, deal, origin, planned}) => {
        const expired = quote.validUntil < today;
        return <li key={JSON.stringify([quote.id, quote.updatedAt, quote.validUntil, quote.status])}
          className="min-w-0 pt-4 text-sm [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-baseline justify-between gap-1">
            <h3 className="font-semibold text-ink">{quote.accountName}</h3>
            <span className={expired ? 'font-semibold text-red-700' : 'font-semibold text-amber-800'}>
              {expired ? 'Expired' : 'Valid through'} {formatSafeBusinessDate(quote.validUntil)}
            </span>
          </div>
          <p className="mt-1 text-muted">{deal.opportunityName} · {quote.quoteId}</p>
          {expired && <p className="mt-2 text-sm">Confirm revised terms before following up.</p>}
          {planned && <p className="mt-2 flex items-start gap-1 text-sm">
            <Check size={16} className="mt-0.5 shrink-0 text-emerald-700" aria-hidden="true"/>
            {planned.label} · {formatSafeBusinessDate(planned.date)}
          </p>}
          <div className="mt-2 flex flex-wrap items-center gap-x-4">
            {planned ? <Link data-quick-look-exempt="true" to={planItemHref(planned.id, planned.date)}
              className="inline-flex min-h-11 items-center font-semibold text-brand-blue underline">Open saved follow-up</Link>
              : <Link data-quick-look-exempt="true" to={`/app/timeline?view=upcoming&date=${today}`}
                state={{reviewPlanDraft: {...origin,scope}}}
                className="inline-flex min-h-11 items-center rounded-full bg-navy px-4 font-semibold text-white">
                {expired ? 'Plan revision' : 'Plan quote follow-up'}
              </Link>}
            <Link data-quick-look-exempt="true" className="inline-flex min-h-11 items-center text-brand-blue underline"
              to={`/app/quotes?quoteId=${encodeURIComponent(quote.id)}`}>View quote</Link>
          </div>
          {!expired && <MessageEditor quote={quote} today={today} />}
        </li>;
      })}
    </ul>
    {items.length > 3 && <button type="button" aria-expanded={expanded}
      className="mt-2 min-h-11 text-sm font-semibold text-brand-blue" onClick={()=>setExpanded(!expanded)}>
      {expanded ? 'Show fewer' : `Show all ${items.length} quotes`}
    </button>}
  </section>;
}
