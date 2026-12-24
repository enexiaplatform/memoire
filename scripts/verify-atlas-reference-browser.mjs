import assert from 'node:assert/strict';

// Use the existing isolated Memoire fixture. No hosted Atlas or identity provider.
export async function checkAtlasReference(page, base, named) {
  const workspaceId = 'aaaaaaaa-bbbb-4444-8111-000000000001';
  const assetId = 'bbbbbbbb-aaaa-4444-8111-000000000002';
  const reference = { workspaceId, assetId, version: 3 };
  const text = 'atlas:' + workspaceId + ':' + assetId + ':3';
  const title = 'Synthetic comparison sheet';
  let state = 'ready';
  const calls = [];
  await page.route(/\/api\/commercial\?resource=enexia-(capabilities|resolve|events)$/, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const action = url.searchParams.get('resource');
    calls.push(action);
    assert.equal(url.origin, new URL(base).origin);
    assert.equal(request.headers().authorization, 'Bearer fixture-token');
    assert.equal(request.headers()['x-memoire-data-workspace'], 'default');
    if (action === 'enexia-capabilities') return route.fulfill({ json: { enabled: true } });
    assert.equal(request.method(), 'POST');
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
  const history = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href, window.history.state]));
  assert.ok(!history.includes(title) && !history.includes(assetId));
  console.log('Atlas version, focus invalidation, access denial and in-memory preview verified.');
}
