import assert from 'node:assert/strict';
import test from 'node:test';
import { atlasReader, parseReference } from '../../src/features/vault/atlasReference.ts';

const workspaceId = 'aaaaaaaa-bbbb-4444-8111-000000000001';
const assetId = 'bbbbbbbb-aaaa-4444-8111-000000000002';
const reference = { workspaceId, assetId, version: 3 };
const raw = 'atlas:' + workspaceId + ':' + assetId + ':';
const metadata = { title: 'Example', domain: 'Methods', assetType: 'Guide', evidenceCount: 2, reviewDate: null };
const current = { events: [], next: '0' };

test('Atlas paste accepts only lowercase canonical IDs and bounded integer versions', () => {
  assert.deepEqual(parseReference(' ' + raw + '3\n'), reference);
  for (const bad of ['0', '1.0', '-1', '2147483648', '1e2', '01', '3?account=me', '3:extra']) {
    assert.equal(parseReference(raw + bad), null);
  }
  assert.equal(parseReference(raw.toUpperCase() + '1'), null);
  assert.equal(parseReference(raw.replace(workspaceId, 'example') + '3'), null);
  assert.equal(parseReference('https://example.org/' + raw + '3'), null);
});

test('Atlas reads call only Memoire and project the permitted request and reply fields', async () => {
  const calls = [];
  const replies = [{ enabled: true }, { ...metadata, raw: 'private' }, current];
  const reader = atlasReader('fixture', new AbortController().signal, async (url, options) => {
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.headers.Authorization, 'Bearer fixture');
    assert.equal(options.headers['x-memoire-data-workspace'], 'default');
    calls.push([url, options.method, options.body ? JSON.parse(options.body) : null]);
    return Response.json(replies.shift());
  });
  assert.equal(await reader.enabled(), true);
  assert.deepEqual(await reader.read({ ...reference, organizationId: 'ignore', issuer: 'ignore' }), metadata);
  assert.deepEqual(calls, [
    ['/api/commercial?resource=enexia-capabilities', 'GET', null],
    ['/api/commercial?resource=enexia-resolve', 'POST', reference],
    ['/api/commercial?resource=enexia-events', 'POST', { ...reference, after: '0' }],
  ]);
});

test('A changed version, partial event cursor or access denial cannot display stale metadata', async () => {
  const read = (...results) => atlasReader('fixture', new AbortController().signal,
    async () => results.shift()).read(reference);
  assert.equal(await read(Response.json(metadata), Response.json({ events: [{ version: 4 }], next: '7' })), null);
  await assert.rejects(read(Response.json(metadata), Response.json({ events: [], next: '7' })), /Incomplete/);
  for (const status of [401, 403, 404, 502]) {
    await assert.rejects(read(Response.json(metadata), Response.json({ error: 'private' }, { status })), /^Error: Atlas unavailable$/);
  }
  for (const bad of [{ reviewDate: '2021-02-28' }, { reviewDate: '2099-02-29' }, { title: '' }, { evidenceCount: -1 }]) {
    await assert.rejects(read(Response.json({ ...metadata, ...bad })), /Invalid Atlas reply/);
  }
});

test('No event request follows an aborted lookup, even if the first response finishes late', async () => {
  const controller = new AbortController();
  let count = 0;
  const reader = atlasReader('fixture', controller.signal, async () => {
    count++;
    controller.abort();
    return Response.json(metadata);
  });
  await assert.rejects(reader.read(reference));
  assert.equal(count, 1);
});

test('An Atlas review expires at the UTC boundary even across a local date change', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2030-07-01T23:59:59.999Z') });
  const item = { ...metadata, reviewDate: '2030-07-01' };
  const replies = [item, current, item];
  const reader = atlasReader('fixture', new AbortController().signal, async () => Response.json(replies.shift()));
  assert.deepEqual(await reader.read(reference), item);
  t.mock.timers.tick(1);
  await assert.rejects(reader.read(reference), /Invalid Atlas reply/);
});
