import { readJson } from '../enexia/transport.mjs';
import { exact, requireValid, uuid, validateInput } from '../enexia/contracts.mjs';
import { activityId, activityItem, reviewState, workflowId, workflows } from '../enexia/workflows.mjs';

// Bind database RPC access to the Memoire adapter as well as the SAML user.
// The raw route key never goes to a browser, Atlas or the Auth endpoint.
export function workflowStoreKey(env, organizationId, routes) {
  try {
    const keys = JSON.parse(env.ENEXIA_WORKFLOW_STORE_KEYS);
    if (!keys || Array.isArray(keys) || !Object.hasOwn(keys, organizationId)) return null;
    const key = keys[organizationId];
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(key)
        || Buffer.from(key, 'base64url').toString('base64url') !== key
        || Object.values(keys).filter(value => value === key).length !== 1
        || env.ENEXIA_SSO_SECRET === key || routes.some(r => r.secret === key || r.consumerKey === key)) return null;
    return key;
  } catch { return null; }
}

function reference(workspaceId, assetId, version) {
  uuid(workspaceId);
  validateInput('inspect', { assetId, version });
  return { workspaceId, assetId, version };
}

export function workflowInput(body, center = false) {
  try {
    const { action } = body;
    if (center) {
      if (action === 'inbox') {
        exact(body, ['action']);
        return { action };
      }
      if (action !== 'read') return null;
      exact(body, ['action', 'workspaceId', 'assetId', 'version', 'kind']);
      const { assetId, version, workspaceId, kind } = body;
      validateInput('seen', { assetId, version, kind });
      return { action, pin: reference(workspaceId, assetId, version), kind };
    }
    if (action === 'watch') {
      exact(body, ['action', 'workspaceId', 'assetId', 'version']);
      return { action, pin: reference(body.workspaceId, body.assetId, body.version) };
    }
    if (action === 'sync') {
      exact(body, ['action']);
      return { action };
    }
    if (action === 'remove') {
      exact(body, ['action', 'id']);
      return { action, id: uuid(body.id) };
    }
  } catch { return null; }
  return null;
}

function checkedRows(rows) {
  requireValid(Array.isArray(rows) && rows.length <= workflows[workflowId].maxWatches);
  const ids = new Set();
  return rows.map(row => {
    exact(row, ['id', 'workspace_id', 'asset_id', 'version']);
    const id = uuid(row.id);
    requireValid(!ids.has(id));
    ids.add(id);
    return { id, pin: reference(row.workspace_id, row.asset_id, row.version) };
  });
}

// No remote content, status or owner ID is persisted. Auth and the RPC select
// the owner; only the canonical Enexia principal leaves the host for inspection.
export async function runWorkflow(input, context) {
  const { exchange, principal, session, issuer, apiKey, fetchImpl } = context;
  const inspect = pin => exchange.call('inspect', principal, pin);
  const args = {
    p_action: ['read', 'inbox'].includes(input.action) ? 'sync' : input.action, p_org: session.localOrganizationId,
    p_provider: session.providerId, p_workflow: workflowId,
  };
  if (input.action === 'watch') {
    const { pin } = input;
    if (!exchange.canWatch(principal, pin.workspaceId)) return { status: 404 };
    const data = await inspect(pin);
    reviewState(data, pin.version);
    if (data.status !== 'current') return { status: 409 };
    args.p_workspace = pin.workspaceId;
    args.p_asset = pin.assetId;
    args.p_version = pin.version;
  } else if (input.action === 'remove') {
    args.p_id = input.id;
  }

  const response = await fetchImpl(issuer + '/rest/v1/rpc/enexia_reference_watches', {
    method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit',
    signal: AbortSignal.timeout(6000), referrerPolicy: 'no-referrer',
    headers: { apikey: apiKey, Authorization: 'Bearer ' + session.accessToken, 'Content-Type': 'application/json',
      'x-enexia-watch-key': context.storeKey },
    body: JSON.stringify(args),
  });
  if (!response.ok) return { status: [401, 403, 409].includes(response.status) ? response.status : 502 };
  const rows = checkedRows(await readJson(response));
  if (input.action === 'watch') {
    const { pin } = input;
    requireValid(rows.length === 1 && rows[0].pin.workspaceId === pin.workspaceId
      && rows[0].pin.assetId === pin.assetId && rows[0].pin.version === pin.version);
    return { status: 200, data: { id: rows[0].id } };
  }
  if (input.action === 'remove') {
    requireValid(rows.length === 0);
    return { status: 200, data: { ok: true } };
  }

  if (input.action === 'read') {
    const { workspaceId, assetId, version } = input.pin;
    const watched = rows.some(({ pin }) => pin.workspaceId === workspaceId && pin.assetId === assetId
      && pin.version === version);
    if (!watched || !exchange.canWatch(principal, workspaceId, activityId)) return { status: 404 };
    await exchange.call('seen', principal, { ...input.pin, kind: input.kind });
    return { status: 200, data: { ok: true } };
  }
  if (input.action === 'inbox') {
    // Never turn an unavailable watch into a reference, even from an older snapshot.
    const results = await Promise.all(rows.map(async ({ pin }) => {
      if (!exchange.canWatch(principal, pin.workspaceId, activityId)) return null;
      try {
        return activityItem(pin, await exchange.call('activity', principal, pin));
      } catch { return null; }
    }));
    const items = results.filter(Boolean);
    return { status: 200, data: { items, partial: items.length !== rows.length } };
  }

  // Check the bounded list live. If a route or permission disappears, the
  // only UI action left for that entry is removing its opaque local watch.
  const items = await Promise.all(rows.map(async ({ id, pin }) => {
    try {
      const { state, reviewDate } = reviewState(await inspect(pin), pin.version);
      return { id, ...pin, state, reviewDate };
    } catch {
      return { id, state: 'unavailable' };
    }
  }));
  return { status: 200, data: { items } };
}
