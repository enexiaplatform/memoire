// Run after verify-plan-completion-postgrest.mjs, in the same disposable job.
// Neither a database URL nor a hosted Supabase client is accepted here.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { searchId, uuid, workflowId } from '../../enexia/contracts.mjs';
import { directory } from '../../enexia/identity.mjs';

const endpoint = 'http://127.0.0.1:3300';
const fixtureSecret = 'local-plan-fixture-only-secret-for-ci-postgrest';

function disposableDatabase() {
  const id = process.env.PLAN_TEST_PG_CONTAINER;
  assert.ok(/^[a-f0-9]{64}$/.test(id), 'Expected the plan test service container ID');
  const docker = (args, input) => execFileSync('docker', ['--host=unix:///var/run/docker.sock', ...args], {
    encoding: 'utf8', timeout: 15000, input, stdio: 'pipe',
  });
  const [pg, rest] = JSON.parse(docker(['container', 'inspect', id, 'plan-completion-postgrest']));
  assert.ok(pg.Id === id && pg.State.Running && /^(docker\.io\/)?pgvector\/pgvector:pg16$/.test(pg.Config.Image));
  assert.ok(pg.Config.Env.includes('POSTGRES_PASSWORD=fixture'));
  assert.ok(pg.NetworkSettings.Ports['5432/tcp']?.some(port => port.HostPort === '55432'));
  assert.ok(rest.State.Running && rest.Config.Image === 'postgrest/postgrest:v13.0.7');
  assert.equal(rest.HostConfig.NetworkMode, 'host');
  for (const setting of [
    'PGRST_SERVER_PORT=3300', 'PGRST_DB_URI=postgres://authenticator:fixture@127.0.0.1:55432/postgres',
    'PGRST_JWT_SECRET=' + fixtureSecret,
  ]) assert.ok(rest.Config.Env.includes(setting), 'Expected the local plan PostgREST fixture');
  return source => docker(['exec', '-i', id, 'psql', '-X', '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-qAt'], 'begin;\n' + source + '\ncommit;\n').trim();
}

function signFixture(issuer, { userId, providerId, sessionId }) {
  const iat = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload = encode({
    iss: issuer + '/auth/v1', sub: userId, role: 'authenticated', aud: 'authenticated',
    session_id: sessionId, is_anonymous: false, iat, exp: iat + 600,
    amr: [{ method: 'sso/saml', provider: providerId, timestamp: iat }],
  });
  const data = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + payload;
  return data + '.' + createHmac('sha256', fixtureSecret).update(data).digest('base64url');
}

export async function prepareStore({ teams, organizations, issuer }) {
  const origin = new URL(issuer);
  assert.ok(origin.origin === issuer && origin.protocol === 'https:');
  assert.equal(teams.length, organizations.length);
  const entries = organizations.map(({ id, name, providerId, apps }) =>
    ({ id, name, providerId, apps, localId: randomUUID() }));
  assert.equal(directory('memoire', entries).size, entries.length);
  const records = entries.map(({ id, localId, providerId }, index) => {
    const { route, searchKey, controlKey } = teams[index];
    const adminKey = randomBytes(32).toString('base64url');
    assert.equal(route.organizationId, id);
    const key = randomBytes(32).toString('base64url');
    return {
      adminKey, adminHash: createHash('sha256').update(adminKey).digest('hex'),
      atlasHash: createHash('sha256').update(controlKey).digest('hex'),
      atlasSession: randomUUID(), peer: randomUUID(), ordinary: randomUUID(), peerSession: randomUUID(),
      searchDigest: createHash('sha256').update(searchKey).digest('hex'),
      noteId: randomUUID(), id, localId, providerId, key, digest: createHash('sha256').update(key).digest('hex'),
      userId: uuid(organizations[index].userId), workspaceId: uuid(route.workspaceId), sessionId: randomUUID(),
    };
  });
  const users = [...new Set(records.flatMap(row => [row.userId, row.peer, row.ordinary]))];
  const tokens = records.map(record => signFixture(issuer, record));
  const atlasTokens = records.map(r => signFixture(issuer, { ...r, sessionId: r.atlasSession }));
  const peerTokens = records.map(r => signFixture(issuer, { ...r, userId: r.peer, sessionId: r.peerSession }));
  const sql = disposableDatabase();
  // Strict UUIDs, generated identifiers and hex digests only. All inserts commit together.
  sql(users.map(userId => `insert into auth.users(id,email) values ('${userId}','${userId}@example.test');`).join('\n')
    + records.map(({ id, localId, userId, sessionId, providerId, workspaceId, digest, noteId, searchDigest,
      atlasSession, peer, ordinary, peerSession, adminHash, atlasHash }, index) => `
      insert into auth.sessions(id,user_id) values ('${sessionId}','${userId}');
      insert into public.organization_memberships(org_id,user_id,role) values ('${localId}','${userId}','member');
      insert into enexia_private.organizations(org_id,provider_id,store_key_sha256)
        values ('${localId}','${providerId}',decode('${digest}','hex'));
      insert into auth.sessions(id,user_id) values ('${atlasSession}','${userId}'), ('${peerSession}','${peer}');
      insert into public.organization_memberships(org_id,user_id,role) values ('${localId}','${peer}','member'),
        ('${localId}','${ordinary}','member');
      insert into enexia_private.policies(org_id,canonical_id,label,features)
        values ('${localId}','${id}','Pilot ${index}',array['references','automation','activity','discovery','links','insights']);
      insert into enexia_private.policy_clients(org_id,app,digest)
        values ('${localId}','atlas',decode('${atlasHash}','hex')), ('${localId}','memoire',decode('${adminHash}','hex'));
      insert into enexia_private.entitlements(org_id,user_id,role,active,apps,connected)
        values ('${localId}','${userId}','${index ? 'member' : 'owner'}',true,array['memoire','atlas'],true);
      insert into enexia_private.entity_owners(org_id,user_id) values ('${localId}','${userId}');
      -- Attribute synthetic CRM writes to this owner for the history triggers.
      select set_config('request.jwt.claim.sub','${userId}',true);
      insert into public.accounts(user_id,name) values ('${userId}','Pilot account ${index}');
      insert into public.contacts(user_id,name,email) values ('${userId}','Pilot contact ${index}','private@example.test');
      insert into public.stakeholders(user_id,name,notes) values ('${userId}','Pilot stakeholder ${index}','Hidden detail');
      insert into public.opportunities(user_id,title) values ('${userId}','Pilot opportunity ${index}');
      insert into enexia_private.routes(org_id,provider_id,workflow_id,workspace_id)
        values ('${localId}','${providerId}','${workflowId}','${workspaceId}'),
               ('${localId}','${providerId}','enexia.agent.review.v1','${workspaceId}'),
               ('${localId}','${providerId}','enexia.entities.v1','${workspaceId}'),
               ('${localId}','${providerId}','${searchId}','${workspaceId}');
      insert into enexia_private.analytics_spaces(org_id,provider_id,workspace_id)
        values ('${localId}','${providerId}','${workspaceId}');
      insert into enexia_private.discovery_keys(org_id,provider_id,workspace_id,key_hash)
        values ('${localId}','${providerId}','${workspaceId}',decode('${searchDigest}','hex'));
      insert into public.knowledge_notes(user_id,id,payload) values ('${userId}','${noteId}',
        '{"kind":"note","source":"user","noteType":"lesson","title":"Pilot · Đà Nẵng","body":"Hidden detail"}');
    `).join('\n'));

  let closed = false;
  return {
    organizations: entries,
    noteIds: records.map(row => row.noteId),
    edit(index) {
      const { userId, noteId } = records[index];
      sql(`update public.knowledge_notes set payload=payload || '{"title":"Revised pilot"}'::jsonb
        where user_id='${userId}' and id='${noteId}';`);
    },
    storeKeys: Object.fromEntries(records.map(({ id, key }) => [id, key])),
    adminKeys: Object.fromEntries(records.map(r => [r.id, r.adminKey])),
    peers: records.map(r => r.peer),
    ordinary: records.map(r => r.ordinary),
    peerToken(index) { return peerTokens[index]; },
    tokenFor(index, atlas = false) {
      assert.ok(!closed && Number.isInteger(index) && tokens[index]);
      return (atlas ? atlasTokens : tokens)[index];
    },
    secondMembership() {
      const { localId, providerId, id } = records[1];
      const { userId, sessionId } = records[0];
      sql(`insert into public.organization_memberships(org_id,user_id,role) values ('${localId}','${userId}','member');
        insert into enexia_private.entitlements(org_id,user_id,role,active,apps,connected)
          values ('${localId}','${userId}','member',true,array['memoire','atlas'],true);`);
      return { id, providerId, userId, token: signFixture(issuer, { userId, sessionId, providerId }) };
    },
    memberAnalytics() {
      const { localId } = records[1];
      sql("update enexia_private.policies set features=features||array['analytics','teamAnalytics'],revision=revision+1 "
        + "where org_id='" + localId + "';");
    },
    secondContributor() {
      const { localId, providerId, workspaceId, ordinary } = records[0];
      sql(`update enexia_private.entitlements set apps=array['memoire','atlas'],active=true,connected=true
             where org_id='${localId}' and user_id='${ordinary}';
          insert into enexia_private.entity_owners(org_id,user_id) values ('${localId}','${ordinary}');
          insert into enexia_private.entity_links(org_id,provider_id,workspace_id,user_id,document_app,document_kind,
            document_id,document_version,record_app,record_kind,record_ref,relation)
            values ('${localId}','${providerId}','${workspaceId}','${ordinary}','atlas','document',
              gen_random_uuid(),1,'memoire','contact',repeat('a',64),'related');`);
      return () => sql(`update enexia_private.entitlements set connected=false,apps=array['memoire']
        where org_id='${localId}' and user_id='${ordinary}';`);
    },
    lastCopilotSlot(index) {
      const { localId, userId } = records[index];
      const query = "update enexia_private.copilot_usage set daily=29, minute_start=now()-interval '1 minute' "
        + "where org_id='" + localId + "' and user_id='" + userId + "' returning 1;";
      assert.equal(sql(query), '1');
    },
    expireReview() {
      const { localId } = records[0];
      assert.equal(sql("update enexia_private.policies set reviewed_at=now()-interval '91 days' "
        + "where org_id='" + localId + "' returning 1;"), '1');
    },
    expireAgent(index) {
      const { localId, userId } = records[index];
      const query = "update enexia_private.agent_runs set expires_at=now()-interval '1 second' "
        + "where org_id='" + localId + "' and user_id='" + userId + "' and state='pending' returning 1;";
      assert.equal(sql(query), '1');
    },
    fillWatches(index) {
      const { localId, providerId, userId } = records[index];
      const space = teams[index].pin.workspaceId;
      const ids = sql(`insert into enexia_private.watches(user_id,org_id,provider_id,workflow_id,workspace_id,asset_id,version)
        select '${userId}','${localId}','${providerId}','${workflowId}','${space}',gen_random_uuid(),1
        from generate_series(1,4) returning id;`).split('\n').map(uuid);
      assert.equal(ids.length, 4);
      return () => sql('delete from enexia_private.watches where id in (' + ids.map(id => "'" + id + "'").join(',') + ');');
    },
    expireLaunch(index) {
      const { localId } = records[index];
      sql(`update enexia_private.launches set expires_at=now()-interval '1 minute' where org_id='${localId}';`);
    },
    async restoreMember(index) {
      const { localId, userId } = records[index];
      sql(`insert into public.organization_memberships(org_id,user_id,role)
        values('${localId}','${userId}','member');`);
    },
    async revokeMember(index) {
      assert.ok(!closed && Number.isInteger(index) && records[index]);
      const { localId, userId } = records[index];
      assert.equal(sql(`delete from public.organization_memberships
        where org_id='${localId}' and user_id='${userId}' returning 1;`), '1');
    },
    async send(url, options = {}) {
      const target = new URL(url);
      assert.ok(!closed && target.origin === issuer && !target.username && !target.password && !target.hash);
      const method = options.method ?? 'GET';
      const read = method === 'GET' && target.pathname === '/rest/v1/organization_memberships';
      const write = method === 'POST' && !target.search && [
        '/rest/v1/rpc/enexia_landing', '/rest/v1/rpc/enexia_control', '/rest/v1/rpc/enexia_reference_watches', '/rest/v1/rpc/enexia_select_title', '/rest/v1/rpc/enexia_discover',
      ].includes(target.pathname);
      assert.ok(read || write, 'Unexpected pilot database operation');
      const local = read ? '/organization_memberships' + target.search : target.pathname.slice('/rest/v1'.length);
      return fetch(endpoint + local, {
        method, headers: options.headers, body: options.body, redirect: 'error', cache: 'no-store',
        signal: options.signal ?? AbortSignal.timeout(6000),
      });
    },
    async cleanUp() {
      if (closed) return;
      sql(records.map(({ localId, sessionId, userId, atlasSession, peer, ordinary, peerSession }) => `
        select set_config('request.jwt.claim.sub','${userId}',true);
        delete from public.opportunities where user_id='${userId}';
        delete from public.knowledge_notes where user_id='${userId}';
        delete from enexia_private.organizations where org_id='${localId}';
        delete from public.organization_memberships where org_id='${localId}' and user_id='${userId}';
        delete from public.organization_memberships where org_id='${localId}' and user_id in ('${peer}','${ordinary}');
        delete from auth.sessions where id in ('${sessionId}','${atlasSession}','${peerSession}');
      `).join('\n') + users.map(userId => `delete from auth.users where id='${userId}';`).join('\n'));
      closed = true;
    },
  };
}
