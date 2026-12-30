import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthContext } from '../../auth/authContext';
import { ActivityCenter } from '../../enexia/ActivityCenter';
import { useDemoWorkspaceMode } from '../../hooks/useDemoWorkspaceMode';
import { supabaseAccountClient } from '../../lib/supabaseClient';
import { getActiveWorkspaceScope } from '../../services/activeWorkspaceScope';
import { atlasReader } from './atlasReference';

export function MemoireCenter() {
  const { user, session, loading } = useAuthContext();
  const demo = useDemoWorkspaceMode();
  const navigate = useNavigate();
  const [approved, approve] = useState<typeof session>(null);
  const eligible = !demo && !loading && !getActiveWorkspaceScope() && session?.user.id === user?.id;
  useEffect(() => {
    approve(null);
    if (!eligible || !supabaseAccountClient || !session?.access_token || !session.expires_at
        || session.expires_at * 1000 <= Date.now()) return;
    const controller = new AbortController();
    void atlasReader(session.access_token, controller.signal).capabilities()
      .then(({ activity }) => { if (activity && !controller.signal.aborted) approve(session); })
      .catch(() => { /* Only explicitly enabled sessions get an inbox. */ });
    return () => controller.abort();
  }, [eligible, session]);
  if (!eligible || !session?.expires_at || approved !== session) return null;
  return <ActivityCenter label="My Atlas watches" token={session.access_token}
    expiresAt={session.expires_at * 1000} onOpen={() => navigate('/app/vault')} />;
}
