import { useCallback, useEffect, useRef, useState } from 'react';
import { atlasReader, samePin, WatchConflict, type AtlasWatch, type Reference, type WatchAction } from './atlasReference';

type Props = { token: string; preview: Reference | null; clearPreview: () => void; openPreview?: (pin: Reference) => void };
type Snapshot = AtlasWatch[] | 'checking' | 'conflict' | 'unavailable';

const labels = {
  watching: 'Watching',
  changed: 'Version changed',
  expired: 'Review overdue',
  due: 'Review due within 7 days',
  unavailable: 'Reference unavailable',
};

function needsReview(item: AtlasWatch) {
  return item.state === 'changed' || item.state === 'expired' || item.state === 'due';
}

export function AtlasWatchList({ token, preview, clearPreview, openPreview }: Props) {
  const [snapshot, setSnapshot] = useState<Snapshot>('checking');
  const pending = useRef<AbortController | null>(null);
  const run = useCallback(async (command: WatchAction) => {
    // Coalesce focus, interval, and manual refreshes. Never replay a mutation.
    if (pending.current || document.hidden) return;
    const controller = new AbortController();
    pending.current = controller;
    setSnapshot('checking');
    try {
      const rows = await atlasReader(token, controller.signal).workflow(command);
      if (controller.signal.aborted) return;
      if (command.action === 'watch' || rows.some(row => row.state === 'unavailable')) clearPreview();
      setSnapshot(rows);
      if (command.action !== 'sync') window.dispatchEvent(new Event('enexia-watches'));
    } catch (error) {
      if (controller.signal.aborted) return;
      clearPreview();
      setSnapshot(error instanceof WatchConflict ? 'conflict' : 'unavailable');
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, [clearPreview, token]);

  useEffect(() => {
    const refresh = () => { void run({ action: 'sync' }); };
    const cancel = () => { pending.current?.abort(); pending.current = null; };
    const hide = () => {
      cancel();
      setSnapshot('checking');
      clearPreview();
    };
    const visibility = () => { if (document.hidden) hide(); else refresh(); };
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', visibility);
    refresh();
    return () => {
      cancel();
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', refresh);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [clearPreview, run]);

  const items = Array.isArray(snapshot) ? snapshot : [];
  const review = items.filter(needsReview);
  const other = items.filter(item => !needsReview(item));
  const match = preview && items.find(item => item.state !== 'unavailable' && samePin(item, preview));
  useEffect(() => {
    if (match && (match.state === 'changed' || match.state === 'expired')) clearPreview();
  }, [match, clearPreview]);

  return (
    <section aria-label="Atlas watches" className="space-y-3 border-t border-line pt-3 text-sm text-gray-600">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-navy">Atlas watches{Array.isArray(snapshot) && ' · ' + items.length + '/5'}</h3>
        <button type="button" className="font-semibold text-brand-blue disabled:opacity-60"
          disabled={snapshot === 'checking'} onClick={() => void run({ action: 'sync' })}>Refresh watches</button>
      </div>
      <p>Memoire saves the reference and version. Status updates every minute while this view is open.</p>
      {preview && Array.isArray(snapshot) && (
        <button type="button" className="rounded-full border border-brand-blue px-3 py-1.5 font-semibold text-brand-blue disabled:opacity-60"
          disabled={Boolean(match) || items.length >= 5} onClick={() => void run({ action: 'watch', ...preview })}>
          {match ? 'Already watching' : items.length >= 5 ? 'Watch limit reached' : 'Watch this version'}
        </button>
      )}
      <p role="status">
        {snapshot === 'checking' && 'Checking watches…'}
        {snapshot === 'conflict' && 'The version may have changed or all five slots are in use. Refresh watches and check the reference again.'}
        {snapshot === 'unavailable' && 'Could not verify your watches. Refresh to check again.'}
        {Array.isArray(snapshot) && (items.length ? 'Needs review · ' + review.length : 'No watches yet. Check a reference to start.')}
      </p>
      {items.length > 0 && <>
        <ul className="divide-y divide-gray-100">
          {[...review, ...other].map(item => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0 space-y-1">
                <p className={needsReview(item) ? 'font-semibold text-amber-800' : 'font-semibold text-navy'}>
                  {labels[item.state]}
                </p>
                {item.state !== 'unavailable' && <p className="break-words">
                  {item.assetId.slice(0, 8)} · Version {item.version}
                  {item.reviewDate && ' · ' + item.reviewDate}
                </p>}
              </div>
              {openPreview && (item.state === 'watching' || item.state === 'due') && (
                <button type="button" className="font-semibold text-brand-blue" onClick={() => openPreview(item)}>
                  Preview version
                </button>
              )}
              <button type="button" className="rounded-lg border border-line px-3 py-1.5 font-semibold text-navy"
                onClick={() => void run({ action: 'remove', id: item.id })}>
                {needsReview(item) ? 'Acknowledge & stop' : 'Stop watching'}
              </button>
            </li>
          ))}
        </ul>
        <p className="text-xs">Stopping a watch removes only that entry from Memoire. Atlas stays unchanged.</p>
      </>}
    </section>
  );
}
