import assert from 'node:assert/strict';
import test from 'node:test';
import { createEnexiaHandler } from '../../api/_enexiaAuth.js';
import { captureReturn } from '../../src/auth/enexiaReturn.ts';
import { fixture } from '../../scripts/enexia-idp-fixture.mjs';

const ref = 'enexiaidentitytestxx';
const origin = 'https://memoire-staging.vercel.app';
let caller = 0;

function setup(patch = {}, respond = row => [row]) {
  const idp = fixture({ issuer: 'https://' + ref + '.supabase.co', apiKey: 'sb_publishable_demo' });
  idp.org.localId = '70000000-1111-4000-8000-222222222222';
  const env = {
    ENEXIA_SSO_ENABLED: 'true', ENEXIA_APP_ORIGIN: origin, VERCEL_ENV: 'preview',
    MEMOIRE_STAGING_PROJECT_REF: ref, SUPABASE_URL: idp.issuer, VITE_SUPABASE_URL: idp.issuer,
    VITE_SUPABASE_ANON_KEY: idp.apiKey, ENEXIA_SSO_SECRET: idp.secret,
    ENEXIA_ORGANIZATIONS: JSON.stringify([idp.org]), ...patch,
  };
  const lookups = [];
  const address = 'test-' + ++caller;
  const handler = createEnexiaHandler({
    env, fetchImpl: async (url, options) => {
      if (new URL(url).pathname !== '/rest/v1/organization_memberships') return idp.fetchImpl(url, options);
      lookups.push({ url: new URL(url), options });
      return Response.json(respond({ org_id: idp.org.localId, user_id: idp.userId, role: 'member' }));
    },
  });
  async function call(resource, body, headers = {}, method = body ? 'POST' : 'GET') {
    const result = { headers: {} };
    const req = {
      method, query: { resource: 'enexia-' + resource }, body,
      headers: { host: new URL(origin).host, origin, 'content-type': 'application/json', 'x-real-ip': address, ...headers },
    };
    const res = {
      setHeader: (name, value) => { result.headers[name] = value; },
      status(status) { result.status = status; return this; },
      json(value) { result.data = value; },
    };
    await handler(req, res);
    assert.equal(result.headers['Cache-Control'], 'private, no-store');
    return result;
  }
  async function start() {
    const response = await call('start', { organizationId: idp.org.id });
    assert.equal(response.status, 200);
    const header = response.headers['Set-Cookie'];
    assert.match(header, /^__Host-memoire-enexia=.+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=300$/);
    return { code: idp.login(response.data.url), cookie: header.split(';')[0] };
  }
  return { call, lookups, idp, start };
}

test('Enexia login stays disabled outside the explicitly configured staging project', async () => {
  for (const patch of [
    { ENEXIA_SSO_ENABLED: 'false' }, { VERCEL_ENV: 'production' },
    { VITE_SUPABASE_URL: 'https://wrong.supabase.co' }, { ENEXIA_APP_ORIGIN: 'https://www.memoire-official.com' },
  ]) {
    const { call, idp } = setup(patch);
    const directory = await call('directory');
    assert.ok(!directory.data.organizations?.length);
    const result = await call('start', { organizationId: idp.org.id });
    assert.notEqual(result.status, 200);
    assert.equal(result.headers['Set-Cookie'], undefined);
  }
});

test('SSO directory is minimal, start and exchange require a same-origin POST', async () => {
  const { call, idp } = setup();
  const { id, name } = idp.org;
  assert.deepEqual((await call('directory')).data, { organizations: [{ id, name }] });
  for (const action of ['start', 'exchange']) {
    assert.equal((await call(action)).status, 405);
    assert.equal((await call(action, {}, { origin: 'https://other.example.test' })).status, 403);
    assert.equal((await call(action, {}, { host: 'other.example.test' })).status, 403);
    assert.equal((await call(action, {}, { 'content-type': 'text/plain' })).status, 415);
  }
  assert.equal((await call('start', { organizationId: id, userId: idp.userId })).status, 400);
  assert.equal((await call('exchange', { code: 'missing-cookie' })).status, 401);
});

test('only the authenticated login owner can exchange a one-use SSO code after a scoped RLS check', async () => {
  const { call, start, idp, lookups } = setup();
  const { code, cookie } = await start();
  const response = await call('exchange', { code }, { cookie, 'x-memoire-data-workspace': 'untrusted' });
  assert.equal(response.status, 200);
  assert.match(response.headers['Set-Cookie'], /Max-Age=0$/);
  assert.deepEqual(Object.keys(response.data).sort(), ['access_token', 'refresh_token', 'userId']);
  assert.equal(response.data.userId, idp.userId);
  assert.equal(lookups.length, 1);
  const { url, options } = lookups[0];
  assert.equal(url.origin, idp.issuer);
  assert.equal(url.searchParams.get('org_id'), 'eq.' + idp.org.localId);
  assert.equal(url.searchParams.get('user_id'), 'eq.' + idp.userId);
  assert.deepEqual(options.headers, { apikey: idp.apiKey, Authorization: 'Bearer ' + response.data.access_token });
  assert.equal(options.redirect, 'error');
  assert.equal((await call('exchange', { code }, { cookie })).status, 401);
});

test('absent, ambiguous, mismatched or unavailable membership never yields a session', async () => {
  for (const respond of [
    () => [], row => [row, row], row => [{ ...row, org_id: 'another' }],
    row => [{ ...row, user_id: 'another' }], row => [{ ...row, role: '' }],
    () => { throw new Error('private diagnostic'); },
  ]) {
    const { call, start } = setup({}, respond);
    const { code, cookie } = await start();
    const failed = await call('exchange', { code }, { cookie });
    assert.ok([401, 403].includes(failed.status));
    assert.deepEqual(failed.data, { error: 'Organization sign-in unavailable.' });
    assert.match(failed.headers['Set-Cookie'], /Max-Age=0$/);
  }
});

test('only the reserved callback consumes a single clean code and scrubs it immediately', () => {
  let cleared = 0;
  const read = suffix => captureReturn(new URL(origin + suffix), () => { cleared++; });
  assert.deepEqual(read('/login?code=other-login'), { callback: false, code: null });
  assert.equal(cleared, 0);
  for (const query of ['?code=a&code=b', '?error=denied&code=value', '#access_token=example', '?code=abc#state']) {
    assert.deepEqual(read('/enexia/callback' + query), { callback: true, code: null });
  }
  assert.deepEqual(read('/enexia/callback?code=example-code'), { callback: true, code: 'example-code' });
  assert.equal(cleared, 5);
});

test('admin reads use caller headers, reject workspace substitution and preserve unmanaged SSO', async () => {
  const { call, lookups } = setup();
  const access = { action: 'access' };
  assert.deepEqual((await call('admin', access)).data, { disabled: true });
  assert.equal((await call('admin', { action: 'snapshot' })).status, 404);
  assert.equal((await call('admin', { ...access, organizationId: 'other' })).status, 400);
  for (const key of ['x-memoire-workspace', 'x-memoire-data-workspace']) {
    assert.equal((await call('admin', access, { [key]: 'default' })).status, 403);
  }
  assert.equal((await call('admin', access, { origin: 'https://other.example.test' })).status, 403);
  assert.equal(lookups.length, 0);
});
