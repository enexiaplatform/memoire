import { AdminConsole } from '../../src/enexia/AdminConsole';
import { createRoot } from 'react-dom/client';
import { WorkspaceHome } from '../../src/enexia/WorkspaceHome';
import { EntityLinks } from '../../src/enexia/EntityLinks';
import type { LinkScope } from '../../src/enexia/entities';

// Both checkouts must match the pinned component and its readers before boot.
export function mount(scope: LinkScope & { title: string }) {
  createRoot(document.getElementById('root')!).render(<>
    <AdminConsole host={scope.host} token={scope.token} />
    <WorkspaceHome context={{ app: scope.host, workspace: 'Pilot', identity: 'signed-in', launch: ['atlas', 'memoire'] }}
      workspace={{ token: scope.token, shortcuts: [], switchTo: async () => {},
        analytics: async () => [{ id: scope.workspaceId, name: 'Pilot' }] }} />
    <EntityLinks {...scope} agents insights copilot="groq" />
  </>);
}
