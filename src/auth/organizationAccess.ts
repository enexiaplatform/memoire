import { createContext } from 'react';
import type { Access } from '../enexia/admin';

export const OrganizationAccess = createContext<Access | null>(null);

// Presentation hint only. Both the server and the issuer authenticate independently.
export function usesSaml(token: string, provider?: string) {
  if (provider?.startsWith('sso:')) return true;
  try {
    const claims = JSON.parse(atob(token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')));
    return Array.isArray(claims.amr) && claims.amr.some((a: { method?: string }) => a.method === 'sso/saml');
  } catch { return false; }
}
