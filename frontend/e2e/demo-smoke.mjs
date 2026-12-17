// Run after building the frontend: node frontend/e2e/demo-smoke.mjs
// All writes and accounts belong to a fresh, disconnected temporary Demo Lab.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect as playwrightExpect } from '@playwright/test';
import { preview } from 'vite';

const frontend = fileURLToPath(new URL('../', import.meta.url));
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
const failed = [];
const okay = (name) => console.log('PASS ' + name);
const timeout = 15_000;
const expect = playwrightExpect.configure({ timeout });
try {
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/setup.ts'], { cwd: backend, env, timeout: 60_000 });
  api = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
    import { buildApp } from './src/app.ts';
    const app = await buildApp();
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
    const selectZh = page.getByRole('button', { name: '切換為繁體中文' });
    if (await selectZh.isVisible()) await selectZh.click();
    await expect(language).toHaveAttribute('lang', 'zh-Hant');
    if (mobile) await assertViewport(page, width, 'login');
    const loginJs = await page.evaluate(() => performance.getEntriesByType('resource')
      .filter(r => new URL(r.name).pathname.endsWith('.js'))
      .reduce((bytes, r) => bytes + r.decodedBodySize, 0));
    measurements.push(loginJs);
    console.log(`${width}px pre-sign-in JS: ${(loginJs / 1024).toFixed(1)} KiB`);
    await page.locator('#username').fill(username);
    await page.locator('#password').fill(password);
    await page.locator('button[type=submit]').click();
    const canvas = page.locator('canvas[data-room-scene]');
    await expect(canvas).toBeVisible({ timeout });
    const skip = page.locator('[data-tour=practice-exit]');
    await expect(skip).toBeVisible({ timeout });
    await skip.click();
    await expect(page.getByText('維運總覽', { exact: true })).toBeVisible({ timeout });
    return { context, page, canvas };
  }
  const { context, page, canvas } = await start(1440, 950);
  okay('desktop login, first-run tour, Demo Lab and WebGL canvas');
  const heading = name => page.getByRole('heading', { name, exact: true });
  async function selectBySearch(target, name) {
    const search = target.getByRole('combobox').filter({ hasNot: target.locator('option') });
    await search.fill(name);
    await expect(target.getByRole('option', { name: new RegExp(name) })).toBeVisible();
    await search.press('ArrowDown');
    await search.press('Enter');
    await expect(target.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  const storage = page.getByRole('button', { name: /Demo Storage-B.*Disk space low/ });
  await expect(storage).toContainText('U5–8');
  await storage.click();
  await expect(heading('Demo Storage-B')).toBeVisible();
  await expect(page.locator('[data-tour=info-alerts]')).toContainText('Disk space low');
  await expect(page.getByRole('button', { name: '定位', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '定位', exact: true }).click();
  okay('storage incident locates the real Demo Rack B device');
  await page.getByRole('button', { name: '← 總覽' }).click();
  await page.getByRole('button', { name: /Demo Compute-A.*High memory/ }).click();
  await expect(heading('Demo Compute-A')).toBeVisible();
  await page.getByRole('button', { name: /^虛擬機\s*3$/ }).click();
  const queue = page.locator('[data-section]').filter({ has: page.getByRole('button', { name: /Demo-Queue/ }) });
  await queue.getByRole('button', { name: /^記憶體.*查看趨勢/ }).click();
  const chart = page.getByRole('region', { name: '歷史趨勢' });
  await expect(chart.getByRole('slider', { name: '歷史取樣點' })).toBeVisible();
  assert(Number(await chart.getByRole('slider').getAttribute('aria-valuemax')) > 1);
  await page.keyboard.press('Escape');
  await expect(chart).toHaveCount(0);
  okay('VM memory trend renders real multi-point Demo Lab history and Escape closes it');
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

  await selectBySearch(page, 'Demo Switch-B');
  await page.getByRole('button', { name: '2D 線路圖' }).click();
  const wires = page.getByRole('dialog', { name: '2D 連接圖' });
  await expect(wires).toBeVisible();
  await expect(wires).toContainText('7 條線路');
  await expect(wires).toContainText('供電來源');
  await expect(wires).toContainText('Demo Power 1');
  await wires.getByRole('button', { name: '影響預覽' }).click();
  await expect(wires).toContainText(/Demo.+Switch/);
  await page.keyboard.press('Escape');
  await expect(wires).not.toBeVisible();
  okay('keyboard device search opens cabling map');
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
  await page.getByRole('button', { name: 'English' }).click();
  await expect(heading('Datacenter 3D Monitor')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByText('Contract information')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('[data-tour=header-theme]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(canvas).toBeVisible();
  await page.getByRole('button', { name: 'Views' }).click();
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
  await page.getByRole('button', { name: 'Views' }).click();
  await views.getByRole('button', { name: 'Copy view link' }).click();
  await expect(views.getByRole('status')).toContainText('Copied');
  const shareAfter = await page.evaluate(() => navigator.clipboard.readText());
  assert.notEqual(new URL(shareAfter).hash, new URL(shareBefore).hash, '3D drag must change serialized camera');
  assert.equal(new URLSearchParams(new URL(shareBefore).hash.slice(1)).get('device'),
    new URLSearchParams(new URL(shareAfter).hash.slice(1)).get('device'), '3D drag must not change device selection');
  await page.goto(shareAfter);
  await page.reload();
  await expect(heading('Demo API-C')).toBeVisible();
  await expect(heading('Datacenter 3D Monitor')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  okay('English and light theme survive reload; 3D orbit changes the shareable camera without changing selection');
  await context.close();

  const { page: mobile, canvas: smallCanvas } = await start(390, 844, true);
  await selectBySearch(mobile, 'Demo Switch-B');
  await mobile.getByRole('button', { name: '2D 線路圖' }).tap();
  const mobileWires = mobile.getByRole('dialog', { name: '2D 連接圖' });
  await expect(mobileWires).toBeVisible();
  await mobileWires.getByRole('button', { name: /^(Esc|關閉|Close)(?:\s|$)/ }).tap();
  await expect(mobileWires).not.toBeVisible();
  await expect(smallCanvas).toBeVisible();
  await assertViewport(mobile, 390, 'dashboard');
  await mobile.getByRole('button', { name: '登出' }).tap();
  await expect(mobile.locator('#username')).toBeVisible();
  okay('390px mobile touch map and logout');
  assert.deepEqual(failed, [], 'Unexpected browser errors');
  assert(measurements.every(bytes => bytes > 0 && bytes <= 350 * 1024),
    'Pre-sign-in JS must be measurable and must not exceed 350 KiB decoded');
  okay('no unexpected browser errors; login footprint within budget');
} finally {
  await browser?.close();
  await web?.close();
  if (api && api.exitCode === null && api.signalCode === null) {
    const exited = once(api, 'exit');
    api.kill();
    await exited;
  }
  rmSync(temporary, { recursive: true, force: true });
}
