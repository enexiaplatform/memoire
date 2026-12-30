import '../../scripts/enexia-contract.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { memoireShell } from '../../src/enexiaContext.ts';

test('demo and signed-out views never inherit the previous workspace label', () => {
  assert.deepEqual(memoireShell(true, true, 'Other'), {
    app: 'memoire', identity: 'demo', workspace: 'Demo workspace', launch: ['atlas'],
  });
  assert.equal(memoireShell(false, false, 'Other').workspace, 'Personal workspace');
  assert.equal(memoireShell(false, true, 'Sales team').workspace, 'Sales team');
  assert.equal(memoireShell(false, true).identity, 'signed-in');
});
