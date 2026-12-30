import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  applyMigrations, createSupabaseCompatibleDatabase, OWNER_A, OWNER_B, productionMigrations, seedAuthUsers, setAuthenticatedOwner,
} from '../../scripts/release-database-harness.mjs';

const origin = (source, reason) => {
  const proposalId = source + ':' + reason;
  return {
    id: 'review-plan-' + createHash('sha256').update(proposalId, 'utf8').digest('hex'),
    reviewProposal: { proposalId, sourceRecordIds: [source] },
  };
};

test('review insert locks its current source and rejects stale or revoked saves', async t => {
  const db = await createSupabaseCompatibleDatabase();
  t.after(() => db.close());
  await applyMigrations(db, productionMigrations());
  await seedAuthUsers(db);
  const session = randomUUID();
  const secondSession = randomUUID();
  const book = randomUUID();
  const instant = '2026-12-23T05:00:00.000Z';
  await db.exec('CREATE TABLE IF NOT EXISTS auth.sessions(id uuid PRIMARY KEY, user_id uuid NOT NULL, not_after timestamptz)');
  await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$3),($2,$3)', [session, secondSession, OWNER_A]);
  await setAuthenticatedOwner(db,OWNER_A);
  await db.query("SELECT public.memoire_create_native_workspace($1,$2,NULL,'{}')", [book, 'Book ' + book]);
  await db.exec('RESET ROLE');
  const named = (await db.query('SELECT data_owner_id FROM memoire_private.workspace_data_owners WHERE workspace_id=$1', [book])).rows[0].data_owner_id;
  const request = async (owner, scope, sid=session) => {
    await setAuthenticatedOwner(db,owner);
    await db.query("SELECT set_config('request.jwt.claims',$1,false),set_config('request.headers',$2,false)", [
      JSON.stringify({ role:'authenticated', session_id:sid }), JSON.stringify(scope ? { 'x-memoire-data-workspace':scope } : {}),
    ]);
  };
  await setAuthenticatedOwner(db,OWNER_A);
  const deal = randomUUID();
  await db.query("INSERT INTO public.opportunities(id,user_id,title,account_name) VALUES($1,$2,'Scanner','Lab')", [deal, OWNER_A]);
  const quote = { opportunityId: deal, id: 'q1', accountName: 'Lab', quoteId: 'LAB-01', validUntil: '2026-12-25', updatedAt: instant, status: 'Sent' };
  await db.query("INSERT INTO public.commercial_threads(user_id,id,account_name,title,updated_at) VALUES ($1,'t1','Lab','Scanner',$2)", [OWNER_A,instant]);
  await db.query("INSERT INTO public.quotes(user_id,id,payload,updated_at) VALUES ($1,'q1',$2,$3)", [OWNER_A,JSON.stringify(quote),instant]);
  const item = { ...origin('t1','no-next'), label: 'Confirm requirements', linkedAccountName: 'Lab',
    source: 'user', date: '2026-12-24', done: false, createdAt: instant, updatedAt: instant,
  };
  const guard = { kind: 'thread', id: 't1', title: 'Scanner', version: instant, waiting: 'none', status: 'active', money: 'none' };
  const save = async (record, check, owner=OWNER_A) => (await db.query(
    'SELECT public.memoire_create_review_follow_up($1,$2,$3) AS result', [owner, JSON.stringify(record), JSON.stringify(check)]
  )).rows[0].result;
  await db.exec('RESET ROLE; SET ROLE anon');
  await assert.rejects(save(item,guard), {code:'42501'});
  await request(OWNER_A);
  await assert.rejects(save(item,guard,OWNER_B), {code:'42501'});
  await t.test('only a visible, dated, open item can claim the canonical proposal ID', async () => {
    for (const patch of [
      { done:true }, { dismissed:true }, { __deleted:true }, { isSample:true }, { source:'demo' },
      { label:' \t' }, { label:42 }, { date:'2026-02-29' }, { date:null }, { date:'1999-12-31' },
      { id:origin('t1','silent').id }, { completionActivityId:randomUUID() },
    ]) await assert.rejects(save({...item, ...patch},guard), {code:'22023'});
    assert.equal(await save({...item,...origin('t1','expiring')},guard),'changed');
    assert.equal(await save({...item,...origin('t1','money-stuck')},guard),'changed');
    assert.deepEqual((await db.query('SELECT * FROM plan_items')).rows,[]);
  });
  await assert.rejects(save(item,{...guard,id:'other'}), {code:'22023'});
  assert.equal(await save(item,{...guard,waiting:'customer'}),'changed');
  await db.exec("UPDATE public.commercial_threads SET status='completed' WHERE id='t1'");
  assert.equal(await save(item,guard),'changed');
  await db.exec("UPDATE public.commercial_threads SET status='active' WHERE id='t1'");
  await t.test('an open promise added in a second session invalidates no-next even with an unchanged thread version', async () => {
    await request(OWNER_A,null,secondSession);
    await db.query("INSERT INTO public.commercial_commitments(user_id,id,thread_id) VALUES($1,'promise','t1')", [OWNER_A]);
    await request(OWNER_A);
    assert.equal(await save(item,guard),'changed');
    await db.exec("UPDATE public.commercial_commitments SET status='cancelled' WHERE id='promise'");
  });
  assert.equal(await save(item,guard),'created');
  await request(OWNER_A,null,secondSession);
  assert.equal(await save({...item,label:'Later edit'},guard),'duplicate');
  assert.deepEqual((await db.query('SELECT payload FROM plan_items')).rows, [{payload:item}]);
  const next = {...item,linkedOpportunityId:deal,...origin('q1','expiring')};
  const check = {kind:'quote',id:'q1',reference:'LAB-01',until:quote.validUntil,status:quote.status,version:instant};
  assert.equal(await save(next,{...check,until:'2027-01-01'}),'changed');
  await db.query("UPDATE public.opportunities SET status='Won' WHERE id=$1",[deal]);
  assert.equal(await save(next,check),'changed');
  await db.query("UPDATE public.opportunities SET status='Active' WHERE id=$1",[deal]);
  await t.test('a quote needs a current source and an independently matching account for a legacy deal', async () => {
    for (const patch of [{ id:'other' }, { status:'Rejected' }, { __deleted:true }, { isSample:true }, { source:'demo' }]) {
      await db.query("UPDATE public.quotes SET payload=$1 WHERE id='q1'",[JSON.stringify({ ...quote, ...patch })]);
      assert.equal(await save(next,check),'changed');
    }
    await db.query("UPDATE public.quotes SET payload=$1 WHERE id='q1'",[JSON.stringify(quote)]);
    const account = randomUUID();
    await db.query("INSERT INTO public.accounts(id,user_id,name,account_name) VALUES($1,$2,'Lab','Other lab')",[account,OWNER_A]);
    await db.query("UPDATE public.opportunities SET account_name='',account_id=$2 WHERE id=$1",[deal,account]);
    assert.equal(await save(next,check),'changed');
    await db.query("UPDATE public.opportunities SET account_name='Legacy account' WHERE id=$1",[deal]);
    await db.query("UPDATE public.accounts SET account_name='Lab' WHERE id=$1",[account]);
    assert.equal(await save(next,check),'created');
  });
  await request(OWNER_A);
  assert.equal(await save(next,check),'duplicate');
  assert.equal((await db.query('SELECT * FROM plan_items')).rows.length,2);
  await t.test('the same proposal in a named workspace must cite its own source, with the matching login and selector', async () => {
    await request(named,book);
    assert.equal(await save(item,guard,named),'changed');
    assert.equal(await save(next,check,named),'changed');
    await db.query("INSERT INTO public.commercial_threads(user_id,id,account_name,title,updated_at) VALUES ($1,'t1','Lab','Scanner',$2)", [named,instant]);
    const namedItem = { ...item, label:'Prepare workspace briefing' };
    assert.equal(await save(namedItem,guard,named),'created');
    await request(named,book,secondSession);
    assert.equal(await save(item,guard,named),'duplicate');
    assert.deepEqual((await db.query('SELECT payload FROM plan_items')).rows,[{payload:namedItem}]);
    await assert.rejects(save(item,guard,OWNER_A),{code:'42501'});
    for (const [owner, selector] of [[named, null], [named,randomUUID()], [OWNER_A,book], [OWNER_B,null]]) {
      await request(owner,selector);
      await assert.rejects(save(item,guard,owner),{code:'42501'});
    }
    await request(OWNER_A);
    assert.deepEqual((await db.query('SELECT payload FROM plan_items WHERE id=$1',[item.id])).rows,[{payload:item}]);
  });
  await t.test('a competing insert after the status read wins without being overwritten', async () => {
    const id = 'đơn-hàng-2';
    const candidate = { ...item, ...origin(id,'money-stuck') };
    const current = { ...guard, id, money:'awaiting_payment' };
    await db.query(`INSERT INTO public.commercial_threads(user_id,id,account_name,title,updated_at,current_money_state)
      VALUES ($1,$2,'Lab','Scanner',$3,'awaiting_payment')`, [OWNER_A,id,instant]);
    // PGlite has one connection. Inject the winning row at the insert boundary
    // so this exercises ON CONFLICT, not the early return from the projection.
    await db.exec(`RESET ROLE;
      CREATE FUNCTION memoire_private.competing_plan_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO public.plan_items(user_id,id,payload)
          VALUES (NEW.user_id,NEW.id,NEW.payload || jsonb_build_object('label','First writer'));
        RETURN NEW;
      END; $$;
      CREATE TRIGGER competing_plan_insert BEFORE INSERT ON public.plan_items
        FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION memoire_private.competing_plan_insert();`);
    await request(OWNER_A);
    assert.equal(await save(candidate,current),'duplicate');
    assert.deepEqual((await db.query('SELECT payload FROM plan_items WHERE id=$1',[candidate.id])).rows,
      [{ payload:{ ...candidate,label:'First writer' } }]);
  });
  await db.exec('RESET ROLE; DELETE FROM auth.sessions');
  await setAuthenticatedOwner(db,OWNER_A);
  await assert.rejects(save(item,guard),{code:'42501'});
});
