import assert from 'node:assert/strict';

// Use the existing isolated Memoire fixture. No hosted Atlas or identity provider.
export async function checkAtlasReference(page, base, named) {
  const workspaceId = 'aaaaaaaa-bbbb-4444-8111-000000000001';
  const assetId = 'bbbbbbbb-aaaa-4444-8111-000000000002';
  const reference = { workspaceId, assetId, version: 3 };
  const text = 'atlas:' + workspaceId + ':' + assetId + ':3';
  const title = 'Synthetic comparison sheet';
  let state = 'ready';
  let workflows = false;
  let watching = false;
  let read = false;
  let denied = false;
  let watchState = 'watching';
  const id = 'dddddddd-aaaa-4444-8111-000000000004';
  const mutations = [];
  const calls = [];
  const control = { role: 'owner', organization: 'Pilot team', revision: 1, features: ['activity'] };
  let revoke = false;
  const changes = [];
  const entityChanges = [];
  const candidate = { app: 'memoire', kind: 'account', ref: 'a'.repeat(64), label: 'Pilot account' };
  const edge = { app: 'memoire', kind: 'account', relation: 'supports', id, label: candidate.label };
  await page.route(/\/api\/commercial\?resource=enexia-links$/, async route => {
    const req = route.request();
    assert.equal(req.method(), 'POST');
    assert.equal(req.headers().authorization, 'Bearer fixture-token');
    assert.equal(req.headers()['x-memoire-data-workspace'], 'default');
    const { schema, document, workspaceId: scope, ...command } = req.postDataJSON();
    assert.equal(schema, 'enexia.entities.v1');
    assert.equal(scope, workspaceId);
    assert.deepEqual(document, { app: 'atlas', kind: 'document', id: assetId, version: reference.version });
    if (command.action === 'find') {
      assert.deepEqual(command, { action: 'find', kind: 'account', query: 'Pilot' });
      return route.fulfill({ json: { schema, items: [candidate] } });
    }
    if (command.action === 'attach') {
      assert.deepEqual(command, { action: 'attach', relation: 'supports',
        record: { app: 'memoire', kind: 'account', ref: candidate.ref } });
      entityChanges.push(command.action);
    } else if (command.action === 'remove') {
      assert.deepEqual(command, { action: 'remove', linkId: id });
      entityChanges.push(command.action);
    } else assert.deepEqual(command, { action: 'list' });
    return route.fulfill({ json: { schema, items: entityChanges.at(-1) === 'attach' ? [edge] : [] } });
  });
  let reviews = 0;
  await page.route(/\/api\/commercial\?resource=enexia-insights$/, async route => {
    const req = route.request();
    assert.equal(req.method(), 'POST');
    assert.equal(req.headers().authorization, 'Bearer fixture-token');
    assert.equal(req.headers()['x-memoire-data-workspace'], 'default');
    const input = req.postDataJSON();
    assert.deepEqual(input, { schema: 'enexia.insights.v1', workspaceId,
      document: { app: 'atlas', kind: 'document', id: assetId, version: reference.version } });
    if (++reviews > 1) return route.fulfill({ status: 403, json: { error: 'private denial' } });
    return route.fulfill({ json: {
      ...input, asOf: new Date().toISOString().slice(0, 10),
      sources: [{ title, version: 3, reviewDate: null, evidenceCount: 1 },
        { title: 'Independent assessment', version: 2, reviewDate: null, evidenceCount: 2 }],
      records: [{ kind: 'account', label: candidate.label, signal: 'mixed',
        evidence: [{ source: 0, relation: 'supports' }, { source: 1, relation: 'contradicts' }] }],
    } });
  });
  let linked = true;
  const other = 'eeeeeeee-aaaa-4444-8111-000000000005';
  const organizations = [{ id, name: 'Pilot team' }, { id: other, name: 'South' }];
  await page.route(/\/api\/commercial\?resource=enexia-admin$/, async route => {
    const req = route.request();
    if (req.postDataJSON().action === 'landing') {
      assert.equal(req.headers().authorization, undefined);
      assert.equal(req.postDataJSON().hint, other);
      return route.fulfill({ json: organizations[1] });
    }
    assert.equal(req.headers().authorization, 'Bearer fixture-token');
    assert.equal(req.method(), 'POST');
    const body = req.postDataJSON();
    if (revoke) return route.fulfill({ status: 403, json: { error: 'internal denial' } });
    if (body.action === 'access') return route.fulfill({ json: control });
    if (body.action === 'workspace') {
      assert.deepEqual(body, { action: 'workspace' });
      return route.fulfill({ json: { ...control, active: id, organizations, apps: linked ? ['memoire', 'atlas'] : ['memoire'] } });
    }
    if (body.action === 'launch') {
      assert.deepEqual(body, { action: 'launch', expected: id, target: 'atlas', revision: 1 });
      linked = false;
      return route.fulfill({ status: 403, json: { error: 'internal denial' } });
    }
    if (body.action !== 'snapshot') {
      assert.deepEqual(body, { action: 'department', revision: 1, name: 'Research team' });
      changes.push(body);
      control.revision++;
    }
    return route.fulfill({ json: { ...control, actor: id, apps: ['memoire', 'atlas'],
      governance: { organizationId: id, scope: 'a'.repeat(64), current: false,
        reviewedAt: null, reviewedRevision: null, pauseConnections: false, restrictAI: false },
      members: [{ id, name: 'Pilot owner', role: 'owner', active: true, department: null,
        connected: true, apps: ['memoire', 'atlas'] }],
      departments: changes.map(row => ({ id: workspaceId, name: row.name })), audit: [] } });
  });
  await page.route(/\/api\/commercial\?resource=enexia-(capabilities|resolve|events|workflow|center|search)$/, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const action = url.searchParams.get('resource');
    calls.push(action);
    assert.equal(url.origin, new URL(base).origin);
    assert.equal(request.headers().authorization, 'Bearer fixture-token');
    assert.equal(request.headers()['x-memoire-data-workspace'], 'default');
    if (action === 'enexia-capabilities') {
      return route.fulfill({ json: workflows ? { enabled: true, workflows: true, activity: true,
        discovery: [{ id: workspaceId, name: 'Pilot team' }] } : { enabled: true, linkSpaces: [workspaceId], insights: true } });
    }
    assert.equal(request.method(), 'POST');
    if (action === 'enexia-search') {
      const body = request.postDataJSON();
      assert.equal(body.workspaceId, workspaceId);
      if (body.query === 'denied') return route.fulfill({ status: 403, json: { error: 'private denial' } });
      assert.deepEqual(body, { workspaceId, query: 'comparison' });
      return route.fulfill({ json: { items: [
        { source: 'atlas', id: assetId, version: 3, title, category: 'Report', domain: 'Market' },
        { source: 'memoire', id, version: null, title: 'Comparison lesson', category: 'lesson', domain: null },
      ] } });
    }
    if (action === 'enexia-center') {
      assert.ok(workflows);
      const body = request.postDataJSON();
      if (denied) return route.fulfill({ status: 403, json: { error: 'private denial reason' } });
      if (body.action === 'read') {
        assert.deepEqual(body, { ...reference, action: 'read', kind: 'changed' });
        read = true;
        return route.fulfill({ json: { ok: true } });
      }
      assert.deepEqual(body, { action: 'inbox' });
      const item = { ...reference, title: null, state: 'changed', reviewDate: null,
        releasedAt: '2026-01-01T00:00:00.000Z', changedAt: '2026-01-02T00:00:00.000Z',
        reads: read ? [{ kind: 'changed', at: '2026-01-03T00:00:00.000Z', source: 'memoire' }] : [] };
      return route.fulfill({ json: { items: watching ? [item] : [], partial: false } });
    }
    if (action === 'enexia-workflow') {
      assert.ok(workflows);
      const body = request.postDataJSON();
      if (body.action === 'watch') {
        assert.deepEqual(body, { action: 'watch', ...reference });
        mutations.push('watch');
        watching = true;
        return route.fulfill({ json: { id } });
      }
      if (body.action === 'remove') {
        assert.deepEqual(body, { action: 'remove', id });
        mutations.push('remove');
        watching = false;
        return route.fulfill({ json: { ok: true } });
      }
      assert.deepEqual(body, { action: 'sync' });
      if (watchState === 'denied') return route.fulfill({ status: 403, json: { error: 'private denial reason' } });
      const item = watchState === 'unavailable' ? { id, state: 'unavailable' }
        : { ...reference, id, state: watchState, reviewDate: null };
      return route.fulfill({ json: { items: watching ? [item, item] : [] } });
    }
    assert.deepEqual(request.postDataJSON(), action === 'enexia-events' ? { ...reference, after: '0' } : reference);
    if (state === 'denied') return route.fulfill({ status: 403, json: { error: 'private denial reason' } });
    if (action === 'enexia-resolve') {
      return route.fulfill({ json: { title, domain: 'Research', assetType: 'Guide', evidenceCount: 2, reviewDate: null } });
    }
    const changed = { id: 'cccccccc-aaaa-4444-8111-000000000003', seq: '7', version: 4, occurredAt: new Date().toISOString() };
    return route.fulfill({ json: state === 'changed' ? { events: [changed], next: '7' } : { events: [], next: '0' } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + '/app/vault');
  await page.getByRole('heading', { name: 'Business Vault', exact: true }).waitFor();
  const panel = page.getByRole('region', { name: 'Atlas reference', exact: true });
  if (named) {
    assert.equal(await panel.count(), 0);
    assert.deepEqual(calls, []);
    return;
  }
  const grid = page.locator('header').getByRole('button', { name: 'Enexia apps', exact: true });
  await grid.click();
  const home = page.getByRole('dialog', { name: 'Enexia Home' });
  await home.getByRole('heading', { name: 'Pilot team' }).waitFor();
  assert.ok(await home.evaluate(el => el.scrollWidth <= el.clientWidth));
  await home.getByRole('combobox', { name: 'Switch organization' }).selectOption(other);
  await home.getByRole('button', { name: 'Sign in to South' }).waitFor();
  await home.getByRole('button', { name: 'Open Atlas' }).click();
  await home.getByRole('alert').waitFor();
  assert.doesNotMatch(await home.innerText(), /internal denial|Pilot team/);
  await home.getByRole('button', { name: 'Check again' }).click();
  await home.getByRole('heading', { name: 'Pilot team' }).waitFor();
  assert.equal(await home.getByRole('button', { name: 'Open Atlas' }).count(), 0);
  await page.keyboard.press('Escape');
  await home.waitFor({ state: 'hidden' });
  assert.equal(page.url(), base + '/app/vault');
  console.log('Enexia Home mobile layout, sign-in choice and mid-launch revocation verified.');
  await page.getByRole('button', { name: 'Enexia administration' }).click();
  const admin = page.getByRole('dialog', { name: 'Enexia administration' });
  await admin.getByText(/Pilot owner/).waitFor();
  await admin.getByRole('button', { name: 'Governance', exact: true }).click();
  await admin.getByRole('button', { name: 'Restrict AI', exact: true }).click();
  await admin.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(changes.length, 0);
  await admin.getByRole('heading', { name: 'Access review · Review due' }).waitFor();
  await admin.getByRole('button', { name: 'Organization', exact: true }).click();
  await admin.getByLabel('New department').fill('Research team');
  await admin.getByRole('button', { name: 'Add department' }).click();
  assert.equal(changes.length, 0);
  await admin.getByRole('button', { name: 'Confirm', exact: true }).click();
  await admin.getByText('Research team · 0').waitFor();
  assert.equal(changes.length, 1);
  assert.ok(await admin.evaluate(el => el.scrollWidth <= el.clientWidth));
  await admin.getByRole('button', { name: 'Close', exact: true }).click();
  console.log('Enexia mobile console and explicit change confirmation verified.');
  const field = panel.getByLabel('Paste Atlas reference');
  const result = panel.getByText(title);
  await field.fill('incomplete');
  await panel.getByRole('button', { name: 'Check reference' }).click();
  await panel.getByText(/Paste the complete reference/).waitFor();
  assert.ok(calls.every(action => action === 'enexia-capabilities'));
  await field.fill(text);
  await panel.getByRole('button', { name: 'Check reference' }).click();
  await result.waitFor();
  assert.equal(await panel.evaluate(node => node.scrollWidth <= node.clientWidth), true);
  await panel.getByRole('button', { name: 'Linked Memoire records' }).click();
  const links = panel.getByRole('region', { name: 'My record links' });
  await links.getByLabel('Record name').fill('Pilot');
  await links.getByLabel('Document relationship').selectOption('supports');
  await links.getByRole('button', { name: 'Find records' }).click();
  await links.getByRole('button', { name: 'Review link' }).click();
  assert.deepEqual(entityChanges, []);
  await links.getByRole('button', { name: 'Confirm link' }).click();
  await links.getByText('Record linked.').waitFor();
  assert.deepEqual(entityChanges, ['attach']);
  assert.ok(await links.evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.equal(reviews, 0);
  await links.getByRole('button', { name: 'Review linked evidence' }).click();
  const evidence = links.getByRole('region', { name: 'Evidence review' });
  await evidence.getByRole('button', { name: 'Needs review' }).click();
  await evidence.getByText('Conflicting links').click();
  await evidence.getByText(/Independent assessment/).waitFor();
  assert.ok(await links.evaluate(el => el.scrollWidth <= el.clientWidth));
  await evidence.getByRole('button', { name: 'Recheck' }).click();
  await links.getByRole('alert').waitFor();
  assert.equal(await evidence.count(), 0);
  assert.doesNotMatch(await links.innerText(), /Independent assessment|private denial|Pilot account/);
  assert.deepEqual(entityChanges, ['attach']);
  await links.getByRole('button', { name: 'Refresh links' }).click();
  console.log('Mobile evidence review, explicit request, source details and revocation verified.');
  await links.getByRole('button', { name: 'Remove link' }).click();
  await links.getByRole('button', { name: 'Confirm removal' }).click();
  await links.getByText('Link removed.').waitFor();
  assert.deepEqual(entityChanges, ['attach', 'remove']);
  assert.equal(await links.getByText(candidate.label).count(), 0);
  console.log('Entity linking on mobile, explicit approval, attachment and individual removal verified.');
  state = 'changed';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await panel.getByText(/This version has changed/).waitFor();
  assert.equal(await result.count(), 0);
  state = 'ready';
  await panel.getByRole('button', { name: 'Check again' }).click();
  await result.waitFor();
  state = 'denied';
  await panel.getByRole('button', { name: 'Check again' }).click();
  await panel.getByText(/could not be verified/).waitFor();
  assert.equal(await result.count(), 0);
  assert.doesNotMatch(await panel.innerText(), /private denial reason/);
  await panel.getByRole('button', { name: 'Clear', exact: true }).click();
  assert.equal(await field.inputValue(), '');
  const list = page.getByRole('region', { name: 'Atlas watches', exact: true });
  assert.equal(await list.count(), 0);
  assert.ok(!calls.includes('enexia-workflow'));
  state = 'ready';
  workflows = true;
  await page.reload();
  const empty = list.getByText(/No watches yet/);
  await empty.waitFor();
  const start = async () => {
    await field.fill(text);
    await panel.getByRole('button', { name: 'Check reference' }).click();
    await list.getByRole('button', { name: 'Watch this version' }).click();
    await list.getByText('Watching', { exact: true }).waitFor();
    assert.equal(await result.count(), 0);
  };
  const refresh = list.getByRole('button', { name: 'Refresh watches' });
  await start();
  assert.equal(await list.getByRole('listitem').count(), 1);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('button', { name: 'Notifications · 1 unread' }).click();
  const center = page.getByRole('dialog', { name: 'Activity center' });
  await center.getByRole('button', { name: 'Mark as read' }).click();
  await center.getByText('Read', { exact: true }).waitFor();
  assert.ok(read && watching);
  await center.getByRole('button', { name: 'Activity', exact: true }).click();
  await center.getByText('Memoire · Read · Version changed').waitFor();
  assert.equal(await center.getByRole('listitem').count(), 3);
  assert.ok(await center.evaluate(node => node.scrollWidth <= node.clientWidth));
  denied = true;
  await center.getByRole('button', { name: 'Refresh', exact: true }).click();
  await center.getByText(/Unable to verify activity/).waitFor();
  assert.equal(await center.getByRole('listitem').count(), 0);
  assert.doesNotMatch(await center.innerText(), /private denial reason/);
  await page.keyboard.press('Escape');
  await center.waitFor({ state: 'hidden' });
  denied = false;
  console.log('Activity center unread count, personal receipt, timeline and revocation verified.');
  watchState = 'changed';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await list.getByText('Version changed').waitFor();
  await refresh.click();
  await list.getByText('Version changed').waitFor();
  assert.equal(await list.getByRole('listitem').count(), 1);
  assert.ok(await list.evaluate(node => node.scrollWidth <= node.clientWidth));
  await list.getByRole('button', { name: 'Acknowledge & stop' }).click();
  await empty.waitFor();
  watchState = 'watching';
  await start();
  await list.getByRole('button', { name: 'Preview version' }).click();
  await result.waitFor();
  assert.equal(await field.inputValue(), text);
  watchState = 'unavailable';
  await refresh.click();
  await list.getByText('Reference unavailable').waitFor();
  assert.equal(await result.count(), 0);
  assert.equal(await list.getByRole('button', { name: 'Preview version' }).count(), 0);
  assert.doesNotMatch(await list.innerText(), /bbbbbbbb|Version 3/);
  watchState = 'denied';
  await refresh.click();
  await list.getByText(/Could not verify your watches/).waitFor();
  assert.doesNotMatch(await list.innerText(), /bbbbbbbb|Version 3|private denial reason/);
  watchState = 'unavailable';
  await refresh.click();
  await list.getByRole('button', { name: 'Stop watching' }).click();
  await empty.waitFor();
  assert.deepEqual(mutations, ['watch', 'remove', 'watch', 'remove']);
  console.log('Atlas watch opt-in, refresh, deduplication, scoped removal and revoked access verified.');
  await page.keyboard.press('Control+k');
  const local = page.getByRole('dialog', { name: 'Search Memoire' });
  await local.getByRole('textbox', { name: 'Search Memoire' }).fill('comparison');
  assert.ok(!calls.includes('enexia-search'));
  await local.getByRole('button', { name: 'Search Enexia', exact: true }).click();
  const discovery = page.getByRole('dialog', { name: 'Search Enexia', exact: true });
  await discovery.getByText('Comparison lesson', { exact: true }).waitFor();
  assert.equal(await discovery.getByRole('listitem').count(), 2);
  await discovery.getByRole('button', { name: 'Atlas (1)' }).click();
  assert.equal(await discovery.getByRole('listitem').count(), 1);
  assert.ok(await discovery.evaluate(node => node.scrollWidth <= node.clientWidth));
  await discovery.getByRole('textbox', { name: 'Knowledge query' }).fill('denied');
  assert.equal(await discovery.getByRole('listitem').count(), 0);
  await discovery.getByRole('button', { name: 'Search', exact: true }).click();
  await discovery.getByText(/Search unavailable/).waitFor();
  assert.doesNotMatch(await discovery.innerText(), /private denial|Comparison lesson/);
  await discovery.getByRole('button', { name: 'Close', exact: true }).click();
  await local.getByRole('button', { name: 'Close search', exact: true }).click();
  await local.waitFor({ state: 'hidden' });
  console.log('Unified search opt-in, mobile layout, source filtering and redaction verified.');
  const history = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href, window.history.state]));
  assert.ok(!history.includes(title) && !history.includes(assetId) && !history.includes(candidate.ref));
  console.log('Atlas version, focus invalidation, access denial and in-memory preview verified.');
  revoke = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByText('Organization access could not be verified.').waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Business Vault' }).count(), 0);
  assert.doesNotMatch(await page.locator('body').innerText(), /internal denial|Pilot owner/);
  console.log('Enexia active session cleared on organization access loss.');
  await page.goto(base + '/#enexia-home=' + other);
  await page.getByRole('heading', { name: 'South', exact: true }).waitFor();
  assert.equal(page.url(), base + '/');
  assert.equal(await page.getByRole('heading', { name: 'Business Vault' }).count(), 0);
  await page.getByRole('button', { name: 'Continue with Enexia SSO' }).waitFor();
  console.log('Workspace entry cleared the hint and withheld the previous shell before sign-in.');
}
