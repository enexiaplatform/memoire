import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { configuredEnexia } from '../../api/_enexiaAuth.js';
import { createEnexiaExchangeHandler } from '../../api/_enexiaExchange.js';
import { createExchange } from '../../enexia/exchange.mjs';
import { activityId, workflowId } from '../../enexia/workflows.mjs';
import { fixture } from '../../scripts/enexia-idp-fixture.mjs';

const ref = 'enexiaidentitytestxx';
const origin = 'https://memoire-staging.vercel.app';
const atlasOrigin = 'https://atlas-staging.example.test';
const secret = () => randomBytes(32).toString('base64url');
const sync = { action: 'sync' };

async function rehearsal(center = false) {
  const issuer = 'https://' + ref + '.supabase.co';
  const apiKey = 'sb_publishable_fixture';
  const org = { id: randomUUID(), providerId: randomUUID(), localId: randomUUID(),
    apps: ['memoire', 'atlas'], name: 'Example' };
  const route = { organizationId: org.id, workspaceId: randomUUID(), atlasOrigin,
    consumerId: randomUUID(), consumerKey: secret(), secret: secret(), workflows: center ? [workflowId, activityId] : [workflowId] };
  const storeKey = secret();
  const env = {
    ENEXIA_WORKFLOW_STORE_KEYS: JSON.stringify({ [org.id]: storeKey }),
    VERCEL_ENV: 'preview', ENEXIA_SSO_ENABLED: 'true', ENEXIA_EXCHANGE_ENABLED: 'true',
    ENEXIA_WORKFLOWS_ENABLED: 'true', ENEXIA_APP_ORIGIN: origin, MEMOIRE_STAGING_PROJECT_REF: ref,
    ENEXIA_SSO_SECRET: secret(), SUPABASE_URL: issuer, VITE_SUPABASE_URL: issuer,
    VITE_SUPABASE_ANON_KEY: apiKey, ENEXIA_ORGANIZATIONS: JSON.stringify([org]),
    ENEXIA_EXCHANGE_ROUTES: JSON.stringify([route]),
  };
  const atlas = createExchange({ app: 'atlas', issuer, origin: atlasOrigin, workflowsEnabled: true,
    organizations: [{ ...org, localId: randomUUID() }], routes: [route] });
  const trace = { checks: [], rpc: [], atlas: [], replies: new Map(), malformed: null };
  const people = new Map();

  async function actor() {
    const idp = fixture({ issuer, apiKey, org });
    const { identity } = configuredEnexia(env, undefined, idp.fetchImpl);
    const start = await identity.start(org.id);
    const session = await identity.finish(idp.login(start.url), start.cookie);
    const person = { idp, session, member: true, watches: [] };
    people.set('Bearer ' + session.accessToken, person);
    return person;
  }
  const first = await actor();
  const second = await actor();

  async function fetchImpl(url, options) {
    const target = new URL(url);
    assert.equal(options.redirect, 'error');
    if (target.pathname !== '/rest/v1/rpc/enexia_reference_watches') {
      assert.equal(JSON.stringify(options).includes(storeKey), false);
    }
    if (target.origin === atlasOrigin) {
      const request = atlas.verify('inspect', JSON.parse(options.body), Object.fromEntries(new Headers(options.headers))).request;
      assert.equal(request.organizationId, org.id);
      assert.equal(target.pathname, '/api/enexia/v1/inspect');
      assert.equal(options.credentials, 'omit');
      assert.equal(request.workspaceId, route.workspaceId);
      trace.atlas.push(request);
      const reply = trace.replies.get(request.payload.assetId);
      if (reply === 'revoked') return new Response(null, { status: 403 });
      const data = reply || { status: 'current', reviewDate: null };
      return Response.json(atlas.respond(request, data));
    }
    assert.equal(target.origin, issuer);
    assert.equal(options.headers.apikey, apiKey);
    const person = people.get(options.headers.Authorization);
    if (!person) return new Response(null, { status: 401 });
    const userId = person.session.userId;
    if (target.pathname === '/auth/v1/user') return person.idp.fetchImpl(url, options);
    if (target.pathname === '/rest/v1/organization_memberships') {
      assert.equal(target.searchParams.get('org_id'), 'eq.' + org.localId);
      assert.equal(target.searchParams.get('user_id'), 'eq.' + userId);
      trace.checks.push(userId);
      return Response.json(person.member ? [{ org_id: org.localId, user_id: userId, role: 'member' }] : []);
    }
    // Simulate the caller-scoped RPC, separately exercised against PostgreSQL.
    assert.equal(target.pathname, '/rest/v1/rpc/enexia_reference_watches');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['x-enexia-watch-key'], storeKey);
    assert.equal(new Headers(options.headers).has('x-memoire-data-workspace'), false);
    assert.equal(options.credentials, 'omit');
    const args = JSON.parse(options.body);
    const { p_action, p_org, p_workflow, p_provider, ...rest } = args;
    assert.equal(p_org, org.localId);
    assert.equal(p_provider, org.providerId);
    assert.equal(p_workflow, workflowId);
    trace.rpc.push({ userId, args });
    if (trace.malformed) return Response.json(trace.malformed);
    if (p_action === 'sync') {
      assert.deepEqual(rest, {});
      return Response.json(person.watches);
    }
    if (p_action === 'remove') {
      assert.deepEqual(Object.keys(rest), ['p_id']);
      person.watches = person.watches.filter(row => row.id !== rest.p_id);
      return Response.json([]);
    }
    assert.equal(p_action, 'watch');
    assert.deepEqual(Object.keys(rest).sort(), ['p_asset', 'p_version', 'p_workspace']);
    const row = { id: randomUUID(), workspace_id: rest.p_workspace, asset_id: rest.p_asset, version: rest.p_version };
    const duplicate = person.watches.find(w => w.workspace_id === row.workspace_id &&
      w.asset_id === row.asset_id && w.version === row.version);
    if (duplicate) return Response.json([duplicate]);
    if (person.watches.length === 5) return Response.json({ code: 'PT409' }, { status: 409 });
    person.watches.push(row);
    return Response.json([row]);
  }

  const handler = createEnexiaExchangeHandler({ env, fetchImpl });
  const remoteAddress = randomUUID();
  async function call(body, person = first, headers = {}, method = body ? 'POST' : 'GET') {
    const req = { query: { resource: ['inbox', 'read'].includes(body?.action)
      ? 'enexia-center' : body ? 'enexia-workflow' : 'enexia-capabilities' }, method, body,
      headers: { host: new URL(origin).host, origin, 'content-type': 'application/json',
        'x-real-ip': remoteAddress, authorization: 'Bearer ' + person.session.accessToken, ...headers } };
    const result = { headers: {} };
    await handler(req, {
      setHeader: (name, value) => { result.headers[name] = value; },
      status(status) { result.status = status; return this; },
      json(data) { result.data = data; },
    });
    assert.equal(result.headers['Cache-Control'], 'private, no-store');
    const serialized = JSON.stringify(result.data);
    for (const value of [first.session.userId, second.session.userId, org.id, org.localId, org.providerId,
      person.session.accessToken, route.consumerKey, route.secret, storeKey]) assert.equal(serialized.includes(value), false);
    return result;
  }
  const pin = () => ({ workspaceId: route.workspaceId, assetId: randomUUID(), version: 2 });
  return { env, call, pin, route, first, second, trace };
}

test('watches are opt-in for a declared route and only accept explicit personal actions', async () => {
  const { env, call, route, pin, first, trace } = await rehearsal();
  assert.deepEqual((await call()).data, { enabled: true, workflows: true });
  const keys = env.ENEXIA_WORKFLOW_STORE_KEYS;
  for (const value of [undefined, '{}', JSON.stringify({ [route.organizationId]: route.secret })]) {
    env.ENEXIA_WORKFLOW_STORE_KEYS = value;
    assert.deepEqual((await call()).data, { enabled: true });
    assert.equal((await call(sync)).status, 404);
  }
  env.ENEXIA_WORKFLOW_STORE_KEYS = keys;
  env.ENEXIA_WORKFLOWS_ENABLED = 'false';
  assert.deepEqual((await call()).data, { enabled: true });
  assert.equal((await call(sync)).status, 404);
  env.ENEXIA_WORKFLOWS_ENABLED = 'true';
  for (const body of [
    {}, { action: 'resolve' }, { action: 'remove', id: 'invalid' }, { action: 'sync', userId: randomUUID() },
    { action: 'watch', ...pin(), version: 0 }, { action: 'watch', ...pin(), organizationId: randomUUID() },
    { action: 'watch', ...pin(), title: 'not permitted' }, { action: 'sync', workflowId },
  ]) assert.equal((await call(body)).status, 400);
  assert.equal((await call(sync, first, {}, 'GET')).status, 405);
  assert.equal((await call(sync, first, { authorization: undefined })).status, 401);
  assert.equal((await call(sync, first, { origin: 'https://elsewhere.example.test' })).status, 403);
  assert.equal((await call(sync, first, { 'x-memoire-data-workspace': randomUUID() })).status, 403);
  assert.equal((await call({ action: 'watch', ...pin(), workspaceId: randomUUID() })).status, 404);
  delete route.workflows;
  env.ENEXIA_EXCHANGE_ROUTES = JSON.stringify([route]);
  assert.deepEqual((await call()).data, { enabled: true });
  assert.equal((await call(sync)).status, 404);
  assert.equal(trace.rpc.length + trace.atlas.length, 0);
});

test('watches belong to the authenticated login, duplicate saves and repeated removals are idempotent', async () => {
  const { call, first, second, trace, pin } = await rehearsal();
  const reference = pin();
  const save = { action: 'watch', ...reference };
  const saved = await call(save);
  assert.equal(saved.status, 200);
  const { id } = saved.data;
  assert.deepEqual(saved.data, { id: first.watches[0].id });
  assert.deepEqual((await call(save)).data, { id });
  assert.deepEqual((await call(sync, second)).data, { items: [] });
  const other = await call(save, second);
  assert.notEqual(other.data.id, id);
  const remove = { action: 'remove', id };
  assert.deepEqual((await call(remove, second)).data, { ok: true });
  assert.deepEqual((await call(sync)).data, { items: [{ id, ...reference, state: 'watching', reviewDate: null }] });
  assert.equal(trace.atlas[2].userId, second.session.userId);
  const inspected = trace.atlas.length;
  assert.deepEqual((await call(remove)).data, { ok: true });
  assert.deepEqual((await call(remove)).data, { ok: true });
  assert.equal(trace.atlas.length, inspected);
  assert.equal(second.watches.length, 1);
  assert.equal(first.watches.length, 0);
});

test('live checks disclose no private reference fields when access is lost and reject stale watch requests', async () => {
  const { call, trace, pin, first } = await rehearsal();
  const changed = pin(), revoked = pin(), expired = pin(), due = pin();
  const ids = [];
  for (const p of [changed, revoked, expired, due]) ids.push((await call({ action: 'watch', ...p })).data.id);
  const event = { id: randomUUID(), seq: '23', occurredAt: new Date().toISOString(), version: 3 };
  const today = new Date().toISOString().slice(0, 10);
  trace.replies.set(changed.assetId, { status: 'invalidated', event });
  trace.replies.set(revoked.assetId, 'revoked');
  trace.replies.set(expired.assetId, { status: 'expired', reviewDate: '2020-01-01' });
  trace.replies.set(due.assetId, { status: 'current', reviewDate: today });
  const result = await call(sync);
  assert.deepEqual(result.data.items, [
    { id: ids[0], ...changed, state: 'changed', reviewDate: null },
    { id: ids[1], state: 'unavailable' },
    { id: ids[2], ...expired, state: 'expired', reviewDate: '2020-01-01' },
    { id: ids[3], ...due, state: 'due', reviewDate: today },
  ]);
  assert.equal(trace.atlas.length, 8);
  assert.equal((await call({ action: 'watch', ...changed })).status, 409);
  assert.equal((await call({ action: 'watch', ...expired })).status, 409);
  assert.notEqual((await call({ action: 'watch', ...revoked })).status, 200);
  assert.equal(trace.rpc.length, 5);
  first.member = false;
  assert.equal((await call(sync)).status, 403);
  assert.equal((await call({ action: 'remove', id: ids[0] })).status, 403);
  assert.equal(trace.rpc.length, 5);
  assert.equal(trace.atlas.length, 11);
});

test('five local watches maximum and invalid RPC output fails before fan-out', async () => {
  const { call, trace, pin, first } = await rehearsal();
  for (let i = 0; i < 5; i++) assert.equal((await call({ action: 'watch', ...pin() })).status, 200);
  assert.equal((await call({ action: 'watch', ...pin() })).status, 409);
  const before = trace.atlas.length;
  const row = first.watches[0];
  for (const malformed of [
    [...first.watches, row], [row, row], [{ ...row, version: 0 }], [{ ...row, title: 'hidden' }],
    [{ ...row, workspace_id: 'invalid' }], [{ ...row, id: '' }],
  ]) {
    trace.malformed = malformed;
    const failed = await call(sync);
    assert.equal(failed.status, 502);
    assert.deepEqual(failed.data, { error: 'Atlas reference unavailable.' });
  }
  assert.equal(trace.atlas.length, before);
  trace.malformed = [row];
  assert.equal((await call({ action: 'watch', ...pin() })).status, 502);
  assert.equal((await call({ action: 'remove', id: row.id })).status, 502);
});

test('activity never relays an unwatched pin or exposes another viewer’s subscriptions', async () => {
  const disabled = await rehearsal();
  const inbox = { action: 'inbox' };
  assert.equal((await disabled.call(inbox)).status, 404);
  assert.equal(disabled.trace.rpc.length, 0);
  const { call, first, second, pin, trace } = await rehearsal(true);
  assert.equal((await call()).data.activity, true);
  const watched = pin();
  const read = { action: 'read', ...watched, kind: 'due' };
  assert.equal((await call({ action: 'watch', ...watched })).status, 200);
  const before = trace.atlas.length;
  assert.equal((await call(read, second)).status, 404);
  assert.equal((await call({ ...read, version: 3 })).status, 404);
  assert.equal((await call({ ...read, kind: 'watching' })).status, 400);
  assert.equal((await call({ ...read, source: 'atlas' })).status, 400);
  assert.deepEqual((await call(inbox, second)).data, { items: [], partial: false });
  assert.equal((await call(inbox, first, { 'x-memoire-data-workspace': randomUUID() })).status, 403);
  first.member = false;
  assert.equal((await call(inbox)).status, 403);
  assert.equal((await call(read)).status, 403);
  assert.equal(trace.atlas.length, before);
});
