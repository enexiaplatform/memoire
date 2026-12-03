import { spawn } from 'node:child_process';
import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { founderSupplierStatement, seedFounderCommercialDay } from './fixtures/founder-commercial-day.mjs';

const beta = process.argv.includes('--beta-candidate');
const port = beta ? '4946' : '4926';
const origin = 'http://127.0.0.1:' + port;
if ((await readdir('.')).some(name => /^\.env(?:$|\.(?!example$))/i.test(name))) {
  throw new Error('Open this rehearsal in a checkout without application dotenv files.');
}
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(VITE_|SUPABASE|VERCEL|MEMOIRE_STAGING)/i.test(key)));
if (beta) {
  const build = spawn(process.execPath, ['node_modules/typescript/bin/tsc', '-b'], { env, stdio: 'inherit' });
  await waitForSuccess(build);
  await waitForSuccess(spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], { env, stdio: 'inherit' }));
}
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', ...(beta ? ['preview'] : []), '--host', '127.0.0.1', '--port', port, '--strictPort'],
  { env, stdio: ['ignore', 'pipe', 'inherit'] });
function waitForSuccess(process) {
  return new Promise((resolve, reject) => {
    process.once('error', reject);
    process.once('exit', code => code === 0 ? resolve() : reject(new Error('The beta rehearsal build failed.')));
  });
}
const ready = new Promise((resolve, reject) => {
  const deadline = setTimeout(() => reject(new Error('The isolated rehearsal server did not start.')), 15_000);
  let output = '';
  server.once('error', error => { clearTimeout(deadline); reject(error); });
  server.once('exit', () => { clearTimeout(deadline); reject(new Error('The rehearsal server exited. Check that port ' + port + ' is available.')); });
  server.stdout.on('data', chunk => {
    process.stdout.write(chunk);
    output = (output + chunk).slice(-4096);
    if (output.includes(origin)) { clearTimeout(deadline); resolve(); }
  });
});
let browser;
try {
  await ready;
  browser = await chromium.launch({ headless: false, ...(process.argv.includes('--system-chrome') ? { channel: 'chrome' } : {}) });
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true, viewport: null });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const options = { origin, partial: process.argv.includes('--partial') };
  if (process.argv.includes('--empty')) {
    await context.addInitScript(({ origin: allowed }) => {
      if (location.origin === allowed) localStorage.setItem('memoire_demo_workspace', 'interactive-demo');
    }, options);
  } else {
    await context.addInitScript(seedFounderCommercialDay, options);
    const fixtureFolder = await mkdtemp(join(tmpdir(), 'memoire-founder-'));
    const exact = founderSupplierStatement();
    await writeFile(join(fixtureFolder, 'supplier-exact.json'), JSON.stringify(exact, null, 2));
    await writeFile(join(fixtureFolder, 'supplier-ambiguous.json'), JSON.stringify({ ...exact, statementId: 'f00d37ec-e22b-4c63-921a-af1150ffed59', commitmentRef: 'external-calibration' }, null, 2));
    console.log('Fictional statements to import are in', fixtureFolder);
  }
  const page = await context.newPage();
  const closed = new Promise(resolve => { page.once('close', resolve); browser.once('disconnected', resolve); });
  await page.goto(origin + '/app/today');
  console.log('Fictional rehearsal data lives in this temporary browser. Close it to reset.');
  await closed;
} finally {
  await browser?.close();
  server.kill();
}
