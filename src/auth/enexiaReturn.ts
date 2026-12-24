// Run before creating the Supabase client. Never let an implicit OAuth fragment
// or the client's ordinary PKCE handler consume an Enexia callback.
export function captureReturn(url: URL, scrub: () => void) {
  if (!/^\/enexia\/callback\/?$/i.test(url.pathname)) return { callback: false, code: null };
  scrub();
  const codes = url.searchParams.getAll('code');
  const code = !url.hash && !url.searchParams.has('error')
    && codes.length === 1 && /^[\w.~-]{1,1024}$/.test(codes[0]) ? codes[0] : null;
  return { callback: true, code };
}

export const enexiaReturn = typeof window === 'undefined' || !window.location?.href ? { callback: false, code: null } :
  captureReturn(new URL(window.location.href), () => {
    window.history.replaceState(null, '', '/enexia/callback');
  });
