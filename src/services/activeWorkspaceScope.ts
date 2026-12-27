export type ActiveWorkspaceScope = Readonly<{
  ownerId: string;
  workspaceId: string;
  dataOwnerId: string;
  name: string;
}>;

export const NATIVE_WORKSPACE_HEADER = 'x-memoire-data-workspace';
const selectionKey = 'memoire.active-data-workspace.v1';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const nativeWorkspacesEnabled = import.meta.env?.VITE_ENABLE_NATIVE_WORKSPACES === 'true';

let activeScope: ActiveWorkspaceScope | null = null;

export function getActiveWorkspaceScope() {
  return activeScope;
}

/** A document serves one data scope. Switching opens a fresh document. */
export function activateWorkspaceScope(scope: ActiveWorkspaceScope) {
  if (activeScope?.ownerId === scope.ownerId && activeScope.workspaceId === scope.workspaceId
      && activeScope.dataOwnerId === scope.dataOwnerId) return;
  if (activeScope) throw new Error('Reload before switching workspaces.');
  if (![scope.ownerId, scope.workspaceId, scope.dataOwnerId].every(value => uuid.test(value)) || scope.ownerId === scope.dataOwnerId) {
    throw new Error('Workspace data scope is invalid.');
  }
  activeScope = Object.freeze({ ...scope });
}

export function dataOwnerForLogin(loginId?: string | null) {
  return loginId && activeScope?.ownerId === loginId ? activeScope.dataOwnerId : loginId;
}

const defaultKey = 'memoire.default-data-workspace.v1';

export function readDefaultWorkspace(ownerId: string) {
  try {
    const value = window.localStorage.getItem(`${defaultKey}:${ownerId}`);
    return value && uuid.test(value) ? value.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function saveDefaultWorkspace(ownerId: string, workspaceId: string | null) {
  const key = `${defaultKey}:${ownerId}`;
  if (workspaceId === null) window.localStorage.removeItem(key);
  else {
    if (!uuid.test(workspaceId)) throw new Error('Workspace selection is invalid.');
    window.localStorage.setItem(key, workspaceId.toLowerCase());
  }
}

export function readWorkspaceSelection(ownerId: string) {
  const key = `${selectionKey}:${ownerId}`;
  let workspaceId = window.sessionStorage.getItem(key);
  // Pin the initial choice to this tab. Another tab changing its default
  // must never switch a running document to a different data scope.
  if (workspaceId === null) {
    workspaceId = readDefaultWorkspace(ownerId) ?? '';
    window.sessionStorage.setItem(key, workspaceId);
  }
  if (workspaceId === '') return null;
  if (workspaceId && !uuid.test(workspaceId)) throw new Error('Workspace selection is invalid.');
  return workspaceId?.toLowerCase() ?? null;
}

export function openWorkspace(ownerId: string, workspaceId: string | null) {
  const key = `${selectionKey}:${ownerId}`;
  if (workspaceId) {
    if (!uuid.test(workspaceId)) throw new Error('Workspace selection is invalid.');
    window.sessionStorage.setItem(key, workspaceId.toLowerCase());
  } else {
    window.sessionStorage.setItem(key, '');
  }
  window.location.assign('/app/today');
}

export function activeWorkspaceHeaders(): Record<string, string> {
  return activeScope ? { [NATIVE_WORKSPACE_HEADER]: activeScope.workspaceId } : {};
}
