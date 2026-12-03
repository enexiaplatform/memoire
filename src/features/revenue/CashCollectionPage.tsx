import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Banknote, ChevronDown, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useAuthContext } from '../../auth/authContext';
import { PageContainer, PageHeader } from '../../components/layout/PageFrame';
import { SkeletonCard, SkeletonScreen } from '../../components/common/Skeleton';
import type { CrmLiteOpportunity } from '../../services/opportunityStore';
import type { QuoteRecord } from '../../services/quoteStore';
import type { OpportunityOutcomeRecord } from '../../services/opportunityOutcomeStore';
import { getCachedSalesWorkspaceData, loadSalesWorkspaceData } from '../../services/workspaceData';
import {
  loadOrderReceivablesForWorkspace,
  loadOrderReceivables,
  recordPaymentReceipt,
  removePaymentReceipt,
  saveOrderReceivableTerms,
  resolveOrderReceivableTerms,
} from '../../services/orderReceivableStore';
import { RECEIVABLES_SYNCED_EVENT } from '../../services/orderReceivableSync';
import { guardLocalWorkspaceScope } from '../../services/localWorkspaceOwner';
import { hasLocalSampleData } from '../../utils/dataMode';
import { loadOrderCostsForWorkspace } from '../../services/orderCostStore';
import type { OrderCostRecord } from '../../utils/orderMargin';
import { buildOrderBook, type OrderMilestoneRecord } from '../../utils/orderToCash';
import { loadOrderMilestonesForWorkspace } from '../../services/orderMilestoneStore';
import {
  agingBucketLabels,
  buildReceivables,
  referencedPaymentReceipt,
  ReceiptIntegrityError,
  validatePaymentReceiptDate,
  type OrderReceivable,
  type OrderReceivableRecord,
} from '../../utils/receivables';
import { describeInstallment, parsePaymentTerm, PaymentScheduleIntegrityError } from '../../utils/paymentTerms';
import { formatBaseCurrencyAmount, formatCurrencyAmount, formatCompactBaseAmount, getReportingCurrency } from '../../utils/money';
import { formatSafeBusinessDate, isValidBusinessDate, todayDateKey } from '../../utils/safeDate';
import { pluralizeCount } from '../../utils/numberFormat';

/**
 * Cash collection - công nợ, and the calls it implies.
 *
 * Orders answers where an order is: confirmed, delivered, invoiced. This answers
 * the question that comes after and that the order book could only ever tick:
 * how much money is still out, whose it is, how late it is, and what arrived.
 *
 * The founder asked for these as two destinations rather than one page, and
 * their reasoning is the right one: an order is a thing you fulfil, and a
 * receivable is a thing you chase. They move on different clocks, they are read
 * by the same person in different moods, and a delivery that is on time can sit
 * behind money that is ninety days late.
 *
 * Nothing here is entered twice. Every due date is derived from the payment
 * terms already written on the quote, so a workspace has a receivables ledger
 * the moment this page opens. The only thing an operator records is the part no
 * document in the product could prove - that the money actually landed.
 */
export function CashCollectionPage({ tabs }: { tabs?: ReactNode } = {}) {
  const { user, loading: authLoading } = useAuthContext();
  const sampleDataActive = hasLocalSampleData();
  const dataUserId = sampleDataActive ? undefined : user?.id;

  const cached = getCachedSalesWorkspaceData(dataUserId);
  const [opportunities, setOpportunities] = useState<CrmLiteOpportunity[]>(cached?.opportunities || []);
  const [quotes, setQuotes] = useState<QuoteRecord[]>(cached?.quotes || []);
  // The day each deal closed, which is the day its order was placed. Without
  // it every order in an imported book is dated at the import and nothing in
  // the collection schedule can ever read as late.
  const [outcomes, setOutcomes] = useState<OpportunityOutcomeRecord[]>(cached?.opportunityOutcomes || []);
  const [records, setRecords] = useState<OrderReceivableRecord[]>([]);
  const [costRecords, setCostRecords] = useState<OrderCostRecord[]>([]);
  const [milestoneRecords, setMilestoneRecords] = useState<OrderMilestoneRecord[]>([]);
  const [loading, setLoading] = useState(!cached);
  const [syncing, setSyncing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const [filter, setFilter] = useState<'open' | 'overdue' | 'all'>(() => searchParams.has('accountName') || searchParams.has('opportunityId') ? 'all' : 'open');
  const accountScope = searchParams.get('accountName') || '';
  const opportunityScope = searchParams.get('opportunityId') || '';
  const [expandedId, setExpandedId] = useState(searchParams.get('orderId') || searchParams.get('opportunityId') || '');

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    setLoading(!getCachedSalesWorkspaceData(dataUserId));
    setLoadError('');
    void Promise.all([
      loadSalesWorkspaceData(dataUserId),
      loadOrderReceivablesForWorkspace(dataUserId, sampleDataActive),
      // Terms recorded at quoting time live on the cost record when no quote
      // has been raised yet. Without them this page shows a schedule it
      // invented for an order whose terms the operator had already typed.
      loadOrderCostsForWorkspace(dataUserId, sampleDataActive),
      // The ticked road to cash. Needed for the order's *date*: a deposit falls
      // due on order, and without the Contract / PO tick the order book dates
      // the order from the record's last edit, so opening a deal moved money
      // out of overdue.
      loadOrderMilestonesForWorkspace(dataUserId, sampleDataActive),
    ]).then(([workspace, receivableRecords, costs, milestones]) => {
      if (cancelled) return;
      setOpportunities(workspace.opportunities);
      setQuotes(workspace.quotes);
      setOutcomes(workspace.opportunityOutcomes);
      setRecords(receivableRecords);
      setCostRecords(costs);
      setMilestoneRecords(milestones);
      setLoading(false);
    }).catch(error => {
      if (!cancelled) { setLoadError(error instanceof Error ? error.message : 'Collections could not be loaded.'); setLoading(false); }
    });
    return () => { cancelled = true; };
  }, [authLoading, dataUserId, sampleDataActive]);

  // A deep link from Today or a digest opens that order's detail and then drops
  // the parameter, so a refresh does not keep re-opening a row the operator has
  // since closed.
  useEffect(() => {
    const orderId = searchParams.get('orderId');
    if (!orderId) return;
    setExpandedId(orderId);
    setFilter('all');
    const next = new URLSearchParams(searchParams);
    next.delete('orderId');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const today = todayDateKey();
  const { summary, calculationError } = useMemo(() => {
    const empty = buildReceivables({ orders: [], records: [], today });
    if (loadError) return { summary: empty, calculationError: '' };
    try {
      const book = buildOrderBook({ opportunities, quotes, milestoneRecords, costRecords, outcomes, receivableRecords: records, today });
      const scopedOrders = book.orders.filter(order => (!accountScope || order.accountName === accountScope) && (!opportunityScope || order.opportunityId === opportunityScope));
      return { summary: buildReceivables({ orders: scopedOrders, records, today }), calculationError: '' };
    } catch (error) {
      return { summary: empty, calculationError: error instanceof Error ? error.message : 'Resolve the collection data before using totals.' };
    }
  }, [costRecords, milestoneRecords, opportunities, outcomes, quotes, records, today, loadError, accountScope, opportunityScope]);

  useEffect(() => {
    const refresh = () => { try { setRecords(loadOrderReceivables()); } catch (error) { setLoadError(error instanceof Error ? error.message : 'Collections could not be loaded.'); } };
    window.addEventListener(RECEIVABLES_SYNCED_EVENT, refresh);
    return () => window.removeEventListener(RECEIVABLES_SYNCED_EVENT, refresh);
  }, [dataUserId]);

  const reload = async () => {
    setSyncing(true);
    try {
      const [workspace, receivableRecords] = await Promise.all([
        loadSalesWorkspaceData(dataUserId, { force: true }),
        loadOrderReceivablesForWorkspace(dataUserId, sampleDataActive),
      ]);
      setOpportunities(workspace.opportunities);
      setQuotes(workspace.quotes);
      setOutcomes(workspace.opportunityOutcomes);
      setRecords(receivableRecords);
      setLoadError('');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Collections could not be loaded.');
    } finally {
      setSyncing(false);
    }
  };

  // How much of the past-due money rests on a schedule nobody agreed. The
  // parser marks an unreadable or missing term `assumed`; the tiles above have
  // to carry that, because they are the only figures most operators read.
  const assumedOverdueBase = summary.orders
    .filter((order) => order.termConfidence === 'assumed')
    .reduce((total, order) => total + order.overdueBase, 0);

  const visible = summary.orders.filter((order) => {
    if (filter === 'all') return true;
    if (filter === 'overdue') return order.confirmedOverdueBase > 0;
    return !order.settled;
  });

  if (loadError || calculationError) return <PageContainer><PageHeader tabs={tabs} title="Collections" description="Resolve the collection data before using totals." />
    <p role="alert" className="text-sm text-red-700">{loadError || calculationError}</p></PageContainer>;

  return (
    <PageContainer density="compact">
      <PageHeader
        size="compact"
        descriptionDisclosure
        title="Collections"
        documentTitle="Money · Collections"
        description="What customers still owe you, when each part fell due, and what has arrived. Orders follows the goods; this follows the money. Yours only — recording a payment here never reaches the customer."
        actions={
          <>
          {tabs}
          <button
            type="button"
            onClick={() => void reload()}
            disabled={syncing}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-line bg-white text-gray-500 hover:border-gray-300 hover:text-gray-700 disabled:opacity-60"
            title="Reload collections from cloud"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
          </button>
          </>
        }
          /*
           * No per-page sync chrome.
           *
           * The app header carries one sync state for the whole workspace, and
           * every page that repeated it added a second answer to "am I synced"
           * on the same screen - a green "Cloud sync" pill beside a grey
           * "Browser only" pill was a real screenshot. Normal is quiet; a
           * genuine failure still speaks, in this page's own error state, where
           * it can say what failed and offer the retry.
           */
      />

      {(accountScope || opportunityScope) && <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm">
        <span>Showing {accountScope || opportunities.find(row => row.id === opportunityScope)?.opportunityName || 'the selected order'} only.</span>
        <button type="button" className="font-bold text-blue-700" onClick={() => { const next = new URLSearchParams(searchParams); next.delete('accountName'); next.delete('opportunityId'); setSearchParams(next); }}>Show all collections</button>
      </div>}
      {loading ? (
        <SkeletonScreen label="Loading cash collection">
          <SkeletonCard lines={4} />
        </SkeletonScreen>
      ) : summary.orders.length === 0 ? (
        <EmptyCollection />
      ) : (
        <div className="space-y-6">
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label="Still owed"
              value={formatCompactBaseAmount(summary.totalOutstandingBase)}
              detail={`${summary.openCount} ${summary.openCount === 1 ? 'order' : 'orders'} open`}
            />
            {/* "Money you agreed would be here" is false whenever nobody
                agreed anything. An order with no payment terms is given one
                payment on delivery and the parser marks that `assumed` - the
                detail row already says so, four levels down behind a chevron,
                while the tile at the top of the page asserted an agreement. On
                the Porto book every order was in that state, so this read
                "PAST DUE 429.5K EUR - money you agreed would be here" over five
                handshakes. Worse, Orders one tab away reported nought overdue
                on the same five: no date meant never late there and always late
                here. The figure is still worth having - it is what to chase -
                but it has to say what it rests on. */}
            <Stat
              label="Confirmed overdue"
              value={formatCompactBaseAmount(summary.confirmedOverdueBase)}
              tone={summary.confirmedOverdueBase > 0 ? 'red' : 'default'}
              detail="Agreed schedule and recorded trigger date"
            />
            <Stat label="Planning dates to confirm" value={formatCompactBaseAmount(summary.plannedOverdueBase)} detail="Estimated past due; confirm terms and trigger before chasing" />
            <Stat
              label="Scheduled in 30 days"
              value={formatCompactBaseAmount(summary.expectedNext30Base)}
              detail="Confirmed and estimated schedules, including past dates"
            />
            <Stat
              label="Planning average wait"
              value={summary.averageDaysOutstanding === null ? '—' : pluralizeCount(summary.averageDaysOutstanding, 'day')}
              detail={assumedOverdueBase > 0
                ? 'Estimated and confirmed schedules, weighted by outstanding money'
                : 'Estimated and confirmed schedules, weighted by outstanding money'}
            />
          </section>

          {summary.worstOverdue && (
            <section className="rounded-xl border border-red-200 bg-red-50/60 p-5">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
                <div>
                  <p className="text-sm font-bold text-ink">Chase this one first</p>
                  {/* Biggest, then oldest. A small invoice 200 days late is a
                      bookkeeping problem; a large one 20 days late is a business
                      problem, and sorting by age alone puts the wrong call at
                      the top of the list. */}
                  <p className="mt-1 text-sm leading-6 text-gray-700">
                    <span className="font-bold">{summary.worstOverdue.accountName}</span>
                    {' — '}
                    {formatBaseCurrencyAmount(summary.worstOverdue.confirmedOverdueBase)} past due
                    {summary.worstOverdue.confirmedDaysOverdue !== null ? ` by ${pluralizeCount(summary.worstOverdue.confirmedDaysOverdue, 'day')}` : ''}
                    {' on '}
                    {summary.worstOverdue.orderRef}.
                  </p>
                  {/* Naming a number of days late is a claim about a date, and
                      on an assumed schedule that date is Memoire's, not the
                      customer's. Saying so here costs one line and is the
                      difference between a chase that lands and one that gets
                      "we never agreed that". */}
                  {summary.worstOverdue.termConfidence === 'assumed' && (
                    <p className="mt-1 text-xs leading-5 font-semibold text-amber-900">
                      No payment terms on this order, so the due date is assumed: one payment on delivery. Check before chasing.
                    </p>
                  )}
                </div>
              </div>
            </section>
          )}

          <AgingBand summary={summary} />

          <section className="rounded-panel bg-white shadow-panel">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft p-4">
              <h2 className="text-sm font-bold uppercase tracking-wide text-gray-500">Orders and what they owe</h2>
              <div className="flex flex-wrap gap-1.5">
                {(['open', 'overdue', 'all'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setFilter(option)}
                    className={`rounded-full px-3 py-1.5 text-xs font-bold capitalize ${
                      filter === option ? 'bg-navy text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {option === 'overdue' ? 'Confirmed overdue' : option}
                  </button>
                ))}
              </div>
            </div>

            {visible.length === 0 ? (
              <p className="p-6 text-sm text-gray-500">
                {filter === 'overdue'
                  ? 'No confirmed overdue payments. Check planning dates separately before chasing.'
                  : 'Every order here has been collected in full.'}
              </p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {visible.map((order) => (
                  <ReceivableRow
                    key={order.opportunityId}
                    order={order}
                    expanded={expandedId === order.opportunityId}
                    onToggle={() => setExpandedId(expandedId === order.opportunityId ? '' : order.opportunityId)}
                    records={records}
                    onRecordsChanged={setRecords}
                    sampleDataActive={sampleDataActive}
                  />
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </PageContainer>
  );
}

function AgingBand({ summary }: { summary: ReturnType<typeof buildReceivables> }) {
  const withMoney = summary.aging.filter((entry) => entry.amountBase > 0);
  if (withMoney.length === 0) return null;

  return (
    <section className="rounded-panel bg-white shadow-panel p-5">
      <h2 className="text-sm font-bold uppercase tracking-wide text-gray-500">Planning age of outstanding payments</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {summary.aging.map((entry) => (
          <div
            key={entry.bucket}
            className={`rounded-lg border p-3 ${
              entry.amountBase > 0 && entry.bucket !== 'current' && entry.bucket !== 'due-soon'
                ? 'border-red-100 bg-red-50/50'
                : 'border-line-soft bg-gray-50/60'
            }`}
          >
            <p className="text-[11px] font-bold uppercase tracking-wide text-gray-500">{agingBucketLabels[entry.bucket]}</p>
            <p className="mt-1 text-lg font-bold text-ink">{formatCompactBaseAmount(entry.amountBase)}</p>
            <p className="text-xs text-gray-500">{entry.count} {entry.count === 1 ? 'order' : 'orders'}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * What is actually due on the next date, when that is less than the order.
 *
 * Stays silent on a single-instalment order: "250M VND / 250M due Sep 29" says
 * the same thing twice.
 */
function nextSliceLabel(order: OrderReceivable): string {
  const partial = order.nextDueBase > 0 && order.nextDueBase < order.outstandingBase - 0.005;
  return partial ? formatCompactBaseAmount(order.nextDueBase) : 'All';
}

function ReceivableRow({
  order,
  expanded,
  onToggle,
  records,
  onRecordsChanged,
  sampleDataActive,
}: {
  order: OrderReceivable;
  expanded: boolean;
  onToggle: () => void;
  records: OrderReceivableRecord[];
  onRecordsChanged: (records: OrderReceivableRecord[]) => void;
  sampleDataActive: boolean;
}) {
  const record = records.find((entry) => entry.opportunityId === order.opportunityId);
  const [amount, setAmount] = useState('');
  const [receivedOn, setReceivedOn] = useState(todayDateKey());
  const [method, setMethod] = useState('');
  const [reference, setReference] = useState('');
  const [paymentMessage, setPaymentMessage] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [duplicateCheck, setDuplicateCheck] = useState<{ fields: string; ids: string }>();
  const receiptFields = JSON.stringify([order.opportunityId, order.currency, amount, receivedOn, method, reference]);
  const duplicateWarning = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (duplicateCheck?.fields === receiptFields) duplicateWarning.current?.focus();
  }, [duplicateCheck, receiptFields]);
  const recording = useRef(false);
  const [savingPayment, setSavingPayment] = useState(false);
  const { user } = useAuthContext();
  const [deliveredOn, setDeliveredOn] = useState(record?.deliveredOn || '');

  const bank = async (confirmedMatch?: string) => {
    if (recording.current) return;
    setPaymentError('');
    setPaymentMessage('');
    const parsed = Number(amount);
    if (!Number.isFinite(parsed) || parsed === 0) return;
    recording.current = true;
    setSavingPayment(true);
    try {
      const assertCurrentScope = guardLocalWorkspaceScope(sampleDataActive ? undefined : user?.id);
      validatePaymentReceiptDate(receivedOn);
      const receipt = await referencedPaymentReceipt(order.opportunityId, reference, {
        amount: parsed, currency: order.currency, receivedOn, method,
      });
      let checkedAccountReceipts = false;
      if (!reference.trim() && !sampleDataActive && user?.id && navigator.onLine) {
        try {
          const refreshed = await loadOrderReceivablesForWorkspace(user.id, false, { requireCloud: true });
          assertCurrentScope();
          onRecordsChanged(refreshed);
          checkedAccountReceipts = true;
        } catch (error) {
          assertCurrentScope();
          if (error instanceof ReceiptIntegrityError || error instanceof PaymentScheduleIntegrityError) throw error;
        }
      }
      assertCurrentScope();
      const existingReceipts = loadOrderReceivables()
        .filter(row => row.opportunityId === order.opportunityId)
        .flatMap(row => row.receipts);
      if (!reference.trim()) {
        const matchingIds = existingReceipts.filter(entry => entry.amount === receipt.amount
          && entry.currency === receipt.currency && entry.receivedOn === receipt.receivedOn
          && entry.method.trim().toLowerCase() === receipt.method.toLowerCase()).map(entry => entry.id).sort();
        const check = JSON.stringify(matchingIds);
        if (matchingIds.length && check !== confirmedMatch) {
          setDuplicateCheck({ fields: receiptFields, ids: check });
          return;
        }
      }
      const alreadyRecorded = existingReceipts.some(entry => entry.id === receipt.id);
      const next = recordPaymentReceipt({
        opportunityId: order.opportunityId,
        receipt,
        source: sampleDataActive ? 'demo' : 'user',
        isSample: sampleDataActive,
      });
      onRecordsChanged(next);
      setDuplicateCheck(undefined);
      setAmount('');
      setMethod('');
      setReference('');
      if (alreadyRecorded) setPaymentMessage('This payment reference is already recorded for this order.');
      else if (!reference.trim() && !sampleDataActive && user?.id && !checkedAccountReceipts) {
        setPaymentMessage('Saved in this browser. Matching payments on other devices could not be checked.');
      }
    } catch (error) {
      setPaymentError(error instanceof Error ? error.message : 'The payment could not be recorded.');
    } finally {
      recording.current = false;
      setSavingPayment(false);
    }
  };

  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-3 p-4 text-left hover:bg-gray-50"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-ink">{order.accountName}</p>
          <p className="truncate text-xs text-gray-500">
            {order.orderRef} · {order.orderName}
            {order.paymentTerm ? ` · ${order.paymentTerm}` : ''}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className={`text-sm font-bold ${order.confirmedOverdueBase > 0 ? 'text-red-700' : order.plannedOverdueBase > 0 ? 'text-amber-800' : 'text-ink'}`}>
            {formatCompactBaseAmount(order.outstandingBase)}
          </p>
          {/* The amount above is everything still owed on the order; the date
              belongs to the next slice of it. Printing them as one line read
              "250M VND, due Aug 15" on terms where only 75M was due that day.
              So the slice is named with its own amount whenever it is not the
              whole of what is outstanding. */}
          <p className="text-xs text-gray-500">
            {/* Never "Collected" for an order nobody could value: outstanding is
                zero because the currency has no rate, not because the money
                arrived. */}
            {order.valueUnavailable
              ? `Not valued · ${order.currency}`
              : order.settled
              ? 'Collected'
              : order.daysOverdue !== null
                ? order.confirmedOverdueBase > 0 ? `${pluralizeCount(order.confirmedDaysOverdue ?? 0, 'day')} confirmed overdue` : 'Planning date passed · confirm terms'
                : order.nextDueDate
                  ? `${nextSliceLabel(order)} due ${formatSafeBusinessDate(order.nextDueDate)}`
                  : 'No date'}
          </p>
        </div>
        <ChevronDown className={`h-4 w-4 shrink-0 text-gray-400 transition ${expanded ? 'rotate-180' : ''}`} />
      </button>

      {expanded && (
        <div className="space-y-4 border-t border-line-soft bg-gray-50/50 p-4">
          {/* Where the schedule came from. A due date this product inferred and
              one the customer agreed to are different kinds of fact, and a
              collection call made on the wrong one costs a relationship. */}
          <TermProvenance order={order} />

          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="text-[11px] font-bold uppercase tracking-wide text-gray-400">
                <tr>
                  <th className="pb-2 pr-3">Instalment</th>
                  <th className="pb-2 pr-3">Due</th>
                  <th className="pb-2 pr-3 text-right">Amount</th>
                  <th className="pb-2 pr-3 text-right">Received</th>
                  <th className="pb-2 text-right">Outstanding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {order.installments.map((installment) => (
                  <tr key={installment.id} className={installment.overdue ? installment.dateBasis === 'confirmed' ? 'bg-red-50/60' : 'bg-amber-50/60' : ''}>
                    <td className="py-2 pr-3 font-semibold text-ink">{installment.label}</td>
                    <td className="py-2 pr-3 text-gray-600">
                      {installment.dueDate ? formatSafeBusinessDate(installment.dueDate) : '—'}
                      <span className="ml-2 text-[10px] font-semibold text-gray-500">{installment.dateBasis === 'confirmed' ? 'Confirmed' : installment.dateBasis === 'missing' ? 'Date missing' : 'Planning date'}</span>
                      {installment.overdue && (
                        <span className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-bold ${installment.dateBasis === 'confirmed' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>
                          {installment.daysOverdue}d {installment.dateBasis === 'confirmed' ? 'late' : 'past estimate'}
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-right text-gray-700">{formatCompactBaseAmount(installment.dueBase)}</td>
                    <td className="py-2 pr-3 text-right text-emerald-700">{formatCompactBaseAmount(installment.receivedBase)}</td>
                    <td className="py-2 text-right font-bold text-ink">{formatCompactBaseAmount(installment.outstandingBase)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {order.overpaidBase > 0 && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
              {formatBaseCurrencyAmount(order.overpaidBase)} more has been received than this order is worth. Check
              whether it belongs to another order before treating it as settled.
            </p>
          )}

          <div className="rounded-lg border border-line bg-white p-4">
            <p className="text-xs font-bold uppercase tracking-wide text-gray-500">Record money that arrived</p>
            {(record?.pendingChanges?.length || record?.syncError) && <p role="status" className="mt-2 text-xs text-amber-800">
              {record.syncError ? `Saved on this device. ${record.syncError}` : 'Saved on this device; waiting for account sync.'}
            </p>}
            {record?.syncError && record.pendingChanges?.some(change => change.kind === 'terms') && <div className="mt-2 space-y-2 text-xs">
              <p>Collection dates or terms changed on another device. Choose which version to use. Pending payments are kept.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="rounded-full border border-line px-3 py-1.5" onClick={() => {
                  void resolveOrderReceivableTerms(order.opportunityId, false).then(onRecordsChanged).catch(error => setPaymentError(error instanceof Error ? error.message : 'Could not resolve the change.'));
                }}>Use account version</button>
                <button type="button" className="rounded-full border border-line px-3 py-1.5" onClick={() => {
                  void resolveOrderReceivableTerms(order.opportunityId, true).then(onRecordsChanged).catch(error => setPaymentError(error instanceof Error ? error.message : 'Could not resolve the change.'));
                }}>Keep my changes</button>
              </div>
            </div>}
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="flex flex-col text-xs font-semibold text-gray-600">
                Amount ({order.currency})
                <input
                  type="number"
                  value={amount}
                  disabled={savingPayment}
                  onChange={(event) => setAmount(event.target.value)}
                  className="mt-1 w-40 rounded-lg border border-line px-3 py-2 text-sm"
                  placeholder="0"
                />
              </label>
              <label className="flex flex-col text-xs font-semibold text-gray-600">
                Received on
                <input
                  type="date"
                  value={receivedOn}
                  disabled={savingPayment}
                  max={todayDateKey()}
                  onChange={(event) => setReceivedOn(event.target.value)}
                  className="mt-1 rounded-lg border border-line px-3 py-2 text-sm"
                />
              </label>
              <label className="flex flex-col text-xs font-semibold text-gray-600">
                How
                <input
                  type="text"
                  value={method}
                  disabled={savingPayment}
                  onChange={(event) => setMethod(event.target.value)}
                  className="mt-1 w-44 rounded-lg border border-line px-3 py-2 text-sm"
                  placeholder="Bank transfer"
                />
              </label>
              <button
                type="button"
                onClick={() => void bank()}
                disabled={savingPayment || !Number(amount)}
                className="inline-flex items-center gap-1.5 rounded-full bg-navy px-4 py-2 text-sm font-bold text-white disabled:opacity-40"
              >
                <Plus className="h-4 w-4" />
                Record
              </button>
            </div>
            <label className="mt-2 block text-xs font-semibold text-gray-600">
              Payment reference (optional)
              <input type="text" value={reference} maxLength={100} disabled={savingPayment} onChange={event => setReference(event.target.value)}
                className="mt-1 block w-full max-w-xs rounded-lg border border-line px-3 py-2 text-sm"
                aria-describedby={`receipt-reference-${order.opportunityId}`} />
            </label>
            <p id={`receipt-reference-${order.opportunityId}`} className="mt-1 text-xs text-gray-500">
              Use the same bank or receipt reference across devices. Without it, matching details can only warn of a possible duplicate.
            </p>
            {duplicateCheck?.fields === receiptFields && (
              <div ref={duplicateWarning} tabIndex={-1} className="mt-2 rounded-lg border border-line p-3 text-sm">
                <p role="alert">Possible duplicate payment. This order already has a payment with the same amount, date and method.</p>
                <button type="button" className="min-h-11 font-semibold text-brand-blue underline"
                  disabled={savingPayment} onClick={() => void bank(duplicateCheck.ids)}>Record as a separate payment</button>
              </div>
            )}
            {paymentMessage && <p role="status" className="mt-2 text-xs text-gray-600">{paymentMessage}</p>}
            {paymentError && <p role="alert" className="mt-2 text-xs font-semibold text-red-700">{paymentError}</p>}

            {(record?.receipts.length || 0) > 0 && (
              <ul className="mt-4 space-y-1.5 border-t border-line-soft pt-3">
                {record?.receipts.map((receipt) => (
                  <li key={receipt.id} className="flex items-center justify-between gap-3 text-xs">
                    <span className="min-w-0 break-words text-gray-600">
                      <span className="font-bold text-ink">{formatCurrencyAmount(receipt.amount, receipt.currency || order.currency)}</span>
                      {' on '}{formatSafeBusinessDate(receipt.receivedOn)}
                      {receipt.receivedOn > todayDateKey() ? ' · Future date: excluded from received totals' : ''}
                      {!isValidBusinessDate(receipt.receivedOn) ? ' · Invalid date: excluded from received totals' : ''}
                      {receipt.method ? ` · ${receipt.method}` : ''}
                      {receipt.note && receipt.id.startsWith('rc-ref-') ? ` · Ref. ${receipt.note}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRecordsChanged(removePaymentReceipt(order.opportunityId, receipt.id))}
                      className="inline-flex shrink-0 items-center gap-1 text-gray-400 hover:text-red-600"
                      aria-label="Remove this payment"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-white p-4">
            <label className="flex flex-col text-xs font-semibold text-gray-600">
              Delivered on
              <input
                type="date"
                value={deliveredOn}
                onChange={(event) => setDeliveredOn(event.target.value)}
                className="mt-1 rounded-lg border border-line px-3 py-2 text-sm"
              />
            </label>
            <button
              type="button"
              onClick={() => { try { onRecordsChanged(saveOrderReceivableTerms({
                opportunityId: order.opportunityId,
                deliveredOn,
                source: sampleDataActive ? 'demo' : 'user',
                isSample: sampleDataActive,
              })); } catch (error) { setPaymentError(error instanceof Error ? error.message : 'The delivery date could not be saved.'); } }}
              className="rounded-full border border-line bg-white px-4 py-2 text-sm font-bold text-ink hover:bg-gray-50"
            >
              Save delivery date
            </button>
            {/* Terms that wait on delivery are guesses until this is filled in.
                Once the goods have actually shipped the due date stops being a
                forecast and becomes a fact the customer would recognise. */}
            <p className="text-xs leading-5 text-gray-500">
              Instalments due after delivery are counted from this date once you set it.
            </p>
          </div>
        </div>
      )}
    </li>
  );
}

function TermProvenance({ order }: { order: OrderReceivable }) {
  const parsed = parsePaymentTerm(order.paymentTerm);

  // Said before anything about the schedule, because none of the schedule's
  // money means anything without a rate to read it in.
  if (order.valueUnavailable) {
    return (
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 font-semibold text-amber-900" role="status">
        This order is in {order.currency}, and no exchange rate is set for it — so Memoire cannot
        say what is owed in {getReportingCurrency()}. The order is kept open rather than counted as
        collected. <Link to="/app/settings" className="underline">Set a rate in Settings</Link> and
        the schedule below fills in.
      </p>
    );
  }

  if (order.termConfidence === 'operator') {
    return (
      <p className="rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800">
        Schedule set by you, not read from the quote.
      </p>
    );
  }

  if (order.termConfidence === 'assumed') {
    return (
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 font-semibold text-amber-900">
        {order.paymentTerm
          ? `Memoire could not read "${order.paymentTerm}" as a schedule, so it assumed one payment on delivery.`
          : 'This order has no payment terms on its quote, so one payment on delivery is assumed.'}
        {' '}Check before chasing.
      </p>
    );
  }

  return (
    <p className="text-xs leading-5 text-gray-500">
      Read from the quote{order.termConfidence === 'partial' ? ', with the remainder completed to 100%' : ''}:{' '}
      {parsed.installments.map(describeInstallment).join(', ')}.
    </p>
  );
}

function Stat({
  label,
  value,
  detail,
  tone = 'default',
}: {
  label: string;
  value: string;
  detail: string;
  tone?: 'default' | 'red';
}) {
  return (
    <div className="rounded-panel bg-white shadow-panel p-4">
      <p className="text-[11px] font-bold uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`mt-1 text-xl font-bold ${tone === 'red' ? 'text-red-700' : 'text-ink'}`}>{value}</p>
      <p className="mt-1 text-xs leading-5 text-gray-500">{detail}</p>
    </div>
  );
}

function EmptyCollection() {
  return (
    <div className="rounded-panel bg-white shadow-panel p-8 text-center">
      <Banknote className="mx-auto h-8 w-8 text-gray-300" />
      <h2 className="mt-3 text-lg font-bold text-ink">No committed orders yet</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-gray-500">
        This page fills itself from your order book. Once a deal is won — or reaches procurement — its payment terms
        become a collection schedule here, with nothing to re-enter.
      </p>
      <Link
        to="/app/revenue"
        className="mt-4 inline-flex rounded-full bg-navy px-4 py-2 text-sm font-bold text-white"
      >
        Open Orders
      </Link>
    </div>
  );
}
