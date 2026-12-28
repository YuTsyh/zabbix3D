import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { capture, archive, periods } from './inspections.js';
import type { HealthRow } from './deviceHealth.js';

const sunday = Date.parse('2026-12-27T15:05:00Z');
const hour = 3600000;
const device: HealthRow = {
  id: 'rack-unit', score: 85, status: 'WARNING', issue: null, demo: false,
  penalties: { alert:15, cpu:0, memory:0, disk:0 }, alarms:1, cpu:41, memory:66, disk:71, dueInDays:30,
};

test('Taipei daily and Monday weekly reports keep the latest reading and the observed peaks', () => {
  const first = capture([device, { ...device, id:'other', issue:'missing', score:null, cpu:null, dueInDays:-1 }], sunday, 30);
  const next = capture([{ ...device, status:'OK', score:95, alarms:0, disk:85 }], sunday+hour, 7);
  const latest = capture([{ ...device, status:'OK', score:100, alarms:0 }], sunday+2*hour, 7);
  const { days, weeks } = periods([first, next, latest]);
  assert.deepEqual(days.map(p=>p.start), ['2026-12-28','2026-12-27']);
  assert.deepEqual(weeks.map(p=>p.start), ['2026-12-28','2026-12-21']);
  assert.equal(weeks[0].samples, 2);
  assert.equal(weeks[0].average, 100);
  assert.equal(weeks[0].disk, 85);
  assert.equal(weeks[0].due, 0);
  assert.equal(weeks[1].alerting, 2);
  assert.equal(days[1].average,85);
  assert.equal(days[1].gaps,1);
  assert.equal(days[1].expired,1);
  assert.equal(days[1].due,1);
  assert.equal(capture([], sunday, 7).average,null);
});

test('new samples survive restart, deduplicate an hour, retain 35 calendar days and isolate other sources', async t => {
  const dir = await mkdtemp(join(tmpdir(),'inspection-'));
  t.after(() => rm(dir, {recursive:true,force:true}));
  const path = join(dir,'site.inspections.json');
  const save = (at:number) => archive(path,capture([device],at,30));
  await save(sunday);
  await save(sunday+500);
  await save(sunday+hour);
  const loaded = await archive(path);
  assert.equal(loaded.length,2);
  assert.equal(loaded[0].at,sunday);
  assert.equal((await archive(join(dir,'other.inspections.json'))).length,0);
  const latest = await save(sunday+35*24*hour);
  assert.equal(latest.length,2);
  assert.equal(latest[0].at,sunday+hour);
  assert.deepEqual(await readdir(dir),['site.inspections.json']);
  await writeFile(path,'{"unrelated":true}');
  await assert.rejects(save(sunday+36*24*hour));
  assert.equal(await readFile(path,'utf8'),'{"unrelated":true}');
});
