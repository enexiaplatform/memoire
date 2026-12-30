// Cross-repository integration. No hosted credentials, network IdP or customer data.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyticsId, reportDigest } from '../../enexia/analytics.mjs';
import { reviewAgent } from '../../enexia/agents.mjs';
import { copilotSchema, fingerprint } from '../../enexia/copilot.mjs';
import { checkRelease } from '../enexia-release.mjs';
import { fixture } from '../enexia-idp-fixture.mjs';
import { createEnexiaHandler } from '../../api/_enexiaAuth.js';
import { createEnexiaExchangeHandler } from '../../api/_enexiaExchange.js';
import { atlasReader, parseReference } from '../../src/features/vault/atlasReference.ts';
import { marketplace } from '../../src/enexia/sdk.ts';
import { apps, destination } from '../../src/enexia/platform.ts';
import { pairedBrowser } from './paired-browser.mjs';
import { prepareStore } from './pilot-store.mjs';

const here = new URL('../../', import.meta.url);
const atlas = new URL('.local/enexia-atlas/', here);
const git = (root, ...args) => execFileSync('git', args, { cwd: fileURLToPath(root), encoding: 'utf8' }).trim();
const sha = git(atlas, 'rev-parse', 'HEAD');
assert.equal(sha, '1d8e5f18282c1f8510efc810bca1004412ca04e8', 'Update the pilot binding with the reviewed Atlas commit');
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
    data.access_token = store.tokenFor(index, !forMemoire);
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

const modelKey = 'gsk_' + randomBytes(24).toString('hex');
const modelKeys = JSON.stringify({ [organizations[0].id]: modelKey });
let generations = 0;
let duringGeneration;
async function modelFetch(url, options) {
  assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(options.headers.Authorization, 'Bearer ' + modelKey);
  assert.equal(options.credentials, 'omit');
  assert.doesNotMatch(options.body, /Pilot|Private|Hidden detail|Independent assessment|[a-f0-9]{8}-[a-f0-9]{4}-/);
  const data = JSON.parse(JSON.parse(options.body).messages[1].content);
  if (JSON.parse(options.body).response_format.json_schema.name === 'enexia_analytics') {
    assert.deepEqual(data.measures, ['links', 'watches', 'approvals', 'cancellations']);
    assert.equal(data.links, 6);
    assert.equal(data.releases, 2);
    assert.doesNotMatch(JSON.stringify(data), /record_ref|account|knowledge|workspaceId/);
    const content = JSON.stringify({ metric: 'reviews', suggestion: 'Review upcoming releases first.' });
    return Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] });
  }
  assert.equal(data.rows.length, 1);
  assert.equal(data.rows[0].kind, 'account');
  generations++;
  if (duringGeneration) await duringGeneration();
  const content = JSON.stringify({ items: [{ record: data.rows[0].record, comment: 'Check the evidence first.' }] });
  return Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] });
}

const pilot = await startPilot({
  modelFetch, modelKeys,
  issuer, organizations, fetchImpl: auth,
  controlFetch(url, options) {
    if (url === issuer + '/rest/v1/rpc/enexia_landing') {
      assert.deepEqual(Object.keys(options.headers).sort(), ['Content-Type', 'apikey']);
      return store.send(url, options);
    }
    assert.equal(url, issuer + '/rest/v1/rpc/enexia_control');
    const headers = new Headers(options.headers);
    assert.ok(!headers.has('cookie') && !headers.has('x-enexia-watch-key'));
    if (JSON.parse(options.body).p_command.action !== 'bind') assert.ok(!headers.has('authorization'));
    return store.send(url, options);
  },
  searchFetch(url, options) {
    assert.equal(url, issuer + '/rest/v1/rpc/enexia_discover');
    const headers = new Headers(options.headers);
    assert.ok(!headers.has('authorization') && !headers.has('cookie') && !headers.has('x-enexia-watch-key'));
    return store.send(url, options);
  },
});
const { teams } = pilot;
let calls = 0;
let failEvidence = false;
let afterList;
let batches = 0;
async function transport(url, options) {
  const target = new URL(url);
  if (target.origin === issuer && target.pathname.startsWith('/auth/v1/')) return auth(url, options);
  if (target.origin === issuer) {
    const response = await store.send(url, options);
    if (afterList && target.pathname === '/rest/v1/rpc/enexia_control') {
      const { p_command: command } = JSON.parse(options.body);
      if (command.action === 'entities' && command.request.action === 'list') {
        const run = afterList;
        afterList = undefined;
        await run();
      }
    }
    return response;
  }
  assert.equal(target.origin, pilot.origin);
  const headers = new Headers(options.headers);
  assert.ok(!issued.has(headers.get('authorization')));
  assert.ok(!headers.has('cookie') && !headers.has('x-enexia-watch-key'));
  calls++;
  if (target.pathname === '/api/enexia/v1/evidence') {
    batches++;
    if (failEvidence) throw Error('synthetic outage');
  }
  return pilot.send(url, options);
}

function client(env) {
  const signIn = createEnexiaHandler({ env, fetchImpl: transport });
  const exchange = createEnexiaExchangeHandler({ env, fetchImpl: transport, modelFetch });
  return async (path, options = {}) => {
    const url = new URL(path, origin);
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, '/api/commercial');
    const query = Object.fromEntries(url.searchParams);
    const handler = ['enexia-admin', 'enexia-start', 'enexia-exchange', 'enexia-directory'].includes(query.resource)
      ? signIn : exchange;
    const headers = { host: url.host, origin, 'sec-fetch-site': 'same-origin', ...Object.fromEntries(new Headers(options.headers)) };
    // Model two stable clients under the normal per-address rate limit.
    const login = issued.get(headers.authorization);
    if (login) headers['x-real-ip'] = '192.0.2.' + (1 + login.index);
    const req = { method: options.method ?? 'GET', headers, query, body: options.body && JSON.parse(options.body) };
    const result = new Headers();
    let response;
    await handler(req, {
      setHeader: (name, value) => result.set(name, value),
      status(status) { return { json: data => { response = Response.json(data, { status, headers: result }); } }; },
    });
    assert.notEqual(response.status, 429, 'Pilot reached the request limit for ' + query.resource);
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
  const workspaceId = teams[index].pin.workspaceId;
  assert.deepEqual(await reader.capabilities(), { linkSpaces: [workspaceId], insights: true, enabled: true, workflows: true, activity: true,
    discovery: [{ id: workspaceId, name: org.name }] });
  const operation = (resource, body) => send('/api/commercial?resource=enexia-' + resource, {
    method: 'POST', headers: { authorization: 'Bearer ' + session.access_token, 'content-type': 'application/json' },
    body: JSON.stringify({ workspaceId, ...body }),
  });
  const search = (query, extra = {}) => operation('search', { query, ...extra });
  const select = (action, noteId = store.noteIds[index], title = 'Pilot · Đà Nẵng') =>
    operation('selection', { action, noteId, title });
  const discover = query => pilot.send(pilot.origin + '/api/enexia/discover', {
    method: 'POST', headers: { cookie, origin: pilot.origin, 'content-type': 'application/json' },
    body: JSON.stringify({ workspaceId, query }),
  });
  const center = (body = { action: 'inbox' }) => send('/api/commercial?resource=enexia-center', {
    method: 'POST', headers: { authorization: 'Bearer ' + session.access_token, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const atlasInbox = (body = { action: 'inbox', workspaceId: teams[index].pin.workspaceId }) =>
    pilot.send(pilot.origin + '/api/enexia/inbox', {
      method: 'POST', headers: { cookie, origin: pilot.origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const manage = (body = { action: 'snapshot' }, extra = {}) =>
    send('/api/commercial?resource=enexia-admin', {
      method: 'POST', headers: { authorization: 'Bearer ' + session.access_token, 'content-type': 'application/json', ...extra },
      body: JSON.stringify(body),
    });
  const atlasAdmin = (body = { action: 'snapshot' }) => pilot.send(pilot.origin + '/api/enexia/admin', {
    method: 'POST', headers: { cookie, origin: pilot.origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const { assetId, version } = teams[index].pin;
  const entities = (input = {}) => ({ schema: 'enexia.entities.v1', workspaceId,
    document: { app: 'atlas', kind: 'document', id: assetId, version }, action: 'list', ...input });
  const links = input => operation('links', entities(input));
  const backlinks = input => pilot.send(pilot.origin + '/api/enexia/links', {
    method: 'POST', headers: { cookie, origin: pilot.origin, 'content-type': 'application/json' },
    body: JSON.stringify(entities(input)),
  });
  const review = (patch = {}) => ({
    schema: 'enexia.insights.v1', workspaceId, document: entities().document, ...patch,
  });
  const insights = patch => operation('insights', review(patch));
  const atlasInsights = patch => pilot.send(pilot.origin + '/api/enexia/insights', {
    method: 'POST', headers: { cookie, origin: pilot.origin, 'content-type': 'application/json' },
    body: JSON.stringify(review(patch)),
  });
  const ask = input => operation('copilot', input);
  const atlasAsk = input => pilot.send(pilot.origin + '/api/enexia/copilot', {
    method: 'POST', headers: { cookie, origin: pilot.origin, 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  const agent = input => operation('agents', input);
  const atlasAgent = input => pilot.send(pilot.origin + '/api/enexia/agents', {
    method: 'POST', headers: { cookie, origin: pilot.origin, 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  const metrics = input => operation('analytics', input);
  const atlasMetrics = input => pilot.send(pilot.origin + '/api/enexia/analytics', {
    method: 'POST', headers: { cookie, origin: pilot.origin, 'content-type': 'application/json' },
    body: JSON.stringify({ workspaceId, ...input }),
  });
  return { metrics, atlasMetrics, agent, atlasAgent, ask, atlasAsk, reader, me, center, atlasInbox, search, select, discover, manage, atlasAdmin, links, backlinks,
    entities, review, insights, atlasInsights, browser: { cookie, token: session.access_token } };
}

try {
  store = await prepareStore({ teams, organizations, issuer });
  const env = {
    ENEXIA_COPILOT_KEYS: modelKeys,
    VERCEL_ENV: 'preview', ENEXIA_APP_ORIGIN: origin,
    MEMOIRE_STAGING_PROJECT_REF: ref, SUPABASE_URL: issuer, VITE_SUPABASE_URL: issuer,
    VITE_SUPABASE_ANON_KEY: apiKey, ENEXIA_SSO_SECRET: randomBytes(32).toString('base64url'),
    ENEXIA_SSO_ENABLED: 'true', ENEXIA_EXCHANGE_ENABLED: 'true', ENEXIA_WORKFLOWS_ENABLED: 'true',
    ENEXIA_ORGANIZATIONS: JSON.stringify(store.organizations),
    ENEXIA_EXCHANGE_ROUTES: JSON.stringify(teams.map((t, i) => ({ ...t.route, searchLabel: organizations[i].name }))),
    ENEXIA_WORKSPACE_ORIGINS: JSON.stringify({ memoire: origin, atlas: pilot.origin }),
    ENEXIA_ADMIN_ENABLED: 'true', ENEXIA_ADMIN_KEYS: JSON.stringify(store.adminKeys),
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
  await verifyAdministration(north, south, send);
  assert.equal((await north.reader.capabilities()).copilot, undefined);
  assert.equal((await north.atlasAdmin({ action: 'toggle', revision: 15, key: 'copilot', enabled: true })).status, 200);
  assert.equal((await north.reader.capabilities()).copilot, 'local');
  assert.equal((await north.atlasAdmin({ action: 'toggle', revision: 16, key: 'generation', enabled: true })).status, 200);
  assert.equal((await north.reader.capabilities()).copilot, 'groq');
  assert.equal((await (await north.me()).json()).workspaces[0].copilot, 'groq');
  assert.equal((await south.reader.capabilities()).copilot, undefined);
  assert.equal((await north.reader.capabilities()).agentSpaces, undefined);
  assert.equal((await north.atlasAdmin({ action: 'toggle', revision: 17, key: 'agents', enabled: true })).status, 200);
  assert.deepEqual((await north.reader.capabilities()).agentSpaces, [teams[0].pin.workspaceId]);
  assert.equal((await (await north.me()).json()).workspaces[0].agents, true);
  assert.equal((await south.reader.capabilities()).agentSpaces, undefined);
  const personal = { schema: analyticsId, scope: 'personal', days: 7, revision: 18, action: 'report' };
  assert.equal((await north.metrics(personal)).status, 403);
  assert.equal((await north.atlasMetrics(personal)).status, 404);
  assert.equal((await north.atlasAdmin({ action: 'toggle', revision: 18, key: 'analytics', enabled: true })).status, 200);
  assert.equal((await north.metrics({ ...personal, revision: 19, scope: 'team' })).status, 403);
  assert.equal((await north.atlasAdmin({ action: 'toggle', revision: 19, key: 'teamAnalytics', enabled: true })).status, 200);
  assert.deepEqual((await north.reader.capabilities()).analyticsSpaces, [{ id: teams[0].pin.workspaceId, name: organizations[0].name }]);
  assert.equal((await (await north.me()).json()).workspaces[0].analytics, true);
  assert.equal((await south.reader.capabilities()).analyticsSpaces, undefined);
  store.memberAnalytics();
  const [original] = await north.reader.workflow({ action: 'sync' });
  await north.reader.workflow({ action: 'remove', id: original.id });
  await pairedBrowser({
    origin, pilot, send, north, south,
    failEvidence: flag => { failEvidence = flag; },
    reviseOnRead() {
      afterList = async () => {
        const { revision } = await (await north.manage()).json();
        for (const [offset, enabled] of [[0, false], [1, true]]) {
          const response = await north.manage({ action: 'toggle', key: 'links', revision: revision + offset, enabled });
          assert.equal(response.status, 200);
        }
      };
    },
  });
  const replaced = await north.reader.workflow({ action: 'sync' });
  assert.equal(replaced.length, 1);
  assert.notEqual(replaced[0].id, original.id);
  assert.equal(replaced[0].assetId, teams[0].pin.assetId);
  assert.equal(generations, 2);
  assert.equal(afterList, undefined);
  assert.equal(failEvidence, false);
  await verifyGovernance(north, south);
  const previousNote = await verifyEntities(north, south);
  const sync = user => user.reader.workflow({ action: 'sync' });
  const [a] = await sync(north);
  const [b] = await sync(south);
  assert.notEqual(a.id, b.id);
  await south.reader.workflow({ action: 'remove', id: a.id });
  assert.deepEqual(await sync(north), [a]);
  const read = { action: 'read', ...teams[0].pin, kind: 'due' };
  const beforeRead = calls;
  assert.equal((await south.center(read)).status, 404);
  assert.equal((await north.center({ ...read, assetId: randomUUID() })).status, 404);
  assert.equal((await north.center({ ...read, source: 'atlas' })).status, 400);
  assert.equal(calls, beforeRead, 'Unwatched or foreign pin contacted Atlas');
  const feed = async load => {
    const response = await load();
    assert.equal(response.status, 200);
    return response.json();
  };
  const hits = async (lookup, query = 'pilot') => (await feed(() => lookup(query))).items;
  const beforeSearch = calls;
  assert.equal((await north.search('pilot', { workspaceId: teams[1].pin.workspaceId })).status, 404);
  assert.equal((await north.search('pilot', { userId: organizations[1].userId })).status, 400);
  assert.equal(calls, beforeSearch);
  assert.equal((await north.select('include', store.noteIds[1])).status, 404);
  assert.equal((await north.select('include', store.noteIds[0], 'Stale title')).status, 404);
  const atlasOnly = await hits(north.search);
  assert.deepEqual(atlasOnly.map(item => item.id), [teams[0].pin.assetId]);
  assert.deepEqual(await (await north.select('status')).json(), { included: false });
  assert.deepEqual(await (await north.select('include')).json(), { included: true });
  const both = await hits(north.search);
  assert.deepEqual(both.map(item => item.source), ['atlas', 'memoire']);
  assert.deepEqual(await hits(north.discover), both);
  assert.deepEqual(await hits(north.discover, 'da nang'), [both[1]]);
  assert.deepEqual(await hits(north.search, 'hidden detail'), []);
  assert.deepEqual(await hits(south.discover, 'pilot').then(rows => rows.map(item => item.id)), [teams[1].pin.assetId]);
  assert.doesNotMatch(JSON.stringify(both), /Hidden detail|Private/);
  assert.ok(!JSON.stringify(both).includes(store.noteIds[0]));
  for (const key of [undefined, teams[1].searchKey]) {
    const result = await store.send(issuer + '/rest/v1/rpc/enexia_discover', {
      method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { 'x-enexia-discovery': key } : {}) },
      body: JSON.stringify({ p_provider: organizations[0].providerId, p_workspace: teams[0].pin.workspaceId,
        p_user: organizations[0].userId, p_query: 'pilot' }),
    });
    assert.ok([401, 403].includes(result.status));
  }
  assert.deepEqual(await (await north.select('exclude')).json(), { included: false });
  assert.deepEqual(await hits(north.discover), atlasOnly);
  assert.equal((await north.select('include')).status, 200);
  store.edit(0);
  const stale = (await (await north.backlinks()).json()).items.find(row => row.kind === 'knowledge');
  assert.equal(stale.label, null);
  const editedReport = await feed(north.insights);
  assert.deepEqual(editedReport, await feed(north.atlasInsights));
  assert.equal(editedReport.records[0].signal, 'changed');
  assert.equal(editedReport.records[0].label, null);
  assert.doesNotMatch(JSON.stringify(editedReport), /Revised pilot|Đà Nẵng|Hidden detail/);
  assert.equal((await north.links(previousNote)).status, 404);
  assert.equal((await north.backlinks({ action: 'remove', linkId: stale.id })).status, 200);
  console.log('PASS edited entity loses its label and stale selection cannot reattach');
  assert.deepEqual(await hits(north.search), atlasOnly);
  assert.deepEqual(await hits(north.discover, 'revised'), []);
  console.log('PASS two-way discovery, explicit consent, live revocation, foreign-key denial and edit invalidation');
  const [notice] = (await feed(north.center)).items;
  assert.equal(notice.state, 'due');
  assert.deepEqual(notice.reads, []);
  assert.equal((await north.center(read)).status, 200);
  assert.equal((await north.center(read)).status, 200);
  // Atlas also lists the withdrawn comparison. Memoire watches the anchor only.
  const inbox = (await feed(north.atlasInbox)).items;
  const matches = row => row.workspaceId === read.workspaceId
    && row.assetId === read.assetId && row.version === read.version;
  assert.equal(inbox.length, 2);
  assert.equal(inbox.filter(matches).length, 1);
  const seen = inbox.find(matches);
  const comparison = inbox.find(row => !matches(row));
  assert.equal(comparison.state, 'changed');
  assert.equal(comparison.title, null);
  assert.deepEqual(comparison.reads, []);
  assert.equal(seen.reads.length, 1);
  assert.equal(seen.reads[0].source, 'memoire');
  assert.deepEqual((await feed(north.center)).items, [seen]);
  assert.deepEqual((await feed(south.center)).items[0].reads, []);
  await teams[0].withdraw();
  assert.equal((await north.links()).status, 404);
  assert.equal((await north.backlinks()).status, 404);
  assert.equal((await north.insights()).status, 404);
  assert.equal((await north.atlasInsights()).status, 404);
  console.log('PASS withdrawal hides both link directions and both evidence reviews');
  assert.deepEqual(await hits(north.search), []);
  assert.deepEqual(await hits(north.discover), []);
  const [changed] = (await feed(north.center)).items;
  assert.equal(changed.state, 'changed');
  assert.equal(changed.title, null);
  assert.deepEqual(changed.reads, seen.reads);
  assert.equal((await north.atlasInbox({ ...read, kind: 'changed' })).status, 200);
  const receipts = (await feed(north.center)).items[0].reads;
  assert.equal(receipts.find(r => r.kind === 'changed').source, 'atlas');
  console.log('PASS scoped activity, idempotent reads, withdrawal and two-way synchronization');
  await assert.rejects(north.reader.read(teams[0].pin));
  assert.deepEqual(await sync(north), [{ ...a, state: 'changed', reviewDate: null }]);
  assert.deepEqual(await sync(south), [b]);
  await teams[0].revokePerson();
  assert.deepEqual(await feed(north.center), { items: [], partial: true });
  assert.equal((await north.me()).status, 401);
  assert.deepEqual(await sync(north), [{ id: a.id, state: 'unavailable' }]);
  await teams[1].revokeConsumer();
  assert.equal((await south.insights()).status, 404);
  assert.equal((await south.atlasInsights()).status, 404);
  assert.equal((await south.backlinks()).status, 404);
  assert.equal((await south.links()).status, 404);
  assert.deepEqual(await feed(south.center), { items: [], partial: true });
  assert.equal((await south.me()).status, 200);
  assert.deepEqual(await sync(south), [{ id: b.id, state: 'unavailable' }]);
  assert.deepEqual(await south.reader.workflow({ action: 'remove', id: b.id }), []);
  await store.revokeMember(1);
  assert.equal((await south.discover('pilot')).status, 401);
  assert.equal((await south.search('pilot')).status, 403);
  const before = calls;
  await store.revokeMember(0);
  assert.equal((await north.center()).status, 403);
  await assert.rejects(sync(north));
  assert.equal(calls, before, 'Revoked membership contacted Atlas');
  const off = client({ ...env, VERCEL_ENV: 'production' });
  assert.deepEqual(await (await off('/api/commercial?resource=enexia-capabilities')).json(), { enabled: false });
  console.log('PASS cross-tenant denial, duplicate and foreign removal, withdrawal, person, consumer and Memoire revocation');
} finally {
  try { await store?.cleanUp(); } finally { await pilot.close(); }
}

// Exercise the shared SQL with real PostgREST claims and independent host sessions.
async function verifyAdministration(north, south, send) {
  const expect = async (promise, code = 200) => {
    const response = await promise;
    assert.equal(response.status, code);
    return response.json();
  };
  const org = organizations[0];
  const peer = store.peers[0];
  const peerCommand = (body, key = store.adminKeys[org.id]) => store.send(issuer + '/rest/v1/rpc/enexia_control', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + store.peerToken(0), 'content-type': 'application/json',
      'x-enexia-control': key },
    body: JSON.stringify({ p_user: peer, p_organization: org.id, p_provider: org.providerId,
      p_app: 'memoire', p_command: body }),
  });
  const snapshot = { action: 'snapshot' };
  const home = { action: 'workspace' };
  const northHome = await expect(north.manage(home));
  assert.deepEqual(northHome, await expect(north.atlasAdmin(home)));
  assert.deepEqual(northHome.apps, ['memoire', 'atlas']);
  assert.equal(northHome.active, org.id);
  assert.deepEqual(northHome.organizations, organizations.map(({ id, name }) => ({ id, name })));
  assert.equal(northHome.members, undefined);
  assert.ok(!JSON.stringify(northHome).includes(org.userId));
  const memberHome = await expect(south.atlasAdmin(home));
  assert.equal(memberHome.active, organizations[1].id);
  assert.equal(memberHome.role, 'member');
  assert.equal(memberHome.audit, undefined);
  const request = { action: 'launch', expected: org.id, revision: 1, target: 'atlas' };
  await expect(north.manage({ ...request, url: pilot.origin }), 400);
  await expect(north.manage({ ...request, target: 'helm' }), 400);
  await expect(north.manage({ ...request, target: 'memoire' }), 403);
  await expect(south.manage(request), 403);
  await expect(north.atlasAdmin({ ...request, target: 'memoire', revision: 2 }), 403);
  const makeLink = async (client, input, root) => {
    const result = await expect(client(input));
    assert.deepEqual(Object.keys(result), ['href']);
    const url = new URL(result.href);
    assert.equal(url.origin, root);
    assert.equal(url.pathname, '/');
    assert.equal(url.search, '');
    assert.match(url.hash, /^#enexia-home=[a-f0-9-]{36}$/);
    for (const value of [org.id, org.userId, org.providerId, store.adminKeys[org.id]]) assert.ok(!result.href.includes(value));
    return { action: 'landing', hint: url.hash.split('=')[1] };
  };
  const arriveAtlas = body => pilot.send(pilot.origin + '/api/enexia/admin', {
    method: 'POST', headers: { origin: pilot.origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const arriveMemoire = body => send('/api/commercial?resource=enexia-admin', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const firstHint = await makeLink(north.manage, request, pilot.origin);
  const fresh = await makeLink(north.manage, request, pilot.origin);
  await expect(arriveAtlas(firstHint), 403);
  await expect(arriveMemoire(fresh), 403);
  const results = await Promise.all([arriveAtlas(fresh), arriveAtlas(fresh)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 403]);
  assert.deepEqual(await results.find(r => r.ok).json(), { id: org.id, name: org.name });
  const back = await makeLink(south.atlasAdmin, { ...request, target: 'memoire', expected: memberHome.active }, origin);
  assert.deepEqual(await expect(arriveMemoire(back)), { id: memberHome.active, name: organizations[1].name });
  await expect(arriveMemoire(back), 403);
  const expired = await makeLink(north.manage, request, pilot.origin);
  store.expireLaunch(0);
  await expect(arriveAtlas(expired), 403);
  const stale = await makeLink(north.manage, request, pilot.origin);
  console.log('PASS reciprocal Home launch, public destination only, concurrent consumption, supersession and expiry');
  const initial = await expect(north.manage());
  assert.deepEqual(initial, await expect(north.atlasAdmin()));
  assert.equal(initial.role, 'owner');
  assert.equal(initial.revision, 1);
  assert.deepEqual(initial.members.map(m => m.id).sort(), [org.userId, peer, store.ordinary[0]].sort());
  assert.ok(!JSON.stringify(initial).includes(organizations[1].userId));
  await expect(south.manage(), 403);
  await expect(south.atlasAdmin(), 403);
  await expect(north.manage({ ...snapshot, organizationId: organizations[1].id }), 400);
  await expect(north.manage(snapshot, { 'x-memoire-data-workspace': randomUUID() }), 403);
  const department = { action: 'department', name: 'Operations', revision: 1 };
  const race = await Promise.all([north.manage(department), north.atlasAdmin({ ...department, name: 'Sales' })]);
  assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
  const created = await expect(north.manage());
  assert.equal(created.audit.length, 1);
  await expect(arriveAtlas(stale), 403);
  await expect(north.manage(request), 403);
  const division = created.departments[0].id;
  const grant = { action: 'member', id: peer, role: 'auditor', department: division,
    apps: ['memoire', 'atlas'], connected: true, active: true, revision: 2 };
  await expect(north.manage({ ...grant, id: org.userId }), 403);
  await expect(north.atlasAdmin({ ...grant, id: store.peers[1] }), 403);
  await expect(north.manage({ ...grant, department: randomUUID() }), 403);
  await expect(north.manage({ ...grant, role: 'owner' }), 400);
  await expect(north.atlasAdmin(grant));
  assert.equal((await expect(peerCommand(snapshot))).role, 'auditor');
  const limitAI = { action: 'guard', expected: org.id, revision: 3, key: 'restrictAI', enabled: true };
  await expect(peerCommand(limitAI), 403);
  await expect(peerCommand({ action: 'attest', expected: org.id, revision: 3, confirmed: true, scope: 'a'.repeat(64) }), 403);
  await expect(peerCommand({ action: 'department', name: 'Unauthorized', revision: 3 }), 403);
  await expect(peerCommand(snapshot, store.adminKeys[organizations[1].id]), 403);
  await expect(north.manage({ ...grant, revision: 3, role: 'admin', connected: false }));
  assert.deepEqual((await expect(peerCommand(home))).apps, ['memoire']);
  await expect(peerCommand({ ...limitAI, revision: 4 }), 403);
  await expect(peerCommand({ ...request, revision: 4 }), 403);
  assert.deepEqual((await expect(north.manage(home))).apps, ['memoire', 'atlas']);
  console.log('PASS individual cross-app opt-out restricts one member even with both apps enabled');
  await expect(peerCommand({ ...grant, revision: 4, id: org.userId, role: 'member' }), 403);
  await expect(peerCommand({ action: 'toggle', revision: 4, key: 'atlas', enabled: false }), 403);
  await expect(north.manage({ ...grant, revision: 4, active: false, department: null }));
  await expect(peerCommand(snapshot), 403);
  await expect(north.atlasAdmin({ action: 'removeDepartment', id: division, revision: 5 }));
  const toggle = (client, revision, key, enabled) => client({ action: 'toggle', revision, key, enabled });
  await expect(toggle(north.manage, 6, 'memoire', false), 403);
  await expect(toggle(north.manage, 6, 'discovery', false));
  await expect(north.search('pilot'), 403);
  await expect(north.discover('pilot'), 404);
  await expect(south.search('pilot'));
  await expect(toggle(north.atlasAdmin, 7, 'discovery', true));
  const directRead = index => store.send(issuer + '/rest/v1/organization_memberships?select=org_id,user_id,role',
    { headers: { authorization: 'Bearer ' + store.tokenFor(index) } });
  await expect(directRead(0));
  const catalog = { action: 'catalog', expected: org.id, revision: 8 };
  const listing = await expect(north.atlasAdmin(catalog));
  assert.deepEqual(Object.keys(listing).sort(), ['installed','registered','revision']);
  assert.deepEqual(listing.registered, ['atlas','memoire']);
  const change = { ...catalog, action: 'installation', key: 'memoire', enabled: false };
  await expect(south.atlasAdmin({ ...change, expected: memberHome.active, revision: memberHome.revision }), 403);
  await expect(north.atlasAdmin({ ...change, expected: memberHome.active }), 403);
  await expect(north.atlasAdmin({ ...change, key: 'flow' }), 400);
  await expect(north.atlasAdmin({ ...change, key: 'atlas' }), 403);
  assert.deepEqual((await expect(north.atlasAdmin(change))).installed, ['atlas']);
  await expect(north.atlasAdmin(change), 409);
  await expect(directRead(0), 403);
  await expect(directRead(1));
  await expect(north.manage(), 403);
  await expect(north.center(), 403);
  await expect(north.me());
  await expect(north.atlasAdmin({ ...change, revision: 9, enabled: true }));
  const beforeRemoval = await makeLink(north.manage, { ...request, revision: 10 }, pilot.origin);
  await expect(north.manage({ ...change, key: 'atlas', revision: 10 }));
  await expect(arriveAtlas(beforeRemoval), 403);
  assert.deepEqual((await expect(north.manage(home))).apps, ['memoire']);
  assert.deepEqual((await expect(south.manage(home))).apps, ['memoire', 'atlas']);
  await expect(north.manage({ ...request, revision: 11 }), 403);
  console.log('PASS organization-specific app removal and pending launch revocation');
  await expect(north.me(), 401);
  await expect(north.atlasAdmin(), 403);
  await expect(south.me());
  await expect(north.manage({ ...change, key: 'atlas', revision: 11, enabled: true }));
  const after = await expect(north.atlasAdmin(snapshot));
  assert.equal(after.audit[0].target, 'atlas');
  assert.equal(after.audit[0].operation, 'toggle');
  console.log('PASS marketplace lifecycle, tenant isolation, owner controls, audit and stale changes');
  await expect(north.manage({ ...grant, revision: 12, department: null, role: 'admin' }));
  const ordinary = { ...grant, revision: 13, id: store.ordinary[0], department: null, role: 'member',
    apps: ['memoire'], connected: false };
  await expect(peerCommand({ ...ordinary, role: 'auditor' }), 403);
  await expect(peerCommand(ordinary));
  await expect(north.atlasAdmin({ ...grant, revision: 14, department: null, active: false }));
  const final = await expect(north.atlasAdmin());
  assert.equal(final.revision, 15);
  assert.equal(final.audit.length, 14);
  assert.deepEqual(final, await expect(north.manage()));
  assert.ok(final.audit.every(a => a.actor === (a.revision === 14 ? peer : org.userId)));
  assert.deepEqual(final.members.find(m => m.id === ordinary.id).apps, ['memoire']);
  assert.equal(final.members.find(m => m.id === peer).active, false);
  assert.ok(!JSON.stringify(final).includes(store.adminKeys[org.id]));
  console.log('PASS shared administration, competing edits, role boundaries, app revocation and tenant audit');
}

// No hosted data. The issuer has independent local org IDs and no native
// workspace role is inferred from a Memoire or organization role.
async function verifyEntities(north, south) {
  async function read(promise, name) {
    const response = await promise;
    assert.equal(response.status, 200, name);
    const body = await response.json();
    assert.equal(body.schema, 'enexia.entities.v1');
    assert.doesNotMatch(JSON.stringify(body), /Hidden detail|private@example|Private source/);
    return body.items;
  }
  assert.deepEqual(await read(north.links(), 'initial record list'), []);
  assert.deepEqual(await read(north.backlinks(), 'initial backlinks'), []);
  assert.equal((await north.links({ userId: organizations[1].userId })).status, 400);
  assert.equal((await north.links({ workspaceId: teams[1].pin.workspaceId })).status, 404);
  assert.equal((await north.backlinks({ workspaceId: teams[1].pin.workspaceId })).status, 404);
  const find = kind => ({ action: 'find', query: 'pilot', kind });
  assert.equal((await north.backlinks(find('account'))).status, 400);
  const approval = ({ app, kind, ref }) => ({ action: 'attach', relation: 'supports', record: { app, kind, ref } });
  const assets = new Map();
  for (const kind of ['account', 'contact', 'stakeholder', 'opportunity', 'knowledge']) {
    const candidates = await read(north.links(find(kind)), 'lookup ' + kind);
    assert.equal(candidates.length, 1);
    const [candidate] = candidates;
    assert.deepEqual(Object.keys(candidate).sort(), ['app', 'kind', 'label', 'ref']);
    assert.equal(candidate.kind, kind);
    assert.equal(candidate.label, kind === 'knowledge' ? 'Pilot · Đà Nẵng' : 'Pilot ' + kind + ' 0');
    assets.set(kind, approval(candidate));
  }
  assert.deepEqual(await read(north.links({ ...find('knowledge'), query: 'Hidden detail' })), []);
  const attach = assets.get('account');
  assert.equal((await south.links(attach)).status, 404);
  assert.equal((await north.backlinks(attach)).status, 400);
  const concurrent = await Promise.all([north.links(attach), north.links(attach)]);
  const first = await read(concurrent[0], 'first attach');
  assert.equal(first.length, 1);
  assert.deepEqual(await read(concurrent[1], 'duplicate attach'), first);
  assert.deepEqual(Object.keys(first[0]).sort(), ['app', 'id', 'kind', 'label', 'relation']);
  assert.deepEqual(await read(north.backlinks()), first);
  assert.deepEqual(await read(south.backlinks()), []);
  const remove = { action: 'remove', linkId: first[0].id };
  assert.deepEqual(await read(south.backlinks(remove)), []);
  assert.deepEqual(await read(north.links()), first);
  assert.deepEqual(await read(north.backlinks(remove)), []);
  assert.deepEqual(await read(north.links(remove)), []);
  assert.equal((await read(north.links(find('account')))).length, 1);
  for (const item of assets.values()) await read(north.links(item), 'link ' + item.record.kind);
  const visible = await read(north.backlinks());
  assert.equal(visible.length, 5);
  assert.deepEqual(await read(north.links()), visible);
  assert.ok(!JSON.stringify(visible).includes(store.noteIds[0]));
  const wrong = { document: { ...north.entities().document, version: teams[0].pin.version + 1 } };
  assert.equal((await north.links(wrong)).status, 404);
  assert.equal((await north.backlinks(wrong)).status, 404);
  console.log('PASS five entity kinds, both hosts, concurrent attach, private removal and pinned versions');

  const org = store.secondMembership();
  const asOther = input => store.send(issuer + '/rest/v1/rpc/enexia_control', {
    method: 'POST', headers: { authorization: 'Bearer ' + org.token, 'content-type': 'application/json',
      'x-enexia-control': store.adminKeys[org.id] },
    body: JSON.stringify({ p_organization: org.id, p_provider: org.providerId, p_user: org.userId,
      p_app: 'memoire', p_command: input }),
  });
  assert.equal((await asOther({ action: 'access' })).status, 200);
  const peerRevision = (await (await asOther({ action: 'access' })).json()).revision;
  assert.equal((await asOther({ action: 'analytics', scope: 'personal', days: 7, revision: peerRevision,
    workspaceId: teams[1].pin.workspaceId, asOf: new Date().toISOString().slice(0, 10) })).status, 403);
  assert.equal((await asOther({ action: 'entities', request: south.entities(find('account')) })).status, 403);
  const toggle = (revision, enabled) => north.manage({ action: 'toggle', revision, enabled, key: 'links' });
  const revision = (await (await north.manage()).json()).revision;
  assert.equal((await asOther({ action: 'insights', request: south.review() })).status, 403);
  assert.equal((await toggle(revision, false)).status, 200);
  assert.equal((await north.insights()).status, 403);
  assert.equal((await north.atlasInsights()).status, 404);
  assert.equal((await north.links()).status, 403);
  assert.equal((await north.backlinks()).status, 404);
  assert.equal((await south.links()).status, 200);
  assert.equal((await toggle(revision + 1, true)).status, 200);
  assert.deepEqual(await read(north.backlinks()), visible);
  console.log('PASS same person in two organizations cannot carry a private dataset or cross a disabled link policy');
  await verifyInsights(north, south, attach);
  return assets.get('knowledge');
}

async function verifyInsights(north, south, attach) {
  const read = async reader => {
    const response = await reader();
    assert.equal(response.status, 200, reader.name);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const data = await response.json();
    assert.equal(data.schema, 'enexia.insights.v1');
    assert.doesNotMatch(JSON.stringify(data), /Private|Hidden detail|private@example|record_ref/);
    assert.ok(!JSON.stringify(data).includes(attach.record.ref));
    return data;
  };
  assert.equal((await north.insights({ userId: organizations[1].userId })).status, 400);
  const foreign = { workspaceId: teams[1].pin.workspaceId };
  assert.equal((await north.insights(foreign)).status, 404);
  assert.equal((await north.atlasInsights(foreign)).status, 404);
  const initial = await read(north.insights);
  assert.deepEqual(initial, await read(north.atlasInsights));
  assert.equal(initial.records.length, 5);
  assert.ok(initial.records.every(r => r.signal === 'due'));
  assert.equal(initial.sources.length, 1);
  assert.deepEqual((await read(south.atlasInsights)).records, []);

  const other = await teams[0].compare();
  const document = { ...north.review().document, id: other.assetId, version: other.version };
  assert.equal((await north.links({ ...attach, relation: 'contradicts', document })).status, 200);
  const before = { calls, batches };
  const report = await read(north.insights);
  assert.equal(calls - before.calls, 2);
  assert.equal(batches - before.batches, 1);
  console.log('PASS one anchor read and one signed evidence snapshot for the paired review');
  assert.deepEqual(report, await read(north.atlasInsights));
  assert.equal(report.sources.length, 2);
  assert.equal(report.sources[1].title, 'Independent assessment');
  assert.equal(report.records[0].kind, 'account');
  assert.equal(report.records[0].signal, 'mixed');
  assert.deepEqual(report.records[0].evidence,
    [{ source: 0, relation: 'supports' }, { source: 1, relation: 'contradicts' }]);
  assert.ok(!JSON.stringify(report).includes(other.assetId));
  assert.deepEqual((await read(south.insights)).records, []);
  console.log('PASS paired evidence review, five record kinds, conflicting releases and organization isolation');
  const analytics = await verifyAnalytics(north, south);
  await verifyCopilot(north, south, initial, report);
  const pending = await verifyAgent(north, south, report);
  const decisions = await analytics();
  assert.equal(decisions.memoire.watches, 1);
  // Includes four temporary watch inserts from the capacity test. Removing a
  // watch leaves its original event. Retrying a decision creates no event.
  assert.deepEqual(decisions.memoire.activity.map(row => row.slice(1)), [[8, 6, 2, 2]]);
  console.log('PASS analytics event counts with concurrent approval, removal, replay and cancellation');

  const { revision } = await (await north.manage()).json();
  const toggle = (revision, enabled) => north.manage({ action: 'toggle', key: 'insights', revision, enabled });
  assert.equal((await toggle(revision, false)).status, 200);
  assert.equal((await north.insights()).status, 403);
  assert.equal((await north.atlasInsights()).status, 404);
  assert.equal((await north.links()).status, 200);
  assert.equal((await north.reader.capabilities()).insights, undefined);
  assert.equal((await south.insights()).status, 200);
  assert.equal((await toggle(revision + 1, true)).status, 200);
  assert.equal((await north.atlasAgent(pending)).status, 404, 'policy revision invalidates pending approvals');
  const renew = { ...north.review(), schema: reviewAgent, action: 'propose', digest: pending.digest,
    topic: pending.topic, records: pending.records };
  const latest = await (await north.agent(renew)).json();
  assert.equal(latest.run.state, 'pending');
  await teams[0].withdraw(other);
  assert.equal((await north.agent({ ...pending, id: latest.run.id })).status, 404, 'withdrawn evidence cannot be watched');
  assert.deepEqual(await read(north.insights), initial);
  assert.deepEqual(await read(north.atlasInsights), initial);
  console.log('PASS insight policy independent of linking and revoked comparison contributes no title or signal');
}

async function verifyAnalytics(north, south) {
  const query = { schema: analyticsId, action: 'report', days: 90, scope: 'personal' };
  const read = async (client, request) => {
    const response = await client(request);
    assert.equal(response.status, 200, client.name);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const result = await response.json();
    assert.doesNotMatch(JSON.stringify(result), /Pilot|Private|Independent assessment|Hidden detail|userId|record_ref/);
    return result;
  };
  const paired = async (user = north, scope = 'personal') => {
    const { revision } = await (await user.atlasAdmin({ action: 'workspace' })).json();
    const request = { ...query, revision, scope };
    const data = await read(user.metrics, request);
    assert.deepEqual(data, await read(user.atlasMetrics, request));
    return data;
  };
  const a = await paired();
  assert.deepEqual(a.atlas, { asOf: a.asOf, releases: 2, due: 2, evidence: 2, undated: 0 });
  assert.equal(a.memoire.links, 6);
  assert.equal(a.memoire.challenged, 1);
  assert.deepEqual(a.memoire.kinds, { account: 1, contact: 1, knowledge: 1, opportunity: 1, stakeholder: 1 });
  assert.deepEqual(a.memoire.activity.map(row => row.slice(1)), [[8, 1, 1, 1]]);
  assert.equal(a.canBrief, true);
  const b = await paired(south);
  const inbox = { schema: 'enexia.notifications.v1', action: 'notifications', scope: 'personal', revision: a.revision };
  const notice = await read(north.metrics, inbox);
  assert.equal(notice.items[0].value, 2);
  assert.equal(notice.items[1].state, 'new');
  const change = { ...inbox, action: 'configure', rule: 'reviews', operation: 'read', value: 2, version: 0 };
  const marked = await read(north.atlasMetrics, change);
  assert.equal(marked.items[0].state, 'read');
  assert.deepEqual(await read(north.metrics, inbox), marked);
  assert.equal((await north.metrics(change)).status, 404);
  assert.equal((await north.metrics({ ...change, workspaceId: teams[1].pin.workspaceId })).status, 404);
  assert.equal((await read(north.metrics, { ...inbox, scope: 'team' })).items[0].version, 0);
  assert.equal((await read(south.atlasMetrics, { ...inbox, revision: b.revision })).items[0].version, 0);
  const threshold = await read(north.metrics, { ...change, operation: 'threshold', value: 3, version: 1 });
  assert.equal(threshold.items[0].state, 'clear');
  assert.deepEqual(await read(north.atlasMetrics, inbox), threshold);
  console.log('PASS notification rules across hosts, read status, stale writes and organization boundaries');
  const goal = { schema: 'enexia.goals.v1', revision: a.revision, scope: 'personal', action: 'goals', cycle: '2027-Q1' };
  const save = { ...goal, action: 'checkin', version: 0,
    plan: { title: 'Quality', results: [{ name: 'Hours', start: 10, target: 4, actual: 7 }] } };
  const saved = await read(north.metrics, save);
  assert.equal(saved[0].version, 1);
  assert.deepEqual(await read(north.atlasMetrics, goal), saved);
  assert.deepEqual(await read(south.metrics, { ...goal, revision: b.revision }), []);
  assert.deepEqual(await read(north.metrics, { ...goal, scope: 'team' }), []);
  assert.equal((await north.atlasMetrics(save)).status, 404);
  assert.equal((await north.metrics({ ...save, workspaceId: teams[1].pin.workspaceId })).status, 404);
  const revised = await read(north.atlasMetrics, { ...save, version: 1 });
  assert.equal(revised.length, 2);
  assert.deepEqual(await read(north.metrics, goal), revised);
  assert.equal((await read(north.atlasMetrics, { ...save, scope: 'team' }))[0].version, 1);
  console.log('PASS OKR cross-host updates, stale version, tenant and scope isolation');
  assert.equal(b.atlas.releases, 1);
  assert.equal(b.memoire.links, 0);
  assert.equal(b.canBrief, false);
  assert.deepEqual(b.memoire.activity, []);
  assert.equal((await south.metrics({ ...query, scope: 'team', revision: b.revision })).status, 403);
  assert.equal((await south.atlasMetrics({ ...query, scope: 'team', revision: b.revision })).status, 404);
  const input = { ...query, revision: a.revision };
  for (const client of [north.metrics, north.atlasMetrics]) {
    assert.equal((await client({ ...input, userId: organizations[1].userId })).status, 400);
    assert.equal((await client({ ...input, workspaceId: teams[1].pin.workspaceId })).status, 404);
    assert.equal((await client({ ...input, revision: a.revision - 1 })).status, 404);
  }
  const disconnect = store.secondContributor();
  assert.deepEqual(await paired(), a);
  const group = await paired(north, 'team');
  assert.equal(group.memoire.links, 7);
  assert.equal(group.memoire.kinds.contact, 2);
  assert.equal(group.memoire.activity[0][1], 9);
  assert.equal(group.canBrief, false);
  disconnect();
  assert.equal((await paired(north, 'team')).memoire.links, 6);
  const explain = { ...input, action: 'brief', digest: await reportDigest(a), consent: true };
  assert.equal((await north.metrics({ ...explain, consent: false })).status, 400);
  assert.equal((await north.atlasMetrics({ ...explain, scope: 'team' })).status, 400);
  assert.equal((await read(north.atlasMetrics, explain)).advice.metric, 'reviews');
  console.log('PASS analytics parity, personal and workspace aggregates, disconnect, cross-org denial and consented summary');

  // Exercise the real SDK against the issuer after both hosts have written data.
  // Changing one organization's installation must leave the other one live.
  const install = async (revision, enabled) => {
    const client = marketplace(apps, 'memoire', organizations[0].id, revision,
      body => read(north.manage, body));
    const signal = new AbortController().signal;
    const before = await client.list(signal);
    assert.equal(before.installed.includes('atlas'), !enabled);
    const receipt = await client.setInstalled('atlas', enabled, signal);
    assert.equal(receipt.revision, revision + 1);
    return receipt.revision;
  };
  const disabled = await install(a.revision, false);
  assert.equal((await north.atlasAdmin()).status, 403);
  for (const request of [goal, inbox, { ...save, version: 2 }, { ...change, version: 2, operation: 'mute', value: 0 }]) {
    const denied = await north.metrics({ ...request, revision: disabled });
    assert.ok([403, 404].includes(denied.status), 'connected operation while disabled: ' + request.action);
    assert.doesNotMatch(await denied.text(), /Quality|Hours|threshold/);
  }
  assert.deepEqual(await paired(south), b);
  const restored = await install(disabled, true);
  for (const client of [north.metrics, north.atlasMetrics]) {
    assert.equal((await client({ ...save, version: 2 })).status, 404);
    assert.deepEqual(await read(client, { ...goal, revision: restored }), revised);
    const alerts = await read(client, { ...inbox, revision: restored });
    assert.deepEqual(alerts.items[0], threshold.items[0]);
  }
  assert.deepEqual(await read(south.atlasMetrics, { ...goal, revision: b.revision }), []);
  console.log('PASS marketplace disconnect and recovery across hosts with retained OKRs and notification settings');
  return paired;
}

async function verifyCopilot(north, south, initial, report) {
  const local = { ...north.review(), schema: copilotSchema, topic: 'risks', digest: await fingerprint(report),
    mode: 'local', question: '', consent: false };
  const ai = { ...local, mode: 'groq', question: 'What should I compare?', consent: true };
  const before = generations;
  const read = async promise => {
    const response = await promise;
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const data = await response.json();
    assert.equal(data.digest, local.digest);
    assert.doesNotMatch(JSON.stringify(data), /Pilot|Private|Independent assessment|What should I compare/);
    return data;
  };
  assert.equal((await north.ask({ ...ai, consent: false })).status, 400);
  assert.equal((await north.atlasAsk({ ...ai, organizationId: organizations[1].id })).status, 400);
  assert.equal((await south.ask(ai)).status, 403);
  assert.equal((await south.atlasAsk(ai)).status, 404);
  const foreign = { ...ai, workspaceId: teams[1].pin.workspaceId };
  assert.equal((await north.ask(foreign)).status, 404);
  assert.equal((await north.atlasAsk(foreign)).status, 404);
  assert.equal((await north.atlasAsk({ ...ai, digest: await fingerprint(initial) })).status, 404);
  const brief = await read(north.ask(local));
  assert.deepEqual(brief.items, [{ record: 0, comment: null }]);
  assert.deepEqual(await read(north.atlasAsk(local)), brief);
  assert.equal(generations, before);
  const answer = await read(north.atlasAsk(ai));
  assert.deepEqual(answer.items, [{ record: 0, comment: 'Check the evidence first.' }]);
  assert.deepEqual(await read(north.ask(ai)), answer);
  assert.equal(generations, before + 2);

  // Revoke and restore the grant during generation. The response must
  // still be discarded because the org revision has advanced.
  const { revision } = await (await north.atlasAdmin()).json();
  duringGeneration = async () => {
    for (const [offset, enabled] of [[0, false], [1, true]]) {
      const changed = await north.atlasAdmin({ action: 'toggle', key: 'generation', revision: revision + offset, enabled });
      assert.equal(changed.status, 200);
    }
  };
  try {
    const rejected = await north.ask(ai);
    assert.equal(rejected.status, 404);
    assert.doesNotMatch(await rejected.text(), /Check the evidence|Pilot/);
    assert.equal((await (await north.atlasAdmin()).json()).revision, revision + 2);
  } finally { duringGeneration = undefined; }

  store.lastCopilotSlot(0);
  const race = await Promise.all([north.ask(ai), north.atlasAsk(ai)]);
  assert.deepEqual(race.map(r => r.status).sort(), [200, 404]);
  assert.equal(generations, before + 4);
  assert.deepEqual(await read(north.ask(local)), brief);
  assert.equal((await (await north.backlinks()).json()).items.length, 5);
  console.log('PASS paired Copilot with isolated grants, projected model input, live revocation and one shared daily budget');
}

async function verifyAgent(north, south, report) {
  const base = { ...north.review(), schema: reviewAgent, digest: await fingerprint(report) };
  const status = { ...base, action: 'status' };
  const proposal = { ...base, action: 'propose', topic: 'risks', records: [0] };
  const approve = id => ({ ...proposal, action: 'approve', id, approved: true });
  const sync = () => north.reader.workflow({ action: 'sync' });
  const read = async (promise, expected) => {
    const response = await promise;
    assert.equal(response.status, 200, 'agent ' + expected);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const result = await response.json();
    assert.doesNotMatch(JSON.stringify(result), /Pilot|Independent assessment|assetId|provider|Private|Hidden detail/);
    assert.equal(result.schema, reviewAgent);
    assert.equal(result.digest, base.digest);
    assert.equal(result.run.state, expected);
    return result.run;
  };
  const initial = await sync();
  assert.equal(initial.length, 1);
  const modelCalls = generations;
  assert.equal((await north.agent({ ...proposal, userId: organizations[1].userId })).status, 400);
  assert.equal((await north.atlasAgent({ ...proposal, steps: [] })).status, 400);
  const foreign = { ...proposal, workspaceId: teams[1].pin.workspaceId };
  assert.equal((await north.agent(foreign)).status, 404);
  assert.equal((await north.atlasAgent(foreign)).status, 404);
  const first = await read(north.agent(proposal), 'pending');
  assert.deepEqual(first.steps, [{ source: 0, existing: true }, { source: 1, existing: false }]);
  assert.deepEqual(await read(north.atlasAgent(status), 'pending'), first);
  assert.deepEqual(await sync(), initial);
  assert.equal((await south.agent(approve(first.id))).status, 403);
  assert.equal((await south.atlasAgent(approve(first.id))).status, 404);
  assert.equal((await north.agent({ ...approve(first.id), approved: false })).status, 400);
  assert.equal((await north.atlasAgent({ ...approve(first.id), topic: 'brief' })).status, 404);
  await read(north.atlasAgent({ ...base, action: 'cancel', id: first.id }), 'cancelled');
  assert.equal((await north.agent(approve(first.id))).status, 404);

  const short = await read(north.atlasAgent(proposal), 'pending');
  store.expireAgent(0);
  assert.equal((await north.agent(approve(short.id))).status, 404);
  await read(north.atlasAgent(status), 'expired');
  const clear = store.fillWatches(0);
  try {
    const full = await read(north.agent(proposal), 'blocked');
    assert.equal((await north.atlasAgent(approve(full.id))).status, 404);
  } finally { clear(); }
  assert.deepEqual(await sync(), initial);
  const old = await read(north.agent(proposal), 'pending');
  const fresh = await read(north.atlasAgent(proposal), 'pending');
  assert.equal((await north.agent(approve(old.id))).status, 404);
  const decision = approve(fresh.id);
  const [a, b] = await Promise.all([read(north.agent(decision), 'completed'), read(north.atlasAgent(decision), 'completed')]);
  assert.deepEqual(a, b);
  assert.deepEqual(await read(north.agent(status), 'completed'), a);
  const updated = await sync();
  assert.equal(updated.length, 2);
  const added = updated.find(w => w.id !== initial[0].id);
  assert.equal(added.state, 'due');
  assert.notEqual(added.assetId, initial[0].assetId);
  await north.reader.workflow({ action: 'remove', id: added.id });
  assert.deepEqual(await read(north.atlasAgent(decision), 'completed'), a);
  assert.deepEqual(await sync(), initial, 'old approvals must not recreate removed watches');
  assert.equal(generations, modelCalls, 'orchestration cannot invoke the model');
  console.log('PASS agent workflow across both hosts, two organizations, expiration, capacity, cancellation and concurrent approvals');
  return approve((await read(north.agent(proposal), 'pending')).id);
}


async function verifyGovernance(north, south) {
  const expected = organizations[0].id;
  const read = async promise => {
    const response = await promise;
    assert.equal(response.status, 200, 'governance');
    assert.match(response.headers.get('cache-control'), /no-store/);
    return response.json();
  };
  const initial = await read(north.atlasAdmin());
  const other = await read(south.atlasAdmin({ action: 'workspace' }));
  const command = { expected, revision: initial.revision, action: 'guard', key: 'restrictAI', enabled: true };
  assert.equal(initial.governance.current, false);
  assert.equal((await north.manage({ ...command, expected: other.active })).status, 403);
  assert.equal((await south.manage({ ...command, expected: other.active, revision: other.revision })).status, 403);
  assert.equal((await south.atlasAdmin({ action: 'evidence', expected: other.active, revision: other.revision })).status, 403);
  const ai = await read(north.atlasAdmin(command));
  assert.equal(ai.governance.restrictAI, true);
  assert.equal(ai.audit[0].operation, 'guard');
  assert.equal((await north.manage(command)).status, 409);
  // Use the actual workspace projection for both AI controls in one read.
  const workspace = async () => (await read(north.me())).workspaces[0];
  const blocked = await workspace();
  assert.equal(blocked.copilot, 'local');
  assert.equal(blocked.agents, undefined);
  const rights = await read(north.atlasAdmin({ action: 'access' }));
  assert.ok(!rights.features.includes('generation') && !rights.features.includes('agents'));
  assert.ok(ai.features.includes('generation') && ai.features.includes('agents'));
  const pause = { ...command, key: 'pauseConnections', revision: ai.revision };
  const stopped = await read(north.manage(pause));
  assert.equal(stopped.governance.pauseConnections, true);
  assert.deepEqual((await read(north.atlasAdmin({ action: 'workspace' }))).apps, ['atlas']);
  assert.deepEqual((await read(north.manage({ action: 'access' }))).features, []);
  assert.equal((await north.links()).status, 403);
  assert.equal((await north.discover('pilot')).status, 404);
  assert.equal((await north.atlasAdmin({ action: 'launch', expected, revision: stopped.revision, target: 'memoire' })).status, 403);
  assert.deepEqual(await read(south.atlasAdmin({ action: 'workspace' })), other);
  assert.equal((await south.search('pilot')).status, 200);

  const resume = await read(north.atlasAdmin({ ...pause, enabled: false, revision: stopped.revision }));
  assert.equal((await workspace()).copilot, 'local');
  const review = { action: 'attest', confirmed: true, expected, revision: resume.revision, scope: resume.governance.scope };
  assert.equal((await north.atlasAdmin({ ...review, scope: '0'.repeat(64) })).status, 409);
  const receipt = await read(north.manage(review));
  assert.equal(receipt.governance.current, true);
  assert.equal(receipt.audit[0].operation, 'attest');
  const query = { action: 'evidence', expected, revision: receipt.revision };
  const report = await read(north.atlasAdmin(query));
  const fromMemoire = await read(north.manage(query));
  assert.deepEqual({ ...report, issuedAt: fromMemoire.issuedAt }, fromMemoire);
  assert.ok(report.status.current && report.audit.continuous);
  assert.equal(report.activeRoles.owner, 1);
  assert.doesNotMatch(JSON.stringify(report), /@|scope|members|actor|previous|Pilot/);
  assert.ok(!JSON.stringify(report).includes(organizations[0].userId));
  store.expireReview();
  assert.equal((await read(north.atlasAdmin(query))).status.current, false);
  const fresh = await read(north.atlasAdmin({ ...review, revision: receipt.revision }));
  const restored = await read(north.atlasAdmin({ ...command, revision: fresh.revision, enabled: false }));
  assert.equal(restored.governance.current, false);
  assert.equal((await north.atlasAdmin(query)).status, 409);
  const resumed = await workspace();
  assert.equal(resumed.copilot, 'groq');
  assert.equal(resumed.agents, true);
  console.log('PASS tenant safeguards, AI controls, owner reviews, expiry, audit and redacted evidence across both hosts');
}
