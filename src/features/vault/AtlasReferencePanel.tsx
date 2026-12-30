import { useCallback, useEffect, useRef, useState } from 'react';
import { AtlasWatchList } from './AtlasWatchList';
import { EntityLinks } from '../../enexia/EntityLinks';
import { BookOpen } from 'lucide-react';
import { useAuthContext } from '../../auth/authContext';
import { useDemoWorkspaceMode } from '../../hooks/useDemoWorkspaceMode';
import { supabaseAccountClient } from '../../lib/supabaseClient';
import { getActiveWorkspaceScope } from '../../services/activeWorkspaceScope';
import { atlasReader, parseReference, reviewDeadline, type AtlasSummary } from './atlasReference';

export function AtlasReferencePanel() {
  const { user, session, loading } = useAuthContext();
  const demo = useDemoWorkspaceMode();
  const [approved, approve] = useState<{ session: typeof session; workflows: boolean; references: boolean; linkSpaces: string[]; agentSpaces: string[]; insights?: boolean; copilot?: 'local' | 'groq' } | null>(null);
  // Named workspaces have a different data owner. They cannot use a personal grant.
  const eligible = !loading && !demo && !getActiveWorkspaceScope() && session?.user.id === user?.id;
  useEffect(() => {
    approve(null);
    if (!eligible || !session?.access_token || !supabaseAccountClient) return;
    const controller = new AbortController();
    const ttl = (session.expires_at ?? 0) * 1000 - Date.now();
    if (ttl <= 0) return;
    const expiry = window.setTimeout(() => {
      controller.abort();
      approve(null);
    }, ttl);
    void atlasReader(session.access_token, controller.signal).capabilities()
      .then(({ enabled, workflows, references, insights, copilot, agentSpaces = [], linkSpaces = [] }) => {
        if (enabled && !controller.signal.aborted) approve({ session, workflows, insights, copilot, agentSpaces, linkSpaces, references: references !== false });
      })
      .catch(() => { /* A disabled or unavailable integration leaves the Vault unchanged. */ });
    return () => { controller.abort(); window.clearTimeout(expiry); };
  }, [eligible, session]);

  // Gate rendering synchronously on the current session, including token rotation.
  if (!eligible || !session || approved?.session !== session) return null;
  if (!approved.references) return approved.workflows
    ? <AtlasWatchList token={session.access_token} preview={null} clearPreview={noop} /> : null;
  return <Reader agentSpaces={approved.agentSpaces} token={session.access_token} workflows={approved.workflows} linkSpaces={approved.linkSpaces} insights={approved.insights} copilot={approved.copilot} />;
}

function noop() { /* Reference previews are disabled by policy. */ }

type Status = 'empty' | 'invalid' | 'checking' | 'unavailable' | 'changed' | 'expired' | AtlasSummary;

function Reader({ agentSpaces, token, workflows, linkSpaces, insights, copilot }: { token: string; workflows: boolean; linkSpaces: string[]; agentSpaces: string[]; insights?: boolean; copilot?: 'local' | 'groq' }) {
  const [text, setText] = useState('');
  const [status, setStatus] = useState<Status>('empty');
  const current = useRef<AbortController | null>(null);
  const resolved = typeof status === 'object';
  const pin = resolved ? parseReference(text) : null;
  const check = useCallback(async (value = text) => {
    current.current?.abort();
    setText(value);
    const reference = parseReference(value);
    if (!reference) { setStatus('invalid'); return; }
    const controller = new AbortController();
    current.current = controller;
    setStatus('checking');
    try {
      const result = await atlasReader(token, controller.signal).read(reference);
      if (controller.signal.aborted) return;
      if (result && Date.now() >= reviewDeadline(result.reviewDate)) setStatus('expired');
      else setStatus(result ?? 'changed');
    } catch {
      if (!controller.signal.aborted) setStatus('unavailable');
    }
  }, [text, token]);

  function reset(value: string) {
    current.current?.abort();
    setText(value);
    setStatus('empty');
  }

  const clear = useCallback(() => {
    current.current?.abort();
    setText('');
    setStatus('empty');
  }, []);
  useEffect(() => {
    window.addEventListener('pagehide', clear);
    return () => {
      current.current?.abort();
      window.removeEventListener('pagehide', clear);
    };
  }, [clear]);

  useEffect(() => {
    if (typeof status !== 'object') return;
    const refresh = () => { void check(); };
    window.addEventListener('focus', refresh);
    const lifetime = Math.min(60000, reviewDeadline(status.reviewDate) - Date.now());
    const timer = window.setTimeout(() => setStatus('expired'), Math.max(0, lifetime));
    return () => { window.clearTimeout(timer); window.removeEventListener('focus', refresh); };
  }, [status, check]);

  return (
    <section aria-label="Atlas reference" className="space-y-3 rounded-xl border border-line bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2 text-sm font-semibold text-navy">
        <BookOpen aria-hidden="true" className="h-4 w-4 text-brand-blue" />
        <h2>Atlas reference</h2>
      </div>
      <p id="atlas-help" className="text-sm text-gray-600">
        In Atlas, choose Copy reference. Paste it here to check the published version without saving it to your Vault.
      </p>
      <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); void check(); }}>
        <input type="text" aria-label="Paste Atlas reference" aria-describedby="atlas-help"
          autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={128}
          className="min-w-0 basis-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-navy focus:border-brand-blue sm:flex-1"
          placeholder="Paste an Atlas reference" value={text} onChange={event => reset(event.target.value)} />
        <button type="submit" className="rounded-full bg-brand-blue px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          disabled={!text.trim() || status === 'checking'}>
          {status === 'checking' ? 'Checking…' : status === 'empty' || status === 'invalid' ? 'Check reference' : 'Check again'}
        </button>
        {text && <button type="button" className="px-2 py-2 text-sm font-semibold text-gray-600" onClick={() => reset('')}>Clear</button>}
      </form>
      <div role="status" aria-live="polite" className="break-words text-sm text-gray-600">
        {status === 'invalid' && 'Paste the complete reference copied from Atlas.'}
        {status === 'checking' && 'Checking the version and access in Atlas…'}
        {status === 'changed' && 'This version has changed. Copy a new reference from Atlas.'}
        {status === 'expired' && 'The preview expired. Check again to confirm this version.'}
        {status === 'unavailable' && 'This reference could not be verified. Check your access or try again.'}
        {resolved && (
          <div className="space-y-1 rounded-lg bg-slate-50 p-3">
            <p className="font-semibold text-navy">{status.title}</p>
            <p>{status.domain} · {status.assetType} · Version {parseReference(text)?.version}</p>
            <p>Evidence count {status.evidenceCount} · {status.reviewDate ? 'Review date ' + status.reviewDate : 'No review date'}</p>
          </div>
        )}
      </div>
      {resolved && pin && linkSpaces.includes(pin.workspaceId) &&
        <EntityLinks agents={agentSpaces.includes(pin.workspaceId)} copilot={copilot} insights={insights} key={text} host="memoire" token={token} {...pin} title={status.title} />}
      {workflows && <AtlasWatchList token={token} preview={resolved ? parseReference(text) : null} clearPreview={clear}
        openPreview={pin => void check(['atlas', pin.workspaceId, pin.assetId, pin.version].join(':'))} />}
    </section>
  );
}
