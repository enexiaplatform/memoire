import { clearDemoWorkspaceForAccount } from '../../lib/demoMode';
import { useEffect, useState } from 'react';
import { enexiaReturn } from '../../auth/enexiaReturn';
import { supabaseAccountClient } from '../../lib/supabaseClient';
import { Button } from '../../components/ui/Button';
import { NoIndex } from '../../components/marketing/PageSeo';

type Organization = { id: string; name: string };
const endpoint = '/api/commercial?resource=enexia-';

async function request<T>(action: 'directory' | 'start' | 'exchange', data?: Record<string, string>): Promise<T> {
  const response = await fetch(endpoint + action, {
    method: data ? 'POST' : 'GET',
    headers: data ? { 'Content-Type': 'application/json' } : {},
    body: data ? JSON.stringify(data) : undefined,
    cache: 'no-store', credentials: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error('Organization sign-in unavailable.');
  return response.json();
}

export function EnexiaSignIn({ disabled }: { disabled: boolean }) {
  const [items, setItems] = useState<Organization[]>([]);
  const [selected, setSelected] = useState('');
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(false);

  useEffect(() => {
    if (!supabaseAccountClient) return;
    let active = true;
    void request<{ organizations: Organization[] }>('directory').then(({ organizations }) => {
      if (!active || !Array.isArray(organizations) || !organizations.length) return;
      setItems(organizations);
      if (organizations.length === 1) setSelected(organizations[0].id);
    }).catch(() => { /* Keep regular sign-in available. */ });
    return () => { active = false; };
  }, []);

  if (!items.length) return null;
  async function start() {
    setPending(true);
    setFailure(false);
    try {
      const { url } = await request<{ url: string }>('start', { organizationId: selected });
      const target = new URL(url);
      if (target.protocol !== 'https:' || target.username || target.password) throw new Error();
      window.location.assign(target.href);
    } catch {
      setPending(false);
      setFailure(true);
    }
  }

  return <div className="space-y-2">
    {items.length > 1 && <select className="w-full rounded-lg border border-line p-2 text-sm"
      aria-label="Enexia organization" value={selected} disabled={disabled || pending}
      onChange={event => setSelected(event.target.value)}>
      <option value="">Choose organization</option>
      {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>}
    <Button type="button" variant="secondary" className="w-full" loading={pending}
      disabled={disabled || !selected} onClick={start}>
      Continue with {items.length === 1 ? items[0].name : 'Enexia'} SSO
    </Button>
    {failure && <p role="alert" className="text-sm text-red-600">Organization sign-in unavailable. Please retry.</p>}
  </div>;
}

type Grant = { userId: string; access_token: string; refresh_token: string };
let finishing: Promise<void> | undefined;

async function finish() {
  const client = supabaseAccountClient;
  const code = enexiaReturn.code;
  enexiaReturn.code = null;
  if (!code || !client) throw new Error();
  const before = await client.auth.getSession();
  if (before.error || before.data.session) throw new Error();
  const grant = await request<Grant>('exchange', { code });
  if (!grant.access_token || !grant.refresh_token || !grant.userId) throw new Error();
  // Verify against this browser build's project before any session is stored.
  const verified = await client.auth.getUser(grant.access_token);
  if (verified.error || verified.data.user?.id !== grant.userId) throw new Error();
  const current = await client.auth.getSession();
  if (current.error || current.data.session) throw new Error();
  window.localStorage.removeItem('memoire.pipelineDefenseAuthRedirect.v1');
  const result = await client.auth.setSession({
    access_token: grant.access_token, refresh_token: grant.refresh_token,
  });
  if (result.error || result.data.user?.id !== grant.userId) throw new Error();
  await clearDemoWorkspaceForAccount();
}

export function EnexiaCallback() {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    // React StrictMode mounts twice. One authorization code has one exchange.
    finishing ??= finish();
    void finishing.then(() => {
      if (active) window.location.replace('/app/today');
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);

  return <main className="mx-auto max-w-md space-y-3 px-6 py-16 text-ink">
    <NoIndex />
    <h1 className="text-xl font-semibold">Enexia sign-in</h1>
    {failed ? <>
      <p role="alert">Sign-in could not be completed. Check your organization or any existing session.</p>
      <a href="/login" className="font-semibold text-brand-blue">Back to sign in</a>
    </> : <p role="status">Checking your organization membership…</p>}
  </main>;
}
