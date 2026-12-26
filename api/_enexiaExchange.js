import { activityId, uuid, validateInput } from '../enexia/contracts.mjs';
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

// Browser inputs describe a reference or a personal watch. The authenticated principal,
// active organization and permitted destination are resolved anew on every read.
export function createEnexiaExchangeHandler({
  env = process.env, fetchImpl = fetch, exchangeFactory = createExchange,
} = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const fail = status => res.status(status).json({ error: 'Atlas reference unavailable.' });
    const resource = req.query?.resource;
    const probe = resource === 'enexia-capabilities';
    const unavailable = () => probe ? res.status(200).json({ enabled: false }) : fail(404);
    const center = resource === 'enexia-center';
    const workflow = center || resource === 'enexia-workflow';
    const workflowsEnabled = env.ENEXIA_WORKFLOWS_ENABLED === 'true';
    if (!probe && !workflow && resource !== 'enexia-resolve' && resource !== 'enexia-events') return fail(404);
    if (req.method !== (probe ? 'GET' : 'POST')) return fail(405);
    if (env.ENEXIA_EXCHANGE_ENABLED !== 'true' || (workflow && !workflowsEnabled)) return unavailable();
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
    const limit = enforceRateLimit(req, 'enexia-exchange-read', null, 60);
    if (!limit.allowed) return rateLimitExceeded(res, limit);
    const token = typeof headers.authorization === 'string' &&
      /^Bearer ([a-z0-9_.-]{1,16384})$/i.exec(headers.authorization)?.[1];
    if (!token) return fail(401);
    const operation = resource === 'enexia-events' ? 'events' : 'resolve';
    if (!probe && !/^application\/json(?:\s*;|$)/i.test(headers['content-type'] || '')) return fail(415);
    const input = probe ? null : workflow ? workflowInput(req.body, center) : inputFor(operation, req.body);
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
      const routes = JSON.parse(env.ENEXIA_EXCHANGE_ROUTES);
      const exchange = exchangeFactory({
        app: 'memoire', origin, issuer, organizations, fetchImpl, workflowsEnabled, ssoSecret: env.ENEXIA_SSO_SECRET,
        routes,
      });
      if (!exchange.supports(principal)) return unavailable();
      if (probe || workflow) {
        const storeKey = workflowsEnabled && workflowStoreKey(env, organizationId, routes);
        const allowed = storeKey && exchange.canWatch(principal);
        const activity = allowed && exchange.canWatch(principal, undefined, activityId);
        if (probe) return res.status(200).json(allowed
          ? { enabled: true, workflows: true, ...(activity ? { activity: true } : {}) } : { enabled: true });
        if (!allowed || (center && !activity)) return unavailable();
        const result = await runWorkflow(input, { exchange, principal, session, issuer, apiKey, fetchImpl, storeKey });
        if (result.status !== 200) return fail(result.status);
        return res.status(200).json(result.data);
      }
      // Only the authenticated and contract-checked projection may leave this adapter.
      const data = await exchange.call(operation, principal, input);
      return res.status(200).json(data);
    } catch {
      return fail(502);
    }
  };
}

export const enexiaExchange = createEnexiaExchangeHandler();
