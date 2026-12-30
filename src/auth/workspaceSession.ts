import { supabaseAccountClient } from '../lib/supabaseClient';

export function memoireSession(token?: string) {
  return { token, async switchTo(organizationId: string) {
    const client = supabaseAccountClient;
    if (!client) throw Error('Sign-in unavailable');
    const response = await fetch('/api/commercial?resource=enexia-start', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ organizationId }), cache: 'no-store', redirect: 'error',
      referrerPolicy: 'same-origin', signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw Error('Sign-in unavailable');
    const target = new URL((await response.json()).url);
    if (target.protocol !== 'https:' || target.username || target.password) throw Error('Invalid sign-in');
    // The callback refuses to overwrite a session. Sign out only the login
    // the viewer confirmed, after a new sign-in transaction was accepted.
    const current = await client.auth.getSession();
    if (current.error || current.data.session?.access_token !== token) throw Error('Session changed');
    if (token && (await client.auth.signOut({ scope: 'local' })).error) throw Error('Sign-out failed');
    window.location.assign(target.href);
  } };
}

export async function currentMemoireSession() {
  if (!supabaseAccountClient) throw Error('Sign-in unavailable');
  const result = await supabaseAccountClient.auth.getSession();
  if (result.error) throw result.error;
  return memoireSession(result.data.session?.access_token);
}
