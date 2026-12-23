// Run after building the frontend: node frontend/e2e/operator-clarity.mjs
// This runs only against a new local Demo Lab. It does not contact Zabbix.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect as playwrightExpect } from '@playwright/test';
import { preview } from 'vite';
import { chooseLanguage } from './language.mjs';

const frontend = fileURLToPath(new URL('../', import.meta.url));
const backend = fileURLToPath(new URL('../../backend/', import.meta.url));
const repo = fileURLToPath(new URL('../../', import.meta.url));
const timeout = 20_000;
const expect = playwrightExpect.configure({ timeout });
const testName = 'operator-clarity';
const alias = '機房核心上聯';
const inKey = 'net.if.in[eth1]';
const outKey = 'net.if.out[eth1]';
const hostId = 'demo:switch-b';
const admin = { username: 'demo-operator', password: randomBytes(24).toString('hex') };
const reader = { username: 'demo-reader', password: randomBytes(24).toString('hex') };
const isAlias = (res, method) => res.request().method() === method
  && new URL(res.url()).pathname.endsWith('/interface-aliases');
const captions = [];
const evidenceRoot = process.env.TWIN_EVIDENCE_DIR?.trim();
let evidence, browser, web, api;
assert(existsSync(join(frontend, 'dist/index.html')), 'Run npm run build --prefix frontend first');
if (evidenceRoot) {
  const git = ref => execFileSync('git', ['rev-parse', ref], { cwd: repo, encoding: 'utf8' }).trim();
  const commit = git('HEAD');
  const tree = git('HEAD^{tree}');
  const root = resolve(evidenceRoot);
  mkdirSync(root, { recursive: true });
  evidence = { commit, tree, path: mkdtempSync(join(root, commit.slice(0, 8) + '-operator-')) };
  console.log('Evidence:', evidence.path);
}
const temporary = mkdtempSync(join(tmpdir(), 'zabbix3d-operator-'));
const env = {
  PATH: process.env.PATH, HOME: temporary, NODE_ENV: 'test',
  DATABASE_URL: 'file:' + join(temporary, 'inventory.sqlite'),
  TWIN_ENV_FILE: join(temporary, 'demo.env'),
  INITIAL_ADMIN_NAME: admin.username, INITIAL_ADMIN_PASSWORD: admin.password,
  ZABBIX_URL: '', ZABBIX_API_TOKEN: '',
};

async function capture(page, file, action, criteria) {
  if (!evidence) return;
  await page.waitForFunction(() => {
    const dialog = document.querySelector('dialog[open]');
    return dialog && Number(getComputedStyle(dialog).opacity) >= 0.99
      && dialog.getAnimations({ subtree: true }).every(animation =>
        !Number.isFinite(animation.effect?.getComputedTiming().endTime) || animation.playState === 'finished')
      // Chrome can animate ::details-content separately from the dialog.
      // Do not photograph precise time rows while they are still clipped.
      && [...dialog.querySelectorAll('details[open]')].every(details => {
        const bottom = details.getBoundingClientRect().bottom;
        return [...details.querySelectorAll('time')].every(time => {
          const bounds = time.getBoundingClientRect();
          return bounds.height > 0 && bounds.bottom <= bottom + 1;
        });
      });
  }, null, { timeout });
  await page.evaluate(() => new Promise(done =>
    requestAnimationFrame(() => requestAnimationFrame(done))));
  const { width, height } = page.viewportSize();
  const png = await page.screenshot({ type: 'png', timeout: 45_000 });
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height]);
  writeFileSync(join(evidence.path, file), png, { flag: 'wx' });
  captions.push({ file, resolution: [width, height], action, criteria,
    sha256: createHash('sha256').update(png).digest('hex') });
}

try {
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/setup.ts'], { cwd: backend, env, timeout: 60_000 });
  api = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval',
    'import { buildApp } from "./src/app.ts"; const app = await buildApp();' +
    'process.send(await app.listen({host:"127.0.0.1",port:0}));' +
    'process.on("disconnect",()=>{void app.close()})',
  ], { cwd: backend, env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const target = await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('Demo API startup timed out')), timeout);
    api.once('message', value => { clearTimeout(timer); done(value); });
    api.once('exit', code => { clearTimeout(timer); fail(new Error('Demo API exited: ' + code)); });
    api.once('error', error => { clearTimeout(timer); fail(error); });
  });
  web = await preview({ root: frontend, configFile: false, envDir: false,
    preview: { host: '127.0.0.1', port: 0, strictPort: true, proxy: { '/api': { target } } } });
  const baseURL = 'http://127.0.0.1:' + web.httpServer.address().port;
  browser = await chromium.launch({ executablePath: process.env.TWIN_CHROMIUM_EXECUTABLE,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

  const errors = [];
  async function checkCorner(page) {
    const button = page.locator('button[data-language]');
    await expect(button).toBeVisible();
    const { width, height } = page.viewportSize();
    const box = await button.boundingBox();
    assert(box && box.x >= 0 && box.y >= 0 && Math.abs(width - box.x - box.width) <= 16
      && Math.abs(height - box.y - box.height) <= 16, 'Language control must stay in the bottom-right corner');
    await button.click({ trial: true });
  }
  async function session(user, mobile = false) {
    const width = mobile ? 390 : 1440;
    const context = await browser.newContext({ baseURL, viewport: { width, height: mobile ? 844 : 950 },
      isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === baseURL) return route.continue();
      errors.push('Unexpected network request outside the isolated Demo Lab');
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error' && !(message.location().url === baseURL + '/api/auth/me'
        && /status of 401\b/.test(message.text()))) errors.push(message.text());
    });
    const unauthenticated = page.waitForResponse(res => res.url() === baseURL + '/api/auth/me');
    await page.goto('/');
    assert.equal((await unauthenticated).status(), 401);
    await expect(page.locator('#username')).toBeVisible();
    await chooseLanguage(page, 'zh');
    await checkCorner(page);
    await expect(page).toHaveTitle('機房監控');
    await expect(page.getByRole('heading', { name: '機房監控', exact: true })).toBeVisible();
    const publicModules = await page.evaluate(() => performance.getEntriesByType('resource').map(r => new URL(r.name).pathname));
    assert(!publicModules.some(name => /\/(UserGuide|Accounts)-.*\.js$/.test(name)), 'No authenticated panel warmup on the sign-in page');
    await page.locator('#username').fill(user.username);
    await page.locator('#password').fill(user.password);
    await page.locator('button[type=submit]').click();
    await expect(page.locator('[data-tour=practice-exit]')).toBeVisible();
    await page.locator('[data-tour=practice-exit]').click();
    await expect(mobile ? page.locator('[data-sheet-handle]') : page.getByText('維運總覽', { exact: true })).toBeVisible();
    await checkCorner(page);
    return { page, context };
  }
  async function verifyLanguages(page) {
    const tour = key => page.locator('[data-tour="' + key + '"]');
    const choose = language => chooseLanguage(page, language);
    const loaded = () => page.evaluate(() => performance.getEntriesByType('resource').map(r => new URL(r.name).pathname).filter(name => /\.(js|css)$/.test(name)));
    const initial = await loaded();
    assert(!initial.some(name => /\/(panels|LogWindow|ConnectionMap)-.*\.js$/.test(name)), 'Unexpected early feature load');
    const canvas = await page.locator('canvas').first().elementHandle();
    const position = () => tour('header-lang').evaluate(el => el.getBoundingClientRect().x);
    const x = await position();
    await choose('en');
    await expect(page).toHaveTitle('DC Monitor');
    await expect(page.getByRole('heading', { name: 'DC Monitor', exact: true })).toBeVisible();
    assert.equal(await position(), x, 'Changing the title must not move the language control');
    await expect(page.locator('html')).toHaveAttribute('lang','en');
    await tour('admin-toggle').click();
    await expect(tour('admin-tab-rooms')).toContainText('Rooms');
    await tour('admin-tab-rooms').click();
    await expect(tour('admin-rooms-list')).toBeVisible();
    await checkCorner(page);
    await choose('zh');
    await expect(tour('admin-tab-rooms')).toContainText('機房');
    await choose('en');
    for (const tab of ['racks','devices','models','zabbix']) {
      await tour('admin-tab-' + tab).click();
      if (tab !== 'models') await expect(tour('admin-' + tab + '-list')).toBeVisible();
      else await expect(page.locator('[data-tour=admin-right] input').first()).toBeVisible();
    }
    await tour('admin-toggle').click();
    assert(await canvas.evaluate(el => el.isConnected));
    console.log('PASS switch languages inside admin, all tabs and persistent 3D canvas');
    const viewport = tour('viewport');
    await viewport.evaluate(el => {
      window.roomHeights = [];
      window.sizeWatch = new ResizeObserver(() => window.roomHeights.push(el.clientHeight));
      window.sizeWatch.observe(el);
    });
    await tour('header-help').click();
    await expect(page.getByRole('button', {name:'Close guide'})).toBeVisible();
    await expect(page.locator('dialog[open]')).toContainText('UI overview');
    const current = page.locator('[data-guide-feature][aria-current="page"]');
    await page.keyboard.press('ArrowDown');
    await expect(current).toHaveAttribute('data-guide-feature','operations');
    await page.keyboard.press('Home');
    await expect(current).toHaveAttribute('data-guide-feature','overview');
    await page.keyboard.press('/');
    const lookup=page.locator('dialog[open] input[type=search]');
    await expect(lookup).toBeFocused();
    await lookup.fill('Labels');
    await lookup.press('ArrowDown');
    await expect(current).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(lookup).toHaveValue('');
    await page.getByRole('button', {name:'Close guide'}).click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await tour('header').getByRole('button',{name:admin.username,exact:true}).click();
    await expect(page.locator('input[name=currentPassword]')).toBeFocused();
    await page.keyboard.press('Escape');
    const heights=await page.evaluate(()=>{window.sizeWatch.disconnect();return window.roomHeights});
    assert.equal(new Set(heights).size,1,'Opening header panels must not resize the scene');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await page.keyboard.press('Control+Shift+F8');
    await expect(page.locator('#system-log')).toBeVisible();
    await page.keyboard.press('Control+Shift+F8');
    await expect(page.locator('#system-log')).toHaveCount(0);
    await page.reload();
    await expect(tour('header-help')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang','en');
    await choose('zh');
    await expect(page.getByText('維運總覽',{exact:true})).toBeVisible();
    await tour('header-help').click();
    await expect(page.getByRole('button',{name:'關閉說明'})).toBeVisible();
    await page.getByRole('button', { name: '關閉說明' }).click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    assert.deepEqual(errors, []);
    console.log('PASS on-demand handbook and admin log, language persistence after reload, no browser errors');
  }

  async function switchTrend(page) {
    const search = page.getByRole('combobox', { name: /搜尋設備/ });
    await search.fill('Demo Switch-B');
    await expect(page.getByRole('option', { name: /Demo Switch-B/ })).toBeVisible();
    await search.press('ArrowDown');
    await search.press('Enter');
    await expect(page.getByRole('heading', { name: 'Demo Switch-B', exact: true })).toBeVisible();
    const receipt = page.waitForResponse(res => isAlias(res, 'GET')
      && new URL(res.url()).searchParams.get('hostId') === hostId);
    await page.locator('[data-tour=info-metrics] [data-usage=netIn]').click();
    const dialog = page.getByRole('dialog', { name: /Switch-B.*趨勢/ });
    await expect(dialog).toBeVisible();
    const response = await receipt;
    assert.equal(response.status(), 200, 'Alias directory should load');
    return { dialog, response };
  }
  async function checkStableHistory(page, dialog, button) {
    const chart = dialog.getByRole('region', { name: '歷史趨勢' });
    const layout = async () => {
      const { y, height } = await chart.boundingBox();
      return [y, height, (await button.boundingBox()).y];
    };
    await expect(chart.getByRole('slider')).toBeVisible();
    await dialog.evaluate(el => Promise.all(el.getAnimations()
      .filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime))
      .map(a => a.finished)));
    const before = await layout();
    // Hold the response so even fast local requests render the loading state.
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const hold = async route => { await gate; await route.continue(); };
    await page.route('**/history', hold);
    try {
      await button.click();
      await expect(chart.getByRole('status')).toBeVisible();
      const loading = await layout();
      release();
      await expect(chart.getByRole('slider')).toBeVisible();
      const loaded = await layout();
      console.log('history layout', page.viewportSize().width, before, loading, loaded);
      assert(loading.every((value, i) => Math.abs(value - loaded[i]) <= 1 && Math.abs(value - before[i]) <= 1),
        'Chart top, height and selector position must stay stable throughout loading');
    } finally {
      release();
      await page.unroute('**/history', hold);
    }
    return chart;
  }
  async function checkVolumes(page, dialog) {
    await dialog.getByRole('button', { name: /^磁碟/ }).first().click();
    const volumes = dialog.getByRole('group', { name: '磁碟與分割區' });
    await checkStableHistory(page, dialog, volumes.getByRole('button').nth(1));
    await checkStableHistory(page, dialog, dialog.getByRole('button', { name: '7d' }));
  }
  async function chooseBackup(page, dialog, button) {
    const history = [inKey, outKey].map((key, index) => page.waitForResponse(res => {
      if (res.request().method() !== 'POST' || !new URL(res.url()).pathname.endsWith('/history')) return false;
      const request = res.request().postDataJSON();
      return request.key === key && request.hostId === hostId && request.metric === (index ? 'netOut' : 'netIn');
    }));
    const chart = await checkStableHistory(page, dialog, button);
    const received = await Promise.all(history);
    const series = await Promise.all(received.map(async response => {
      assert.equal(response.status(), 200);
      const { points } = await response.json();
      assert(Array.isArray(points) && points.length > 1, 'Both original interface keys must return real history');
      return points;
    }));
    await expect(chart.locator('svg polyline[data-direction]')).toHaveCount(2);
    return { chart, series };
  }
  async function semanticAlias(button, original) {
    const main = button.locator('b').filter({ hasText: alias });
    const source = button.locator('small').filter({ hasText: original });
    await expect(main).toHaveText(alias);
    await expect(source).toHaveText(original);
    await expect(source).toBeVisible();
    const style = locator => locator.evaluate(element => {
      const computed = getComputedStyle(element);
      return { size: parseFloat(computed.fontSize), color: computed.color, opacity: Number(computed.opacity) };
    });
    const [secondary, primary] = await Promise.all([style(source), style(main)]);
    assert(secondary.size < primary.size && secondary.opacity > 0, 'Original label should be smaller and visible');
    assert(secondary.color !== primary.color || secondary.opacity < primary.opacity,
      'Original label should be visually subordinate');
  }
  async function inspectTime(page, chart, series, mobile = false) {
    const slider = chart.getByRole('slider', { name: '歷史取樣點' });
    await expect(slider).toBeVisible();
    const toggle = chart.getByRole('button', { name: 'Log 對數刻度' });
    const short = chart.locator('summary time');
    const initial = await short.boundingBox();
    const previous = await slider.getAttribute('aria-valuenow');
    const line = chart.locator('polyline').first();
    const original = await line.getAttribute('points');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    if (mobile) await toggle.tap();
    else await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(line).not.toHaveAttribute('points', original);
    await expect(slider).toHaveAttribute('aria-valuenow', previous);
    await toggle.click();
    await expect(line).toHaveAttribute('points', original);
    const bounds = await slider.boundingBox();
    assert(bounds && bounds.width > 60 && bounds.height > 30);
    const position = { x: Math.round(bounds.width * .38), y: Math.round(bounds.height * .44) };
    if (mobile) await slider.tap({ position });
    else await slider.hover({ position });
    await expect(slider).not.toHaveAttribute('aria-valuenow', previous);
    await expect(chart.locator('time:visible')).toHaveCount(1);
    const current = await short.boundingBox();
    assert(Math.abs(current.x - initial.x) <= 1 && Math.abs(current.y - initial.y) <= 1,
      'Cursor time must keep the same position across samples');
    const timestamp = short;
    await expect(timestamp).toHaveText(/^(?:\d{2}\/\d{2} )?\d{2}:\d{2}$/);
    const iso = await timestamp.getAttribute('datetime');
    assert(iso && Number.isFinite(Date.parse(iso)));
    const exact = chart.locator('details');
    assert.equal(await exact.getAttribute('open'), null, 'Exact times should start collapsed');
    if (!mobile) await capture(page, '00-desktop-alias-and-short-time.png',
      '管理者儲存別名後重載，選取交換器備援介面，再用滑鼠指向歷史曲線。',
      '雙向流量數字完整、取樣時間另列短格式；原介面名仍以較小淡字呈現。');
    const expand = exact.locator('summary');
    if (mobile) await expand.tap();
    else await expand.click();
    const times = exact.locator('dl time');
    const actual = await times.evaluateAll(elements => elements.map(element => element.dateTime));
    assert(actual.includes(iso), 'Short and exact time must refer to the same sample');
    assert.equal(new Set(actual).size, actual.length, 'Identical sample times should appear only once');
    for (const points of series) {
      const target = Date.parse(iso) / 1000;
      const [clock] = points.reduce((a, b) => Math.abs(a[0] - target) <= Math.abs(b[0] - target) ? a : b);
      assert(actual.includes(new Date(clock * 1000).toISOString()), 'Each direction must retain its exact clock');
    }
    await expect(exact).toContainText('UTC+8');
    return iso;
  }

  const adminSession = await session(admin);
  const { page, context } = adminSession;
  await verifyLanguages(page);
  assert.equal((await context.request.post('/api/admin/accounts', { data: { ...reader, role: 'VIEWER' } })).status(), 201);
  const start = await switchTrend(page);
  const picker = start.dialog.getByRole('group', { name: '網路介面' });
  const backup = picker.getByRole('button', { name: /eth1|Backup/ });
  const original = (await backup.locator('b').innerText()).trim();
  assert.match(original, /eth1|Backup/);
  const totalButton = start.dialog.getByRole('button', { name: '合計', exact: true });
  await expect(totalButton).toHaveAttribute('aria-pressed', 'true');
  await expect(picker.locator('[aria-pressed=true]')).toHaveCount(0);
  const totalChart = start.dialog.getByRole('region', { name: '歷史趨勢' });
  await expect(totalChart.locator('polyline')).toHaveCount(2);
  const log = totalChart.getByRole('button', { name: 'Log 對數刻度' });
  await log.click();
  await log.hover();
  const colors = await log.evaluate(el => {
    const style = getComputedStyle(el);
    return [style.backgroundColor, style.color];
  });
  await page.mouse.move(2,2);
  assert.deepEqual(await log.evaluate(el => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]), colors);
  await log.dblclick();
  assert.equal(await page.evaluate(() => window.getSelection()?.toString()), '');
  await log.click();
  await totalChart.getByRole('slider').click({ button: 'right' });
  await expect(start.dialog.getByRole('menuitem', { name: '複製時間與讀值' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(start.dialog.getByRole('menu')).toHaveCount(0);
  await expect(start.dialog).toBeVisible();
  await backup.click({ button: 'right' });
  await start.dialog.getByRole('menuitem', { name: '更名' }).click();
  await expect(start.dialog.getByRole('textbox', { name: '介面別名' })).toBeFocused();
  await page.keyboard.press('Escape');
  await totalButton.click();
  await expect(totalButton).toHaveAttribute('aria-pressed', 'true');
  // A fresh dialog clears its short-lived history cache before measuring a cold switch.
  await start.dialog.getByRole('button', { name: '關閉', exact: true }).click();
  await expect(start.dialog).toHaveCount(0);
  const metric = page.locator('[data-tour=info-metrics] [data-usage=netIn]');
  await metric.focus();
  await metric.press('Shift+F10');
  await page.getByRole('menuitem', { name: /24h/ }).click();
  await expect(start.dialog.getByRole('button', { name: '24h' })).toHaveAttribute('aria-pressed', 'true');
  await expect(totalButton).toHaveAttribute('aria-pressed', 'true');
  console.log('PASS default network totals, Log hover and quick menu dismissal');
  await chooseBackup(page, start.dialog, backup);
  const rename = start.dialog.getByRole('button', { name: /^更名/ });
  await expect(rename).toBeVisible();
  async function editCell(dialog, cell, label) {
    const chart = dialog.getByRole('region', { name: '歷史趨勢' });
    const top = (await chart.boundingBox()).y;
    const before = await cell.boundingBox();
    await dialog.getByRole('button', { name: /^更名/ }).click();
    const input = dialog.getByRole('textbox', { name: label });
    await expect(input).toBeFocused();
    const box = await input.boundingBox();
    assert(box.x >= before.x && box.x + box.width <= before.x + before.width + 1 &&
      box.y >= before.y && box.y + box.height <= before.y + before.height + 1, 'Edit inside selected cell');
    assert(Math.abs((await chart.boundingBox()).y - top) <= 1, 'Editing must not shift the trend');
    assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Toolbar must fit the dialog');
    return input;
  }
  const inline = await editCell(start.dialog, backup, '介面別名');
  await inline.fill(alias);
  const written = page.waitForResponse(res => isAlias(res, 'PATCH'));
  await inline.press('Enter');
  const response = await written;
  assert.equal(response.status(), 200);
  const payload = response.request().postDataJSON();
  assert.equal(payload.alias, alias);
  assert.equal(payload.hostId, hostId);
  assert.equal(payload.key, inKey);
  const receipt = await response.json();
  assert.equal(receipt.aliases[inKey], alias);
  assert.equal(receipt.aliases[outKey], alias);
  const selectedAlias = picker.getByRole('button', { name: new RegExp(alias) });
  await semanticAlias(selectedAlias, original);

  await page.reload();
  const reloaded = await switchTrend(page);
  const resetPicker = reloaded.dialog.getByRole('group', { name: '網路介面' });
  const persisted = resetPicker.getByRole('button', { name: new RegExp(alias) });
  await semanticAlias(persisted, original);
  const { chart, series } = await chooseBackup(page, reloaded.dialog, persisted);
  const desktopSample = await inspectTime(page, chart, series);
  await capture(page, '01-desktop-alias-and-exact-time.png',
    '管理者保存交換器介面別名，重新載入，滑鼠指向非最新取樣，再點時間查看秒數與時區。',
    '別名為主、原名較小，雙向歷史仍用原始 metric keys；摘要短時間及三個精確時刻對上實際來源。');
  console.log('PASS admin rename and reload; original name and both real history keys preserved');

  const readonly = await session(reader, true);
  const view = await switchTrend(readonly.page);
  const readerPicker = view.dialog.getByRole('group', { name: '網路介面' });
  const readable = readerPicker.getByRole('button', { name: new RegExp(alias) });
  await semanticAlias(readable, original);
  const denied = await readonly.context.request.patch(response.url(), { data: { ...payload, alias: 'Not saved' } });
  assert.equal(denied.status(), 403, 'Viewer must not modify aliases');
  const protectedReceipt = await readonly.context.request.get(view.response.url());
  assert.equal(protectedReceipt.status(), 200);
  const stillSaved = await protectedReceipt.json();
  assert.equal(stillSaved.aliases[inKey], alias);
  assert.equal(stillSaved.aliases[outKey], alias);
  await expect(view.dialog.getByRole('button', { name: /^更名|還原原名/ })).toHaveCount(0);
  const readerTrend = await chooseBackup(readonly.page, view.dialog, readable);
  await readable.click({ button: 'right' });
  await expect(view.dialog.getByRole('menuitem', { name: '複製名稱' })).toBeVisible();
  await expect(view.dialog.getByRole('menuitem', { name: '更名' })).toHaveCount(0);
  await readonly.page.keyboard.press('Escape');
  const touchSample = await inspectTime(readonly.page, readerTrend.chart, readerTrend.series, true);
  assert.equal(await readonly.page.evaluate(() => innerWidth), 390);
  assert(await readonly.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await capture(readonly.page, '02-phone-reader-touch-time.png',
    '以另一個唯讀帳號在 390px 觸控視窗讀取同一別名，點歷史取樣再點時間查看秒數與時區。',
    '未提供更名，寫入路由確實 403，觸控取樣有匹配的接收／傳送時刻，無全頁橫向溢出。');
  console.log('PASS fresh reader can view but not edit; mobile touch reveals the correct compact and exact times');

  const renameAgain = reloaded.dialog.getByRole('button', { name: /^更名/ });
  await renameAgain.click();
  const removed = page.waitForResponse(res => isAlias(res, 'PATCH'));
  await reloaded.dialog.getByRole('button', { name: '還原原名' }).click();
  const cleared = await removed;
  assert.equal(cleared.status(), 200);
  assert.equal(cleared.request().postDataJSON().alias, null);
  const empty = await cleared.json();
  assert.equal(empty.aliases[inKey], undefined);
  assert.equal(empty.aliases[outKey], undefined);
  await readonly.page.reload();
  const fresh = await switchTrend(readonly.page);
  const emptyDirectory = await fresh.response.json();
  assert.equal(emptyDirectory.aliases[inKey], undefined);
  const originalPort = fresh.dialog.getByRole('group', { name: '網路介面' }).getByRole('button', { name: /eth1|Backup/ });
  await expect(originalPort.locator('b')).toHaveText(original);
  await expect(fresh.dialog.getByText(alias, { exact: true })).toHaveCount(0);
  console.log('PASS restore original and verify after fresh reload with reader');

  await checkVolumes(page, reloaded.dialog);
  await checkVolumes(readonly.page, fresh.dialog);
  await page.setViewportSize({ width: 390, height: 844 });
  const disk = reloaded.dialog.getByRole('group', { name: '磁碟與分割區' }).getByRole('button', { pressed: true });
  const draft = await editCell(reloaded.dialog, disk, '磁碟別名');
  await draft.fill('取消測試');
  await draft.press('Escape');
  await expect(disk).toBeVisible();
  await expect(reloaded.dialog.getByRole('button', { name: /^更名/ })).toBeFocused();
  console.log('PASS inline network and volume editing stays in the selected cell, Enter saves and Esc cancels');

  assert.deepEqual(errors, [], 'Unexpected browser errors');
  if (evidence) {
    writeFileSync(join(evidence.path, 'manifest.json'), JSON.stringify({
      test: testName, commit: evidence.commit, tree: evidence.tree, capturedAt: new Date().toISOString(),
      result: 'PASS', screenshots: captions,
      environment: { browser: 'Chromium ' + browser.version(), graphics: 'software WebGL / SwiftShader',
        renderer: 'production frontend build', data: 'local isolated Fastify and SQLite Demo Lab' },
      samples: { desktop: desktopSample, touch: touchSample }, originalKeys: [inKey, outKey],
    }, null, 2) + '\n', { flag: 'wx' });
  }
  console.log('PASS no unexpected browser errors');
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
