import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { configuredEnexia } from '../../api/_enexiaAuth.js';
import { createEnexiaExchangeHandler } from '../../api/_enexiaExchange.js';
import { createExchange } from '../../enexia/exchange.mjs';
import { atlasReader, parseReference } from '../../src/features/vault/atlasReference.ts';
import { fixture } from '../../scripts/enexia-idp-fixture.mjs';

const ref = 'enexiaidentitytestxx';
const origin = 'https://memoire-staging.vercel.app';
const atlasOrigin = 'https://atlas-staging.example.test';
const secret = () => randomBytes(32).toString('base64url');
const example = { title: 'Evidence', domain: 'Lab', assetType: 'Report', evidenceCount: 2, reviewDate: null };

async function rehearsal() {
  const idp = fixture({ issuer: 'https://' + ref + '.supabase.co', apiKey: 'sb_publishable_fixture' });
  const org = { ...idp.org, localId: randomUUID() };
  const pin = { workspaceId: randomUUID(), assetId: randomUUID(), version: 2 };
  const route = { organizationId: org.id, workspaceId: pin.workspaceId, atlasOrigin,
    consumerId: randomUUID(), consumerKey: secret(), secret: secret() };
  const env = {
    VERCEL_ENV: 'preview', ENEXIA_SSO_ENABLED: 'true', ENEXIA_EXCHANGE_ENABLED: 'true',
    ENEXIA_APP_ORIGIN: origin, MEMOIRE_STAGING_PROJECT_REF: ref, ENEXIA_SSO_SECRET: idp.secret,
    SUPABASE_URL: idp.issuer, VITE_SUPABASE_URL: idp.issuer, VITE_SUPABASE_ANON_KEY: idp.apiKey,
    ENEXIA_ORGANIZATIONS: JSON.stringify([org]), ENEXIA_EXCHANGE_ROUTES: JSON.stringify([route]),
  };
  const { identity } = configuredEnexia(env, undefined, idp.fetchImpl);
  const begin = await identity.start(org.id);
  const session = await identity.finish(idp.login(begin.url), begin.cookie);
  const atlas = createExchange({ app: 'atlas', issuer: idp.issuer, origin: atlasOrigin,
    organizations: [{ ...org, localId: randomUUID() }], routes: [route] });
  const trace = { users: 0, memberships: [], atlas: [], active: true, offline: false };
  const fetchImpl = async (url, options) => {
    const target = new URL(url);
    if (target.origin === atlasOrigin) {
      trace.atlas.push({ url: target, options });
      if (trace.revokeDuringRead) trace.active = false;
      if (trace.offline) throw Error('private upstream detail');
      const op = target.pathname.split('/').pop();
      const verified = atlas.verify(op, JSON.parse(options.body), Object.fromEntries(new Headers(options.headers)));
      const { request } = verified;
      assert.equal(verified.subject, session.subject);
      assert.equal(request.organizationId, org.id);
      assert.equal(verified.consumerId, route.consumerId);
      const data = op === 'resolve' ? example : trace.invalidated
        ? { events: [{ id: randomUUID(), seq: '1', version: 3, occurredAt: new Date().toISOString() }], next: '1' }
        : { events: [], next: request.payload.after };
      return Response.json(atlas.respond(request, data));
    }
    assert.equal(target.origin, idp.issuer);
    if (target.pathname === '/auth/v1/user') {
      trace.users++;
      return idp.fetchImpl(url, options);
    }
    assert.equal(target.pathname, '/rest/v1/organization_memberships');
    trace.memberships.push({ url: target, options });
    const row = { org_id: org.localId, user_id: session.userId, role: 'member' };
    return Response.json(trace.active ? [row] : []);
  };

  const handler = createEnexiaExchangeHandler({ env, fetchImpl });
  const address = randomUUID();
  async function call(resource, body, headers = {}, method = body ? 'POST' : 'GET', query = {}) {
    const req = {
      method, query: { resource: 'enexia-' + resource, ...query }, body,
      headers: {
        host: new URL(origin).host, origin, 'sec-fetch-site': 'same-origin',
        'content-type': 'application/json', 'x-real-ip': address,
        'x-memoire-data-workspace': 'default', authorization: 'Bearer ' + session.accessToken,
        cookie: 'private-browser-cookie=private', ...headers,
      },
    };
    const result = { headers: {} };
    const res = {
      setHeader: (name, value) => { result.headers[name] = value; },
      status(status) { result.status = status; return this; },
      json(data) { result.data = data; },
    };
    await handler(req, res);
    assert.equal(result.headers['Cache-Control'], 'private, no-store');
    assert.equal(result.headers['Referrer-Policy'], 'no-referrer');
    const json = JSON.stringify(result.data);
    for (const sensitive of [session.accessToken, session.userId, org.id, org.localId, org.providerId,
      env.ENEXIA_SSO_SECRET, route.secret, route.consumerKey, 'private upstream detail']) {
      assert.equal(json.includes(sensitive), false);
    }
    return result;
  }
  return { session, route, pin, call, trace, org, env };
}

test('Memoire resolves an Atlas pin using fresh caller RLS without forwarding browser credentials', async () => {
  const { call, trace, pin, org, session } = await rehearsal();
  assert.deepEqual((await call('capabilities', undefined, { origin: undefined })).data, { enabled: true });
  assert.deepEqual((await call('resolve', pin)).data, example);
  const after = '9007199254740993';
  assert.deepEqual((await call('events', { ...pin, after })).data, { events: [], next: after });
  assert.equal(trace.users, 3);
  assert.equal(trace.memberships.length, 5);
  for (const { url, options } of trace.memberships) {
    assert.equal(url.searchParams.get('org_id'), 'eq.' + org.localId);
    assert.equal(url.searchParams.get('user_id'), 'eq.' + session.userId);
    assert.equal(options.headers.Authorization, 'Bearer ' + session.accessToken);
  }
  assert.equal(trace.atlas.length, 2);
  for (const { options } of trace.atlas) {
    const outbound = JSON.stringify([options.body, Object.fromEntries(new Headers(options.headers))]);
    assert.equal(outbound.includes(session.accessToken), false);
    assert.equal(outbound.includes('private-browser-cookie'), false);
    assert.equal(outbound.includes(org.localId), false);
    assert.equal(options.redirect, 'error');
  }
  trace.active = false;
  assert.equal((await call('resolve', pin)).status, 403);
  assert.equal((await call('events', { ...pin, after })).status, 403);
  assert.equal(trace.atlas.length, 2);
  assert.equal(trace.memberships.length, 7);
});

test('a release already returned by Atlas is discarded when Memoire membership changes in flight', async () => {
  const { call, trace, pin } = await rehearsal();
  trace.revokeDuringRead = true;
  const denied = await call('resolve', pin);
  assert.equal(denied.status, 403);
  assert.ok(!JSON.stringify(denied.data).includes(example.title));
  assert.equal(trace.atlas.length, 1);
  trace.revokeDuringRead = false;
  trace.active = true;
  assert.deepEqual((await call('resolve', pin)).data, example);
});

test('exchange is unavailable outside configured staging or after Atlas app access is removed', async () => {
  const { env, call, pin, trace, org } = await rehearsal();
  for (const [key, value] of [
    ['ENEXIA_EXCHANGE_ENABLED', 'false'], ['ENEXIA_SSO_ENABLED', 'false'],
    ['VERCEL_ENV', 'production'], ['SUPABASE_URL', 'https://other.example.test'],
    ['ENEXIA_ORGANIZATIONS', JSON.stringify([{ ...org, apps: ['memoire'] }])],
  ]) {
    const saved = env[key];
    env[key] = value;
    assert.deepEqual((await call('capabilities')).data, { enabled: false });
    assert.equal((await call('resolve', pin)).status, 404);
    env[key] = saved;
  }
  assert.equal(trace.atlas.length, 0);
});

test('the browser cannot select a caller, change origin or read through a named workspace', async () => {
  const { call, pin, trace } = await rehearsal();
  for (const headers of [
    { origin: 'https://other.example.test' }, { host: 'untrusted.test' }, { origin: undefined },
    { 'sec-fetch-site': 'cross-site' }, { 'x-memoire-data-workspace': randomUUID() },
    { 'x-memoire-workspace': 'default' },
  ]) assert.equal((await call('resolve', pin, headers)).status, 403);
  assert.equal((await call('resolve', pin, {}, 'GET')).status, 405);
  assert.equal((await call('resolve', pin, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await call('resolve', pin, {}, 'POST', { userId: randomUUID() })).status, 400);
  assert.equal((await call('capabilities', undefined, { authorization: undefined })).status, 401);
  assert.equal((await call('resolve', pin, { authorization: 'Bearer wrong-session' })).status, 401);
  assert.equal(trace.memberships.length, 0);
  assert.equal(trace.atlas.length, 0);
});

test('strict reference and cursor inputs reject extra, out of range or ambiguous data', async () => {
  const { call, pin, trace } = await rehearsal();
  for (const patch of [
    { userId: randomUUID() }, { organizationId: randomUUID() }, { subject: 'user' }, { role: 'admin' },
    { workspaceId: 'unknown' }, { assetId: 'invalid' }, { after: '0' },
    { version: 0 }, { version: '1' }, { version: 1.25 }, { version: 2147483648 },
  ]) assert.equal((await call('resolve', { ...pin, ...patch })).status, 400);
  for (const after of [undefined, null, 0, '00', '-1', '1.0', '9223372036854775808']) {
    assert.equal((await call('events', { ...pin, after })).status, 400);
  }
  assert.equal(trace.users, 0);
  assert.equal(trace.atlas.length, 0);
});

test('Atlas failures are redacted and never fall back to previously resolved data', async () => {
  const { trace, call, pin } = await rehearsal();
  assert.deepEqual((await call('resolve', pin)).data, example);
  trace.offline = true;
  const failed = await call('resolve', pin);
  assert.equal(failed.status, 502);
  assert.deepEqual(failed.data, { error: 'Atlas reference unavailable.' });
});

test('the Vault reader discards a reference invalidated between lookup and confirmation', async () => {
  const { trace, call, pin, session } = await rehearsal();
  const browser = atlasReader(session.accessToken, new AbortController().signal, async (path, options) => {
    const url = new URL(path, origin);
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, '/api/commercial');
    const headers = Object.fromEntries(new Headers(options.headers));
    assert.equal(headers.authorization, 'Bearer ' + session.accessToken);
    const resource = url.searchParams.get('resource').replace(/^enexia-/, '');
    const response = await call(resource, options.body && JSON.parse(options.body), headers, options.method);
    return Response.json(response.data, { status: response.status });
  });
  const pasted = parseReference(['atlas', pin.workspaceId, pin.assetId, pin.version].join(':'));
  assert.equal(await browser.enabled(), true);
  assert.deepEqual(await browser.read(pasted), example);
  trace.invalidated = true;
  assert.equal(await browser.read(pasted), null);
  trace.active = false;
  await assert.rejects(browser.read(pasted));
  assert.equal(trace.atlas.length, 4);
});
