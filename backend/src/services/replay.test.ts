import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { roomHistory, saveReplay } from './replay.js';

const start = Date.parse('2026-10-01T00:00:00Z');
const minute = 60_000;
const day = 24 * 60 * minute;

test('replay survives restarts, reports gaps and aligns current devices by room and ID', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'replay-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'site.replay-offline.json');
  const first = { at: start, roomIds: ['a', 'a', 'b'], deviceIds: ['x', 'y', 'z'], states: 'COW' };
  await saveReplay(path, first);
  await saveReplay(path, { ...first, at: start + minute, states: 'OOO' });
  await saveReplay(path, { ...first, at: start + 5 * minute, states: 'UWC' });
  await saveReplay(path, {
    at: start + 25 * minute, roomIds: ['a', 'a', 'b'], deviceIds: ['z', 'x', 'y'], states: 'COU',
  });
  const query = (now: number) => roomHistory(path, 'a', ['z', 'x', 'new'], now);
  assert.deepEqual(await query(start + 26 * minute), [
    { at: start, states: '-C-' },
    { at: start + 5 * minute, states: '-U-' },
    { at: start + 25 * minute, states: 'CO-' },
  ]);
  assert.deepEqual(await query(start + day), [
    { at: start + 5 * minute, states: '-U-' },
    { at: start + 25 * minute, states: 'CO-' },
  ]);
  await saveReplay(path, { ...first, at: start + day + 26 * minute });
  assert.deepEqual(await query(start + day + 27 * minute), [{ at: start + day + 26 * minute, states: '-C-' }]);
  assert.deepEqual(await readdir(dir), ['site.replay-offline.json']);
  assert.ok(!(await readFile(path, 'utf8')).includes(String(start + 25 * minute)));
});

test('a damaged or unrelated archive is never replayed or replaced', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'replay-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'sample.json');
  const sample = { at: start, roomIds: ['a'], deviceIds: ['x'], states: 'C' };
  await saveReplay(path, sample);
  const invalid = (await readFile(path, 'utf8')).replace('"C"', '"!"');
  for (const data of [invalid, '{"unrelated":true}', '{']) {
    await writeFile(path, data);
    await assert.rejects(roomHistory(path, 'a', ['x'], start + minute));
    await assert.rejects(saveReplay(path, { ...sample, at: start + 5 * minute }));
    assert.equal(await readFile(path, 'utf8'), data);
  }
});
