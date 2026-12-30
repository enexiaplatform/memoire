import type { ShellContext } from './enexia/platform';

export function memoireShell(demo: boolean, signedIn: boolean, workspaceName?: string): ShellContext {
  return {
    app: 'memoire',
    identity: demo ? 'demo' : signedIn ? 'signed-in' : 'local',
    workspace: demo ? 'Demo workspace' : (signedIn && workspaceName?.trim()) || 'Personal workspace',
    launch: ['atlas'],
  };
}
