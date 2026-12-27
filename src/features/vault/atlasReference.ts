const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const endpoint = '/api/commercial?resource=enexia-';

export function parseReference(text: string) {
  const parts = text.trim().split(':');
  const [source, workspaceId, assetId, revision] = parts;
  if (parts.length !== 4 || source !== 'atlas' || !uuid.test(workspaceId) || !uuid.test(assetId)
    || !/^[1-9][0-9]{0,9}$/.test(revision) || Number(revision) > 2147483647) return null;
  return { workspaceId, assetId, version: Number(revision) };
}

export type Reference = NonNullable<ReturnType<typeof parseReference>>;
export type AtlasSummary = {
  title: string; domain: string; assetType: string; evidenceCount: number; reviewDate: string | null;
};

// The Atlas wire date is inclusive through the end of that UTC day.
// Compare instants so the operator's time zone cannot extend a preview.
export function reviewDeadline(reviewDate: string | null) {
  return reviewDate === null ? Infinity : Date.parse(reviewDate + 'T23:59:59.999Z') + 1;
}

function summary(data: unknown): AtlasSummary {
  if (!data || typeof data !== 'object') throw new Error('Invalid Atlas reply');
  const { title, domain, assetType, evidenceCount, reviewDate } = data as Partial<AtlasSummary>;
  if (typeof title !== 'string' || typeof domain !== 'string' || typeof assetType !== 'string'
    || [title, domain, assetType].some(label => !label.trim() || label.length > 240)
    || typeof evidenceCount !== 'number'
    || !Number.isSafeInteger(evidenceCount) || evidenceCount < 1 || evidenceCount > 2147483647
    || (reviewDate !== null && (typeof reviewDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(reviewDate)
      || Date.now() >= reviewDeadline(reviewDate)
      || !Number.isFinite(Date.parse(reviewDate)) || new Date(reviewDate).toISOString().slice(0, 10) !== reviewDate))) {
    throw new Error('Invalid Atlas reply');
  }
  return { title, domain, assetType, evidenceCount, reviewDate };
}

export type AtlasWatch =
  | { id: string; state: 'unavailable' }
  | (Reference & { id: string; state: 'watching' | 'changed' | 'expired' | 'due'; reviewDate: string | null });

export type WatchAction = { action: 'sync' } | { action: 'remove'; id: string } | ({ action: 'watch' } & Reference);
export class WatchConflict extends Error {}

export function samePin(a: Reference, b: Reference) {
  return a.workspaceId === b.workspaceId && a.assetId === b.assetId && a.version === b.version;
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}

function validPin(pin: Reference) {
  return validId(pin.workspaceId) && validId(pin.assetId) && Number.isInteger(pin.version)
    && pin.version > 0 && pin.version <= 2147483647;
}

// Each sync is a replacement snapshot. Never fill in a redacted row from an older one.
function watches(items: unknown): AtlasWatch[] {
  if (!Array.isArray(items)) throw new Error('Invalid Atlas watches');
  const rows = new Map<string, AtlasWatch>();
  for (const item of items) {
    if (!validId(item?.id)) throw new Error('Invalid Atlas watch');
    const { id, state, assetId, workspaceId, version, reviewDate } = item;
    const before = rows.get(id);
    if (state === 'unavailable' || before?.state === 'unavailable') {
      rows.set(id, { id, state: 'unavailable' });
      continue;
    }
    if (!validPin(item) || !['watching', 'changed', 'due', 'expired'].includes(state)
        || (reviewDate !== null && (typeof reviewDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(reviewDate)
          || !Number.isFinite(reviewDeadline(reviewDate)) || new Date(reviewDate).toISOString().slice(0, 10) !== reviewDate))
        || (before && (!samePin(before, item) || before.state !== state || before.reviewDate !== reviewDate))) {
      throw new Error('Invalid Atlas watch');
    }
    rows.set(id, { id, state, assetId, workspaceId, version, reviewDate });
  }
  if (rows.size > 5) throw new Error('Invalid watch count');
  const unique: AtlasWatch[] = [];
  for (const row of rows.values()) {
    if (row.state === 'unavailable' || !unique.some(other => other.state !== 'unavailable' && samePin(row, other))) {
      unique.push(row);
    }
  }
  return unique;
}

// Only the fixed, same-origin Memoire endpoint receives the account credential.
// Never send a search term, Vault node, arbitrary link or original clipboard text.
export function atlasReader(token: string, signal: AbortSignal, send = fetch) {
  async function request(action: 'capabilities' | 'resolve' | 'events' | 'workflow',
    body?: (Reference & { after?: '0' }) | WatchAction) {
    if (!token || signal.aborted) throw new Error('Atlas unavailable');
    const response = await send(endpoint + action, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + token, 'x-memoire-data-workspace': 'default',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store', redirect: 'error', credentials: 'same-origin', referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if (response.status === 409 && action === 'workflow') throw new WatchConflict('Check watch or version');
    if (!response.ok) throw new Error('Atlas unavailable');
    const data = await response.json();
    if (signal.aborted) throw new Error('Atlas unavailable');
    return data;
  }

  async function capabilities() {
    const data = await request('capabilities');
    const enabled = data?.enabled === true;
    const workflows = enabled && data.workflows === true;
    const linkSpaces = enabled && Array.isArray(data.linkSpaces) && data.linkSpaces.every(validId)
      ? data.linkSpaces as string[] : [];
    const agentSpaces = workflows && Array.isArray(data.agentSpaces)
      ? linkSpaces.filter(id => data.agentSpaces.includes(id)) : [];
    const analyticsSpaces = enabled && Array.isArray(data.analyticsSpaces)
      ? (data.analyticsSpaces as { id: string; name: string }[]).filter(s =>
        s && linkSpaces.includes(s.id) && typeof s.name === 'string' && s.name.trim() && s.name.length <= 100) : [];
    return { enabled, workflows, ...(analyticsSpaces.length ? { analyticsSpaces } : {}), ...(agentSpaces.length ? { agentSpaces } : {}), ...(linkSpaces.length ? { linkSpaces } : {}),
      ...(linkSpaces.length && data.insights === true && ['local', 'groq'].includes(data.copilot)
        ? { copilot: data.copilot as 'local' | 'groq' } : {}),
      ...(linkSpaces.length && data.insights === true ? { insights: true } : {}), ...(data?.references === false ? { references: false as boolean } : {}), ...(workflows && data.activity === true ? { activity: true } : {}),
      ...(enabled && Array.isArray(data.discovery) ? { discovery: data.discovery as unknown } : {}) };
  }

  return {
    capabilities,
    async enabled() {
      return (await capabilities()).enabled;
    },
    async workflow(command: WatchAction): Promise<AtlasWatch[]> {
      if (command.action === 'watch') {
        const { workspaceId, assetId, version } = command;
        if (!validPin(command)) throw new Error('Invalid Atlas reference');
        const created = await request('workflow', { action: 'watch', workspaceId, assetId, version });
        if (!validId(created?.id)) throw new Error('Watch not confirmed');
      } else if (command.action === 'remove') {
        if (!validId(command.id)) throw new Error('Invalid watch');
        const removed = await request('workflow', { action: 'remove', id: command.id });
        if (removed?.ok !== true) throw new Error('Removal not confirmed');
      } else if (command.action !== 'sync') throw new Error('Unsupported action');
      return watches((await request('workflow', { action: 'sync' }))?.items);
    },
    async read({ workspaceId, assetId, version }: Reference) {
      const reference = { workspaceId, assetId, version };
      const resolved = summary(await request('resolve', reference));
      // Publish nothing until the pinned revision has passed the invalidation check.
      const reply = await request('events', { ...reference, after: '0' });
      if (!Array.isArray(reply?.events)) throw new Error('Invalid Atlas events');
      if (reply.events.length) return null;
      if (reply.next !== '0') throw new Error('Incomplete Atlas events');
      return resolved;
    },
  };
}
