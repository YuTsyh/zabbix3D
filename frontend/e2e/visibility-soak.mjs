// Run from the repo root after building the frontend. Only a temporary Demo Lab is used.
// No flags runs one minute. --hours=24 through --hours=72 uses real time, no clock jumps.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const { values } = parseArgs({ options: { hours: { type: 'string' } } });
const hours = Number(values.hours);
assert(values.hours === undefined || (Number.isInteger(hours) && hours >= 24 && hours <= 72),
  'Omit --hours for one minute or choose an integer from 24 to 72');
const cycles = hours ? hours * 30 : 1;
const period = hours ? 120_000 : 60_000;
const hiddenMs = hours ? 60_000 : 34_000;
const frontend = fileURLToPath(new URL('../', import.meta.url));
const backend = fileURLToPath(new URL('../../backend/', import.meta.url));
assert(existsSync(join(frontend, 'dist/index.html')), 'Run npm run build --prefix frontend first');
const credentials = { username: 'soak-demo', password: randomBytes(24).toString('hex') };
const temporary = mkdtempSync(join(tmpdir(), 'visibility-soak-'));
const env = {
  PATH: process.env.PATH, HOME: temporary, NODE_ENV: 'test',
  TWIN_ENV_FILE: join(temporary, 'demo.env'), DATABASE_URL: 'file:' + join(temporary, 'demo.sqlite'),
  INITIAL_ADMIN_NAME: credentials.username, INITIAL_ADMIN_PASSWORD: credentials.password,
};
let api, web, browser;
const timeout = 30_000;
const log = (stage, fields) => console.log(JSON.stringify({ at: new Date().toISOString(), stage, ...fields }));

// Count actual API requests at the loopback preview server, before forwarding to Fastify.
const requests = { visible: 0, hidden: 0, inventory: 0, status: 0, injected: 0, recovered: 0, errors: 0 };
let inject = false;
function inspect(req, res, next) {
  if (!req.url.startsWith('/api/')) return next();
  requests[req.headers['x-soak-hidden'] ? 'hidden' : 'visible']++;
  if (req.url.startsWith('/api/rooms?view=dashboard')) {
    requests.inventory++;
    if (inject) {
      inject = false;
      requests.injected++;
      res.writeHead(503).end();
      return;
    }
  }
  if (req.url === '/api/sync/zabbix/status') requests.status++;
  res.once('finish', () => {
    if (res.statusCode >= 400 && !(req.url === '/api/auth/me' && res.statusCode === 401)) requests.errors++;
  });
  next();
}

// Exercise the app's visibility listeners, not browser OS background throttling.
// Mark requests when issued so a late foreground request cannot count as a hidden read.
function instrument() {
  let hidden = false;
  Object.defineProperties(document, {
    hidden: { get: () => hidden },
    visibilityState: { get: () => hidden ? 'hidden' : 'visible' },
  });
  window.setHidden = value => {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const fetch = window.fetch.bind(window);
  window.fetch = (url, init) => {
    if (!hidden) return fetch(url, init);
    const request = new Request(url, init);
    request.headers.set('X-Soak-Hidden', '1');
    return fetch(request);
  };
  const stats = { losses: 0 };
  document.addEventListener('webglcontextlost', () => stats.losses++, true);
  // Count allocations minus explicit deletes. Weak references do not keep GPU objects alive.
  const proto = WebGL2RenderingContext.prototype;
  for (const kind of ['Buffer', 'Texture', 'Program', 'Framebuffer']) {
    const live = new WeakSet();
    const create = proto['create' + kind], remove = proto['delete' + kind];
    stats[kind] = 0;
    proto['create' + kind] = function () {
      const object = create.call(this);
      if (object) { live.add(object); stats[kind]++; }
      return object;
    };
    proto['delete' + kind] = function (object) {
      if (live.delete(object)) stats[kind]--;
      return remove.call(this, object);
    };
  }
  let original;
  window.scene = () => {
    const canvases = document.querySelectorAll('canvas[data-room-scene]');
    original ??= canvases[0];
    const sameCanvas = canvases.length === 1 && original === canvases[0];
    return { sameCanvas, ...stats };
  };
}

async function run(page) {
  await page.addInitScript(instrument);
  page.setDefaultTimeout(timeout);
  page.on('pageerror', () => requests.errors++);
  page.on('crash', () => requests.errors++);
  await page.goto('/');
  await page.locator('#username').fill(credentials.username);
  await page.locator('#password').fill(credentials.password);
  await page.locator('button[type=submit]').click();
  await page.locator('[data-tour=practice-exit]').click();
  const demo = page.locator('[data-daily] [data-source=demo]');
  await demo.waitFor();
  await page.locator('canvas[data-room-scene]').waitFor();
  const client = await page.context().newCDPSession(page);
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  let maxHeapMiB = 0;
  async function sample(stage, cycle) {
    await client.send('HeapProfiler.collectGarbage');
    const { usedSize } = await client.send('Runtime.getHeapUsage');
    const heapMiB = +(usedSize / 1048576).toFixed(2);
    maxHeapMiB = Math.max(maxHeapMiB, heapMiB);
    const webgl = await page.evaluate(() => window.scene());
    log(stage, { cycle, elapsedMs: elapsed(), heapMiB, maxHeapMiB, webgl, requests });
    assert.ok(webgl.sameCanvas && !webgl.losses && webgl.Program > 0 && webgl.Buffer > 0,
      'Missing or replaced scene, lost context or no GPU work');
    assert.equal(requests.hidden, 0, 'Hidden dashboard issued API requests');
    assert.equal(requests.errors, 0, 'Unexpected API or browser failure');
    return { heapMiB, webgl };
  }
  async function until(deadline) {
    const remaining = start + deadline - performance.now();
    if (remaining > 0) await sleep(Math.ceil(remaining));
    assert(elapsed() - deadline < 10_000, 'Missed phase deadline, check machine sleep or overload');
  }
  const baseline = await sample('start', 0);
  for (let cycle = 1; cycle <= cycles; cycle++) {
    await page.evaluate(() => window.setHidden(true));
    await until((cycle - 1) * period + hiddenMs);
    await sample('hidden', cycle);
    const { inventory, status } = requests;
    const fault = (cycle - 1) % 30 === 0;
    inject = fault;
    const resumed = performance.now();
    await page.evaluate(() => window.setHidden(false));
    if (fault) {
      await page.locator('[data-daily] [data-source=offline]').waitFor({ timeout: 8000 });
      await demo.waitFor({ timeout: 20_000 });
      assert(requests.inventory >= inventory + 2, 'The failed request was not retried');
      requests.recovered++;
      log('retry', { cycle, recoveryMs: Math.round(performance.now() - resumed) });
    }
    // Sessions expire after 24 hours. Renew the demo cookie without reloading the scene.
    if (cycle % 360 === 0 && cycle < cycles) {
      const login = await page.request.post('/api/auth/login', { data: credentials });
      assert.equal(login.status(), 200, 'Demo session renewal failed');
      await login.dispose();
    }
    await until(cycle * period);
    assert(await demo.isVisible(), 'Dashboard did not recover');
    assert(requests.inventory > inventory && requests.status > status, 'Polling did not resume');
    const current = await sample('visible', cycle);
    assert(current.heapMiB <= baseline.heapMiB + 64, 'Retained heap grew by more than 64 MiB');
    for (const key of ['Buffer', 'Texture', 'Program', 'Framebuffer']) {
      assert(current.webgl[key] <= baseline.webgl[key] + 64, 'Unexpected WebGL growth in ' + key);
    }
  }
  assert.equal(requests.injected, hours || 1);
  assert.equal(requests.recovered, requests.injected);
  log('pass', { cycles, elapsedMs: elapsed(), maxHeapMiB, requests });
}

try {
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/setup.ts'],
    { cwd: backend, env, stdio: 'pipe', timeout: 60_000 });
  api = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
    import { buildApp } from './src/app.ts';
    const app = await buildApp();
    process.send(await app.listen({ host: '127.0.0.1', port: 0 }));
    process.on('disconnect', () => { void app.close(); });
  `],
    { cwd: backend, env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const target = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Demo API startup timed out')), timeout);
    api.once('error', reject);
    api.once('exit', () => { clearTimeout(timer); reject(Error('Demo API exited')); });
    api.once('message', url => { clearTimeout(timer); resolve(url); });
  });
  web = await preview({
    root: frontend, configFile: false, envDir: false, logLevel: 'silent',
    plugins: [{ name: 'soak', configurePreviewServer(server) { server.middlewares.use(inspect); } }],
    preview: { host: '127.0.0.1', port: 0, strictPort: true, proxy: { '/api': { target } } },
  });
  const baseURL = 'http://127.0.0.1:' + web.httpServer.address().port;
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ baseURL, viewport: { width: 1100, height: 720 },
    reducedMotion: 'reduce', serviceWorkers: 'block' });
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === baseURL) return route.continue();
    requests.errors++;
    return route.abort();
  });
  await run(page);
} finally {
  await browser?.close();
  await web?.close();
  if (api?.pid && api.exitCode === null && api.signalCode === null) {
    const stopped = once(api, 'exit');
    api.kill();
    await stopped;
  }
  rmSync(temporary, { recursive: true, force: true });
}
