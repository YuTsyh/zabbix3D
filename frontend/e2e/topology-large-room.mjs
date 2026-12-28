// Build first, then: node frontend/e2e/topology-large-room.mjs
// Optional controls are paths to a different BUILT frontend and an output folder.
// The backend, auth credentials, and all inventory are temporary and disconnected.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect as playwrightExpect } from '@playwright/test';
import { preview } from 'vite';

const frontend = fileURLToPath(new URL('../', import.meta.url));
const backend = fileURLToPath(new URL('../../backend/', import.meta.url));
const control = process.env.TWIN_CONTROL_FRONTEND && realpathSync(process.env.TWIN_CONTROL_FRONTEND);
const output = process.env.TWIN_STRESS_EVIDENCE_DIR && resolve(process.env.TWIN_STRESS_EVIDENCE_DIR);
const count = Number(process.env.TWIN_STRESS_REPEATS ?? '2');
const candidateDirect = process.env.TWIN_STRESS_DIRECT === '1';
const reducedMotion = process.env.TWIN_REDUCED_MOTION || 'reduce';
assert(['reduce','no-preference'].includes(reducedMotion));
assert(Number.isInteger(count) && count >= 1 && count <= 20, 'TWIN_STRESS_REPEATS must be 1–20');
assert(!output || count === 1, 'Use a separate single-pass capture; do not mix PNG encoding with timing comparisons');
for (const root of [frontend, ...(control ? [control] : [])])
  assert(existsSync(join(root, 'dist/index.html')), 'Build each frontend first');

const dir = mkdtempSync(join(tmpdir(), 'zabbix3d-topology-'));
const username = 'stress-check';
const password = randomBytes(24).toString('hex');
const env = {
  PATH: process.env.PATH, HOME: dir, NODE_ENV: 'test',
  DATABASE_URL: 'file:' + join(dir, 'inventory.sqlite'), TWIN_ENV_FILE: join(dir, 'stress.env'),
  INITIAL_ADMIN_NAME: username, INITIAL_ADMIN_PASSWORD: password, ZABBIX_URL: '', ZABBIX_API_TOKEN: '',
};
const viewport = { width: 1600, height: 1000 };
const timeout = 90_000;
const expect = playwrightExpect.configure({ timeout });
const processes = [];
const urls = [];
let browser;
const record = [];
const revision = root => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();

try {
  if (output) mkdirSync(output, { recursive: true });
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/setup.ts', '--empty'], { cwd: backend, env, timeout: 60_000 });

  const api = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { prisma } from './src/prisma.ts';
    import { buildApp } from './src/app.ts';
    await prisma.room.create({data:{id:'stress',name:'Synthetic Stress 50/1000/2000',width:17,depth:20,height:4}});
    await prisma.rack.createMany({data:Array.from({length:50},(_,i)=>({
      id:'r'+i,roomId:'stress',name:'Rack '+i,x:1+1.35*(i%10),y:1+Math.floor(i/10)*3,rotation:0,width:.6,depth:1,heightU:42,
    }))});
    await prisma.assetModel.create({data:{id:'model',name:'Synthetic 2U Host',type:'SERVER',heightU:2,width:.52,depth:.8,networkPorts:4,powerInputs:0}});
    await prisma.device.createMany({data:Array.from({length:1000},(_,i)=>({
      id:'d'+i,name:'Synthetic Server '+String(i).padStart(4,'0'),rackId:'r'+Math.floor(i/20),uPosition:1+2*(i%20),assetModelId:'model',
    }))});
    await prisma.deviceConnection.createMany({data:Array.from({length:2000},(_,i)=>({
      id:'c'+i,sourceDeviceId:'d'+(i%1000),targetDeviceId:'d'+((i+(i<1000?1:20))%1000),
      sourcePort:i<1000?'Port 1':'Port 3',targetPort:i<1000?'Port 2':'Port 4',
    }))});
    assert.deepEqual([await prisma.rack.count(),await prisma.device.count(),await prisma.deviceConnection.count()],[50,1000,2000]);
    const app = await buildApp();
    process.send(await app.listen({ host:'127.0.0.1',port:0 }));
    process.on('disconnect', () => { void app.close(); });
  `], { cwd: backend, env, stdio: ['ignore','ignore','inherit','ipc'] });
  processes.push(api);
  const apiURL = await new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error('Synthetic API did not start')), timeout);
    api.once('message', value => { clearTimeout(deadline); resolve(value); });
    api.once('error', err => { clearTimeout(deadline); reject(err); });
    api.once('exit', status => { clearTimeout(deadline); reject(new Error('Synthetic API stopped (' + status + ')')); });
  });

  const versions = [];
  for (const [name, root] of [...(control ? [['control', control]] : []), ['candidate', frontend]]) {
    const server = await preview({root,envDir:false,configFile:false,preview:{
      host:'127.0.0.1',port:0,strictPort:true,proxy:{'/api':{target:apiURL},'/health':{target:apiURL}},
    }});
    urls.push(server);
    versions.push({ name, sha: revision(root), baseURL: 'http://127.0.0.1:' + server.httpServer.address().port });
  }
  browser = await chromium.launch({
    executablePath: process.env.TWIN_CHROMIUM_EXECUTABLE,
    args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'],
  });

  for (let repeat=0; repeat<count; repeat++) for (const version of repeat%2 ? [...versions].reverse() : versions) {
    const context = await browser.newContext({ baseURL: version.baseURL, viewport, deviceScaleFactor:1,
      reducedMotion, serviceWorkers:'block' });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(timeout);
      await page.addInitScript(user => {
        localStorage.setItem('app_language','en');
        localStorage.setItem('twin.intro.v1.' + user,'seen');
        const masks = new WeakSet();
        const paint = CanvasRenderingContext2D.prototype.strokeText;
        window.__measure = { draws:0, masks:0 };
        CanvasRenderingContext2D.prototype.strokeText = function (...args) {
          if ((this.canvas.dataset.deviceNameplate !== undefined || this.canvas.height === 168) && !masks.has(this.canvas)) {
            masks.add(this.canvas);
            window.__measure.masks++;
          }
          return paint.apply(this,args);
        };
        for (const method of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']) {
          const draw = WebGL2RenderingContext.prototype[method];
          WebGL2RenderingContext.prototype[method] = function (...args) {
            window.__measure.draws++;
            return draw.apply(this,args);
          };
        }
      }, username);
      const failures = [];
      const paths = [];
      await context.route('**/*', route => {
        if (new URL(route.request().url()).origin === version.baseURL) return route.continue();
        failures.push('Unexpected request outside the synthetic room');
        return route.abort();
      });
      page.on('pageerror', error => failures.push(error.message));
      page.on('response', res => {
        const path = new URL(res.url()).pathname;
        if (path.startsWith('/api/')) paths.push([res.request().method(),path,res.status()]);
      });
      const snap = async (key, selector) => {
        if (!output) return;
        if (selector) await page.waitForFunction(s => {
          const node = document.querySelector(s);
          if (!node) return false;
          const visible = node.getBoundingClientRect();
          return visible.width > 0 && visible.height > 0 && getComputedStyle(node).opacity === '1';
        }, selector);
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        await page.screenshot({ path:join(output,version.name+'-'+key+'.png'), animations:'disabled', caret:'hide' });
      };
      await page.goto('/');
      await page.locator('#username').fill(username);
      await page.locator('#password').fill(password);
      console.error(version.name + ' / pass ' + (repeat+1) + ' / sign-in');
      const started = performance.now();
      await page.getByRole('button',{name:'SIGN IN'}).click();
      await page.waitForFunction(() => !!document.querySelector('canvas[data-room-scene]') && window.__measure.draws >= 1000);
      const cold = performance.now() - started;
      await expect(page.locator('option',{hasText:'Synthetic Stress 50/1000/2000'})).toHaveCount(1);
      await page.waitForTimeout(750); // outside timings, let initial R3F updates settle
      const scene = await page.evaluate(() => ({ ...window.__measure }));
      await snap('room','canvas[data-room-scene]');

      const search = page.getByRole('combobox', {name:/Device, host/i});
      console.error(version.name + ' / live room / search');
      const beginSearch = performance.now();
      await search.fill('Synthetic Server 0500');
      await expect(page.getByRole('option',{name:/Synthetic Server 0500/})).toBeVisible();
      const searchDone = performance.now();
      const direct = candidateDirect && version.name === 'candidate';
      let selectDone = searchDone;
      const details = page.locator('[data-tour=info-header] h4');
      if (direct) {
        await search.press('Shift+Enter');
      } else {
        await search.press('Enter');
        await expect(details).toHaveText('Synthetic Server 0500');
        selectDone = performance.now();
        await page.getByRole('button',{name:'2D map'}).click();
      }
      const dialog = page.getByRole('dialog',{name:'2D connections'});
      await expect(dialog.getByText(/(?:Synthetic Server 0500 · |Direct )?4 links$/)).toBeVisible();
      await expect(dialog.locator('[data-tour="graph"] svg path')).toHaveCount(4);
      const mapDone = performance.now();
      if (direct) {
        await expect(details).toHaveCount(0);
        assert(!paths.some(([,path]) => path === '/api/devices/d500/status'), 'Direct topology selected a 3D device');
      }
      console.error(version.name + ' / map ready / impact');
      await snap('map','dialog[open]');
      const explorer = dialog.locator('[data-tour=graph][data-depth]');
      if (version.name === 'candidate') await expect(explorer).toBeVisible();
      if (await explorer.count()) {
        const fit = explorer.getByRole('button',{name:'Fit all'});
        await fit.click();
        await expect(explorer).toContainText('1000 devices');
        assert(await explorer.locator('svg path').count() <= 5, 'Overview should batch the 2,000 cables');
        await snap('component','dialog[open]');
        await explorer.getByRole('button',{name:'Reset map'}).click();
        await expect(explorer).toHaveAttribute('data-depth','1');
      }

      const impactBegin = performance.now();
      await dialog.getByRole('button',{name:'Impact preview'}).click();
      const impact = dialog.locator('[data-tour=impact-results]');
      await expect(impact.getByText(/Remaining network components/)).toBeVisible();
      const impactDone = performance.now();
      const members = impact.locator('button').filter({hasText:/^Synthetic Server /});
      const collapsedMembers = await members.count();
      const partitions = impact.getByRole('button',{name:'Remaining network components · 1',exact:true});
      if (version.name === 'candidate') await expect(partitions).toBeVisible();
      const paged = await partitions.count() > 0;

      if (paged) await partitions.click();
      const group = paged
        ? impact.getByRole('button',{name:'Group 1 · 999 devices',exact:true})
        : impact.getByText('Group 1 · 999 devices',{exact:true});
      await expect(group).toBeVisible();
      await group.click();
      await expect(members).toHaveCount(paged ? 12 : 999);
      const expandDone = performance.now();
      const expandedMembers = await members.count();
      assert.equal(expandedMembers,paged ? 12 : 999);
      assert.equal(collapsedMembers,paged ? 0 : 999);
      await snap('impact','dialog[open]');
      if (paged) {
        const first = await members.allTextContents();
        await impact.getByRole('button',{name:'Next',exact:true}).click();
        await expect(members.first()).not.toHaveText(first[0]);
        const second = await members.allTextContents();
        assert.equal(second.length,12);
        assert.equal(second.filter(name=>first.includes(name)).length,0);
      }
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      assert.deepEqual(failures,[]);
      for (const path of ['/api/auth/login','/api/rooms','/api/device-connections'])
        assert(paths.some(([,actual,status]) => actual === path && status === 200), 'Missing successful ' + path);

      const ms = Object.fromEntries(Object.entries({
        cold, search:searchDone-beginSearch, ...(direct ? {} : { selection:selectDone-searchDone, map:mapDone-selectDone }),
        resultToMap:mapDone-searchDone, warm:mapDone-beginSearch,
        impact:impactDone-impactBegin, expand:expandDone-impactDone,
      }).map(([key,value]) => [key,Math.round(value * 10) / 10]));
      const data = { name:version.name, sha:version.sha, repeat:repeat+1, viewport, chrome:browser.version(), route:direct ? 'direct' : 'details-then-map', reducedMotion,
        fixtures:{racks:50,devices:1000,cables:2000,shownLinks:4,partitionMembers:999},
        measured:{ms,scene,collapsedMembers,expandedMembers}, screenshotRun:!!output };
      record.push(data);
      console.log(JSON.stringify(data));
    } finally { await context.close(); }
  }
  if (output) writeFileSync(join(output,'stress-manifest.json'), JSON.stringify(record,null,2)+'\n');
} finally {
  await browser?.close();
  await Promise.all(urls.map(server => new Promise(resolve => server.httpServer.close(resolve))));
  for (const api of processes) {
    if (api.exitCode !== null || api.signalCode !== null) continue;
    const exited = once(api,'exit');
    api.kill();
    await exited;
  }
  rmSync(dir, { recursive:true, force:true });
}
