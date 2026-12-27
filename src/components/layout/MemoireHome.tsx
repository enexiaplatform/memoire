import { useContext } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthContext } from '../../auth/authContext';
import { OrganizationAccess } from '../../auth/organizationAccess';
import { memoireSession } from '../../auth/workspaceSession';
import { getFeature } from '../../config/featureRegistry';
import { atlasReader } from '../../features/vault/atlasReference';
import { AppSwitcher } from '../../enexia/AppSwitcher';
import { memoireShell } from '../../enexiaContext';
import { useDemoWorkspaceMode } from '../../hooks/useDemoWorkspaceMode';
import { getActiveWorkspaceScope } from '../../services/activeWorkspaceScope';

export function MemoireHome({ openDeals, close }: { openDeals?: number | null; close?: () => void }) {
  const { user, session } = useAuthContext();
  const access = useContext(OrganizationAccess);
  const demo = useDemoWorkspaceMode();
  const navigate = useNavigate();
  const scope = getActiveWorkspaceScope();
  const shortcuts = (['today', 'opportunities', 'business-vault'] as const).flatMap(id => {
    const feature = getFeature(id);
    const path = feature?.route;
    if (!feature || !path) return [];
    const detail = id === 'today' ? 'Daily priorities' : id === 'business-vault' ? 'Notes & references'
      : openDeals == null ? 'Review pipeline' : openDeals + ' active';
    return [{ name: feature.label, detail, open() { close?.(); navigate(path); } }];
  });
  return <AppSwitcher context={memoireShell(demo, !!user, scope?.name)}
    key={JSON.stringify([user?.id, scope?.workspaceId, access?.revision])}
    workspace={access && !demo && session && session.user.id === user?.id
      ? { ...memoireSession(session.access_token), shortcuts,
        analytics: !scope ? async signal => {
          const access = await atlasReader(session.access_token, signal).capabilities();
          return access.analyticsSpaces ?? [];
        } : undefined } : undefined} />;
}
