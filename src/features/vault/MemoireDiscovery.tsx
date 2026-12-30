import { useEffect, useState } from 'react';
import { useAuthContext } from '../../auth/authContext';
import { Discovery } from '../../enexia/Discovery';
import { spaces, type Space } from '../../enexia/discovery';
import { useDemoWorkspaceMode } from '../../hooks/useDemoWorkspaceMode';
import { supabaseAccountClient } from '../../lib/supabaseClient';
import { getActiveWorkspaceScope } from '../../services/activeWorkspaceScope';
import type { KnowledgeRecord } from '../../utils/knowledgeNotes';
import { atlasReader } from './atlasReference';

function useDiscovery() {
  const { user, session, loading } = useAuthContext();
  const demo = useDemoWorkspaceMode();
  const eligible = !demo && !loading && !getActiveWorkspaceScope() && session?.user.id === user?.id;
  const [access, setAccess] = useState<{ session: typeof session; scopes: Space[] } | null>(null);
  useEffect(() => {
    setAccess(null);
    if (!eligible || !supabaseAccountClient || !session?.access_token || !session.expires_at) return;
    const ttl = session.expires_at * 1000 - Date.now();
    if (ttl <= 0) return;
    const controller = new AbortController();
    const expiry = window.setTimeout(() => { controller.abort(); setAccess(null); }, ttl);
    void atlasReader(session.access_token, controller.signal).capabilities()
      .then(({ discovery }) => {
        const scopes = spaces(discovery ?? []);
        if (scopes.length && !controller.signal.aborted) setAccess({ session, scopes });
      }).catch(() => { /* A failed probe keeps normal search local. */ });
    return () => { controller.abort(); window.clearTimeout(expiry); };
  }, [eligible, session]);
  if (!eligible || !session?.expires_at || access?.session !== session) return null;
  return { token: session.access_token, expiresAt: session.expires_at * 1000, scopes: access.scopes };
}

export function MemoireDiscovery({ query }: { query: string }) {
  const access = useDiscovery();
  return access && <div className="px-3 py-2">
    <Discovery host="memoire" initial={query} {...access} />
    <span className="ml-2 text-xs text-gray-600">Send this query to your linked workspace</span>
  </div>;
}

export function DiscoverySettings({ notes }: { notes: KnowledgeRecord[] }) {
  const access = useDiscovery();
  if (!access) return null;
  return <Selection token={access.token} scopes={access.scopes} notes={notes} />;
}

type Choice = { id: string; title: string };

function Selection({ token, scopes, notes }: { token: string; scopes: Space[]; notes: KnowledgeRecord[] }) {
  const [workspace, choose] = useState(scopes.length === 1 ? scopes[0].id : '');
  const [id, select] = useState('');
  const eligible = notes.filter(n => n.kind === 'note' && !n.__deleted && !n.isSample && n.source !== 'demo'
    && n.title.length <= 160 && n.title.trim());
  const note = eligible.find(n => n.id === id);
  return <details className="rounded-xl border border-line bg-white p-4 text-sm text-navy">
    <summary className="cursor-pointer font-semibold">Choose titles for Enexia search</summary>
    <p className="my-2">Only you can find these synced note titles and types in the selected workspace.
      Bodies stay in Memoire. Include the note again after editing it.</p>
    <select aria-label="Title workspace" className="mb-2 w-full rounded-lg border p-2" value={workspace}
      onChange={e => { choose(e.target.value); select(''); }}>
      <option value="" disabled>Choose a workspace</option>
      {scopes.map(w => <option value={w.id} key={w.id}>{w.name}</option>)}
    </select>
    <select aria-label="Vault title" disabled={!workspace} className="mb-2 w-full rounded-lg border p-2"
      value={id} onChange={e => select(e.target.value)}>
      <option value="">{eligible.length ? 'Choose a note' : 'No eligible notes yet'}</option>
      {eligible.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
    </select>
    {note && workspace && <Consent key={JSON.stringify([workspace, note.id, note.title, note.updatedAt])}
      workspaceId={workspace} note={note} token={token} />}
  </details>;
}

function Consent({ workspaceId, note, token }: { workspaceId: string; note: Choice; token: string }) {
  const [state, setState] = useState<'busy' | 'included' | 'excluded' | 'error'>('busy');
  const [command, setCommand] = useState({ action: 'status' });
  const { id: noteId, title } = note;
  useEffect(() => {
    const controller = new AbortController();
    setState('busy');
    void fetch('/api/commercial?resource=enexia-selection', {
      method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
        'x-memoire-data-workspace': 'default' },
      body: JSON.stringify({ ...command, workspaceId, noteId, title }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
    }).then(async response => {
      if (!response.ok) throw Error();
      const data = await response.json();
      if (typeof data.included !== 'boolean') throw Error();
      if (!controller.signal.aborted) setState(data.included ? 'included' : 'excluded');
    }).catch(() => { if (!controller.signal.aborted) setState('error'); });
    return () => controller.abort();
  }, [command, noteId, title, token, workspaceId]);
  const included = state === 'included';
  return <div>
    <p role="status">{state === 'busy' ? 'Checking…' : state === 'error' ? 'Check access and note sync, then retry.'
      : included ? 'Included in your search' : 'Excluded from search'}</p>
    <button className="mt-2 rounded-lg border px-3 py-2" type="button" disabled={state === 'busy'}
      onClick={() => setCommand({ action: state === 'error' ? 'status' : included ? 'exclude' : 'include' })}>
      {state === 'error' ? 'Retry' : included ? 'Remove from Enexia search' : 'Include in my Enexia search'}
    </button>
  </div>;
}
