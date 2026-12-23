import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  applyMigrations, createSupabaseCompatibleDatabase, OWNER_A, OWNER_B, productionMigrations, seedAuthUsers, setAuthenticatedOwner,
} from '../../scripts/release-database-harness.mjs';

test('review insert locks its current source and rejects stale or revoked saves', async t => {
  const db = await createSupabaseCompatibleDatabase();
  t.after(() => db.close());
  await applyMigrations(db, productionMigrations());
  await seedAuthUsers(db);
  const session = randomUUID();
  const instant = '2026-12-23T05:00:00.000Z';
  await db.exec('CREATE TABLE IF NOT EXISTS auth.sessions(id uuid PRIMARY KEY, user_id uuid NOT NULL, not_after timestamptz)');
  await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)', [session, OWNER_A]);
  await setAuthenticatedOwner(db,OWNER_A);
  const deal = randomUUID();
  await db.query("INSERT INTO public.opportunities(id,user_id,title,account_name) VALUES($1,$2,'Scanner','Lab')", [deal, OWNER_A]);
  const quote = { opportunityId: deal, id: 'q1', accountName: 'Lab', quoteId: 'LAB-01', validUntil: '2026-12-25', updatedAt: instant, status: 'Sent' };
  await db.query("INSERT INTO public.commercial_threads(user_id,id,account_name,title,updated_at) VALUES ($1,'t1','Lab','Scanner',$2)", [OWNER_A,instant]);
  await db.query("INSERT INTO public.quotes(user_id,id,payload,updated_at) VALUES ($1,'q1',$2,$3)", [OWNER_A,JSON.stringify(quote),instant]);
  const item = { id: 'review-plan-'+'1'.repeat(64), label: 'Confirm requirements', linkedAccountName: 'Lab',
    source: 'user', date: '2026-12-24', done: false, createdAt: instant, updatedAt: instant,
    reviewProposal: { proposalId: 't1:no-next', sourceRecordIds: ['t1'] } };
  const guard = { kind: 'thread', id: 't1', title: 'Scanner', version: instant, waiting: 'none', status: 'active', money: 'none' };
  const save = async (record, check, owner=OWNER_A) => (await db.query(
    'SELECT public.memoire_create_review_follow_up($1,$2,$3) AS result', [owner, JSON.stringify(record), JSON.stringify(check)]
  )).rows[0].result;
  await db.exec('RESET ROLE; SET ROLE anon');
  await assert.rejects(save(item,guard), {code:'42501'});
  await setAuthenticatedOwner(db,OWNER_A);
  await db.query("SELECT set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'authenticated',session_id:session})]);
  await assert.rejects(save(item,guard,OWNER_B), {code:'42501'});
  await assert.rejects(save({...item, done:true},guard), {code:'22023'});
  await assert.rejects(save(item,{...guard,id:'other'}), {code:'22023'});
  assert.equal(await save(item,{...guard,waiting:'customer'}),'changed');
  await db.exec("UPDATE public.commercial_threads SET status='completed' WHERE id='t1'");
  assert.equal(await save(item,guard),'changed');
  await db.exec("UPDATE public.commercial_threads SET status='active' WHERE id='t1'");
  assert.equal(await save(item,guard),'created');
  assert.equal(await save(item,guard),'duplicate');
  const next = {...item,linkedOpportunityId:deal,id:'review-plan-'+'2'.repeat(64),reviewProposal:{proposalId:'q1:expiring',sourceRecordIds:['q1']}};
  const check = {kind:'quote',id:'q1',reference:'LAB-01',until:quote.validUntil,status:quote.status,version:instant};
  assert.equal(await save(next,{...check,until:'2027-01-01'}),'changed');
  await db.query("UPDATE public.opportunities SET status='Won' WHERE id=$1",[deal]);
  assert.equal(await save(next,check),'changed');
  await db.query("UPDATE public.opportunities SET status='Active' WHERE id=$1",[deal]);
  assert.equal(await save(next,check),'created');
  assert.equal(await save(next,check),'duplicate');
  assert.equal((await db.query('SELECT * FROM plan_items')).rows.length,2);
  await db.exec('RESET ROLE; DELETE FROM auth.sessions');
  await setAuthenticatedOwner(db,OWNER_A);
  await assert.rejects(save(item,guard),{code:'42501'});
});
