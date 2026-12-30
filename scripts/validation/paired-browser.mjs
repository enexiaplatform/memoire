// Only the static shell is provided here. Dispatch every application request
// to the real pilot handlers with the credentials the browser actually sent.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

async function bundle() {
  const result = await build({
    configFile: false, envDir: false, publicDir: false, plugins: [react()], logLevel: 'warn',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: { write: false, cssCodeSplit: false, lib: {
      entry: fileURLToPath(new URL('./paired-entry.tsx', import.meta.url)), formats: ['es'], fileName: 'review',
    } },
  });
  const files = (Array.isArray(result) ? result : [result]).flatMap(r => r.output);
  const chunks = files.filter(f => f.type === 'chunk');
  assert.equal(chunks.length, 1);
  const css = files.find(f => f.fileName.endsWith('.css'));
  assert.ok(css?.source);
  return { js: chunks[0].code, css: css.source };
}

export async function pairedBrowser({ origin, pilot, send, north, south, failEvidence, reviseOnRead }) {
  assert.equal(origin, 'https://memoire-staging.vercel.app');
  assert.equal(pilot.origin, 'https://atlas-staging.example.test');
  const assets = await bundle();
  const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
  const button = (root, name) => root.getByRole('button', { name, exact: true });
  const label = 'Pilot account 0';
  const errors = [];

  async function exerciseCopilot(panel, traffic) {
    const area = panel.getByRole('region', { name: 'Enexia Copilot' });
    await button(area, 'Create local brief').click();
    await area.getByText('Local brief · no external AI').waitFor();
    assert.deepEqual(traffic.at(-1), ['local', 200]);
    await area.getByText('Ask AI about these links').click();
    const question = area.getByLabel('Question', { exact: true });
    const consent = area.getByLabel('Share once with Groq');
    await question.fill('What should I review?');
    assert.ok(await button(area, 'Ask Copilot').isDisabled());
    await consent.check();
    await question.fill('What is the next step?');
    assert.ok(!await consent.isChecked());
    await consent.check();
    await button(area, 'Ask Copilot').click();
    await area.getByText('Check the evidence first.').waitFor();
    assert.deepEqual(traffic.at(-1), ['groq', 200]);
    assert.ok(!await consent.isChecked());
    await button(area, 'Review follow-up draft').click();
    const draft = await area.getByLabel('Follow-up draft').inputValue();
    assert.ok(draft.includes(label) && draft.includes('Pilot reference') && draft.includes('supports'));
    await button(area, 'Cancel copy').click();
    assert.equal(await area.getByLabel('Follow-up draft').count(), 0);
    assert.equal(traffic.filter(([op]) => op === 'groq').length, 1);
  }

  async function visit(host, user, pin, width, task) {
    const local = host === 'memoire';
    const site = local ? origin : pilot.origin;
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    try {
      if (!local) {
        const [name, value] = user.browser.cookie.split('=');
        assert.equal(name, 'atlas_session');
        await context.addCookies([{ name, value, url: site + '/', httpOnly: true, secure: true, sameSite: 'Lax' }]);
      }
      const traffic = [];
      await context.route('**/*', async route => {
        const req = route.request();
        try {
          const url = new URL(req.url());
          assert.equal(url.origin, site);
          const path = url.pathname + url.search;
          if (req.method() === 'GET') {
            if (path === '/') return route.fulfill({ contentType: 'text/html', body:
              '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><link rel="stylesheet" href="/review.css"><div id="root"></div>' });
            if (path === '/review.js') return route.fulfill({ contentType: 'text/javascript', body: assets.js });
            if (path === '/review.css') return route.fulfill({ contentType: 'text/css', body: assets.css });
            throw Error('Unrecognized static request');
          }
          assert.equal(req.method(), 'POST');
          const allowed = local
            ? ['/api/commercial?resource=enexia-admin', '/api/commercial?resource=enexia-analytics',
              '/api/commercial?resource=enexia-links', '/api/commercial?resource=enexia-insights', '/api/commercial?resource=enexia-copilot', '/api/commercial?resource=enexia-agents']
            : ['/api/enexia/admin', '/api/enexia/analytics', '/api/enexia/links', '/api/enexia/insights', '/api/enexia/copilot', '/api/enexia/agents'];
          assert.ok(allowed.includes(path));
          const all = await req.allHeaders();
          assert.equal(new URL(req.frame().url()).origin, site);
          if (all.origin) assert.equal(all.origin, site);
          if (all['sec-fetch-site']) assert.equal(all['sec-fetch-site'], 'same-origin');
          assert.ok(local ? !all.cookie && all.authorization === 'Bearer ' + user.browser.token
            : !all.authorization && all.cookie === user.browser.cookie);
          const headers = Object.fromEntries(Object.entries(all).filter(([k]) =>
            ['content-type', 'authorization', 'cookie', 'origin', 'sec-fetch-site', 'x-memoire-data-workspace'].includes(k)));
          // At interception Chrome can defer network-only origin metadata.
          headers.origin ??= new URL(req.frame().url()).origin;
          const options = { method: 'POST', headers, body: req.postData() };
          const response = await (local ? send(path, options) : pilot.send(url.href, options));
          const cache = response.headers.get('cache-control');
          assert.match(cache, /no-store/);
          const body = await response.text();
          assert.doesNotMatch(body, /Hidden detail|Private source|private@example|synthetic outage/);
          if (response.status !== 200) assert.ok(!body.includes(label));
          traffic.push([req.postDataJSON().action ?? req.postDataJSON().mode ?? 'insights', response.status]);
          return route.fulfill({ status: response.status, body, contentType: 'application/json',
            headers: { 'cache-control': cache } });
        } catch (err) {
          console.error('Paired request check failed', err.name, err.stack?.split('\n').find(line => line.includes('paired-browser.mjs:')));
          errors.push(err.name);
          await route.abort();
        }
      });
      const page = await context.newPage();
      page.on('pageerror', err => errors.push(err.name));
      page.setDefaultTimeout(10000);
      await page.goto(site + '/');
      await page.evaluate(async scope => (await import('/review.js')).mount(scope),
        { host, ...pin, title: 'Pilot reference', ...(local ? { token: user.browser.token } : {}) });
      await button(page, 'Linked Memoire records').click();
      const panel = page.getByRole('region', { name: 'My record links' });
      await task(panel, traffic);
      assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
      if (user === north && (width === 390 || !local)) {
        await button(page, 'Enexia administration').click();
        const admin = page.getByRole('dialog', { name: 'Enexia administration' });
        const choices = admin.getByRole('group', { name: 'Administration sections' });
        const members = button(choices, 'Members');
        await members.press('End');
        assert.ok(await button(choices, 'Audit').evaluate(el => el === document.activeElement));
        assert.equal(await members.getAttribute('aria-pressed'), 'true');
        await page.keyboard.press('Home');
        assert.ok(await members.evaluate(el => el === document.activeElement));
        await admin.getByRole('searchbox').fill('unmatched directory query');
        await admin.getByText('No matching members.').waitFor();
        await button(admin, 'Clear find members').click();
        assert.ok(await admin.getByRole('searchbox').evaluate(el => el === document.activeElement));
        await button(admin, 'Governance').click();
        await button(admin, 'Pause connections').click();
        await button(admin, 'Cancel').click();
        await button(admin, 'Record access review').click();
        await button(admin, 'Cancel').click();
        const download = page.waitForEvent('download');
        await button(admin, 'Download evidence').click();
        const file = await download;
        const chunks = [];
        for await (const part of await file.createReadStream()) chunks.push(part);
        const body = Buffer.concat(chunks).toString('utf8');
        assert.equal(JSON.parse(body).schema, 'enexia.governance.v1');
        assert.doesNotMatch(body, /@|members|actor|previous|scope|Pilot/);
        await file.delete();
        assert.ok(await admin.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await button(admin, 'Close').click();
        console.log('PASS governance controls, cancellation and downloaded evidence', host, width);
        await button(page, 'Enexia apps').click();
        const home = page.getByRole('dialog', { name: 'Enexia Home' });
        const openMarket = home.getByRole('button', { name: /App Marketplace/ });
        await openMarket.waitFor();
        const capture = async (surface, name) => {
          assert.ok(await surface.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
          if (process.env.RUNNER_TEMP) await surface.screenshot({
            path: join(process.env.RUNNER_TEMP, 'enexia-ui', host + '-' + width + '-' + name + '.png'),
            animations: 'disabled',
          });
        };
        assert.ok(await openMarket.evaluate(el => getComputedStyle(el).borderTopStyle === 'solid'));
        await capture(home, 'home');
        await openMarket.click();
        const market = page.getByRole('dialog', { name: 'App Marketplace' });
        const field = market.getByRole('searchbox');
        await field.waitFor();
        await capture(market, 'marketplace');
        await page.setViewportSize({ width: 320, height: 680 });
        assert.ok(await market.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        assert.ok(await field.evaluate(el => el.offsetHeight >= 44));
        assert.ok(await field.evaluate(el => {
          const ctx = document.createElement('canvas').getContext('2d');
          ctx.font = getComputedStyle(el).font;
          return ctx.measureText(el.placeholder).width <= el.clientWidth;
        }), 'Marketplace placeholder must fit at 320px');
        await field.fill('no app matches');
        await button(market, 'Reset filters').click();
        assert.equal(await field.inputValue(), '');
        await page.setViewportSize({ width, height: 850 });
        await field.fill('Hélm');
        await market.getByRole('article').getByText('Preview', { exact: true }).waitFor();
        assert.equal(await market.getByRole('article').count(), 1);
        assert.equal(await market.getByRole('article').getByRole('button').count(), 0);
        await button(market, 'Clear search apps').click();
        assert.ok(await field.evaluate(el => el === document.activeElement));
        const change = button(market, local ? 'Disable Atlas' : 'Disable Memoire');
        await change.click();
        await page.waitForFunction(() => document.activeElement?.textContent === 'Cancel');
        await button(market, 'Cancel').click();
        await page.waitForFunction(() => document.activeElement?.textContent?.startsWith('Disable '));
        assert.ok(await change.evaluate(el => el === document.activeElement));
        console.log('PASS Phase 20 keyboard navigation, search, focus restoration and 320px reflow', host, width);
        assert.ok(await market.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await button(market, '← Home').click();
        console.log('PASS marketplace search, preview and cancel', host, width);
        await page.getByRole('button', { name: /Unified analytics/ }).click();
        const dialog = page.getByRole('dialog', { name: 'Unified analytics' });
        const metrics = dialog.getByRole('region', { name: 'Current snapshot' });
        await metrics.waitFor();
        assert.match(await metrics.innerText(), /Atlas releases/i);
        assert.ok(!(await dialog.innerText()).includes(label));
        assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await button(dialog, 'Watches added').click();
        await dialog.getByText(/Watches added · .+\/14 days captured/).waitFor();
        await button(dialog, 'Workspace totals').click();
        await dialog.getByText(/Totals across active/).waitFor();
        assert.equal(await dialog.getByText(/Ask Copilot/).count(), 0);
        const period = dialog.getByRole('group', { name: 'Reporting period' });
        await button(period, '7d').press('End');
        assert.ok(await button(period, '90d').evaluate(el => el === document.activeElement));
        await page.keyboard.press('ArrowLeft');
        assert.ok(await button(period, '30d').evaluate(el => el === document.activeElement));
        await page.keyboard.press('Enter');
        await dialog.getByRole('columnheader', { name: 'Last 30d' }).waitFor();
        await dialog.getByText(/Links added · .+\/60 days captured/).waitFor();
        assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        assert.deepEqual(traffic.slice(-3), [['report', 200], ['report', 200], ['report', 200]]);
        await button(dialog, 'Open alerts').click();
        const center = dialog.getByRole('region', { name: 'Notification and automation center' });
        await center.getByText(/unread · .* UTC/).waitFor();
        assert.equal(await center.getByRole('group').count(), 3);
        assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await button(dialog, 'Close alerts').click();
        console.log('PASS in-app notification center', host, width);
        await button(dialog, 'Open goals').click();
        await dialog.getByText('No objective set for this quarter.').waitFor();
        await button(dialog, 'Set objective').click();
        await dialog.getByLabel('Objective', { exact: true }).fill('Quarterly review');
        await dialog.getByLabel('Measure and unit').fill('Reviews');
        await dialog.getByLabel('actual', { exact: true }).fill('65');
        assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await button(dialog, 'Cancel').click();
        await button(dialog, 'Close Enexia Home').click();
        await dialog.waitFor({ state: 'hidden' });
        console.log('PASS analytics dashboard, personal and team views, period selection', host, width);
      }
      assert.equal(page.url(), site + '/');
      assert.deepEqual(await page.evaluate(() => [sessionStorage.length, localStorage.length]), [0, 0]);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }

  try {
    const [a, b] = pilot.teams;
    await visit('memoire', north, a.pin, 390, async (panel, traffic) => {
      await panel.getByLabel('Record name').fill('Pilot account');
      await button(panel, 'Find records').click();
      await panel.getByLabel('Document relationship').selectOption('supports');
      await button(panel, 'Review link').click();
      await button(panel, 'Confirm link').click();
      await panel.getByText('Record linked.').waitFor();

      // A missing response must not become a partial report.
      failEvidence(true);
      try {
        await button(panel, 'Review linked evidence').click();
        await panel.getByRole('alert').waitFor();
        assert.deepEqual(traffic.at(-1), ['insights', 404]);
        assert.ok(!(await panel.innerText()).includes(label));
      } finally { failEvidence(false); }
      await button(panel, 'Refresh links').click();
      await button(panel, 'Review linked evidence').click();
      await panel.getByText('Review due soon').waitFor();
      assert.equal(traffic.filter(([op]) => op === 'attach').length, 1);
      await exerciseCopilot(panel, traffic);
      const agent = panel.getByRole('region', { name: 'Review agent' });
      await button(agent, 'Preview watches').click();
      await button(agent, 'Cancel proposal').click();
      await agent.getByText(/Proposal cancelled/).waitFor();
      assert.equal(traffic.filter(([op]) => op === 'approve').length, 0);
      await button(agent, 'Preview watches').click();
      await button(agent, 'Approve watches').click();
      await agent.getByText(/Added 1 watch/).waitFor();
      assert.equal(traffic.filter(([op]) => op === 'approve').length, 1);
      reviseOnRead();
      await button(panel, 'Back to links').click();
      await panel.getByRole('alert').waitFor();
      assert.deepEqual(traffic.at(-1), ['list', 403]);
      assert.ok(!(await panel.innerText()).includes(label));
      await button(panel, 'Refresh links').click();
      await panel.getByText(label, { exact: true }).waitFor();
    });
    await visit('atlas', south, b.pin, 390, async panel => {
      await panel.getByText('No records linked to this version.').waitFor();
      assert.ok(!(await panel.innerText()).includes(label));
    });
    await visit('atlas', north, a.pin, 1366, async (panel, traffic) => {
      await panel.getByText(label, { exact: true }).waitFor();
      await button(panel, 'Review linked evidence').click();
      await panel.getByText('Review due soon').click();
      await panel.getByText(/Pilot reference/).waitFor();
      await exerciseCopilot(panel, traffic);
      const agent = panel.getByRole('region', { name: 'Review agent' });
      await button(agent, 'Preview watches').click();
      await agent.getByText(/Already watching all/).waitFor();
      assert.equal(await button(agent, 'Approve watches').count(), 0);
      await button(agent, 'Check workflow status').click();
      await agent.getByText(/Already watching all/).waitFor();
      await button(panel, 'Back to links').click();
      await button(panel, 'Remove link').click();
      await button(panel, 'Confirm removal').click();
      await panel.getByText('Link removed.').waitFor();
      assert.equal(traffic.filter(([op]) => op === 'remove').length, 1);
    });
    await visit('memoire', north, a.pin, 1366, async panel => {
      await panel.getByText('No records linked to this version.').waitFor();
    });
    console.log('PASS paired Chrome UI with agent preview, cancellation, explicit approval, Copilot consent, draft preview, real handlers, two organizations, policy revision in flight, transport recovery and exactly one link mutation per action');
  } finally { await browser.close(); }
}
