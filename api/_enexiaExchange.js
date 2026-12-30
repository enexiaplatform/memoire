import { readJson } from '../enexia/transport.mjs';
import { analyticsRequest } from '../enexia/analytics.mjs';
import { runAnalytics } from '../enexia/analytics-server.mjs';
import { agentRequest } from '../enexia/agents.mjs';
import { runAgent } from '../enexia/agent-server.mjs';
import { createCopilot } from '../enexia/copilot-server.mjs';
import { copilotRequest, reviewFor } from '../enexia/copilot.mjs';
import { insightRequest, reviewLinks } from '../enexia/insights.mjs';
import { entityCommand } from '../enexia/entities.mjs';
import { currentGrant, permits } from '../enexia/administration.mjs';
import { exact, searchId, activityId, uuid, validateInput } from '../enexia/contracts.mjs';
import { createExchange } from '../enexia/exchange.mjs';
import { workflowInput, runWorkflow, workflowStoreKey } from './_enexiaWorkflow.js';
import { configuredEnexia, membership } from './_enexiaAuth.js';
import { enforceRateLimit, rateLimitExceeded } from './_rateLimit.js';

function inputFor(operation, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  try {
    const { workspaceId, ...payload } = body;
    uuid(workspaceId);
    validateInput(operation, payload);
    return { workspaceId, ...payload };
  } catch { return null; }
}

function selection(body) {
  try {
    exact(body, ['workspaceId', 'action', 'noteId', 'title']);
    const { workspaceId, action, noteId, title } = body;
    uuid(workspaceId);
    if (!['status', 'include', 'exclude'].includes(action) || typeof noteId !== 'string' ||
        !noteId.length || noteId.length > 200 || typeof title !== 'string' || !title.trim()
        || title.length > 160 || /[\p{Cc}\p{Cf}]/u.test(title)) return null;
    return body;
  } catch { return null; }
}

async function selectTitle(input, session, storeKey, issuer, apiKey, send) {
  const response = await send(issuer + '/rest/v1/rpc/enexia_select_title', {
    method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit',
    signal: AbortSignal.timeout(6000), referrerPolicy: 'no-referrer',
    headers: { apikey: apiKey, Authorization: 'Bearer ' + session.accessToken, 'Content-Type': 'application/json',
      'x-enexia-watch-key': storeKey },
    body: JSON.stringify({ p_org: session.localOrganizationId, p_provider: session.providerId,
      p_workspace: input.workspaceId, p_action: input.action, p_note: input.noteId, p_title: input.title }),
  });
  if (!response.ok) return null;
  const included = await readJson(response, 128);
  return typeof included === 'boolean' ? { included } : null;
}

// Browser inputs describe a reference or a personal watch. The authenticated principal,
// active organization and permitted destination are resolved anew on every read.
export function createEnexiaExchangeHandler({
  env = process.env, fetchImpl = fetch, modelFetch = fetch, exchangeFactory = createExchange,
} = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const fail = status => res.status(status).json({ error: 'Atlas reference unavailable.' });
    const resource = req.query?.resource;
    const assisting = resource === 'enexia-copilot';
    const agent = resource === 'enexia-agents';
    const reviewing = agent || assisting || resource === 'enexia-insights';
    const analytics = resource === 'enexia-analytics';
    const linking = analytics || reviewing || resource === 'enexia-links';
    const probe = resource === 'enexia-capabilities';
    const unavailable = () => probe ? res.status(200).json({ enabled: false }) : fail(404);
    const search = resource === 'enexia-search';
    const selecting = resource === 'enexia-selection';
    const center = resource === 'enexia-center';
    const workflow = center || resource === 'enexia-workflow';
    const workflowsEnabled = env.ENEXIA_WORKFLOWS_ENABLED === 'true';
    if (!probe && !linking && !workflow && !search && !selecting && resource !== 'enexia-resolve' && resource !== 'enexia-events') return fail(404);
    if (req.method !== (probe ? 'GET' : 'POST')) return fail(405);
    if (env.ENEXIA_EXCHANGE_ENABLED !== 'true' || ((workflow || search || selecting) && !workflowsEnabled)) return unavailable();
    if (Object.keys(req.query).length !== 1) return fail(400);

    let settings;
    try {
      settings = configuredEnexia(env, undefined, fetchImpl);
    } catch { return unavailable(); }
    if (!settings) return unavailable();
    const { origin, issuer, apiKey, identity } = settings;
    const headers = req.headers;
    if (headers.host !== new URL(origin).host ||
        ((!probe || headers.origin !== undefined) && headers.origin !== origin) ||
        (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin')) return fail(403);
    // The initial integration is available only from the personal workspace.
    // Neither a named workspace nor its separate data owner can act for a login.
    if (headers['x-memoire-workspace'] !== undefined ||
        (headers['x-memoire-data-workspace'] !== undefined && headers['x-memoire-data-workspace'] !== 'default')) {
      return fail(403);
    }
    const limit = enforceRateLimit(req, analytics ? 'enexia-analytics' : agent ? 'enexia-agents' : assisting ? 'enexia-copilot' : reviewing ? 'enexia-insights' : linking ? 'enexia-links' : 'enexia-exchange-read',
      null, agent ? 30 : reviewing ? 15 : 60);
    if (!limit.allowed) return rateLimitExceeded(res, limit);
    const token = typeof headers.authorization === 'string' &&
      /^Bearer ([a-z0-9_.-]{1,16384})$/i.exec(headers.authorization)?.[1];
    if (!token) return fail(401);
    const operation = search ? 'search' : resource === 'enexia-events' ? 'events' : 'resolve';
    if (!probe && !/^application\/json(?:\s*;|$)/i.test(headers['content-type'] || '')) return fail(415);
    if (linking) {
      if (!settings.policy) return unavailable();
      try {
        if (analytics) analyticsRequest(req.body);
        else if (agent) agentRequest(req.body);
        else if (assisting) copilotRequest(req.body);
        else if (reviewing) insightRequest(req.body);
        else entityCommand('memoire', req.body);
      } catch { return fail(400); }
    }
    const input = probe ? null : linking ? req.body : selecting ? selection(req.body) : workflow ? workflowInput(req.body, center) : inputFor(operation, req.body);
    if (!probe && !input) return fail(400);

    let session;
    try {
      session = await identity.authenticate(token);
    } catch { return fail(401); }

    try {
      const { userId, organizationId, providerId, subject, expiresAt } = session;
      const principal = { userId, organizationId, providerId, subject, expiresAt };
      const organizations = JSON.parse(env.ENEXIA_ORGANIZATIONS);
      if (!organizations.some(org => org.id === organizationId && org.providerId === providerId
          && org.apps.includes('memoire') && org.apps.includes('atlas'))) return unavailable();
      if (!await membership(issuer, apiKey, session, fetchImpl)) return fail(403);
      const copilot = createCopilot(env, modelFetch);
      const feature = analytics ? (input.scope === 'team' ? 'teamAnalytics' : 'analytics')
        : agent ? 'agents' : assisting ? (input.mode === 'groq' ? 'generation' : 'copilot') : reviewing ? 'insights' : linking ? 'links' : search || selecting ? 'discovery'
        : center ? 'activity' : workflow ? 'automation' : 'references';
      let rights;
      if (settings.policy) {
        try { rights = await settings.policy(session); } catch { return fail(403); }
        if (!probe && !permits(rights, feature)) return fail(403);
      }
      // A delayed provider result cannot outlive its membership, session
      // or policy revision. Only check again, never retry the operation.
      const deliver = async data => {
        try {
          if (!await membership(issuer, apiKey, session, fetchImpl)) return fail(403);
          if (settings.policy && !currentGrant(rights, await settings.policy(session), feature)) return fail(403);
          if (expiresAt <= Math.floor(Date.now() / 1000)) return fail(401);
          return res.status(200).json(data);
        } catch { return fail(403); }
      };
      const routes = JSON.parse(env.ENEXIA_EXCHANGE_ROUTES);
      const exchange = exchangeFactory({
        app: 'memoire', origin, issuer, organizations, fetchImpl, workflowsEnabled, ssoSecret: env.ENEXIA_SSO_SECRET,
        routes,
      });
      if (!exchange.supports(principal)) return unavailable();
      if (linking) {
        const { workspaceId, document } = input;
        if (!exchange.entityRoute(organizationId, workspaceId)) return unavailable();
        if (analytics) {
          try {
            const report = await runAnalytics(input, {
              rights, organizationId, copilot, enabled: exchange.analyticsEnabled(organizationId, workspaceId),
              policy: command => settings.policy(session, command),
              portfolio: query => exchange.call('portfolio', principal, { ...query, workspaceId }),
              check: async () => {
                if (!await membership(issuer, apiKey, session, fetchImpl)
                    || !currentGrant(rights, await settings.policy(session), feature)
                    || expiresAt <= Math.floor(Date.now() / 1000)) throw Error('Access changed');
              },
            });
            return deliver(report);
          } catch { return unavailable(); }
        }
        if (reviewing) {
          try {
            const load = onPins => reviewLinks(reviewFor(input), {
              onPins,
              read: request => settings.policy(session, { action: 'insights', request }),
              resolve: pin => exchange.call('resolve', principal, pin),
              evidence: batch => exchange.call('evidence', principal, batch),
            });
            if (!agent && !assisting) return deliver(await load());
            const check = async () => {
              if (!await membership(issuer, apiKey, session, fetchImpl)
                  || !currentGrant(rights, await settings.policy(session), feature)
                  || expiresAt <= Math.floor(Date.now() / 1000)) throw Error('Access changed');
            };
            const issue = command => settings.policy(session, command);
            const answer = agent ? await runAgent(input, {
              rights, load, check, issue,
              enabled: !!workflowStoreKey(env, organizationId, routes) && exchange.agentEnabled(organizationId, workspaceId),
              inspect: pin => exchange.call('inspect', principal, { workspaceId, ...pin }),
            }) : await copilot.run(input, { organizationId, rights, load, check, reserve: issue });
            return deliver(answer);
          } catch { return unavailable(); }
        }
        // No Memoire record identifier, search term or label ever enters Atlas.
        // Verify the release again before disclosing the result to this browser.
        const pin = { workspaceId, assetId: document.id, version: document.version };
        try {
          await exchange.call('resolve', principal, pin);
          const data = await settings.policy(session, { action: 'entities', request: input });
          await exchange.call('resolve', principal, pin);
          return deliver(data);
        } catch (error) { return error.status === 409 ? fail(409) : unavailable(); }
      }
      if (probe || workflow || search || selecting) {
        const storeKey = workflowsEnabled && workflowStoreKey(env, organizationId, routes);
        const allowed = storeKey && permits(rights, 'automation') && exchange.canWatch(principal);
        const activity = allowed && permits(rights, 'activity') && exchange.canWatch(principal, undefined, activityId);
        if (probe || search || selecting) {
          const scopes = !storeKey || !permits(rights, 'discovery') ? [] : routes.filter(r => r.organizationId === organizationId &&
            typeof r.searchLabel === 'string' && r.searchLabel.trim() && r.searchLabel.length <= 100 &&
            exchange.canWatch(principal, r.workspaceId, searchId))
            .map(r => ({ id: r.workspaceId, name: r.searchLabel }));
          const linkSpaces = !probe || !permits(rights, 'links') ? [] : routes.filter(r =>
            r.organizationId === organizationId && exchange.entityRoute(organizationId, r.workspaceId)).map(r => r.workspaceId);
          const agentSpaces = allowed && permits(rights, 'agents')
            ? linkSpaces.filter(id => exchange.agentEnabled(organizationId, id)) : [];
          const analyticsSpaces = probe && permits(rights, 'analytics') ? routes.filter(r =>
            exchange.analyticsEnabled(organizationId, r.workspaceId) && typeof r.searchLabel === 'string'
            && r.searchLabel.trim() && r.searchLabel.length <= 100)
            .map(r => ({ id: r.workspaceId, name: r.searchLabel })) : [];
          if (probe) return res.status(200).json({ ...(analyticsSpaces.length ? { analyticsSpaces } : {}),
            ...(agentSpaces.length ? { agentSpaces } : {}), ...(linkSpaces.length ? { linkSpaces } : {}),
            ...(linkSpaces.length ? copilot.capability(organizationId, rights) : {}),
            ...(linkSpaces.length && permits(rights, 'insights') ? { insights: true } : {}), enabled: permits(rights, 'references') || !!allowed || scopes.length > 0,
            ...(!permits(rights, 'references') ? { references: false } : {}), ...(allowed ? { workflows: true } : {}),
            ...(activity ? { activity: true } : {}), ...(scopes.length ? { discovery: scopes } : {}) });
          if (!scopes.some(scope => scope.id === input.workspaceId)) return unavailable();
          if (selecting) {
            const result = await selectTitle(input, session, storeKey, issuer, apiKey, fetchImpl);
            return result ? deliver(result) : unavailable();
          }
          const found = await exchange.call('search', principal, input);
          return deliver(found);
        }
        if (!allowed || (center && !activity)) return unavailable();
        const result = await runWorkflow(input, { exchange, principal, session, issuer, apiKey, fetchImpl, storeKey });
        if (result.status !== 200) return fail(result.status);
        return deliver(result.data);
      }
      // Only the authenticated and contract-checked projection may leave this adapter.
      const data = await exchange.call(operation, principal, input);
      return deliver(data);
    } catch {
      return fail(502);
    }
  };
}

export const enexiaExchange = createEnexiaExchangeHandler();
