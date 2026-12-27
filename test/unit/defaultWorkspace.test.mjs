import { saveDefaultWorkspace } from '../../src/services/localWriteGuard.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openWorkspace, readWorkspaceSelection } from '../../src/services/activeWorkspaceScope.ts';

function storage() {
  const data = new Map();
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  };
}

test('a default is scoped to a login and does not override an explicit tab choice', t => {
  const original = globalThis.window;
  t.after(() => {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  });
  const browser = { localStorage: storage(), sessionStorage: storage(), location: { assign() {} } };
  globalThis.window = browser;
  const id = 'aaaaaaaa-1111-4111-8111-111111111111';
  const other = 'bbbbbbbb-1111-4111-8111-111111111112';
  assert.equal(readWorkspaceSelection('one'), null);
  saveDefaultWorkspace('one', id);
  assert.equal(readWorkspaceSelection('one'), null);
  browser.sessionStorage = storage();
  assert.equal(readWorkspaceSelection('one'), id);
  assert.equal(readWorkspaceSelection('two'), null);
  openWorkspace('one', other);
  assert.equal(readWorkspaceSelection('one'), other);
  openWorkspace('one', null);
  assert.equal(readWorkspaceSelection('one'), null);
  browser.sessionStorage = storage();
  assert.equal(readWorkspaceSelection('one'), id);
  assert.throws(() => saveDefaultWorkspace('one', 'invalid'));
  saveDefaultWorkspace('one', null);
  assert.equal(readWorkspaceSelection('one'), id);
  browser.sessionStorage = storage();
  assert.equal(readWorkspaceSelection('one'), null);
  browser.localStorage.setItem = () => {};
  assert.throws(() => saveDefaultWorkspace('one', id), /not saved/);
  Object.defineProperty(browser, 'localStorage', { get() { throw new Error('blocked'); } });
  assert.equal(readWorkspaceSelection('three'), null);
});
