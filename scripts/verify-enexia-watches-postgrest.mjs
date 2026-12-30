// Runs after the existing workflow tests against a disposable PostgreSQL + PostgREST.
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { workflowId, workflows } from '../enexia/workflows.mjs';

export async function verifyWatches({ sql, jwt, endpoint, actor, stranger, session }) {
  const storeKey = randomBytes(32).toString('base64url'), otherKey = randomBytes(32).toString('base64url');
  const org = randomUUID(), other = randomUUID(), provider = randomUUID(), second = randomUUID();
  const workspace = randomUUID(), another = randomUUID(), asset = randomUUID();
  sql(`
    insert into public.organization_memberships(org_id,user_id,role) values
      ('${org}','${actor}','member'), ('${org}','${stranger}','member'), ('${other}','${actor}','member');
    insert into enexia_private.organizations values
      ('${org}','${provider}',sha256(convert_to('${storeKey}','UTF8'))),
      ('${other}','${second}',sha256(convert_to('${otherKey}','UTF8')));
    insert into enexia_private.routes values
      ('${org}','${provider}','${workflowId}','${workspace}'),
      ('${other}','${second}','${workflowId}','${another}');
  `);
  const amr = id => [{ method: 'sso/saml', provider: id }];
  const signed = (sub, id) => jwt('authenticated', sub, session, { amr: amr(id) });
  const owner = signed(actor, provider), peer = signed(stranger, provider);
  const rpc = async (args, token = owner, headers = {}) => {
    const response = await fetch(endpoint + '/rpc/enexia_reference_watches', {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { 'content-type': 'application/json', 'x-enexia-watch-key': storeKey, ...headers, ...(token && { authorization: 'Bearer ' + token }) },
      body: JSON.stringify({ p_org: org, p_provider: provider, p_workflow: workflowId, ...args }),
    });
    return { status: response.status, data: await response.json() };
  };
  const add = { p_action: 'watch', p_workspace: workspace, p_asset: asset, p_version: 3 };
  const list = { p_action: 'sync' };
  const empty = { status: 200, data: [] };
  const noAuth = await rpc(list, null);
  assert.equal(noAuth.status, 401);
  for (const invalid of [
    jwt('authenticated', actor, session), signed(actor, second),
    jwt('authenticated', actor, session, { amr: [...amr(provider), ...amr(second)] }),
    jwt('authenticated', actor, session, { amr: amr(provider), is_anonymous: true }),
  ]) assert.equal((await rpc(add, invalid)).status, 403);
  for (const headers of [{ 'x-memoire-workspace': 'default' }, { 'x-memoire-data-workspace': another },
    { 'x-enexia-watch-key': otherKey }, { 'x-enexia-watch-key': '' }])
    assert.equal((await rpc(add, owner, headers)).status, 403);
  for (const denied of [
    { p_org: other }, { p_workspace: another }, { p_workflow: 'unknown.v1' },
    { p_org: other, p_provider: second, p_workspace: another },
  ]) assert.equal((await rpc({ ...add, ...denied })).status, 403);
  assert.deepEqual(await rpc(list), empty);
  const attempts = await Promise.all([rpc(add), rpc(add), rpc(add)]);
  for (const response of attempts) assert.equal(response.status, 200, JSON.stringify(response));
  assert.deepEqual(attempts[0], attempts[1]);
  assert.deepEqual(attempts[1], attempts[2]);
  const id = attempts[0].data[0].id;
  assert.ok(id);
  assert.deepEqual(attempts[0].data, [{ id, workspace_id: workspace, asset_id: asset, version: 3 }]);
  assert.deepEqual(await rpc(list, peer), empty);
  assert.deepEqual(await rpc({ ...list, p_org: other, p_provider: second }, signed(actor, second), { 'x-enexia-watch-key': otherKey }), empty);
  assert.equal((await rpc({ ...list, p_org: other, p_provider: second }, signed(stranger, second), { 'x-enexia-watch-key': otherKey })).status, 403);
  const stop = { p_action: 'remove', p_id: id };
  assert.deepEqual(await rpc(stop, peer), empty);
  assert.deepEqual(await rpc(list), attempts[0]);
  const limit = workflows[workflowId].maxWatches;
  const race = await Promise.all(Array.from({ length: limit + 1 }, () => rpc({ ...add, p_asset: randomUUID() })));
  assert.equal(race.filter(r => r.status === 200).length, limit - 1);
  assert.equal(race.filter(r => r.status === 409).length, 2);
  assert.deepEqual(await rpc(add), attempts[0]);
  assert.equal((await rpc(list)).data.length, limit);
  assert.deepEqual(await rpc(stop), empty);
  assert.deepEqual(await rpc(stop), empty);
  assert.equal((await rpc(list)).data.length, limit - 1);
  sql(`delete from public.organization_memberships where org_id='${org}' and user_id='${actor}'`);
  for (const input of [add, list, stop]) assert.equal((await rpc(input)).status, 403);
  sql(`delete from enexia_private.organizations where org_id in ('${org}','${other}')`);
  assert.equal(sql('select count(*) from enexia_private.watches'), '0');
  console.log('Enexia watches verified with PostgREST, two organizations, SAML isolation, concurrent cap, retry, removal and revocation.');
}
