import { execFileSync } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright';
import { seedFounderCommercialDay } from './fixtures/founder-commercial-day.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = resolve(root,'dist');
const origin = 'http://127.0.0.1:4946';
const check = process.argv.includes('--check');
if ((await readdir(root)).some(name => /^\.env(?:$|\.(?!example$))/i.test(name))) {
  throw new Error('Run the isolated demo in a checkout without application dotenv files.');
}
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(VITE_|SUPABASE|VERCEL|MEMOIRE_STAGING)/i.test(key)));
execFileSync(process.execPath,['node_modules/vite/bin/vite.js','build','--logLevel','error'],{cwd:root,env,stdio:'inherit'});
const browser = await chromium.launch({channel:'chrome',headless:check});
try {
  const context = await browser.newContext({viewport:null, serviceWorkers:'block'});
  // Resolve only files from the local bundle. There is no listening server or remote API.
  await context.route('**/*',async route=>{
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.method() !== 'GET') return route.abort();
    const filename = /^\/(app(\/.*)?)?$/.test(url.pathname) ? 'index.html' : '.' + decodeURIComponent(url.pathname);
    const file = resolve(dist,filename);
    if (!file.startsWith(dist+sep) || !(await stat(file).catch(()=>null))?.isFile()) return route.fulfill({status:404,body:''});
    return route.fulfill({path:file});
  });
  await context.addInitScript(seedFounderCommercialDay,{origin,partial:process.argv.includes('--partial')});
  const page = await context.newPage();
  await page.goto(origin+'/app/start');
  for (const name of ['Continue','Save and continue','Start with something real']) {
    await page.getByRole('button',{name,exact:true}).click();
  }
  await page.getByRole('heading',{name:'Paste the note. Keep the memory.'}).waitFor();
  await page.goto(origin+'/app/today');
  const section = page.getByRole('region',{name:'Quote decisions'});
  await section.getByRole('link',{name:'Plan quote follow-up'}).waitFor();
  await section.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  console.log('Memoire • Today • Fictional workspace. Closing this window ends the demo.');
  if(!check) await new Promise(done=>{page.once('close',done);browser.once('disconnected',done);});
} finally {
  await browser.close();
}
