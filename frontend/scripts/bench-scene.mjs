// From frontend, run node scripts/bench-scene.mjs. Build the real scene in memory.
// All requests stay inside Playwright. No running server or database is needed.
import { build } from 'vite';
import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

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
  const url = 'http://scene.test/' + (process.argv.includes('--drag') ? '?drag' : '');
  await page.route('**/*', route => route.request().url() === url
    ? route.fulfill({contentType:'text/html',body:'<body style="margin:0"><main style="height:100vh"></main><script type=module src="/scene.js"></script>'})
    : route.request().url() === 'http://scene.test/scene.js'
      ? route.fulfill({contentType:'text/javascript',body:code}) : route.abort());
  if (process.argv.includes('--light')) await page.addInitScript(() => localStorage.setItem('ui_theme','light'));
  await page.goto(url);
  await page.waitForFunction(() => window.stats?.draws > 50, null, {timeout:20000});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1500);
  if(process.env.SCENE_CAPTURE) await page.screenshot({path:process.env.SCENE_CAPTURE});
  if (process.argv.includes('--drag')) {
    for (const [id, x, y, z, dx, dy] of [['floor',5,.6,6,40,0],['90',5.5,1.05,4.45,0,-10]]) {
      const [px,py] = await page.evaluate(coords => project(...coords), [x,y,z]);
      await page.mouse.move(px,py);
      await page.evaluate(() => { delete stats.saved; });
      await page.mouse.down();
      await page.mouse.move(px+dx,py+dy,{steps:3});
      await page.evaluate(() => document.querySelector('canvas').dispatchEvent(
        new PointerEvent('pointercancel',{bubbles:true, pointerId:1, pointerType:'mouse'})));
      await page.mouse.up();
      assert.equal(await page.evaluate(() => stats.saved),undefined, 'cancel should discard the preview');
      await page.mouse.move(px,py);
      await page.mouse.down();
      assert.equal(await page.evaluate(() => stats.pick),id);
      await page.mouse.move(px+dx,py+dy,{steps:4});
      await page.mouse.up();
      const saved = await page.evaluate(() => stats.saved);
      assert.equal(saved?.id,id,'lost drag for '+id);
      if(id==='floor') assert.ok(saved.x > 5 && saved.x <= 12 && saved.y >= 0 && saved.y <= 8);
      else assert.ok(saved.uPosition > 21 && saved.uPosition <= 41);
      console.log(saved);
    }
    assert.deepEqual(errors,[]);
  } else {
    const data = await page.evaluate(async () => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const dispatch = [], render = [], submitted = [], frames = [], picked = [];
      for(let i = 0; i < 18; i++){
        const rack = 3+i%4, before = stats.frames, start = performance.now();
        const elapsed = move(rack);
        if (stats.hover !== String(20*rack+10)) throw Error('Unexpected hover '+stats.hover+' at rack '+rack);
        while((stats.frames === before || stats.visible !== stats.hover) && performance.now()-start < 3000) await frame();
        if (stats.frames === before || stats.visible !== stats.hover) throw Error('No hover frame for '+stats.hover+', saw '+stats.visible);
        if (i >= 3) { dispatch.push(elapsed); render.push(stats.render); submitted.push(stats.submitted-start); frames.push(performance.now()-start); }
        await frame();
      }
      for (const rack of [3,4,5,6]) {
        move(rack, 'pointerdown'); move(rack, 'pointerup'); picked.push(stats.pick);
      }
      const median = a => a.sort((a,b) => a-b)[Math.floor(a.length/2)];
      return {draws:stats.draws, triangles:stats.triangles, pointerMs:median(dispatch), renderMs:median(render), submitMs:median(submitted), nextFrameMs:median(frames), picked};
    });
    assert.equal(data.triangles, 102248, 'missing geometry or connectors');
    assert.deepEqual(data.picked,['70','90','110','130']);
    assert.deepEqual(errors,[]);
    console.log(data);
  }
} finally { await browser.close(); }
