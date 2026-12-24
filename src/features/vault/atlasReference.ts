const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const endpoint = '/api/commercial?resource=enexia-';

export function parseReference(text: string) {
  const parts = text.trim().split(':');
  const [source, workspaceId, assetId, revision] = parts;
  if (parts.length !== 4 || source !== 'atlas' || !uuid.test(workspaceId) || !uuid.test(assetId)
    || !/^[1-9][0-9]{0,9}$/.test(revision) || Number(revision) > 2147483647) return null;
  return { workspaceId, assetId, version: Number(revision) };
}

type Reference = NonNullable<ReturnType<typeof parseReference>>;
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

// Only the fixed, same-origin Memoire endpoint receives the account credential.
// Never send a search term, Vault node, arbitrary link or original clipboard text.
export function atlasReader(token: string, signal: AbortSignal, send = fetch) {
  async function request(action: 'capabilities' | 'resolve' | 'events', body?: Reference & { after?: '0' }) {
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
    if (!response.ok) throw new Error('Atlas unavailable');
    const data = await response.json();
    if (signal.aborted) throw new Error('Atlas unavailable');
    return data;
  }

  return {
    async enabled() {
      return (await request('capabilities'))?.enabled === true;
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
