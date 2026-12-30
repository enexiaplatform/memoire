import { createContext, useContext, useState, type ReactNode } from 'react';
import { ChevronDown, Copy } from 'lucide-react';
import type { QuoteRecord } from '../../services/quoteStore';
import type { SalesWorkspaceData } from '../../services/workspaceData';
import type { PlanRecord } from '../../utils/weeklyPlan';
import { useLocalDay } from '../../hooks/useLocalDay';
import { quoteForSavedPlan, quoteMessage } from '../../utils/sellerFollowUp';
import { todayDateKey } from '../../utils/safeDate';

type Draft = { revision: string; language: 'en' | 'vi'; en?: string; vi?: string };
type Session = { drafts: Map<string, Draft>; save: (key: string, draft: Draft) => void };
const SessionContext = createContext<Session | null>(null);

// Deliberately outside route history, Plan payloads, analytics and browser storage.
// The app shell remounts this provider when the signed-in user or data owner changes.
export function QuoteDraftSession({children}: {children: ReactNode}) {
  const [drafts, setDrafts] = useState(() => new Map<string, Draft>());
  const save = (key: string, draft: Draft) => setDrafts(previous => {
    const next = new Map(previous);
    next.set(key, draft);
    return next;
  });
  return <SessionContext.Provider value={{drafts, save}}>{children}</SessionContext.Provider>;
}

export function PlanQuoteMessage({plan, scope, workspace, sample}: {
  plan: PlanRecord; scope: string; workspace: SalesWorkspaceData | null; sample: boolean;
}) {
  const today = useLocalDay();
  const quote = workspace && quoteForSavedPlan(plan, workspace, sample);
  if (!quote) return null;
  if (quote.validUntil < today) return <p className="text-sm text-red-700">Quote expired. Check revised terms before contacting the customer.</p>;
  return <QuoteMessageEditor quote={quote} scope={scope} today={today} />;
}

export function QuoteMessageEditor({quote, scope, today}: {quote: QuoteRecord; scope: string; today: string}) {
  const session = useContext(SessionContext);
  const [notice, setNotice] = useState<{text: string; feedback: string}>();
  const key = JSON.stringify([scope, quote.id]);
  const revision = JSON.stringify([quote.updatedAt, quote.quoteId, quote.accountName, quote.opportunityId,
    quote.validUntil, quote.status, quote.amount, quote.currency]);
  const existing = session?.drafts.get(key);
  const draft: Draft = existing?.revision === revision ? existing : {revision, language: 'en'};
  const {language} = draft;
  const initial = quoteMessage(quote, today, language);
  if (!session || !initial) return null;
  const text = draft[language] ?? initial;
  const update = (patch: Partial<Draft>) => {
    session.save(key, {...draft, ...patch});
    setNotice(undefined);
  };
  const copy = async () => {
    if (!text.trim() || !quoteMessage(quote, todayDateKey(), language)) {
      setNotice({text, feedback: 'Check the current quote before copying.'});
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setNotice({text, feedback: 'Copied. Review before sending.'});
    } catch {
      setNotice({text, feedback: 'Select the text and copy it manually.'});
    }
  };
  return <details className="mt-1 min-w-0 text-sm text-ink">
    <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1 font-semibold text-brand-blue">
      Draft customer message <ChevronDown size={15} aria-hidden="true" />
    </summary>
    <div className="space-y-2 rounded-xl border border-line bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted">Private draft · Nothing sent</span>
        <select aria-label="Message language" className="min-h-11 rounded-lg border border-line bg-white px-2"
          value={language} onChange={event => update({language: event.target.value === 'vi' ? 'vi' : 'en'})}>
          <option value="en">English</option><option value="vi">Tiếng Việt</option>
        </select>
      </div>
      <textarea aria-label="Customer message" lang={language} rows={7} className="block w-full rounded-lg border border-line p-3"
        value={text} onChange={event => update({[language]: event.target.value})} />
      <p className="text-xs text-muted">Edits follow you to Plan. Refreshing, signing out or revising this quote clears them.</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!text.trim()} onClick={copy}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-navy px-4 text-sm font-semibold text-white disabled:opacity-50">
          <Copy size={14} aria-hidden="true"/> Copy message
        </button>
        {text !== initial && <button type="button" className="min-h-11 px-2 font-semibold text-brand-blue"
          onClick={() => update({[language]: undefined})}>Reset draft</button>}
        <span role="status" className="text-xs text-muted">{notice?.text === text && notice.feedback}</span>
      </div>
    </div>
  </details>;
}
