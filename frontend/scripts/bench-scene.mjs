// From frontend, run node scripts/bench-scene.mjs. Build the real scene in memory.
// All requests stay inside Playwright. No running server or database is needed.
import { build } from 'vite';
import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { checkWiring, mockWiring } from './bench-wiring.mjs';

const { values: options } = parseArgs({options:{
  devices:{type:'string', default:'200'}, soak:{type:'string', default:'0'},
  drag:{type:'boolean'}, light:{type:'boolean'}, wiring:{type:'boolean'},
}});
const devices = Number(options.devices);
const seconds = Number(options.soak);
assert.ok([200,1000,5000].includes(devices), 'Use --devices=200, 1000 or 5000');
assert.ok(Number.isSafeInteger(seconds) && seconds >= 0, '--soak requires seconds');
assert.ok(!options.drag || (devices === 200 && !seconds), 'Drag requires the standard room without soak');
assert.ok(!options.wiring || (devices === 1000 && !seconds), 'Use --devices=1000 --wiring without soak');

const entry = resolve('scripts/scene-fixture.jsx');
const result = await build({
  configFile: false, logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' },
  resolve: {dedupe:['three']},
  build: {write:false, lib:{entry, formats:['es']}, rollupOptions:{ output:{codeSplitting:false} }},
});
const code = [result].flat()[0].output.find(f => f.isEntry).code;
const browser = await chromium.launch({executablePath: process.env.TWIN_CHROMIUM_EXECUTABLE || undefined, args:['--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage({viewport:{width:960,height:540}, reducedMotion:'reduce'});
  const errors = [];
  page.on('pageerror', e => {errors.push(e.message); console.error(e.message);});
  const url = 'http://scene.test/?devices=' + devices + (options.drag ? '&drag' : '') + (options.wiring ? '&wiring' : '');
  await page.route('**/*', route => route.request().url() === url
    ? route.fulfill({contentType:'text/html',body:'<body style="margin:0"><main style="height:100vh"></main><script type=module src="/scene.js"></script>'})
    : route.request().url() === 'http://scene.test/scene.js'
      ? route.fulfill({contentType:'text/javascript',body:code}) : route.abort());
  const api = options.wiring && await mockWiring(page, devices);
  if (options.light) await page.addInitScript(() => localStorage.setItem('ui_theme','light'));
  await page.goto(url);
  const expectedChassis = options.drag ? devices + 1 : devices;
  await page.waitForFunction(n => window.stats?.devices === n && stats.draws > 50, expectedChassis, {timeout:120000});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1500);
  if(process.env.SCENE_CAPTURE) await page.screenshot({path:process.env.SCENE_CAPTURE});
  if (options.wiring) {
    await checkWiring(page, api);
    assert.deepEqual(errors, []);
  } else if (options.drag) {
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.evaluate(() => { trackChassis(4.5,1.05,4); alertDevice('70'); });
    await page.waitForFunction(() => intensity() > .15);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.waitForFunction(() => intensity() === .14);
    console.log('PASS critical pulse and reduced motion while a room is open');
    for (const [id, x, y, z, dx, dy] of [['floor',5,.6,6,40,0],['90',5.5,1.05,4.45,0,-10]]) {
      const origin = [x,y,id==='floor'?z:4];
      const [px,py] = await page.evaluate(coords => project(...coords), [x,y,z]);
      await page.evaluate(coords => { trackChassis(...coords); delete stats.saved; },origin);
      await page.mouse.move(px,py);
      await page.mouse.down();
      await page.mouse.move(px+dx,py+dy,{steps:3});
      await page.waitForFunction(coords => !atPosition(coords),origin);
      await page.evaluate(() => document.querySelector('canvas').dispatchEvent(
        new PointerEvent('pointercancel',{bubbles:true, pointerId:1, pointerType:'mouse'})));
      await page.mouse.up();
      await page.waitForFunction(coords => atPosition(coords),origin);
      assert.equal(await page.evaluate(() => stats.saved),undefined, 'cancel should discard the preview');
      await page.evaluate(() => { stats.rejectNext = true; delete window.rejectPlacement; });
      await page.mouse.move(px,py);
      await page.mouse.down();
      await page.mouse.move(px+dx,py+dy,{steps:4});
      await page.mouse.up();
      await page.waitForFunction(coords => window.rejectPlacement && !atPosition(coords),origin);
      await page.evaluate(() => rejectPlacement());
      await page.waitForFunction(coords => atPosition(coords),origin);
      assert.equal(await page.evaluate(() => stats.saved),undefined);
      console.log('PASS '+id+' cancellation and rejected placement restore world coordinates');
      await page.mouse.move(px,py);
      await page.mouse.down();
      assert.equal(await page.evaluate(() => stats.pick),id);
      await page.mouse.move(px+dx,py+dy,{steps:4});
      await page.mouse.up();
      const saved = await page.evaluate(() => stats.saved);
      assert.equal(saved?.id,id,'lost drag for '+id);
      if(id==='floor') assert.ok(saved.x > 5 && saved.x <= 12 && saved.y >= 0 && saved.y <= 8);
      else assert.ok(saved.uPosition > 21 && saved.uPosition <= 41);
      await page.waitForFunction(coords => atPosition(coords),id==='floor'
        ? [saved.x,y,saved.y] : [x,(saved.uPosition-1)*.05+.05,4]);
      console.log(saved);
    }
    assert.deepEqual(errors,[]);
  } else {
    const cycle = () => page.evaluate(async () => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const dispatch = [], render = [], submitted = [], frames = [], picked = [];
      const startFrames = stats.frames, startMs = performance.now();
      for(let i = 0; i < 18; i++){
        const rack = 3+i%4, before = stats.frames, start = performance.now();
        const elapsed = move(rack);
        if (stats.hover !== String(20*rack+10)) throw Error('Unexpected hover '+stats.hover+' at rack '+rack);
        while((stats.frames === before || stats.visible !== stats.hover) && performance.now()-start < 15000) await frame();
        if (stats.frames === before || stats.visible !== stats.hover) throw Error('No hover frame for '+stats.hover+', saw '+stats.visible);
        if (i >= 3) { dispatch.push(elapsed); render.push(stats.render); submitted.push(stats.submitted-start); frames.push(performance.now()-start); }
        await frame();
      }
      const hoverFramesPerSecond = (stats.frames-startFrames)*1000/(performance.now()-startMs);
      for (const rack of [3,4,5,6]) {
        move(rack, 'pointerdown'); move(rack, 'pointerup'); picked.push(stats.pick);
      }
      const median = a => a.sort((a,b) => a-b)[Math.floor(a.length/2)];
      const {devices, losses, geometries, textures, draws, triangles} = stats;
      return {devices, losses, geometries, textures, draws, triangles, hoverFramesPerSecond,
        pointerMs:median(dispatch), renderMs:median(render), submitMs:median(submitted), nextFrameMs:median(frames), picked};
    });
    const cdp = await page.context().newCDPSession(page);
    let baseline;
    const start = performance.now();
    do {
      const data = await cycle();
      assert.equal(data.devices, devices);
      assert.equal(data.losses, 0);
      assert.ok(data.geometries > 0 && data.geometries < devices*2, 'device faces should reuse geometry');
      if (devices === 200) assert.equal(data.triangles, 102248, 'missing geometry or connectors');
      assert.ok(data.triangles >= devices * 500, 'missing equipment or connectors');
      assert.deepEqual(data.picked,['70','90','110','130']);
      assert.deepEqual(errors,[]);
      const resources = [data.geometries, data.textures];
      baseline ??= resources;
      assert.deepEqual(resources, baseline, 'WebGL resource count changed');
      const {usedSize} = await cdp.send('Runtime.getHeapUsage');
      console.log({...data, heapMiB:Math.round(usedSize/2**20), elapsedSeconds:Math.round((performance.now()-start)/1000)});
    } while (performance.now()-start < seconds*1000);
  }
} finally { await browser.close(); }
