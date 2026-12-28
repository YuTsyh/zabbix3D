import assert from 'node:assert/strict';
import { sceneWires } from './scene-wires.mjs';

export async function mockWiring(page, devices) {
  const api = {revision: 0, reads: 0};
  const wires = sceneWires(devices);
  const original = JSON.stringify(wires);
  [wires[70].targetDeviceId, wires[110].targetDeviceId] = [wires[110].targetDeviceId, wires[70].targetDeviceId];
  const swapped = JSON.stringify(wires);
  await page.route('**/api/device-connections', route => {
    api.reads++;
    const revision = 'v' + api.revision;
    return route.fulfill({body: api.revision % 2 ? swapped : original, contentType: 'application/json',
      headers: {ETag: '"' + revision + '"', 'X-Twin-Wiring': revision}});
  });
  return api;
}

export async function checkWiring(page, api) {
  await page.waitForFunction(() => stats.wires === 2000 && window.graph?.size === 1000);
  const control = page.getByRole('button', {name: 'Server 70'});
  await control.focus();
  await page.evaluate(() => { window.originalCanvas = document.querySelector('canvas[data-room-scene]'); });
  await control.press('Enter');
  await page.waitForFunction(() => stats.solid.join() === '50,69,70,71,90');
  assert.equal(api.reads, 1);
  const samples = { telemetry: [], rewire: [] };
  let warning = false;
  for (let i = 0; i < 6; i++) {
    for (const phase of ['telemetry', 'rewire']) {
      if (phase === 'rewire') api.revision++;
      else warning = !warning;
      const result = await page.evaluate(async ({phase, revision, warning}) => {
        const original = window.graph;
        const before = stats.frames;
        const peer = revision % 2 ? '111' : '71';
        const solid = revision % 2 ? '50,69,70,90,111' : '50,69,70,71,90';
        const start = performance.now();
        if (phase === 'rewire') window.wiringRevision('v' + revision);
        else window.telemetry(warning);
        do {
          await new Promise(requestAnimationFrame);
          if (stats.failed || stats.losses || performance.now() - start > 15000) {
            throw Error(phase + ' did not reach a valid frame. ' + JSON.stringify(stats));
          }
        } while (stats.frames === before || stats.submitted < start || stats.peer !== peer ||
          stats.solid.join() !== solid || stats.warning !== warning);
        const nextFrameMs = performance.now() - start;
        const graph = window.graph;
        return {
          nextFrameMs, renderMs: stats.render, submitMs: stats.submitted - start,
          changed: original !== graph, nodes: graph.size, wires: stats.wires,
          degreesValid: [...graph.values()].every(edges => edges.length === 4),
          reverse: graph.get(peer)?.some(edge => edge.id === '70' && edge.local === 'Port 2'),
          canvas: document.querySelectorAll('canvas[data-room-scene]').length === 1 &&
            document.querySelector('canvas[data-room-scene]') === window.originalCanvas,
        };
      }, {phase, revision: api.revision, warning});
      assert.equal(result.changed, phase === 'rewire');
      assert.equal(result.nodes, 1000);
      assert.equal(result.wires, 2000);
      assert.ok(result.degreesValid && result.reverse && result.canvas);
      assert.equal(api.reads, api.revision + 1);
      assert.ok(await control.evaluate(el => document.activeElement === el), 'Lost keyboard focus');
      await page.getByText('Port 1 ↔ Server ' + (api.revision % 2 ? 111 : 71) + ' · Port 2 ★', {exact:true})
        .waitFor({state:'visible'});
      if (i) samples[phase].push(result);
    }
  }
  for (const [phase, rows] of Object.entries(samples)) {
    const summary = {};
    for (const key of ['renderMs', 'submitMs', 'nextFrameMs']) {
      const values = rows.map(row => row[key]).sort((a,b) => a-b).map(n => +n.toFixed(2));
      summary[key] = { min: values[0], median: values[2], max: values.at(-1) };
    }
    console.log(phase, JSON.stringify({ samples: rows.length, ...summary }));
  }
  console.log('PASS 1000 devices, 2000 wires, stable focus and canvas, six peer swaps, reads:', api.reads);
}
