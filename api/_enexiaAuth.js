import { readJson } from '../enexia/transport.mjs';
import { command, policyClient } from '../enexia/administration.mjs';
import { createIdentity } from '../enexia/identity.mjs';
import { stagingBackend, stagingKey, stagingOrigin } from '../scripts/staging/isolation.mjs';
import { enforceRateLimit, rateLimitExceeded } from './_rateLimit.js';

const cookieName = '__Host-memoire-enexia';
const cookie = (value, age) =>
  cookieName + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + age;

function readCookie(header) {
  const values = (header || '').split(';').map(pair => pair.trim())
    .filter(pair => pair.startsWith(cookieName + '='));
  return values.length === 1 ? values[0].slice(cookieName.length + 1) : '';
}

// Caller-scoped PostgREST, no admin client. Workspace data owners never identify a login.
export async function membership(issuer, apiKey, session, fetchImpl) {
  const url = new URL('/rest/v1/organization_memberships', issuer);
  url.search = new URLSearchParams({
    select: 'org_id,user_id,role',
    org_id: 'eq.' + session.localOrganizationId,
    user_id: 'eq.' + session.userId,
    limit: '2',
  }).toString();
  const response = await fetchImpl(url, {
    headers: { apikey: apiKey, Authorization: 'Bearer ' + session.accessToken },
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) return false;
  const rows = await readJson(response);
  return Array.isArray(rows) && rows.length === 1 && rows[0]?.org_id === session.localOrganizationId
    && rows[0].user_id === session.userId && typeof rows[0].role === 'string'
    && rows[0].role.trim().length > 0;
}

export function configuredEnexia(env, identityFactory = createIdentity, fetchImpl = fetch) {
  if (env.ENEXIA_SSO_ENABLED !== 'true' || env.VERCEL_ENV !== 'preview') return null;
  const origin = stagingOrigin(env.ENEXIA_APP_ORIGIN);
  if (env.MEMOIRE_STAGING_APP_ORIGIN && env.MEMOIRE_STAGING_APP_ORIGIN !== origin) return null;
  const ref = env.MEMOIRE_STAGING_PROJECT_REF;
  const issuer = stagingBackend(ref, env.SUPABASE_URL, env.VITE_SUPABASE_URL);
  const apiKey = stagingKey(env.VITE_SUPABASE_ANON_KEY, ref, 'anon');
  const identity = identityFactory({
    app: 'memoire', origin, issuer, apiKey, callbackPath: '/enexia/callback',
    secret: env.ENEXIA_SSO_SECRET, organizations: JSON.parse(env.ENEXIA_ORGANIZATIONS), fetchImpl,
  });
  const policy = policyClient({ env, app: 'memoire', issuer, apiKey,
    organizations: JSON.parse(env.ENEXIA_ORGANIZATIONS), send: fetchImpl });
  return { origin, issuer, apiKey, identity, policy };
}

export function createEnexiaHandler({
  env = process.env, identityFactory = createIdentity, fetchImpl = fetch,
} = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const resource = req.query?.resource;
    const admin = resource === 'enexia-admin';
    const directory = resource === 'enexia-directory';
    const fail = status => res.status(status).json({ error: 'Organization sign-in unavailable.' });
    if (!admin && !directory && resource !== 'enexia-start' && resource !== 'enexia-exchange') return fail(404);
    if (req.method !== (directory ? 'GET' : 'POST')) return fail(405);
    try {
      const settings = configuredEnexia(env, identityFactory, fetchImpl);
      if (!settings) return directory ? res.status(200).json({ organizations: [] }) : fail(404);
      const { origin, issuer, apiKey, identity, policy } = settings;
      if (req.headers.host !== new URL(origin).host ||
          (!directory && req.headers.origin !== origin) ||
          (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) return fail(403);
      const limit = enforceRateLimit(req, 'enexia-' + resource, null, directory || admin ? 60 : 12);
      if (!limit.allowed) return rateLimitExceeded(res, limit);
      if (directory) return res.status(200).json({ organizations: identity.list() });
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return fail(415);
      if (admin) {
        const { headers } = req;
        if (Object.keys(req.query).length !== 1 || headers['x-memoire-workspace'] !== undefined
            || headers['x-memoire-data-workspace'] !== undefined) return fail(403);
        let input;
        try { input = command(req.body); } catch { return fail(400); }
        if (!policy) return input.action === 'access' ? res.status(200).json({ disabled: true }) : fail(404);
        if (input.action === 'landing') {
          try { return res.status(200).json(await policy.landing(input.hint)); }
          catch { return fail(403); }
        }
        const token = /^Bearer ([a-z0-9_.-]{1,16384})$/i.exec(headers.authorization || '')?.[1];
        if (!token) return fail(401);
        const actor = await identity.authenticate(token);
        if (!await membership(issuer, apiKey, actor, fetchImpl)) return fail(403);
        try {
          return res.status(200).json(await policy(actor, input));
        } catch (error) { return fail(error.status === 409 ? 409 : 403); }
      }
      const start = resource === 'enexia-start';
      if (!start) res.setHeader('Set-Cookie', cookie('', 0));
      const value = req.body?.[start ? 'organizationId' : 'code'];
      if (typeof value !== 'string' || !value || value.length > 1024 || Object.keys(req.body).length !== 1) return fail(400);
      if (start) {
        const result = await identity.start(value);
        res.setHeader('Set-Cookie', cookie(result.cookie, 300));
        return res.status(200).json({ url: result.url });
      }
      const flow = readCookie(req.headers.cookie);
      if (!flow) return fail(401);
      const session = await identity.finish(value, flow);
      if (!await membership(issuer, apiKey, session, fetchImpl)) return fail(403);
      if (policy) {
        try { await policy(session); } catch { return fail(403); }
      }
      return res.status(200).json({
        userId: session.userId, access_token: session.accessToken, refresh_token: session.refreshToken,
      });
    } catch {
      // Never return upstream responses, provider errors, secrets or cookies.
      return fail(401);
    }
  };
}

export const enexiaAuth = createEnexiaHandler();
