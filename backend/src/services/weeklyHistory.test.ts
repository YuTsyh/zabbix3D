import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { ZabbixClient, ZabbixTimeout } from './zabbix.js';

const now = 1735700400;
const end = now + 1800;
const hour = 3600;
const item = { hostid: '5', itemid: '6', key_: 'usage', value_type: '3' };
const trend = (time: number) => ({ itemid: '6', clock: String(time), num: '60', value_avg: '12.5' });

function setup(t: TestContext, respond: (method: string, params: any) => object) {
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body));
    const data = method === 'item.get' ? { result: [item] } : respond(method, params);
    return new Response(JSON.stringify(data), { headers: { date: new Date(end * 1000).toUTCString() } });
  });
  return new ZabbixClient({ url: 'https://monitor.example.invalid/', token: 'test' });
}

test('weekly queries sort hourly averages and only read raw data for the unfinished hour', async t => {
  const client = setup(t, (method, params) => {
    assert.deepEqual(params.itemids, ['6']);
    if (method === 'trend.get') {
      assert.equal(params.time_from, now - 167 * hour);
      assert.equal(params.time_till, now - 1);
      return { result: Array.from({ length: 167 }, (_, i) => trend(now - (i + 1) * hour)) };
    }
    assert.equal(method, 'history.get');
    assert.equal(params.history, 3);
    assert.equal(params.time_from, now);
    assert.equal(params.time_till, end);
    return { result: [{ clock: end, value: '40' }, { clock: now, value: '0' }] };
  });
  const data = await client.history('5', 'usage', 168);
  assert.ok(data && 'hourly' in data && data.hourly);
  assert.equal(data.points.length, 168);
  assert.equal(data.count, 167 * 60 + 2);
  assert.deepEqual(data.points[0], [now - 167 * hour, 12.5]);
  assert.deepEqual(data.points.at(-1), [now, 20]);
  assert.equal(data.truncated, false);
});

for (const mode of ['empty', 'denied']) {
  test('daily fallback has no gaps or overlaps when trends are ' + mode, async t => {
    let next = end;
    const client = setup(t, (method, params) => {
      if (method === 'trend.get') return mode === 'empty' ? { result: [] } : { error: { code: -32602 } };
      assert.equal(params.time_till, next);
      assert.ok(params.time_till - params.time_from < 86400);
      next = params.time_from - 1;
      return { result: [{ clock: params.time_from, value: 1 }] };
    });
    const data = await client.history('5', 'usage', 168);
    assert.equal(next, now - 167 * hour - 1);
    assert.equal(data?.points.length, 7);
    assert.equal(data?.truncated, false);
  });
}

test('an unavailable recent hour does not erase the weekly trend', async t => {
  const client = setup(t, method => {
    if (method === 'trend.get') return { result: [trend(now - hour)] };
    throw new DOMException('Timeout', 'AbortError');
  });
  const data = await client.history('5', 'usage', 168);
  assert.deepEqual(data?.points, [[now - hour, 12.5]]);
  assert.equal(data?.truncated, true);
});

test('wrong item IDs and timeouts cannot trigger a week of raw requests', async t => {
  let calls = 0;
  const client = setup(t, () => {
    if (++calls === 1) return { result: [{ ...trend(now - hour), itemid: '7' }] };
    throw new DOMException('Timeout', 'AbortError');
  });
  await assert.rejects(client.history('5', 'usage', 168), /Invalid trend/);
  await assert.rejects(client.history('5', 'usage', 168), ZabbixTimeout);
  assert.equal(calls, 2);
});

test('short windows keep the raw history path', async t => {
  const client = setup(t, (method, params) => {
    assert.equal(method, 'history.get');
    return { result: [{ clock: end, value: '7' }, { clock: params.time_from, value: '5' }] };
  });
  for (const hours of [1, 24]) {
    const data = await client.history('5', 'usage', hours);
    assert.deepEqual(data?.points, [[end - hours * hour, 5], [end, 7]]);
  }
});
