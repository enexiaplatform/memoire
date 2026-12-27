import { createRoot } from 'react-dom/client';
import { EntityLinks } from '../../src/enexia/EntityLinks';
import type { LinkScope } from '../../src/enexia/entities';

// Both checkouts must match the pinned component and its readers before boot.
export function mount(scope: LinkScope & { title: string }) {
  createRoot(document.getElementById('root')!).render(<EntityLinks {...scope} agents insights copilot="groq" />);
}
