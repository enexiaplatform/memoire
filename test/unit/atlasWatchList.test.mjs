import assert from 'node:assert/strict';
import test from 'node:test';
import { atlasReader, WatchConflict } from '../../src/features/vault/atlasReference.ts';

const pin = {
  workspaceId: 'aaaaaaaa-aaaa-4444-8111-000000000001',
  assetId: 'bbbbbbbb-bbbb-4444-8111-000000000002',
  version: 4,
};
const id = 'cccccccc-cccc-4444-8111-000000000003';
const other = 'dddddddd-dddd-4444-8111-000000000004';
const due = { ...pin, id, state: 'due', reviewDate: '2030-01-05' };
const sync = { action: 'sync' };
const fixtures = (...responses) => {
  const calls = [];
  const controller = new AbortController();
  const reader = atlasReader('synthetic', controller.signal, async (url, options) => {
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer synthetic');
    assert.equal(options.headers['x-memoire-data-workspace'], 'default');
    if (options.method === 'POST') {
      assert.equal(url, '/api/commercial?resource=enexia-workflow');
      calls.push(JSON.parse(options.body));
    }
    const response = responses.shift();
    return response instanceof Response ? response : Response.json(response);
  });
  return { reader, controller, calls };
};

test('The personal workflow needs explicit approval alongside the original feature', async () => {
  const { reader } = fixtures({ enabled: true }, { workflows: true }, { enabled: true, workflows: 'true' },
    { enabled: true, workflows: true });
  assert.deepEqual(await reader.capabilities(), { enabled: true, workflows: false });
  assert.deepEqual(await reader.capabilities(), { enabled: false, workflows: false });
  assert.deepEqual(await reader.capabilities(), { enabled: true, workflows: false });
  assert.deepEqual(await reader.capabilities(), { enabled: true, workflows: true });
});

test('Watch and stop send only allowlisted IDs and always obtain a fresh snapshot', async () => {
  const { reader, calls } = fixtures({ id }, { items: [due] }, { ok: true }, { items: [] });
  assert.deepEqual(await reader.workflow({ action: 'watch', ...pin, title: 'private', owner: 'extra' }), [due]);
  assert.deepEqual(await reader.workflow({ action: 'remove', id, ...pin }), []);
  assert.deepEqual(calls, [{ action: 'watch', ...pin }, sync, { action: 'remove', id }, sync]);
});

test('Refresh collapses repeated tasks and redaction removes previously visible details', async () => {
  const { reader } = fixtures({ items: [due, due, { ...due, id: other }] },
    { items: [due, { ...due, state: 'unavailable' }] }, { items: [{ ...due, state: 'expired' }] },
    { items: [{ ...due, state: 'changed', reviewDate: null }] });
  assert.deepEqual(await reader.workflow(sync), [due]);
  assert.deepEqual(await reader.workflow(sync), [{ id, state: 'unavailable' }]);
  assert.equal((await reader.workflow(sync))[0].state, 'expired');
  assert.equal((await reader.workflow(sync))[0].state, 'changed');
});

test('Conflicts, malformed data, authorization loss and aborted operations cannot return a cached watch', async () => {
  const { reader, calls, controller } = fixtures(Response.json({ error: 'raw' }, { status: 409 }),
    { items: [{ ...due, version: -1 }] }, { items: [{ ...due, state: 'unknown' }] },
    Response.json({ error: 'leak' }, { status: 403 }), { id });
  await assert.rejects(reader.workflow({ action: 'watch', ...pin }), WatchConflict);
  await assert.rejects(reader.workflow(sync), /Invalid Atlas watch/);
  await assert.rejects(reader.workflow(sync), /Invalid Atlas watch/);
  await assert.rejects(reader.workflow(sync), /^Error: Atlas unavailable$/);
  await assert.rejects(reader.workflow({ action: 'remove', id: 'malformed' }), /Invalid watch/);
  const pending = reader.workflow({ action: 'watch', ...pin });
  controller.abort();
  await assert.rejects(pending, /Atlas unavailable/);
  assert.equal(calls.length, 5);
});
