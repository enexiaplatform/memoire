import { adminRequest, type Access } from '../../enexia/admin';
import { OrganizationAccess, usesSaml } from '../../auth/organizationAccess';
import { Navigate, useLocation } from 'react-router-dom';
import { Fragment, useEffect, useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { loadInteractiveDemoWorkspace } from '../../features/v31/localStore';
import { isDemoWorkspaceActive } from '../../lib/demoMode';

interface ProtectedRouteProps {
  children: React.ReactNode;
}

export function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { user, session, loading, signOut } = useAuth();
  const location = useLocation();
  const [slowLoad, setSlowLoad] = useState(false);
  const allowsDemoAccess = isDemoWorkspaceActive();

  useEffect(() => {
    if (!loading) {
      setSlowLoad(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowLoad(true), 9000);
    return () => window.clearTimeout(timer);
  }, [loading]);

  const openDemo = () => {
    loadInteractiveDemoWorkspace();
    window.location.replace('/app/today');
  };

  if (allowsDemoAccess) {
    return <>{children}</>;
  }

  if (loading) {
    if (slowLoad) {
      return (
        <LoadingFallback
          onRetry={() => window.location.reload()}
          onSignOut={async () => {
            await signOut();
            window.location.replace('/');
          }}
          onOpenDemo={openDemo}
        />
      );
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-memoire-600 border-t-transparent" />
          <p className="text-sm font-semibold text-gray-600">Restoring your workspace...</p>
          <p className="max-w-xs text-xs leading-5 text-gray-400">Memoire is checking your session and loading your sales memory.</p>
        </div>
      </div>
    );
  }

  if (!user && !session) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (session?.access_token && usesSaml(session.access_token, session.user.app_metadata?.provider)) {
    return <ManagedSession token={session.access_token} onSignOut={signOut}>{children}</ManagedSession>;
  }
  return <Fragment key={user?.id ?? session?.user.id}>{children}</Fragment>;
}

function LoadingFallback({
  onRetry,
  onSignOut,
  onOpenDemo,
}: {
  onRetry: () => void;
  onSignOut: () => void;
  onOpenDemo: () => void;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-md rounded-panel bg-white shadow-panel p-6">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-blue">Loading fallback</p>
        <h1 className="mt-2 text-2xl font-bold text-navy">Memoire is taking longer than expected.</h1>
        <p className="mt-3 text-sm leading-6 text-gray-600">
          We could not finish loading your sales memory. You can retry, sign out, or open the demo workspace.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" onClick={onRetry} className="rounded-full bg-navy px-4 py-2 text-sm font-bold text-white">
            Retry
          </button>
          <button type="button" onClick={onSignOut} className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-bold text-gray-700">
            Sign out
          </button>
          <button type="button" onClick={onOpenDemo} className="rounded-full border border-amber-200 bg-amber-50 px-4 py-2 text-sm font-bold text-amber-700">
            Open Demo Workspace
          </button>
        </div>
      </div>
    </div>
  );
}

function ManagedSession({ token, children, onSignOut }: ProtectedRouteProps & {
  token: string; onSignOut: () => unknown;
}) {
  const [checked, setChecked] = useState<{ token: string; access: Access | null; denied?: boolean }>();
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function check() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const access = await adminRequest('memoire', token, { action: 'access' }, controller.signal);
        if (!controller.signal.aborted) setChecked({ token, access });
      } catch {
        if (!controller.signal.aborted) setChecked({ token, access: null, denied: true });
      } finally { busy = false; }
    }
    void check();
    const timer = window.setInterval(check, 30000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [token]);
  if (checked?.token !== token) return <p role="status">Checking organization access…</p>;
  if (checked.denied) return <main className="mx-auto max-w-md p-8">
    <p role="alert">Organization access could not be verified.</p>
    <button type="button" className="p-3" onClick={() => window.location.reload()}>Retry</button>
    <button type="button" className="p-3" onClick={() => void onSignOut()}>Sign out</button>
  </main>;
  return <OrganizationAccess.Provider value={checked.access}>{children}</OrganizationAccess.Provider>;
}
