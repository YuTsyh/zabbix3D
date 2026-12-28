// Run after building the frontend: node frontend/e2e/demo-smoke.mjs
// All writes and accounts belong to a fresh, disconnected temporary Demo Lab.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect as playwrightExpect } from '@playwright/test';
import { preview } from 'vite';
import { chooseLanguage } from './language.mjs';

const frontend = fileURLToPath(new URL('../', import.meta.url));

const evidenceRoot = process.env.TWIN_EVIDENCE_DIR?.trim();
function prepareEvidence(root) {
  const repo = fileURLToPath(new URL('../../', import.meta.url));
  const revision = ref => execFileSync('git', ['rev-parse', ref], { cwd: repo, encoding: 'utf8' }).trim();
  const commit = revision('HEAD');
  const tree = revision('HEAD^{tree}');
  const directory = resolve(root);
  mkdirSync(directory, { recursive: true });
  return { commit, tree, out: mkdtempSync(join(directory, commit.slice(0, 8) + '-')), images: [] };
}
const evidence = evidenceRoot ? prepareEvidence(evidenceRoot) : null;
if (evidence) console.log('Evidence:', evidence.out);
async function capture(page, name, action, criteria, wantsDialog = false, settleCamera = false) {
  if (!evidence) return;
  if (wantsDialog) {
    await page.waitForFunction(() => {
      const dialog = document.querySelector('dialog[open]');
      return dialog && Number(getComputedStyle(dialog).opacity) >= 0.99
        && dialog.getAnimations({subtree: true}).every(animation =>
          !Number.isFinite(animation.effect?.getComputedTiming().endTime) || animation.playState === 'finished');
    }, null, {timeout:15_000});
  }
  await page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  if (settleCamera) {
    // A selected heading updates before the WebGL camera flight completes.
    // Wait for real matching canvas pixels rather than faking a still camera.
    const scene = await page.locator('canvas[data-room-scene]').boundingBox();
    assert(scene && scene.width > 100 && scene.height > 100);
    // Read a small, fixed viewport patch for the timing check, never for
    // delivery. Unlike locator screenshots this does not auto-scroll while
    // waiting for the hardware/software compositor to settle.
    const clip = { x: Math.floor(scene.x + scene.width / 2 - 40),
      y: Math.floor(scene.y + scene.height / 2 - 40), width: 80, height: 80 };
    let previous, repeats = 0;
    await expect.poll(async () => {
      const frame = await page.screenshot({type: 'png', clip, timeout: 6_000});
      const hash = createHash('sha256').update(frame).digest('hex');
      repeats = hash === previous ? repeats + 1 : 0;
      previous = hash;
      return repeats;
    }, { intervals: [200], timeout: 20_000, message: '3D camera must settle before taking evidence' }).toBeGreaterThanOrEqual(2);
  }
  const size = page.viewportSize();
  const png = await page.screenshot({type:'png', timeout:45_000});
  assert.equal(png.readUInt32BE(16), size.width);
  assert.equal(png.readUInt32BE(20), size.height);
  const file = name + '.png';
  writeFileSync(join(evidence.out, file), png, { flag: 'wx' });
  evidence.images.push({ file, resolution: [size.width, size.height], action, criteria,
    sha256: createHash('sha256').update(png).digest('hex') });
}

const backend = fileURLToPath(new URL('../../backend/', import.meta.url));
assert(existsSync(join(frontend, 'dist/index.html')), 'Run npm run build --prefix frontend first');
const temporary = mkdtempSync(join(tmpdir(), 'zabbix3d-demo-'));
const username = 'demo-check';
const password = randomBytes(24).toString('hex');
const env = {
  PATH: process.env.PATH,
  HOME: temporary,
  NODE_ENV: 'test',
  // Both the app and Prisma import env.ts; NODE_ENV=test disables dotenv there.
  DATABASE_URL: 'file:' + join(temporary, 'inventory.sqlite'),
  TWIN_ENV_FILE: join(temporary, 'demo.env'),
  INITIAL_ADMIN_NAME: username,
  INITIAL_ADMIN_PASSWORD: password,
  ZABBIX_URL: '',
  ZABBIX_API_TOKEN: '',
};
let api, web, browser;
const received = [];
const model = createServer(async (request,response) => {
  let data = '';
  for await (const chunk of request) data += chunk;
  received.push(JSON.parse(data));
  response.setHeader('Content-Type','application/json');
  response.end(JSON.stringify({choices:[{message:{content:'[C1] Demo model · Compare VM and host memory utilization.'}}]}));
});
const failed = [];
const okay = (name) => console.log('PASS ' + name);
const timeout = 15_000;
const expect = playwrightExpect.configure({ timeout });

async function checkDaily(page, touch = false) {
  const daily = page.locator('[data-daily]');
  const device = page.locator('[data-queue-row]').filter({ hasText:'Demo Storage-B' });
  const activate = control => touch ? control.tap() : control.press('Enter');
  await expect(daily.locator('[data-source="demo"]')).toBeVisible();
  await expect(device).toBeVisible();
  const queue = page.locator('[data-queue]');
  const entries = queue.locator('[data-device]');
  const tab = key => daily.locator('[data-filter="' + key + '"]');
  await expect(queue).toHaveCount(1);
  await expect(tab('priority')).toHaveAttribute('aria-pressed','true');
  if (touch) {
    await daily.scrollIntoViewIfNeeded();
    const language = page.locator('[data-tour="header-lang"]');
    await expect(language).toBeVisible();
    const switchBox = await language.boundingBox();
    const toolbar = await page.locator('[data-tour="toolbar"]').boundingBox();
    assert(switchBox.y + switchBox.height <= toolbar.y + toolbar.height, 'Language switch must clear the device queue');
    await language.tap({ trial: true });
    await page.getByRole('button', {name:'全部收起'}).tap({ trial: true });
  }
  for (const key of ['priority','contracts','issues','all','attention']) {
    await activate(tab(key));
    await expect(daily.locator('[aria-pressed=true]')).toHaveCount(1);
    await expect(tab(key)).toHaveAttribute('aria-pressed','true');
    const total = Number(await tab(key).locator('strong').innerText());
    await expect(entries).toHaveCount(total);
    const ids = await entries.evaluateAll(nodes => nodes.map(node => node.dataset.device));
    assert.equal(new Set(ids).size,total);
    if (key === 'attention') assert.equal(total,2);
  }
  await expect(device).toHaveCount(1);
  if (!touch) {
    await device.locator('[data-device]').press('Enter');
    const next = page.getByRole('button',{ name:'下一台', exact:true });
    await next.press('Enter');
    await expect(page.locator('[data-tour=info-header] h4')).toHaveText('Demo Compute-A');
    await next.press('Enter');
    await expect(page.locator('[data-tour=info-header] h4')).toHaveText('Demo Storage-B');
    await page.locator('[data-tour=ops-back]').press('Enter');
    await expect(tab('attention')).toHaveAttribute('aria-pressed','true');
    await expect(device.locator('[data-device]')).toBeFocused();
  }
  const id = await device.getAttribute('data-queue-row');
  const report = page.waitForResponse(r => r.url().includes('/api/operations/capacity?'));
  await activate(device.locator('[data-pin-device]'));
  const response = await report;
  assert.equal(response.status(), 200);
  assert.deepEqual(JSON.parse(new URL(response.url()).searchParams.get('ids')), [id]);
  await activate(daily.locator('[data-daily-filter=capacity]'));
  await expect(device).toBeVisible();
  await expect(device).toContainText('95%');
  if (!touch) {
    await activate(device.locator('[data-queue-diagnose]'));
    const dialog = page.locator('dialog[data-tour=ops-dialog]');
    await expect(dialog.locator('[data-forecast=disk]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(device.locator('[data-queue-diagnose]')).toBeFocused();
    await page.reload();
    await expect(daily.locator('[data-daily-filter=pins]')).toContainText('1');
  }
  await activate(daily.locator('[data-daily-filter=pins]'));
  await expect(device.locator('[data-pin-device]')).toHaveAttribute('aria-pressed','true');
  await activate(device.locator('[data-device]'));
  await expect(page.getByRole('heading', { name:'Demo Storage-B', exact:true })).toBeVisible();
  await expect(page.locator('[data-pin-device]')).toHaveAttribute('aria-pressed','true');
  await activate(page.locator('[data-tour=ops-back]'));
  await expect(daily.locator('[data-daily-filter=pins]')).toHaveAttribute('aria-pressed','true');
  await activate(daily.locator('[data-daily-clear]'));
  await expect(daily.locator('[data-daily-filter=pins]')).toContainText('0');
  await expect(entries).toHaveCount(0);
  await activate(tab('priority'));
  await expect(device).toHaveCount(1);
  okay((touch ? 'touch' : 'keyboard') + ' unified queue, unique rows, pins, capacity, locate and clear');
}

async function checkRoomCapacity(page, touch = false) {
  const planner = page.locator('[data-room-capacity]');
  const activate = el => touch ? el.tap() : el.press('Enter');
  const toggle = planner.locator('[data-capacity-toggle]');
  const results = planner.locator('[data-capacity-rack]');
  const summary = planner.locator('[data-capacity-summary] dd');
  const units = planner.locator('[data-capacity-u]');
  const ports = planner.locator('[data-capacity-ports]');
  await activate(toggle);
  await expect(summary).toHaveText(['75U', '6U', '62']);
  await units.fill('7');
  await expect(results).toHaveCount(0);
  await units.fill('6');
  await ports.fill('21');
  await expect(results).toHaveCount(2);
  const first = results.filter({hasText:'Demo Rack A'});
  await expect(first).toContainText('U9–14');
  if (!touch) {
    const other = await page.context().newPage();
    try {
      await other.goto('/health');
      const edit = async id => other.evaluate(async wireId => {
        if (location.hostname !== '127.0.0.1') throw Error('Expected the isolated lab');
        const path = '/api/device-connections';
        if (wireId) return (await fetch(path + '/' + encodeURIComponent(wireId), {method:'DELETE'})).ok;
        const wires = await (await fetch(path)).json();
        const switches = wires.flatMap(w => [w.sourceDevice,w.targetDevice]);
        const sourceDeviceId = switches.find(d => d.name === 'Demo Switch-A').id;
        const targetDeviceId = switches.find(d => d.name === 'Demo Switch-C').id;
        const res = await fetch(path,{method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({sourceDeviceId,targetDeviceId,sourcePort:'Port 7',targetPort:'Port 7'})});
        if (!res.ok) throw Error('Demo connection failed ' + res.status);
        return (await res.json()).id;
      },id);
      const refresh = async () => {
        await page.bringToFront();
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      };
      const id = await edit(null);
      assert(id);
      await refresh();
      await expect(summary.last()).toHaveText('60');
      await expect(results).toHaveCount(0);
      await expect(ports).toBeFocused();
      assert.equal(await edit(id),true);
      await refresh();
      await expect(summary.last()).toHaveText('62');
      await expect(results).toHaveCount(2);
      await expect(ports).toBeFocused();
      okay('second tab connects and removes a wire, capacity refreshes without moving focus');
    } finally { await other.close(); }
  }
  await activate(first);
  const panel = page.locator('[data-tour=rack-panel]');
  await expect(panel.locator('select option:checked')).toHaveText('Demo Rack A');
  if (!touch) await expect(panel.locator('select')).toBeFocused();
  await activate(panel.locator('[data-tour=ops-back]'));
  await expect(units).toHaveValue('6');
  await expect(ports).toHaveValue('21');
  await expect(results).toHaveCount(2);
  if (!touch) await expect(first).toBeFocused();
  await activate(toggle);
  okay((touch?'touch':'keyboard') + ' room capacity, contiguous U, matching racks, locate and return');
}

async function checkRoomRestore(page) {
  const inventory = '**/api/rooms?view=dashboard*';
  const room = page.locator('[data-tour=toolbar-room] select').first();
  const saved = await room.inputValue();
  const alternate = 'alternate-room';
  let preferred = saved;
  await page.route(inventory, async route => {
    const response = await route.fetch({ headers:{...route.request().headers(), 'if-none-match':''} });
    const json = await response.json();
    if (json.rooms) {
      json.rooms.unshift({ ...json.rooms[0], id:alternate, name:'Alternate', racks:[], devices:[] });
      const scope = response.headers()['x-twin-workspace'];
      await page.evaluate(([scope, id]) => {
        const prefix = 'twin.workspace.v1.' + scope;
        localStorage.setItem(prefix + '.lastRoom', id);
        localStorage.setItem(prefix + '.room.' + JSON.stringify(id) + '.last', '3,4,5,1,2,3');
      }, [scope, preferred]);
    }
    await route.fulfill({ response, json });
  });
  await page.goto('/?restore=last');
  await expect(room.locator('option').first()).toHaveAttribute('value', alternate);
  await expect(room).toHaveValue(saved);
  const open = page.locator('[data-queue-row]').filter({hasText:'Demo Storage-B'}).locator('[data-device]');
  await open.press('Enter');
  await expect(page.locator('[data-tour=ops-back]')).toBeVisible();
  await room.selectOption(alternate);
  await expect(page.locator('[data-tour=ops-back]')).toHaveCount(0);
  await room.selectOption(saved);
  await open.press('Enter');
  await page.locator('[data-tour=ops-back]').press('Enter');
  await expect(page.locator('[data-device]').filter({hasText:'Demo Storage-B'}).first()).toBeFocused();
  okay('room switch cancels device selection and back restores the queue focus');
  preferred = alternate;
  await page.goto('/?restore=link#room=' + encodeURIComponent(saved));
  await expect(room).toHaveValue(saved);
  await page.unroute(inventory);
  okay('restore a non-default room and prefer an explicit link on reload');
}

async function checkTabReturn(page) {
  await page.clock.install();
  let hold;
  let holdRooms;
  let age = 0;
  let reads = 0;
  const inventory = '**/api/rooms?view=dashboard*';
  await page.route(inventory, async route => {
    if (holdRooms) await holdRooms;
    const response = await route.fetch({ headers:{...route.request().headers(), 'if-none-match':''} });
    const json = await response.json();
    const now = await page.evaluate(() => Date.now());
    for (const row of json.telemetry) {
      for (const host of row.metrics.linkedHosts) host.cachedAt = now;
    }
    await route.fulfill({ response, headers:{ ...response.headers(), date:new Date(now).toUTCString() }, json });
  });
  await page.route('**/api/sync/zabbix/status', async route => {
    reads++;
    if (hold) await hold;
    const serverTime = await page.evaluate(() => Date.now());
    await route.fulfill({ json: { configured:true, intervalSec:30, serverTime,
      lastSuccessAt:new Date(serverTime-age).toISOString(), lastError:null } });
  });
  await page.goto('/');
  const snapshot = page.locator('[data-tour=operations]');
  const warning = page.getByRole('alert').filter({hasText:/Zabbix data is over 90 seconds old/});
  const visible = value => page.evaluate(shown => {
    Object.defineProperty(document,'hidden',{configurable:true,value:!shown});
    document.dispatchEvent(new Event('visibilitychange'));
  },value);
  await expect(snapshot).toContainText('Zabbix sync');
  const alerts = page.locator('[data-daily-filter=attention] strong');
  await expect(alerts).toHaveText('2');
  const before = reads;
  const timestamp = await snapshot.getByText(/^Zabbix sync/).textContent();
  await visible(false);
  await page.clock.fastForward(120000);
  assert.equal(reads,before);
  let resume;
  hold = new Promise(resolve => { resume=resolve; });
  try {
    const roomsFirst = page.waitForResponse(inventory);
    await visible(true);
    await roomsFirst;
    await expect.poll(() => reads).toBe(before+1);
    assert.equal(await warning.count(),0,'A pending foreground check must not turn a fresh snapshot stale');
    await expect(snapshot).toContainText('Zabbix sync');
    await expect(alerts).toHaveText('2');
  } finally {
    const response = page.waitForResponse('**/api/sync/zabbix/status');
    resume();
    hold = undefined;
    await response;
  }
  await expect(snapshot).not.toContainText(timestamp);
  await expect(snapshot).toContainText('Zabbix sync');
  const updated = await snapshot.getByText(/^Zabbix sync/).textContent();
  await visible(false);
  await page.clock.fastForward(120000);
  holdRooms = new Promise(resolve => { resume=resolve; });
  const pending = page.waitForResponse(inventory);
  try {
    await visible(true);
    await expect(snapshot).not.toContainText(updated);
    await expect(alerts).toHaveText('2');
  } finally {
    resume();
    holdRooms = undefined;
    await pending;
  }
  await expect(alerts).toHaveText('2');
  okay('daily alerts stay visible whether inventory or sync status arrives first');
  age = 120000;
  await page.clock.fastForward(30000);
  await expect(warning).toBeVisible();
  await visible(false);
  age = 0;
  await visible(true);
  await expect(warning).toHaveCount(0);
  okay('tab return keeps the last snapshot until checked and still warns on confirmed stale data');
}
try {
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/setup.ts'], { cwd: backend, env, timeout: 60_000 });
  model.listen(0,'127.0.0.1');
  await once(model,'listening');
  env.LLM_ALLOWED_ORIGINS = 'http://127.0.0.1:'+model.address().port;
  env.COOKIE_SECRET = randomBytes(32).toString('hex');
  api = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
    import { buildApp } from './src/app.ts';
    import { prisma, resolveSqliteDatabaseUrl } from './src/prisma.ts';
    import { saveReplay } from './src/services/replay.ts';
    const app = await buildApp();
    const devices = await prisma.device.findMany({ select: { id:true, roomId:true, rack:{ select:{roomId:true} } } });
    const path = resolveSqliteDatabaseUrl().slice(5) + '.replay-offline.json';
    for (const [age,code] of [[600000,'O'],[300000,'C']]) {
      await saveReplay(path, { deviceIds: devices.map(d => d.id), roomIds: devices.map(d => d.rack?.roomId ?? d.roomId),
        at: Date.now() - age, states: code.repeat(devices.length) });
    }
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    process.send(address);
    process.on('disconnect', () => { void app.close(); });
  `], { cwd: backend, env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const target = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Demo API startup timed out')), timeout);
    api.once('error', err => { clearTimeout(timer); reject(err); });
    api.once('exit', code => { clearTimeout(timer); reject(new Error('Demo API stopped before ready: ' + code)); });
    api.once('message', url => { clearTimeout(timer); resolve(url); });
  });
  web = await preview({
    root: frontend, configFile: false, envDir: false,
    preview: { host: '127.0.0.1', port: 0, strictPort: true, proxy: { '/api': { target }, '/health': { target } } },
  });
  const baseURL = 'http://127.0.0.1:' + web.httpServer.address().port;
  const executablePath = process.env.TWIN_CHROMIUM_EXECUTABLE;
  browser = await chromium.launch({
    executablePath,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const measurements = [];
  async function assertViewport(page, width, phase) {
    const layout = await page.evaluate(() => ({ width: window.innerWidth, scrollWidth: document.documentElement.scrollWidth }));
    assert.equal(layout.width, width, phase + ': unexpected layout viewport');
    assert(layout.scrollWidth <= width + 1, phase + ': horizontal page overflow');
  }
  async function start(width, height, mobile = false) {
    const context = await browser.newContext({ baseURL, viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
      permissions: ['clipboard-read', 'clipboard-write'], serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === baseURL
      ? route.continue()
      : (failed.push('Unexpected external browser request'), route.abort()));
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    page.on('pageerror', e => failed.push(e.message));
    page.on('console', e => {
      if (e.type() === 'error' && !(e.location().url === baseURL + '/api/auth/me' && /status of 401\b/.test(e.text()))) {
        failed.push(e.text());
      }
    });
    const guest = page.waitForResponse(res => res.url() === baseURL + '/api/auth/me');
    await page.goto('/');
    assert.equal((await guest).status(), 401, 'A new browser must require sign-in');
    await expect(page.locator('#username')).toBeVisible();
    const language = page.locator('html');
    await chooseLanguage(page, 'zh');
    await expect(language).toHaveAttribute('lang', 'zh-Hant');
    if (mobile) await assertViewport(page, width, 'login');
    const [loginJs, loginCss] = await page.evaluate(() => ['.js', '.css'].map(ext =>
      performance.getEntriesByType('resource')
        .filter(r => new URL(r.name).pathname.endsWith(ext))
        .reduce((bytes, r) => bytes + r.decodedBodySize, 0)));
    assert(loginCss > 0 && loginCss <= 32 * 1024, 'Pre-sign-in CSS must be measurable and stay within 32 KiB');
    measurements.push(loginJs);
    console.log(`${width}px pre-sign-in JS: ${(loginJs / 1024).toFixed(1)} KiB, CSS: ${(loginCss / 1024).toFixed(1)} KiB`);
    await page.locator('#username').fill(username);
    await page.locator('#password').fill(password);
    await page.locator('button[type=submit]').click();
    const canvas = page.locator('canvas[data-room-scene]');
    await expect(canvas).toBeVisible({ timeout });
    const skip = page.locator('[data-tour=practice-exit]');
    await expect(skip).toBeVisible({ timeout });
    if (mobile) await skip.tap();
    else {
      // Move to the next control before the tour's deferred focus restoration runs.
      await skip.evaluate(async exit => {
        exit.click();
        await Promise.resolve();
        const target = document.querySelector('[data-capacity-toggle]');
        target?.focus();
        if (!target || document.activeElement !== target) throw Error('Capacity control not ready after tour');
        await new Promise(requestAnimationFrame);
      });
      await expect(page.locator('[data-capacity-toggle]')).toBeFocused();
    }
    await expect(mobile ? page.locator('[data-sheet-handle]') : page.getByText('維運總覽', { exact: true })).toBeVisible({ timeout });
    return { context, page, canvas };
  }
  const { context, page, canvas } = await start(1440, 950);
  okay('desktop login, first-run tour, Demo Lab and WebGL canvas');
  await checkDaily(page);
  await checkRoomCapacity(page);
  await capture(page, '01-desktop-overview', '登入隔離 Demo Lab，略過首次教學。', '實際 WebGL canvas 顯示，維運總覽與三座示範機櫃出現。');
  const heading = name => page.getByRole('heading', { name, exact: true });
  async function selectBySearch(target, name) {
    const search = target.getByRole('combobox').filter({ hasNot: target.locator('option') });
    await search.fill(name);
    await expect(target.getByRole('option', { name: new RegExp(name) })).toBeVisible();
    await search.press('ArrowDown');
    await search.press('Enter');
    await expect(target.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  const center = page.locator('[data-tour=ops-center]');
  const dialog = page.locator('dialog[data-tour=ops-dialog]');
  const diskEvent = dialog.locator('[data-event-row]').filter({ hasText: 'Disk space low' });
  await center.press('Enter');
  await expect(diskEvent).toContainText('Demo Storage-B');
  const eventSearch = dialog.getByRole('searchbox');
  await eventSearch.fill('disk space low');
  await expect(dialog.locator('[data-event-row]')).toHaveCount(1);
  await expect(diskEvent).toBeVisible();
  await eventSearch.clear();
  await dialog.getByRole('combobox').selectOption('recovered');
  await expect(dialog.locator('[data-event-row]')).toHaveCount(0);
  await dialog.getByRole('combobox').selectOption('all');
  await capture(page, '12-desktop-events', '鍵盤開啟事件中心。', '磁碟告警對應 Demo Storage-B。', true);
  await diskEvent.locator('[data-investigate]').press('Enter');
  const diagnosis = dialog.locator('[data-diagnosis]');
  await expect(diagnosis.locator('[data-lead="1"]')).toContainText('Disk space low');
  await expect(diagnosis.locator('[data-forecast=disk]')).toContainText('已達門檻');
  await expect(diagnosis.locator('[data-forecast=disk] svg')).toBeVisible();
  await expect(diagnosis.locator('[data-review=disabled]')).toBeVisible();
  await capture(page,'21-diagnosis','從磁碟告警開啟診斷。','顯示本機告警、三項趨勢與已達門檻，尚未啟用模型。',true);
  const configured = await page.request.put(baseURL+'/api/admin/assistant',{data:{
    endpoint:env.LLM_ALLOWED_ORIGINS+'/v1',model:'demo-review',enabled:true,maxTokens:512,
  }});
  assert.equal(configured.status(),200);
  const chooseDevice = diagnosis.locator('[data-diagnostic-device]');
  await chooseDevice.selectOption(await chooseDevice.locator('option').filter({hasText:'Demo Compute-A'}).getAttribute('value'));
  await expect(diagnosis.locator('[data-lead="1"]')).toContainText('High memory usage');
  await diagnosis.locator('[data-diagnostic-host]').selectOption('3');
  await expect(diagnosis.locator('[data-review=ready]')).toBeVisible();
  await diagnosis.locator('[data-review] summary').press('Enter');
  const contents = await diagnosis.locator('[data-review] pre').allTextContents();
  assert.equal(contents.length,2);
  assert.equal(JSON.parse(contents[1]).forecastSlot,3);
  assert.doesNotMatch(contents.join(' '),/Demo Compute|Demo-Queue|High memory usage|demo:/);
  assert.equal(received.length,0);
  await diagnosis.locator('[data-confirm]').click();
  await expect(diagnosis.locator('[data-review]')).toContainText('[C1] Demo model');
  assert.equal(received.length,1);
  assert.deepEqual(received[0].messages.map(item=>item.content),contents);
  await capture(page,'22-model-review','使用隔離測試模型解讀 VM 記憶體。','模型只收到使用者確認的預覽，模型答覆與本機證據分開。',true);
  const removed = await page.request.delete(baseURL+'/api/admin/assistant');
  assert.equal(removed.status(),200);
  assert.equal((await removed.json()).enabled,false);
  okay('local alert analysis, percentage history, VM scope and exact opt-in model preview');
  await dialog.locator('[data-section=health]').press('Enter');
  const scored = dialog.locator('[data-health-row][data-score]').first();
  await expect(scored).toBeVisible();
  const score = await scored.getAttribute('data-score');
  assert.match(score, /^(?:100|[1-9]?\d)$/);
  await expect(scored).toContainText(score);
  await capture(page, '13-desktop-health', '切至設備健康評分。', '設備清單可見健康分數。', true);
  await dialog.locator('[data-section=reports]').press('Enter');
  const report = dialog.locator('[data-report-view]');
  await expect(report).toContainText('日報');
  await dialog.locator('[data-period=week]').click();
  await expect(report).toContainText('週報');
  await expect(report).toContainText('告警');
  await capture(page, '14-desktop-report', '將巡檢日報切換至週報。', '週報顯示告警摘要並提供下載。', true);
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.locator('[data-download]').click()]);
  assert.match(download.suggestedFilename(), /\.txt$/i);
  const exported = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(await download.path()));
  assert.match(exported, /週報/);
  assert.match(exported, /告警/);
  assert.match(exported, /Demo Storage-B/);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(center).toBeFocused();
  okay('keyboard event review, health scores and weekly inspection text download');
  const analyze = page.locator('[data-tour=analysis-open]');
  const panel = page.locator('[data-analysis]');
  const writes = [];
  const record = request => {
    if (request.url().startsWith(baseURL + '/api/') && request.method() !== 'GET') writes.push(request.method());
  };
  page.on('request', record);
  const sceneId = await canvas.elementHandle();
  await analyze.press('Enter');
  await expect(panel.locator('[data-analysis-back]')).toBeFocused();
  await panel.locator('[data-metric=disk]').click();
  await expect(panel.locator('[data-reading]').first()).toContainText('%');
  await capture(page,'16-heat','選擇磁碟熱力圖。','3D 顏色對應用量百分比，缺值另列。',false,true);
  await panel.locator('[data-mode=fault]').click();
  const targetSelect = panel.locator('[data-target]');
  const switchId = await targetSelect.locator('option').filter({hasText:'Demo Switch-B'}).getAttribute('value');
  await targetSelect.selectOption(switchId);
  await expect(panel.locator('[data-reading]').first()).toContainText('模擬停機');
  await expect(panel.locator('[data-reading]').nth(1)).toBeVisible();
  await capture(page,'17-fault','模擬 Demo Switch-B 停機。','模擬目標、推算影響與線路限制清楚可見。');
  await panel.locator('[data-fault=cable]').click();
  await targetSelect.selectOption({index:1});
  await expect(panel.locator('[data-reading]').first()).toBeVisible();
  await expect(page.locator('[data-tour=viewport]')).toContainText('↔');
  await capture(page,'20-cable','選擇模擬中斷的纜線。','3D 標示靜態路徑和連線端點。');
  await panel.locator('[data-mode=replay]').press('Enter');
  const slider = panel.getByRole('slider');
  await expect(slider).toHaveAttribute('max','2');
  const pixels = async () => {
    const bounds = await canvas.boundingBox();
    const clip = {x:bounds.x+bounds.width*.2,y:bounds.y+bounds.height*.25,width:bounds.width*.6,height:bounds.height*.55};
    return createHash('sha256').update(await page.screenshot({clip})).digest('hex');
  };
  const green = await pixels();
  await slider.press('ArrowRight');
  await expect(panel.locator('[data-changed=true]').first()).toContainText('正常 → 嚴重');
  await expect.poll(pixels).not.toBe(green);
  await capture(page,'18-replay','用方向鍵前進一筆合成取樣。','示範機房的取樣狀態從正常變成嚴重。');
  await panel.locator('[data-play]').click();
  await expect(slider).toHaveValue('2');
  await expect(panel.locator('[data-play]')).toHaveAttribute('aria-pressed','false');
  for (const mode of ['heat','replay','fault','replay','heat']) await panel.locator('[data-mode='+mode+']').press('Enter');
  await expect(panel.locator('[data-reading]').first()).toContainText('%');
  await page.keyboard.press('Escape');
  await expect(analyze).toBeFocused();
  assert(await sceneId.evaluate(c => c === document.querySelector('canvas[data-room-scene]')));
  page.off('request',record);
  assert.deepEqual(writes,[], 'Analysis must never issue mutations');
  okay('heatmap, switch and cable simulation, real archive playback, keyboard and rapid switching reuse one WebGL scene without writes');
  const storage = page.getByRole('button', { name: /Demo Storage-B.*Disk space low/ });
  await expect(storage).toContainText('U5–8');
  await storage.click();
  await expect(heading('Demo Storage-B')).toBeVisible();
  await expect(page.locator('[data-tour=info-alerts]')).toContainText('Disk space low');
  await expect(page.getByRole('button', { name: '定位', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '定位', exact: true }).click();
  okay('storage incident locates the real Demo Rack B device');
  await capture(page, '02-desktop-alert-location', '從告警清單點 Demo Storage-B，再按定位。', 'B 櫃 U5–8，設備標題與磁碟空間告警吻合。', false, true);
  const cabling = page.locator('[data-tour=info-cabling]');
  await cabling.locator('summary').click();
  const remove = cabling.getByTitle('解除線路', {exact: true}).first();
  await remove.click();
  const approval = page.getByRole('dialog', { name: '解除這條線路？' });
  await expect(approval).toContainText('Demo Storage-B');
  await expect(approval).toContainText('↔');
  await expect(approval.getByRole('button', {name:'取消'})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(approval).toHaveCount(0);
  await expect(remove).toBeVisible();
  await cabling.locator('summary').click();
  okay('disconnect identifies the cable and Escape cancels inside the dashboard');
  await page.getByRole('button', { name: '← 總覽' }).click();
  await page.getByRole('button', { name: /Demo Compute-A.*High memory/ }).click();
  await expect(heading('Demo Compute-A')).toBeVisible();
  const directDiagnosis = page.locator('[data-tour=device-diagnosis]');
  await directDiagnosis.press('Enter');
  await expect(dialog.locator('[data-section=diagnosis]')).toHaveAttribute('aria-pressed','true');
  await expect(diagnosis.locator('[data-diagnostic-device] option:checked')).toContainText('Demo Compute-A');
  await expect(diagnosis.locator('[data-lead="1"]')).toContainText('High memory usage');
  await capture(page,'24-direct-diagnosis','從設備詳情按 Enter 開啟 AI 診斷。','直接選取目前設備並列出 VM 的記憶體告警。',true);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(directDiagnosis).toBeFocused();
  await expect(heading('Demo Compute-A')).toBeVisible();
  okay('device diagnosis skips the event list and restores focus and selection');
  await page.getByRole('button', { name: /^虛擬機\s*3$/ }).click();
  const queue = page.locator('[data-section]').filter({ has: page.getByRole('button', { name: /Demo-Queue/ }) });
  await queue.getByRole('button', { name: /^記憶體.*查看趨勢/ }).click();
  const chart = page.getByRole('region', { name: '歷史趨勢' });
  await expect(chart.getByRole('slider', { name: '歷史取樣點' })).toBeVisible();
  assert(Number(await chart.getByRole('slider').getAttribute('aria-valuemax')) > 1);
  await capture(page, '03-desktop-vm-memory-history', '展開 Demo Compute-A 的 Demo-Queue，點記憶體趨勢。', '歷史趨勢可見，具有多個取樣點；不是空圖。', true);
  await page.keyboard.press('Escape');
  await expect(chart).toHaveCount(0);
  okay('VM memory trend renders real multi-point Demo Lab history and Escape closes it');
  // The same original labels occur on different hosts. Keep VM aliases isolated.
  for (const [metric, label, name] of [
    ['disk', '磁碟別名', '佇列資料區'], ['netIn', '介面別名', '佇列上行'],
  ]) {
    const selectInterface = async dialog => {
      if (metric !== 'netIn') return;
      await expect(dialog.getByRole('button', { name: '合計', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await dialog.getByRole('group', { name: '網路介面' }).getByRole('button', { name: /^eth0\b/ }).click();
    };
    const open = async () => {
      await queue.locator('[data-usage=' + metric + ']').click();
      await expect(chart.getByRole('slider')).toBeVisible();
      return page.getByRole('dialog');
    };
    const dialog = await open();
    await selectInterface(dialog);
    await dialog.getByRole('button', { name: /^更名/ }).click();
    await dialog.getByRole('textbox', { name: label }).fill(name);
    await dialog.getByRole('button', { name: '儲存', exact: true }).click();
    await expect(dialog.getByText('已儲存別名')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(chart).toHaveCount(0);
    await open();
    await expect(dialog.getByRole('group').getByText(name, { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(chart).toHaveCount(0);
    await page.locator('[data-tour=info-metrics] [data-usage=' + metric + ']').click();
    await selectInterface(dialog);
    await expect(dialog.getByRole('button', { name: /^更名/ })).toBeVisible();
    await expect(dialog.getByText(name, { exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(chart).toHaveCount(0);
  }
  okay('VM disk and network aliases persist without renaming the primary host');
  const metricsDialog = page.getByRole('dialog', { name: /Zabbix 監控項目/ });
  async function showPrimary() {
    await page.locator('[data-tour=info-items]').click();
    await expect(metricsDialog).toBeVisible();
  }
  async function showVm() {
    await page.getByRole('button', { name: /^虛擬機\s*3$/ }).click();
    await queue.locator('[data-tour=vm-row]').click();
  }
  async function writePin(button, endpoint) {
    let patchSeen = false;
    const response = page.waitForResponse(res => {
      const match = res.request().method() === 'PATCH' && new URL(res.url()).pathname.endsWith(endpoint);
      if (match) patchSeen = true;
      return match;
    });
    const refresh = page.waitForResponse(res => patchSeen && res.request().method() === 'GET'
      && new URL(res.url()).pathname === '/api/rooms');
    await button.click();
    assert.equal((await response).status(), 200, endpoint + ' should be saved by the real API');
    const refreshed = await refresh;
    assert([200, 304].includes(refreshed.status()), endpoint + ' should refresh rooms');
    // A conditional 304 has no body and some Chromium versions never deliver
    // a loadingFinished event for it. A 200 body must still be complete.
    if (refreshed.status() === 200) {
      let timer;
      try {
        const deadline = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Rooms body timed out')), timeout);
        });
        assert.equal(await Promise.race([refreshed.finished(), deadline]), null, 'Rooms body did not finish');
      } finally { clearTimeout(timer); }
    }
  }
  async function reloadWithoutBrowserPinCache() {
    await page.evaluate(() => {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('pinnedKeys_') || key.startsWith('vmPinnedKeys_')) localStorage.removeItem(key);
      }
    });
    await page.reload();
    await selectBySearch(page, 'Demo Compute-A');
  }
  await showPrimary();
  const mainPinFirst = metricsDialog.locator('[data-tour=metric-star]').first();
  await expect(mainPinFirst).toHaveAttribute('aria-pressed', 'false');
  const mainPinName = await mainPinFirst.getAttribute('aria-label');
  assert(mainPinName);
  const mainPin = metricsDialog.getByRole('button', { name: mainPinName, exact: true });
  await writePin(mainPin, '/pinned-metrics');
  await expect(mainPin).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');

  const vmItems = queue.locator('[data-tour=vm-detail]');
  await queue.locator('[data-tour=vm-row]').click();
  await vmItems.click();
  const vmPinFirst = queue.getByRole('button', { name: /^釘選 / }).first();
  await expect(vmPinFirst).toHaveAttribute('aria-pressed', 'false');
  const vmPinName = await vmPinFirst.getAttribute('aria-label');
  assert(vmPinName);
  const vmPin = queue.getByRole('button', { name: vmPinName, exact: true });
  await writePin(vmPin, '/vm-pins');
  await expect(vmPin).toHaveAttribute('aria-pressed', 'true');

  await reloadWithoutBrowserPinCache();
  await expect(page.getByRole('region', { name: '釘選項目' })).toContainText(mainPinName.slice('釘選 '.length));
  await showPrimary();
  await expect(mainPin).toHaveAttribute('aria-pressed', 'true');
  await writePin(mainPin, '/pinned-metrics');
  await expect(mainPin).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await showVm();
  // The persisted pin is shown without reopening the VM item list.
  await expect(vmPin).toHaveAttribute('aria-pressed', 'true');
  await writePin(vmPin, '/vm-pins');
  await expect(vmPin).toHaveCount(0);

  await reloadWithoutBrowserPinCache();
  await expect(page.getByRole('region', { name: '釘選項目' })).toHaveCount(0);
  await showPrimary();
  await expect(mainPin).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await showVm();
  await expect(vmPin).toHaveCount(0);
  await vmItems.click();
  await expect(vmPin).toHaveAttribute('aria-pressed', 'false');
  okay('primary and VM pin/unpin persist across reload without browser-only pin cache');

  const mapSearch = page.getByRole('combobox', { name: /搜尋設備/ });
  const previousSelection = await page.locator('[data-tour=info-header] h4').allTextContents();
  await mapSearch.fill('Demo Switch-B');
  await expect(page.getByRole('button', {name:'2D 線路圖 · Demo Switch-B'})).toBeVisible();
  const quickTimer = performance.now();
  await mapSearch.press('Shift+Enter');
  const quickMap = page.getByRole('dialog', {name:'2D 連接圖'});
  await expect(quickMap).toContainText('7 條線路');
  console.log('Direct topology (driver to visible links): ' + (performance.now() - quickTimer).toFixed(1) + ' ms');
  assert.deepEqual(await page.locator('[data-tour=info-header] h4').allTextContents(), previousSelection);
  await capture(page,'10-desktop-direct-topology','搜尋 Demo Switch-B，按 Shift+Enter 直開。','七條線正確，不改背後設備選取。',true);
  await page.keyboard.press('Escape');
  await expect(quickMap).not.toBeVisible();
  await expect(mapSearch).toBeFocused();
  await mapSearch.press('Escape');
  await expect(mapSearch).toHaveValue('');
  okay('direct keyboard topology keeps previous 3D selection and restores focus');
  // The retained workflow can locate the map origin, including if it was
  // already selected before entering the modal. The search trigger is gone.
  for (let i=0; i<2; i++) {
    await mapSearch.fill('Demo Switch-B');
    await expect(page.getByRole('option', {name:/Demo Switch-B/})).toBeVisible();
    await mapSearch.press('Shift+Enter');
    await expect(quickMap).toContainText('7 條線路');
    await quickMap.getByRole('button', {name:'3D 定位', exact:true}).click();
    await expect(quickMap).not.toBeVisible();
    await expect(page.locator('[data-tour=info-header] h4')).toHaveText('Demo Switch-B');
    await expect(page.locator('[data-tour=info-header] h4')).toBeFocused();
  }
  okay('direct topology can explicitly locate in 3D, including the existing selection');
  await selectBySearch(page, 'Demo Switch-B');
  await page.getByRole('button', { name: '2D 線路圖' }).click();
  const wires = page.getByRole('dialog', { name: '2D 連接圖' });
  await expect(wires).toBeVisible();
  await expect(wires).toContainText('7 條線路');
  await expect(wires).toContainText('供電來源');
  await expect(wires).toContainText('Demo Power 1');
  await capture(page, '04-desktop-keyboard-search-topology', '用鍵盤搜尋並選取 Demo Switch-B，開啟 2D 線路圖。', '找到 7 條線，供電來源 Demo Power 1 清楚顯示。', true);
  const listMode = wires.getByRole('button', { name: '清單顯示' });
  const graph = wires.locator('[data-tour=graph]');
  await expect(listMode).toHaveAttribute('aria-pressed', 'false');
  await wires.getByRole('button', {name:'縮小線路圖'}).click();
  await expect(graph).toContainText('圖中 17 台');
  await expect(graph.locator('svg path')).toHaveCount(29);
  await expect(graph.locator('small')).toHaveCount(0);
  await wires.getByRole('button', {name:'重設線路圖'}).click();
  await expect(graph.locator('svg path')).toHaveCount(7);
  await listMode.click();
  await expect(listMode).toHaveAttribute('aria-pressed', 'true');
  await expect(graph).toHaveAttribute('data-list', 'true');
  await page.setViewportSize({ width: 800, height: 950 });
  await expect(wires).toBeVisible();
  await expect(graph).toHaveAttribute('data-list', 'true');
  await page.setViewportSize({ width: 1440, height: 950 });
  await expect(graph).toHaveAttribute('data-list', 'true');

  const network = wires.getByRole('button', { name: '網路', exact: true });
  await network.click();
  await expect(wires).toContainText('6 條線路');
  await wires.getByRole('button', { name: '影響預覽' }).click();
  const impacts = wires.locator('[data-tour=impact-results]');
  await expect(impacts.getByRole('heading', { name: /假設此設備離線.*Demo Switch-B/ })).toBeVisible();
  await expect(impacts).toContainText('未驗證實際備援、路由或服務狀態');
  const sections = impacts.getByRole('button', { name: /移除此節點後的網路分區/ });
  await expect(sections).toContainText('6');
  await sections.press('Enter');
  // The A and C partitions both have five devices. Their ordinal can differ
  // on a fresh seed, so anchor the check to members rather than row order.
  const candidates = impacts.getByRole('button', { name: /^分區 \d+ · 5 台設備$/ });
  await expect(candidates).toHaveCount(2);
  const firstMember = impacts.getByRole('button', { name: 'Demo Switch-A', exact: true });
  let groupName;
  for (const button of await candidates.all()) {
    await button.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    if (await firstMember.count()) { groupName = (await button.textContent()).match(/分區 \d+ · 5 台設備/)?.[0]; break; }
    await button.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
  }
  assert(groupName, 'No five-device partition containing Demo Switch-A');
  const group = impacts.getByRole('button', { name: groupName, exact: true });
  for (const name of ['Demo Switch-A', 'Demo Compute-A', 'Demo API-A', 'Demo Worker-A', 'Demo Storage-A']) {
    await expect(impacts.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await firstMember.press('Enter');
  const peerHeading = wires.getByRole('heading', { name: 'Demo Switch-A', exact: true });
  await expect(peerHeading).toBeFocused();
  await wires.getByRole('button', { name: '← 上一台' }).press('Enter');
  await expect(network).toHaveAttribute('aria-pressed', 'true');
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await expect(firstMember).toBeFocused();
  await expect(listMode).toHaveAttribute('aria-pressed', 'true');
  await capture(page, '08-desktop-topology-impact-group', '以鍵盤進入含 Demo Switch-A 的分區，再回上一台。', '回到 Demo Switch-B，保留網路篩選、清單、展開的分區，焦點回到原設備按鈕。', true);
  await page.keyboard.press('Escape');
  await expect(wires).not.toBeVisible();
  await page.getByRole('button', { name: '2D 線路圖' }).click();
  await graph.getByRole('button', { name: /Demo Storage-B/ }).press('Enter');
  await wires.getByRole('button', { name: '3D 定位' }).press('Enter');
  await expect(wires).not.toBeVisible();
  await expect(heading('Demo Storage-B')).toBeFocused();
  await capture(page, '09-desktop-topology-locate-focus', '由 Demo Switch-B 的 2D 接線圖追到 Demo Storage-B，使用 3D 定位。', '對話框關閉，3D 選中 Demo Storage-B，鍵盤焦點回到設備標題。', false, true);
  okay('2D map list survives viewport changes; keyboard peer tracing restores context and 3D focus');
  await selectBySearch(page, 'Demo API-C');
  const contract = page.getByRole('button', { name: /^合約資訊/ });
  await expect(contract).toContainText(/\d+ 天/);
  const saveContract = page.getByRole('button', { name: '儲存合約' });
  await expect(saveContract).toBeVisible();
  await contract.click();
  await expect(contract).toHaveAttribute('aria-expanded', 'false');
  await contract.click();
  await expect(saveContract).toBeVisible();
  okay('contract reminder and contract detail');
  await chooseLanguage(page, 'en');
  await expect(heading('DC Monitor')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByText('Contract information')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('[data-tour=header-theme]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(canvas).toBeVisible();
  const camera = page.getByRole('button', { name: /^Default view\./ });
  await camera.press('Shift+F10');
  const views = page.getByRole('dialog', { name: 'Views' });
  await views.getByRole('button', { name: 'Copy view link' }).click();
  await expect(views.getByRole('status')).toContainText('Copied');
  const shareBefore = await page.evaluate(() => navigator.clipboard.readText());
  assert(new URL(shareBefore).hash.includes('view='));
  await page.keyboard.press('Escape');
  await expect(views).not.toBeVisible();
  const bounds = await canvas.boundingBox();
  assert(bounds && bounds.width > 200 && bounds.height > 180);
  const centerX = bounds.x + bounds.width * 0.55;
  const centerY = bounds.y + bounds.height * 0.55;
  await page.mouse.move(centerX, centerY);
  await page.mouse.down();
  await page.mouse.move(centerX + 95, centerY - 70, { steps: 9 });
  await page.mouse.up();
  await camera.click({ button: 'right' });
  await views.getByRole('button', { name: 'Copy view link' }).click();
  await expect(views.getByRole('status')).toContainText('Copied');
  const shareAfter = await page.evaluate(() => navigator.clipboard.readText());
  assert.notEqual(new URL(shareAfter).hash, new URL(shareBefore).hash, '3D drag must change serialized camera');
  assert.equal(new URLSearchParams(new URL(shareBefore).hash.slice(1)).get('device'),
    new URLSearchParams(new URL(shareAfter).hash.slice(1)).get('device'), '3D drag must not change device selection');
  await page.goto(shareAfter);
  await page.reload();
  await expect(heading('Demo API-C')).toBeVisible();
  await expect(heading('DC Monitor')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  okay('English and light theme survive reload; 3D orbit changes the shareable camera without changing selection');
  await capture(page, '05-desktop-light-shared-camera', '切英文、亮色，拖曳 3D 再以複製的定位連結重新載入。', '選取 Demo API-C，視角序列已變且還原同設備；英文與亮色保存。', false, true);
  await page.keyboard.press('Control+Shift+F8');
  await expect(page.locator('#system-log')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#system-log')).not.toBeVisible();
  const lamp = page.locator('[data-tour=header-theme]');
  await lamp.press('Enter');
  assert.equal(await lamp.getAttribute('aria-pressed'), 'false');
  await lamp.press('Space');
  assert.equal(await lamp.getAttribute('aria-pressed'), 'true');
  const admin = page.locator('[data-tour=admin-toggle]');
  await admin.press('Enter');
  assert.equal(await admin.getAttribute('aria-expanded'), 'true');
  await admin.press('Enter');
  assert.equal(await admin.getAttribute('aria-expanded'), 'false');
  await expect(canvas).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('[data-tour=ops-back]').click();
  await center.click();
  await expect(dialog.locator('[data-section=health]')).toContainText(/health/i);
  await expect(dialog.locator('[data-section=events]')).toContainText(/alert|event/i);
  await dialog.locator('[data-section=diagnosis]').click();
  await expect(diagnosis.locator('[data-forecasts]')).toContainText('Anomaly forecast');
  await expect(diagnosis.locator('[data-review=disabled]')).toBeVisible();
  await dialog.locator('[data-section=events]').click();
  await diskEvent.locator('[data-locate]').press('Enter');
  await expect(dialog).not.toBeVisible();
  await expect(heading('Demo Storage-B')).toBeVisible();
  await expect(page.locator('[data-tour=info-alerts]')).toContainText('Disk space low');
  okay('English alert opens the matching device in reduced motion');
  await selectBySearch(page, 'Demo Switch-A');
  await selectBySearch(page, 'Demo Storage-B');
  await expect(heading('Demo Storage-B')).toBeVisible();
  await expect(canvas).toBeVisible();
  okay('admin log, keyboard theme and admin toggles, reduced-motion 3D selection');
  await checkRoomRestore(page);
  await checkTabReturn(page);
  await context.close();

  const { page: mobile, canvas: smallCanvas } = await start(390, 844, true);
  await smallCanvas.scrollIntoViewIfNeeded();
  await capture(mobile, '06-mobile-3d-overview', '以 390×844 觸控 viewport 登入，捲至互動 3D。', '實際 WebGL canvas 可見；頁面不超出 390px。');
  const dashboard = mobile.locator('[data-dashboard]');
  await expect(dashboard).toHaveAttribute('data-sheet', 'peek');
  const roomSize = await smallCanvas.boundingBox();
  assert(roomSize.height >= 844 * .8, 'Default phone view should prioritize the room');
  await mobile.getByRole('button', { name: '平移', exact: true }).tap();
  await expect(mobile.getByRole('button', { name: '平移', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await mobile.getByRole('button', { name: '放大', exact: true }).tap();
  await mobile.getByRole('button', { name: '全部收起' }).tap();
  await expect(dashboard).toHaveAttribute('data-mobile', 'focus');
  await expect.poll(async () => (await smallCanvas.boundingBox()).height).toBeGreaterThan(roomSize.height);
  await mobile.getByRole('button', { name: '恢復面板' }).tap();
  const touch = await mobile.context().newCDPSession(mobile);
  const handle = mobile.locator('[data-sheet-handle]');
  const edge = await handle.boundingBox();
  const touchAt = (type,dy) => touch.send('Input.dispatchTouchEvent', {
    type, touchPoints:dy === undefined ? [] : [{x:105,y:edge.y+20+dy}],
  });
  const buffer = () => smallCanvas.evaluate(c => [c.width,c.height]);
  const beforeDrag = await buffer();
  await touchAt('touchStart',0);
  for (const offset of [-80,-295,-240]) {
    await touchAt('touchMove',offset);
    await expect.poll(async () => Math.abs((await handle.boundingBox()).y - edge.y - offset)).toBeLessThan(3);
    assert.deepEqual(await buffer(),beforeDrag,'Dragging should not resize WebGL');
  }
  await mobile.waitForTimeout(110); // stationary release should select the nearest stop
  await touchAt('touchEnd');
  await expect(dashboard).toHaveAttribute('data-sheet','half');
  await expect(mobile.locator('[data-tour=operations]')).toBeVisible();
  await checkDaily(mobile, true);
  await checkRoomCapacity(mobile, true);
  await mobile.getByRole('button', { name: '展開詳細資訊' }).tap();
  await expect(dashboard).toHaveAttribute('data-sheet', 'full');
  await mobile.locator('[data-tour=ops-center]').tap();
  const mobileCenter = mobile.locator('dialog[data-tour=ops-dialog]');
  await expect(mobileCenter.locator('[data-event-row]').filter({ hasText: 'Disk space low' })).toContainText('Demo Storage-B');
  await mobileCenter.locator('[data-section=diagnosis]').tap();
  const mobileDiagnosis = mobileCenter.locator('[data-diagnosis]');
  await expect(mobileDiagnosis.locator('[data-lead="1"]')).toContainText('Disk space low');
  await mobileDiagnosis.locator('[data-forecast=disk]').scrollIntoViewIfNeeded();
  assert(await mobileDiagnosis.evaluate(node => node.scrollWidth <= node.clientWidth+1));
  await assertViewport(mobile,390,'AI diagnosis');
  await capture(mobile,'23-mobile-forecast','手機查看資源趨勢。','顯示趨勢圖與門檻，無水平溢出。',true);
  assert.equal(received.length,1);
  await mobileCenter.locator('[data-section=health]').tap();
  await expect(mobileCenter.locator('[data-health-row][data-score]').first()).toBeVisible();
  await mobileCenter.locator('[data-section=reports]').tap();
  await expect(mobileCenter.locator('[data-report-view]')).toContainText('告警');
  await assertViewport(mobile, 390, 'inspection report');
  await capture(mobile, '15-mobile-report', '觸控切換事件、評分、巡檢報告。', '390px 寬度可見告警摘要及巡檢報告。', true);
  await mobileCenter.getByRole('button', { name: /關閉|Close/i }).tap();
  await expect(mobileCenter).not.toBeVisible();
  await expect(dashboard).toHaveAttribute('data-sheet', 'full');
  okay('390px touch events, health and inspection report preserve the open sheet');
  await mobile.emulateMedia({reducedMotion:'reduce'});
  await mobile.locator('[data-tour=analysis-open]').tap();
  const phoneAnalysis = mobile.locator('[data-analysis]');
  await expect(phoneAnalysis.locator('[data-reading]').first()).toBeVisible();
  await phoneAnalysis.locator('[data-mode=fault]').tap();
  await phoneAnalysis.locator('[data-mode=replay]').tap();
  await expect(phoneAnalysis.getByRole('slider')).toBeEnabled();
  await assertViewport(mobile,390,'replay');
  await capture(mobile,'19-mobile-replay','觸控切換至歷史回放。','減少動態效果下，控制列與 3D 畫面可同時操作。');
  await phoneAnalysis.locator('[data-analysis-back]').tap();
  await expect(dashboard).toHaveAttribute('data-sheet','half');
  await mobile.getByRole('button', { name: '展開詳細資訊' }).tap();
  await mobile.emulateMedia({reducedMotion:'no-preference'});
  okay('390px reduced-motion analysis and return to live');
  await mobile.getByRole('button', { name: '全部收起' }).tap();
  await expect(smallCanvas).toBeVisible();
  await mobile.getByRole('button', { name: '恢復面板' }).tap();
  await expect(dashboard).toHaveAttribute('data-sheet', 'full');
  await mobile.getByRole('button', { name: /收起資訊/ }).tap();
  await expect(dashboard).toHaveAttribute('data-sheet', 'peek');
  okay('compact phone controls and resizable details preserve the room');
  await mobile.getByRole('combobox', {name:/搜尋設備/}).fill('Demo Switch-B');
  const mobileTrigger = mobile.getByRole('button',{name:'2D 線路圖 · Demo Switch-B'});
  const touchTarget = await mobileTrigger.boundingBox();
  const touchSearch = await mobile.getByRole('combobox', {name:/搜尋設備/}).boundingBox();
  assert(touchTarget && touchTarget.width >= 44 && touchTarget.height >= 44, 'Direct topology touch target must be at least 44 CSS px');
  assert(touchSearch && touchTarget.y >= touchSearch.y && touchTarget.y + touchTarget.height <= touchSearch.y + touchSearch.height, 'Direct topology touch target must stay inside the search row');
  await mobileTrigger.tap();
  const mobileQuick = mobile.getByRole('dialog', {name:'2D 連接圖'});
  await expect(mobileQuick).toContainText('7 條線路');
  await capture(mobile,'11-mobile-direct-topology','觸控搜尋及點按 2D。','從搜尋直開七條線。',true);
  await mobileQuick.getByRole('button',{name:/^(Esc|關閉|Close)(?:\s|$)/}).tap();
  await expect(mobileQuick).not.toBeVisible();
  await expect(mobile.getByRole('button',{name:'2D 線路圖 · Demo Switch-B'})).toBeFocused();
  await assertViewport(mobile, 390, 'direct topology');
  await selectBySearch(mobile, 'Demo Switch-B');
  await expect(dashboard).toHaveAttribute('data-sheet', 'half');
  await mobile.getByRole('button', { name: '2D 線路圖' }).tap();
  const mobileWires = mobile.getByRole('dialog', { name: '2D 連接圖' });
  await expect(mobileWires).toBeVisible();
  await capture(mobile, '07-mobile-topology', '觸控打開 Demo Switch-B 的 2D 線路圖。', '視窗內展示接線圖且可觸控關閉；底層機房不被改動。', true);
  await mobileWires.getByRole('button', { name: /^(Esc|關閉|Close)(?:\s|$)/ }).tap();
  await expect(mobileWires).not.toBeVisible();
  await expect(smallCanvas).toBeVisible();
  await assertViewport(mobile, 390, 'dashboard');
  await mobile.getByRole('button', { name: '機房與工具' }).tap();
  await mobile.getByRole('button', { name: '登出' }).tap();
  await expect(mobile.locator('#username')).toBeVisible();
  okay('390px mobile touch map and logout');
  assert.deepEqual(failed, [], 'Unexpected browser errors');
  assert(measurements.every(bytes => bytes > 0 && bytes <= 350 * 1024),
    'Pre-sign-in JS must be measurable and must not exceed 350 KiB decoded');
  okay('no unexpected browser errors; login footprint within budget');
  if (evidence) {
    writeFileSync(join(evidence.out, 'manifest.json'), JSON.stringify({
      commit: evidence.commit, tree: evidence.tree, capturedAt: new Date().toISOString(),
      environment: { browser: 'Chromium ' + browser.version(), graphics: 'software WebGL / SwiftShader',
        renderer: 'production frontend build', data: 'local isolated Fastify and SQLite Demo Lab' },
      result: 'PASS', measurements, screenshots: evidence.images,
    }, null, 2) + '\n', { flag: 'wx' });
    console.log('PASS verified screenshot collection:', evidence.images.length);
  }
} finally {
  model.close();
  await browser?.close();
  await web?.close();
  if (api && api.exitCode === null && api.signalCode === null) {
    const exited = once(api, 'exit');
    api.kill();
    await exited;
  }
  rmSync(temporary, { recursive: true, force: true });
}
