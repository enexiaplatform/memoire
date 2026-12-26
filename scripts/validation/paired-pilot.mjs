// Cross-repository integration. No hosted credentials, network IdP or customer data.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkRelease } from '../enexia-release.mjs';
import { fixture } from '../enexia-idp-fixture.mjs';
import { createEnexiaHandler } from '../../api/_enexiaAuth.js';
import { createEnexiaExchangeHandler } from '../../api/_enexiaExchange.js';
import { atlasReader, parseReference } from '../../src/features/vault/atlasReference.ts';
import { destination } from '../../src/enexia/platform.ts';
import { prepareStore } from './pilot-store.mjs';

const here = new URL('../../', import.meta.url);
const atlas = new URL('.local/enexia-atlas/', here);
const git = (root, ...args) => execFileSync('git', args, { cwd: fileURLToPath(root), encoding: 'utf8' }).trim();
const sha = git(atlas, 'rev-parse', 'HEAD');
assert.equal(sha, 'e63fa215e04cbcadc74761ad6eb94d3f2072143a', 'Update the pilot binding with the reviewed Atlas commit');
assert.equal(git(atlas, 'status', '--porcelain', '--untracked-files=no'), '');
const release = checkRelease(here);
assert.deepEqual(checkRelease(atlas), release);
console.log('Enexia', release.version, 'Memoire', git(here, 'rev-parse', 'HEAD'), 'Atlas', sha);
const { startPilot } = await import(new URL('tests/enexia-pilot.mjs', atlas));

const ref = 'enexiaidentitytestxx';
const issuer = 'https://' + ref + '.supabase.co';
const origin = 'https://memoire-staging.vercel.app';
const apiKey = 'sb_publishable_fixture';
const organizations = ['North', 'South'].map(name => ({
  id: randomUUID(), providerId: randomUUID(), name, apps: ['memoire', 'atlas'], userId: randomUUID(),
}));
const providers = organizations.map(org => fixture({ issuer, org, apiKey, userId: org.userId }));
const pending = new Map();
const issued = new Map();
let store;

// Reuse the existing PKCE fixture. Only after a valid one-time exchange does
// Memoire receive a token signed for the disposable PostgREST service.
function grant(index, loginUrl, forMemoire) {
  const code = providers[index].login(loginUrl);
  pending.set(code, { index, forMemoire });
  return code;
}
async function auth(url, options) {
  const target = new URL(url);
  assert.equal(target.origin, issuer);
  const body = options.body && JSON.parse(options.body);
  if (target.pathname === '/auth/v1/sso') {
    const index = organizations.findIndex(org => org.providerId === body.provider_id);
    assert.ok(index >= 0);
    return providers[index].fetchImpl(url, options);
  }
  if (target.pathname === '/auth/v1/token') {
    const entry = pending.get(body.auth_code);
    if (!entry) return new Response(null, { status: 400 });
    pending.delete(body.auth_code);
    const { index, forMemoire } = entry;
    const response = await providers[index].fetchImpl(url, options);
    if (!response.ok) return response;
    const data = await response.json();
    const original = data.access_token;
    if (forMemoire) data.access_token = store.tokenFor(index);
    issued.set('Bearer ' + data.access_token, { index, original });
    return Response.json(data);
  }
  assert.equal(target.pathname, '/auth/v1/user');
  const proof = issued.get(options.headers.Authorization);
  if (!proof) return new Response(null, { status: 401 });
  return providers[proof.index].fetchImpl(url, {
    ...options, headers: { ...options.headers, Authorization: 'Bearer ' + proof.original },
  });
}

const pilot = await startPilot({ issuer, organizations, fetchImpl: auth });
const { teams } = pilot;
let calls = 0;
async function transport(url, options) {
  const target = new URL(url);
  if (target.origin === issuer && target.pathname.startsWith('/auth/v1/')) return auth(url, options);
  if (target.origin === issuer) return store.send(url, options);
  assert.equal(target.origin, pilot.origin);
  const headers = new Headers(options.headers);
  assert.ok(!issued.has(headers.get('authorization')));
  assert.ok(!headers.has('cookie') && !headers.has('x-enexia-watch-key'));
  calls++;
  return pilot.send(url, options);
}

function client(env) {
  const signIn = createEnexiaHandler({ env, fetchImpl: transport });
  const exchange = createEnexiaExchangeHandler({ env, fetchImpl: transport });
  return async (path, options = {}) => {
    const url = new URL(path, origin);
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, '/api/commercial');
    const query = Object.fromEntries(url.searchParams);
    const handler = ['enexia-start', 'enexia-exchange', 'enexia-directory'].includes(query.resource)
      ? signIn : exchange;
    const headers = { host: url.host, origin, 'sec-fetch-site': 'same-origin', ...Object.fromEntries(new Headers(options.headers)) };
    const req = { method: options.method ?? 'GET', headers, query, body: options.body && JSON.parse(options.body) };
    const result = new Headers();
    let response;
    await handler(req, {
      setHeader: (name, value) => result.set(name, value),
      status(status) { return { json: data => { response = Response.json(data, { status, headers: result }); } }; },
    });
    assert.match(response.headers.get('cache-control'), /no-store/);
    return response;
  };
}

async function login(index, send) {
  const org = organizations[index];
  const post = (action, body, cookie) => send('/api/commercial?resource=enexia-' + action, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  const start = await post('start', { organizationId: org.id });
  assert.equal(start.status, 200, 'Memoire SSO start');
  const transaction = start.headers.get('set-cookie').split(';')[0];
  const code = grant(index, (await start.json()).url, true);
  const response = await post('exchange', { code }, transaction);
  assert.equal(response.status, 200, 'Memoire SSO and membership');
  const session = await response.json();
  assert.equal(session.userId, org.userId);
  assert.equal((await post('exchange', { code }, transaction)).status, 401);

  const atlasStart = await pilot.send(pilot.origin + '/api/enexia/start', {
    method: 'POST', headers: { origin: pilot.origin }, body: new URLSearchParams({ organizationId: org.id }),
  });
  assert.equal(atlasStart.status, 303);
  const atlasCode = grant(index, atlasStart.headers.get('location'), false);
  const atlasResult = await pilot.send(pilot.origin + '/api/enexia/callback?code=' + atlasCode, {
    headers: { cookie: atlasStart.headers.get('set-cookie').split(';')[0] },
  });
  assert.equal(atlasResult.headers.get('location'), '/');
  const cookie = atlasResult.headers.getSetCookie().find(line => line.startsWith('atlas_session=')).split(';')[0];
  const me = () => pilot.send(pilot.origin + '/api/me', { headers: { cookie } });
  const profile = await (await me()).json();
  assert.equal(profile.organization.id, org.id);
  assert.deepEqual(profile.workspaces.map(w => w.id), [teams[index].pin.workspaceId]);
  assert.equal(providers[index].prompts(), 1);
  assert.deepEqual(providers[index].redirects, [origin + '/enexia/callback', pilot.origin + '/api/enexia/callback']);
  const reader = atlasReader(session.access_token, new AbortController().signal, send);
  assert.deepEqual(await reader.capabilities(), { enabled: true, workflows: true });
  return { reader, me };
}

try {
  store = await prepareStore({ teams, organizations, issuer });
  const env = {
    VERCEL_ENV: 'preview', ENEXIA_APP_ORIGIN: origin,
    MEMOIRE_STAGING_PROJECT_REF: ref, SUPABASE_URL: issuer, VITE_SUPABASE_URL: issuer,
    VITE_SUPABASE_ANON_KEY: apiKey, ENEXIA_SSO_SECRET: randomBytes(32).toString('base64url'),
    ENEXIA_SSO_ENABLED: 'true', ENEXIA_EXCHANGE_ENABLED: 'true', ENEXIA_WORKFLOWS_ENABLED: 'true',
    ENEXIA_ORGANIZATIONS: JSON.stringify(store.organizations),
    ENEXIA_EXCHANGE_ROUTES: JSON.stringify(teams.map(t => t.route)),
    ENEXIA_WORKFLOW_STORE_KEYS: JSON.stringify(store.storeKeys),
  };
  const send = client(env);
  const users = [];
  for (const [index, { pin, localId }] of teams.entries()) {
    assert.notEqual(store.organizations[index].localId, localId);
    const launch = { app: 'memoire', workspace: pin.workspaceId, identity: 'signed-in', launch: ['atlas'] };
    assert.equal(destination(launch, 'atlas', 'enexia-local', 'http://localhost:4924'), 'http://127.0.0.1:4173/');
    assert.equal(destination(launch, 'atlas', 'production', origin), null);
    const user = await login(index, send);
    users.push(user);
    const pasted = parseReference(['atlas', pin.workspaceId, pin.assetId, pin.version].join(':'));
    const data = await user.reader.read(pasted);
    assert.equal(data.title, 'Pilot reference · ' + organizations[index].name);
    assert.equal(data.evidenceCount, 1);
    assert.doesNotMatch(JSON.stringify(data), /Private/);
    const save = { action: 'watch', ...pasted };
    const first = await user.reader.workflow(save);
    assert.equal(first.length, 1);
    assert.equal(first[0].state, 'due');
    assert.deepEqual(await user.reader.workflow(save), first);
    const foreign = teams[1 - index].pin;
    const before = calls;
    await assert.rejects(user.reader.read(foreign));
    await assert.rejects(user.reader.workflow({ action: 'watch', ...foreign }));
    assert.equal(calls, before, 'Foreign route contacted Atlas');
    await assert.rejects(user.reader.read({ ...pin, assetId: foreign.assetId }));
  }
  console.log('PASS shell isolation, two independent PKCE grants per org, two scoped viewers and durable watches');
  const [north, south] = users;
  const sync = user => user.reader.workflow({ action: 'sync' });
  const [a] = await sync(north);
  const [b] = await sync(south);
  assert.notEqual(a.id, b.id);
  await south.reader.workflow({ action: 'remove', id: a.id });
  assert.deepEqual(await sync(north), [a]);
  await teams[0].withdraw();
  await assert.rejects(north.reader.read(teams[0].pin));
  assert.deepEqual(await sync(north), [{ ...a, state: 'changed', reviewDate: null }]);
  assert.deepEqual(await sync(south), [b]);
  await teams[0].revokePerson();
  assert.equal((await north.me()).status, 401);
  assert.deepEqual(await sync(north), [{ id: a.id, state: 'unavailable' }]);
  await teams[1].revokeConsumer();
  assert.equal((await south.me()).status, 200);
  assert.deepEqual(await sync(south), [{ id: b.id, state: 'unavailable' }]);
  assert.deepEqual(await south.reader.workflow({ action: 'remove', id: b.id }), []);
  const before = calls;
  await store.revokeMember(0);
  await assert.rejects(sync(north));
  assert.equal(calls, before, 'Revoked membership contacted Atlas');
  const off = client({ ...env, VERCEL_ENV: 'production' });
  assert.deepEqual(await (await off('/api/commercial?resource=enexia-capabilities')).json(), { enabled: false });
  console.log('PASS cross-tenant denial, duplicate and foreign removal, withdrawal, person, consumer and Memoire revocation');
} finally {
  try { await store?.cleanUp(); } finally { await pilot.close(); }
}
