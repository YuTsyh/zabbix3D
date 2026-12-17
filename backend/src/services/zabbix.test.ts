import { randomBytes } from 'node:crypto';
const fixturePassword = randomBytes(24).toString('hex');
process.env.FIXTURE_PASSWORD = fixturePassword;
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./zabbix.test.db';

import { test } from 'node:test';
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { ZabbixClient } from './zabbix.js';
import { performSync, getZabbixSyncStatus } from '../plugins/zabbixSync.js';
import { prisma, resetPrismaClient } from '../prisma.js';

test('Zabbix Client & Background Sync', async (t) => {
  const originalFetch = globalThis.fetch;
  let app: any;

  t.before(async () => {
    try {
      fs.closeSync(fs.openSync(process.env.DATABASE_URL!.slice(7), 'a'));
      execSync('npx prisma db push --force-reset --accept-data-loss', {
        env: { ...process.env, DATABASE_URL: 'file:./zabbix.test.db' },
        stdio: 'pipe'
      });
      await resetPrismaClient();

      const { hashPassword } = await import('../utils/crypto.js');
      const adminHash = await hashPassword(fixturePassword);
      await prisma.user.create({
        data: { username: 'admin', passwordHash: adminHash, role: 'ADMIN' }
      });
      const viewerHash = await hashPassword(fixturePassword);
      await prisma.user.create({
        data: { username: 'viewer', passwordHash: viewerHash, role: 'VIEWER' }
      });
      const { buildApp } = await import('../app.js');
      app = await buildApp();
    } catch (err: any) {
      console.error('Test DB setup failed:', err.stdout?.toString() || err.message);
      throw err;
    }
  });

  t.after(async () => {
    globalThis.fetch = originalFetch;
    if (app) await app.close();
    await resetPrismaClient();
    try {
      if (fs.existsSync('zabbix.test.db')) fs.unlinkSync('zabbix.test.db');
      if (fs.existsSync('zabbix.test.db-journal')) fs.unlinkSync('zabbix.test.db-journal');
    } catch {}
  });

  t.afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  await t.test('ZabbixClient methods request correct JSON-RPC parameters', async () => {
    const client = new ZabbixClient({ url: 'http://localhost/zabbix', token: 'test-token' });

    // Mock host.get
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(init?.body as string);
      assert.strictEqual(body.method, 'host.get');
      assert.strictEqual((init?.headers as any)?.Authorization, 'Bearer test-token');
      assert.strictEqual(body.auth, undefined);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          result: [
            { hostid: '10001', host: 'Host A', name: 'Host A Name', status: '0' }
          ]
        })
      } as any;
    };

    const hosts = await client.fetchHosts();
    assert.strictEqual(hosts.length, 1);
    assert.strictEqual(hosts[0].hostid, '10001');

    // Mock problem.get
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(init?.body as string);
      assert.strictEqual(body.method, 'problem.get');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          result: [
            { eventid: '1', objectid: '20001', severity: '4', name: 'High CPU utilization' }
          ]
        })
      } as any;
    };

    const problems = await client.fetchProblems();
    assert.strictEqual(problems.length, 1);
    assert.strictEqual(problems[0].objectid, '20001');

    // Mock item.get
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(init?.body as string);
      assert.strictEqual(body.method, 'item.get');
      assert.deepStrictEqual(body.params.hostids, ['10001']);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          result: [
            { itemid: '30001', hostid: '10001', name: 'CPU utilization', key_: 'system.cpu.util', lastvalue: '88.5' }
          ]
        })
      } as any;
    };

    const items = await client.fetchItems(['10001']);
    assert.strictEqual(items.length, 1);
    assert.strictEqual(items[0].lastvalue, '88.5');
  });

  await t.test('Timeout also covers responses stalled after headers', async () => {
    const client = new ZabbixClient({ url: 'http://localhost/zabbix', timeoutMs: 20 });
    globalThis.fetch = async (_url, init) => ({
      ok: true,
      json: () => new Promise((_resolve, reject) => {
        init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true });
      }),
    } as Response);
    await assert.rejects(client.fetchHosts(), /timed out/);
  });

  await t.test('Sync job processes active problems and item metrics mapping correctly', async () => {
    // 1. Create target Room, Rack, AssetModel and Devices in DB
    const room = await prisma.room.create({
      data: { name: 'Zabbix Sync DC', width: 10, depth: 10, height: 3 }
    });

    const rack = await prisma.rack.create({
      data: { roomId: room.id, name: 'Rack Z1', x: 0, y: 0, heightU: 42 }
    });

    const model = await prisma.assetModel.create({
      data: { name: 'Standard Server 2U', type: 'SERVER', heightU: 2 }
    });

    const deviceOk = await prisma.device.create({
      data: { rackId: rack.id, assetModelId: model.id, name: 'Web Server OK', uPosition: 1, zabbixHostId: 'sample-green', zabbixHostName: 'Host OK' }
    });

    const deviceWarning = await prisma.device.create({
      data: { rackId: rack.id, assetModelId: model.id, name: 'DB Server Warning', uPosition: 5, zabbixHostId: 'sample-amber', zabbixHostName: 'Host Warning' }
    });

    const deviceCritical = await prisma.device.create({
      data: { rackId: rack.id, assetModelId: model.id, name: 'API Server Critical', uPosition: 10, zabbixHostId: 'sample-red', zabbixHostName: 'Host Critical' }
    });

    // 2. Mock Zabbix API responses
    // We map sample-amber to severity 2 (Warning), sample-red to severity 5 (Critical/Disaster), and sample-green has no problems.
    process.env.ZABBIX_URL = 'http://localhost/zabbix';
    process.env.ZABBIX_API_TOKEN = 'mock-token';

    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(init?.body as string);
      
      if (body.method === 'problem.get') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            result: [
              { eventid: '101', objectid: 'trig-warn', severity: '2', name: 'High response time' },
              { eventid: '102', objectid: 'trig-crit', severity: '5', name: 'Disk space full' }
            ]
          })
        } as any;
      }

      if (body.method === 'trigger.get') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            result: [
              { triggerid: 'trig-warn', hosts: [{ hostid: 'sample-amber' }] },
              { triggerid: 'trig-crit', hosts: [{ hostid: 'sample-red' }] }
            ]
          })
        } as any;
      }

      if (body.method === 'item.get') {
        // Return metrics for mapped hosts
        return {
          ok: true,
          status: 200,
          json: async () => ({
            result: [
              // sample-green metrics
              { hostid: 'sample-green', name: 'CPU utilization', key_: 'system.cpu.util', lastvalue: '12.5' },
              { hostid: 'sample-green', name: 'Memory utilization', key_: 'vm.memory.size[pused]', lastvalue: '45.0' },
              { hostid: 'sample-green', name: 'Space utilization', key_: 'vfs.fs.size[/,pused]', lastvalue: '30.2' },
              { hostid: 'sample-green', itemid: '81031', name: 'interface traffic in', key_: 'net.if.in[eth0]', lastvalue: '1000', units: 'bps' },
              { hostid: 'sample-green', itemid: '81032', name: 'interface traffic out', key_: 'net.if.out[eth0]', lastvalue: '2000', units: 'bps' },

              // sample-amber metrics
              { hostid: 'sample-amber', name: 'CPU utilization', key_: 'system.cpu.util', lastvalue: '75.0' },
              { hostid: 'sample-amber', name: 'Memory utilization', key_: 'vm.memory.size[pused]', lastvalue: '85.2' },

              // sample-red metrics
              { hostid: 'sample-red', name: 'Space utilization', key_: 'vfs.fs.size[/,pused]', lastvalue: '99.9' }
            ]
          })
        } as any;
      }

      assert.equal(body.method, 'host.get');
      return Response.json({ result: body.params.hostids.map((hostid: string) => ({ hostid, status: '0' })) });
    };

    const scheduled = performSync();
    assert.strictEqual(performSync(), scheduled);
    await scheduled;

    // 4. Assert DB cache records
    const cacheOk = await prisma.zabbixStatusCache.findUnique({ where: { hostId: 'sample-green' } });
    assert.ok(cacheOk);
    assert.strictEqual(cacheOk.status, 'OK');
    const metricsOk = JSON.parse(cacheOk.metrics);
    assert.strictEqual(metricsOk.cpu, 12.5);
    assert.strictEqual(metricsOk.memory, 45.0);
    assert.strictEqual(metricsOk.disk, 30.2);
    assert.strictEqual(metricsOk.netIn, 1000);
    assert.strictEqual(metricsOk.netOut, 2000);
    const { interfaceSourceScope } = await import('./zabbixConnection.js');
    assert.match(metricsOk.interfaceAliasScope, /^[a-zA-Z0-9_-]{43}$/);
    assert.strictEqual(metricsOk.interfaceAliasScope, interfaceSourceScope());
    assert.strictEqual(metricsOk.interfaces[0].netIn.itemId, '81031');
    assert.strictEqual(metricsOk.interfaces[0].netOut.itemId, '81032');

    const cacheWarning = await prisma.zabbixStatusCache.findUnique({ where: { hostId: 'sample-amber' } });
    assert.ok(cacheWarning);
    assert.strictEqual(cacheWarning.status, 'WARNING');
    const metricsWarning = JSON.parse(cacheWarning.metrics);
    assert.strictEqual(metricsWarning.cpu, 75.0);
    assert.strictEqual(metricsWarning.memory, 85.2);
    assert.strictEqual(metricsWarning.disk, null);

    const cacheCritical = await prisma.zabbixStatusCache.findUnique({ where: { hostId: 'sample-red' } });
    assert.ok(cacheCritical);
    assert.strictEqual(cacheCritical.status, 'CRITICAL');
    const metricsCritical = JSON.parse(cacheCritical.metrics);
    assert.strictEqual(metricsCritical.disk, 99.9);
  });

  await t.test('Invalid Zabbix data fails concurrent requests and preserves the critical cache', async () => {
    const where = { hostId: 'sample-red' };
    const before = await prisma.zabbixStatusCache.findUnique({ where });
    for (const result of [null, [{ objectid: '123', severity: 'bad' }]]) {
      globalThis.fetch = async () => ({ ok: true, json: async () => ({ result }) } as Response);
      const first = performSync();
      const second = performSync();
      assert.strictEqual(first, second);
      await assert.rejects(second, /Invalid/);
      assert.equal(getZabbixSyncStatus().ok, false);
      assert.deepEqual(await prisma.zabbixStatusCache.findUnique({ where }), before);
    }
  });

  await t.test('Sync overlaps independent lookups but waits for in-flight requests after a failure', async () => {
    const where = { hostId: 'sample-red' };
    const before = await prisma.zabbixStatusCache.findUniqueOrThrow({ where });
    let release = () => {};
    const waits = new Promise<void>(resolve => { release = resolve; });
    let allStarted = () => {};
    const started = new Promise<void>(resolve => { allStarted = resolve; });
    const calls = new Set<string>();
    globalThis.fetch = async (_url, init) => {
      const { method } = JSON.parse(String(init?.body));
      calls.add(method);
      if (calls.size === 3) allStarted();
      if (method === 'problem.get') return Response.json({ result: null });
      await waits;
      return Response.json({ result: [] });
    };
    const sync = performSync();
    let settled = false;
    const result = sync.catch(error => { settled = true; return error as Error; });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([started, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Independent lookups did not start together')), 1000);
      })]);
      assert.deepEqual([...calls].sort(), ['host.get', 'item.get', 'problem.get']);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(settled, false);
      assert.equal(performSync(), sync);
    } finally {
      clearTimeout(timer);
      release();
      assert.match((await result)?.message ?? '', /Invalid result for problem\.get/);
    }
    assert.deepEqual(await prisma.zabbixStatusCache.findUniqueOrThrow({ where }), before);
  });

  await t.test('Integration - GET device status endpoints and overview cache read', async () => {
    // Login to get cookies (app created in suite before hook after DB seed)
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: fixturePassword }
    });
    const cookies = loginRes.headers['set-cookie'];
    const cookieHeader = Array.isArray(cookies) ? cookies[0] : cookies;
    const authCookie = cookieHeader ? cookieHeader.split(';')[0] : '';

    // Find the critical device ID
    const devCrit = await prisma.device.findFirst({
      where: { name: 'API Server Critical' }
    });
    assert.ok(devCrit);

    // Fetch device status
    const devStatusRes = await app.inject({
      method: 'GET',
      url: `/api/devices/${devCrit.id}/status`,
      headers: { cookie: authCookie }
    });
    assert.strictEqual(devStatusRes.statusCode, 200);
    const body = JSON.parse(devStatusRes.body);
    assert.strictEqual(body.status, 'CRITICAL');
    assert.strictEqual(body.metrics.disk, 99.9);

    // Fetch Status Overview
    const overviewRes = await app.inject({
      method: 'GET',
      url: '/api/status/overview',
      headers: { cookie: authCookie }
    });
    assert.strictEqual(overviewRes.statusCode, 200);
    const overview = JSON.parse(overviewRes.body);
    
    // In our test DB setup, we seeded 3 devices mapped to sample-green, sample-amber, sample-red.
    // Plus whatever device was created in cascade delete test (which got deleted, but let's check counts of active).
    assert.strictEqual(overview.ok, 1);
    assert.strictEqual(overview.warning, 1);
    assert.strictEqual(overview.critical, 1);

    // Fetch GET /api/devices and verify status/metrics are merged
    const devicesRes = await app.inject({
      method: 'GET',
      url: '/api/devices',
      headers: { cookie: authCookie }
    });
    assert.strictEqual(devicesRes.statusCode, 200);
    const devicesList = JSON.parse(devicesRes.body);
    const devCritList = devicesList.find((d: any) => d.id === devCrit.id);
    assert.ok(devCritList);
    assert.strictEqual(devCritList.status, 'CRITICAL');
    assert.strictEqual(devCritList.metrics.disk, 99.9);

    // Fetch GET /api/rooms and verify status/metrics are nested and merged
    const roomsRes = await app.inject({
      method: 'GET',
      url: '/api/rooms',
      headers: { cookie: authCookie }
    });
    assert.strictEqual(roomsRes.statusCode, 200);
    const conditional = () => app.inject({
      method: 'GET', url: '/api/rooms',
      headers: { cookie: authCookie, 'if-none-match': roomsRes.headers.etag }
    });
    const unchanged = await conditional();
    assert.equal(unchanged.statusCode, 304);
    assert.equal(unchanged.body.length, 0);
    console.log(`Rooms response body: ${roomsRes.rawPayload.length} bytes, unchanged poll: ${unchanged.rawPayload.length} bytes`);
    await prisma.room.update({ where: { id: JSON.parse(roomsRes.body)[0].id }, data: { width: { increment: 1 } } });
    assert.equal((await conditional()).statusCode, 200);
    const roomsList = JSON.parse(roomsRes.body);
    const targetRoom = roomsList.find((r: any) => r.name === 'Zabbix Sync DC');
    assert.ok(targetRoom);
    const targetDevice = targetRoom.racks[0].devices.find((d: any) => d.id === devCrit.id);
    assert.ok(targetDevice);
    assert.strictEqual(targetDevice.status, 'CRITICAL');
    assert.strictEqual(targetDevice.metrics.disk, 99.9);
  });

  await t.test('Sync job clears alert when trigger or item is disabled in Zabbix', async () => {
    // Simulate that sample-red had an alert previously (status is CRITICAL).
    const cacheBefore = await prisma.zabbixStatusCache.findUnique({ where: { hostId: 'sample-red' } });
    assert.ok(cacheBefore);
    assert.strictEqual(cacheBefore.status, 'CRITICAL');

    let triggerGetParams: any = null;

    // Simulate Zabbix behavior when trigger/item is disabled:
    // 1. problem.get STILL returns the historical open problem 'trig-crit' (standard Zabbix behavior).
    // 2. trigger.get with monitored: true filters out disabled triggers/items, returning EMPTY result for trig-crit.
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(init?.body as string);

      if (body.method === 'problem.get') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            result: [
              { eventid: '102', objectid: 'trig-crit', severity: '5', name: 'Disk space full' }
            ]
          })
        } as any;
      }

      if (body.method === 'trigger.get') {
        triggerGetParams = body.params;
        // Zabbix monitored: true excludes disabled triggers, disabled items, and unmonitored hosts
        return {
          ok: true,
          status: 200,
          json: async () => ({
            result: []
          })
        } as any;
      }

      if (body.method === 'item.get') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            result: [
              { hostid: 'sample-red', name: 'Space utilization', key_: 'vfs.fs.size[/,pused]', lastvalue: '40.0' }
            ]
          })
        } as any;
      }

      assert.equal(body.method, 'host.get');
      return Response.json({ result: body.params.hostids.map((hostid: string) => ({ hostid, status: '0' })) });
    };

    // Run sync
    await performSync();

    // Verify trigger.get was called with monitored: true
    assert.ok(triggerGetParams);
    assert.strictEqual(triggerGetParams.monitored, true);

    // Verify cache was updated: status should recover to OK, problems array should be empty
    const cacheAfter = await prisma.zabbixStatusCache.findUnique({ where: { hostId: 'sample-red' } });
    assert.ok(cacheAfter);
    assert.strictEqual(cacheAfter.status, 'OK', 'Host status should update to OK after trigger/item is disabled');

    const metricsAfter = JSON.parse(cacheAfter.metrics);
    assert.deepStrictEqual(metricsAfter.problems, [], 'Alert problems list should be empty after trigger/item is disabled');
    assert.strictEqual(metricsAfter.disk, 40.0);

    globalThis.fetch = async () => { throw new Error('test connection offline'); };
    await assert.rejects(performSync());
    assert.deepEqual(await prisma.zabbixStatusCache.findUnique({ where: { hostId: 'sample-red' } }), cacheAfter);
  });

  await t.test('Never mark missing, disabled or empty hosts healthy, preserve real alerts', async () => {
    let inventoryDown = false;
    globalThis.fetch = async (_url, init) => {
      const { method } = JSON.parse(init?.body as string);
      if (method === 'host.get') {
        if (inventoryDown) throw new Error('Optional inventory unavailable');
        return Response.json({ result: [
          { hostid: 'sample-amber', status: '1' }, { hostid: 'sample-red', status: '0' },
        ] });
      }
      if (method === 'item.get') return Response.json({ result: [
        { hostid: 'sample-green', name: 'CPU', key_: 'system.cpu.util', lastvalue: '23' },
      ] });
      if (method === 'problem.get' && inventoryDown) {
        return Response.json({ result: [{ eventid: '7', objectid: 't7', severity: '5', name: 'Outage' }] });
      }
      if (method === 'trigger.get') return Response.json({ result: [
        { triggerid: 't7', hosts: [{ hostid: 'sample-red' }] },
      ] });
      return Response.json({ result: [] });
    };
    const cache = (hostId: string) => prisma.zabbixStatusCache.findUniqueOrThrow({ where: { hostId } });
    await performSync();
    for (const [host, reason] of [['sample-green', 'unavailable'], ['sample-amber', 'disabled'], ['sample-red', 'no_values']]) {
      const row = await cache(host);
      assert.equal(row.status, 'UNKNOWN');
      assert.equal(JSON.parse(row.metrics).monitoringIssue, reason);
    }
    inventoryDown = true;
    await performSync();
    assert.equal((await cache('sample-green')).status, 'OK');
    assert.equal((await cache('sample-red')).status, 'CRITICAL');
  });
  await t.test('Admin settings and a read-only connection probe never expose credentials or touch inventory', async () => {
    const cookie = async (name: string) => {
      const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: name, password: fixturePassword } });
      return { cookie: login.headers['set-cookie'].toString().split(';')[0] };
    };
    const admin = await cookie('admin');
    const viewer = await cookie('viewer');
    const url = '/api/admin/zabbix';
    const opts = { intervalSec: 60, timeoutMs: 12000, batchSize: 7 };
    for (const [method, path] of [['GET', url], ['PUT', url], ['POST', url + '/test']]) {
      assert.equal((await app.inject({ url: path, method, headers: viewer })).statusCode, 403);
      assert.equal((await app.inject({ url: path, method })).statusCode, 401);
    }
    const get = () => app.inject({ url, headers: admin });
    const put = (payload: unknown) => app.inject({ url, method: 'PUT', headers: admin, payload });
    const probe = (payload: unknown) => app.inject({ url: url + '/test', method: 'POST', headers: admin, payload });
    process.env.ZABBIX_URL = 'https://monitor.example.invalid/api_jsonrpc.php?private=hidden';
    process.env.ZABBIX_API_TOKEN = 'test-only-value';
    assert.doesNotMatch((await get()).body, /test-only-value|hidden/);
    assert.equal((await put({ ...opts, intervalSec: 0 })).statusCode, 400);
    assert.equal((await put({ ...opts, token: 'x' })).statusCode, 400);
    assert.equal((await probe({ url: 'https://other.invalid' })).statusCode, 400);
    const before = await prisma.zabbixStatusCache.findMany();
    const previous = getZabbixSyncStatus();
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.method, 'host.get');
      assert.equal(body.params.limit, 1);
      assert.equal(init?.redirect, 'error');
      return Response.json({ result: [{ hostid: '1234' }] });
    };
    const result = await probe({ timeoutMs: 5000 });
    assert.equal(result.statusCode, 200);
    assert.equal(result.json().visible, true);
    assert.doesNotMatch(result.body, /1234|test-only-value|hidden/);
    assert.deepEqual(getZabbixSyncStatus(), previous);
    assert.deepEqual(await prisma.zabbixStatusCache.findMany(), before);
    globalThis.fetch = async () => Response.json({ error: { data: 'hidden' } });
    assert.deepEqual((await probe({})).json(), { error: 'denied' });
    assert.equal((await put(opts)).statusCode, 200);
    assert.deepEqual((await get()).json().options, opts);
    const { loadOptions } = await import('./zabbixSettings.js');
    assert.deepEqual(await loadOptions(), opts);
    const log = await prisma.systemLog.findFirst({ where: { action: 'sync.settings' } });
    assert.equal(log?.username, 'admin');
    assert.doesNotMatch(log?.detail || '', /test-only-value|hidden/);
    process.env.ZABBIX_API_TOKEN = '';
    assert.equal((await probe({})).statusCode, 409);
  });

  await t.test('web connection requires admin, checks before saving and keeps secrets out of responses and logs', async t => {
    const { loadConnection, connectionKey } = await import('./zabbixConnection.js');
    const { webEndpoint } = await import('./zabbixTransport.js');
    delete process.env.ZABBIX_URL;
    delete process.env.ZABBIX_API_TOKEN;
    delete process.env.ZABBIX_ALLOWED_ORIGINS;
    process.env.ZABBIX_ENCRYPTION_KEY = randomBytes(32).toString('hex');
    const base = '/api/admin/zabbix';
    const path = base + '/connection';
    const cookie = async (username: string) => {
      const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password: fixturePassword } });
      return { cookie: login.headers['set-cookie'].toString().split(';')[0] };
    };
    const admin = await cookie('admin'), viewer = await cookie('viewer');
    const url = 'https://monitor.example.invalid/zabbix/api_jsonrpc.php';
    const token = randomBytes(32).toString('hex');
    const body = { url, token, options: { intervalSec: 65, timeoutMs: 3000, batchSize: 8 } };
    const send = (method: string, payload?: unknown) => app.inject({ url: path, method, headers: admin, payload });
    const get = async () => (await app.inject({ url: base, headers: admin })).json();
    for (const method of ['POST', 'PUT', 'DELETE']) {
      assert.equal((await app.inject({ method, url: path, headers: viewer })).statusCode, 403);
      assert.equal((await app.inject({ method, url: path })).statusCode, 401);
    }
    assert.equal((await app.inject({ url: '/api/zabbix/hosts', headers: viewer })).statusCode, 403);
    for (const bad of ['http://example.invalid/api_jsonrpc.php', url + '?bad', url + '#bad',
      'https://localhost/api_jsonrpc.php', 'https://127.0.0.1/api_jsonrpc.php', 'https://[::1]/api_jsonrpc.php',
      'https://[::ffff:7f00:1]/api_jsonrpc.php', 'https://user@monitor/api_jsonrpc.php']) {
      assert.equal(webEndpoint(bad), undefined);
    }
    process.env.ZABBIX_ALLOWED_ORIGINS = 'https://other.example.invalid';
    assert.equal((await send('PUT', body)).statusCode, 400);
    delete process.env.ZABBIX_ALLOWED_ORIGINS;
    let failure = false;
    t.mock.method(ZabbixClient.prototype, 'checkAccess', async function(this: any) {
      assert.equal(this.web, true);
      assert.equal(this.url, url);
      if (failure) throw Error('rejected ' + this.token);
      assert.equal(this.token, token);
      return true;
    });
    assert.equal((await send('POST', body)).json().visible, true);
    assert.equal((await get()).configured, false);
    const result = await send('PUT', body);
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.includes(token), false);
    assert.equal((await get()).endpoint, url);
    assert.deepEqual(app.syncOptions(), body.options);
    const stored = await prisma.appSetting.findUniqueOrThrow({ where: { key: connectionKey } });
    assert.ok(!stored.value.includes(token) && !stored.value.includes('monitor.example'));
    assert.equal((await loadConnection()).get()?.token, token);
    assert.ok(!JSON.stringify(await prisma.systemLog.findMany()).includes(token));
    assert.equal((await send('PUT', { ...body, token: '' })).statusCode, 400);
    failure = true;
    assert.deepEqual((await send('PUT', { ...body, token: 'bad' })).json(), { error: 'denied' });
    assert.equal((await loadConnection()).get()?.token, token);
    assert.equal(app.monitoring.get().token, token);
    process.env.ZABBIX_URL = url;
    assert.equal((await get()).source, 'environment');
    assert.equal((await send('DELETE')).statusCode, 409);
    delete process.env.ZABBIX_URL;
    process.env.ZABBIX_ENCRYPTION_KEY = randomBytes(32).toString('hex');
    assert.equal((await loadConnection()).info().configured, false);
    assert.equal((await send('DELETE')).json().configured, false);
    assert.equal((await loadConnection()).get(), undefined);
  });
  await t.test('directory, diagnostics, bulk creation, linking and device-scoped history', async () => {
    process.env.ZABBIX_URL = 'https://monitor.example.invalid/api_jsonrpc.php';
    process.env.ZABBIX_API_TOKEN = randomBytes(16).toString('hex');
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: fixturePassword } });
    const headers = { cookie: login.headers['set-cookie'].toString().split(';')[0] };
    const call = (path: string, payload?: unknown, method = 'POST') =>
      app.inject({ method, url: '/api/' + path, headers, payload });
    const now = Math.floor(Date.now() / 1000);
    let idleReads = 0;
    let idleFailed = false;
    let idleItems = 0;
    const end = now - 4300;
    const date = new Date(end * 1000).toUTCString();
    const hosts = ['711','712','713'].map((hostid, i) => ({
      hostid, name: 'Sample ' + i, status: '0', hostgroups: [{ name: 'Lab' }], tags: [{ tag: 'zone', value: 'test' }],
    }));
    globalThis.fetch = async (_, init) => {
      const { method, params } = JSON.parse(String(init?.body));
      let result: any = [];
      if (method === 'apiinfo.version') {
        assert.ok(!('Authorization' in (init?.headers || {})));
        result = '7.4.0';
      }
      if (method === 'host.get') result = hosts;
      if (method === 'item.get') result = [{ hostid: '711', key_: 'custom.load', itemid: '81', value_type: '0', units: '%', lastvalue: '64', lastclock: String(now), name: 'load' }];
      if (method === 'item.get') {
        const ports = Array.from({ length: 50 }, (_,i) => ['in','out'].map(direction => ({
          ...result[0], ...(i < 5 && { itemid: String(100 + i * 2 + Number(direction === 'out')),
            lastvalue: '0', lastclock: String(end - 10) }),
          units: 'bps', key_: 'net.if.' + direction + '[port' + i + ']', name: 'Port ' + i,
        }))).flat();
        if (Array.isArray(params.filter?.key_)) return Response.json({
          result: ports.filter(i => params.filter.key_.includes(i.key_)),
        }, { headers: { date } });
        result = [...result, ...ports].filter(i => !params.filter?.key_ || params.filter.key_ === i.key_);
      }
      if (method === 'history.get') {
        if (params.time_till - params.time_from === 86400) {
          idleReads++;
          assert.equal(params.time_till, end);
          idleItems = params.itemids.length;
          if (idleFailed) return Response.json({ error: {} });
          // One silent pair, one brief spike, missing TX, a gap, and a newly added counter.
          return Response.json({ result: params.itemids.flatMap((itemid: string) =>
            Array.from({ length: 480 }, (_, i) => ({ itemid, clock: end - 10 - i*180,
              value: itemid === '103' && i === 310 ? '0.1' : '0' }))
              .filter((_,i) => itemid !== '105' && !(itemid === '106' && i === 42) && !(itemid === '108' && i > 140))) });
        }
        assert.deepEqual(params.itemids, ['81']);
        assert.equal(params.time_till,end);
        assert.equal(params.time_till - params.time_from, 3600);
        result = Array.from({ length: 800 }, (_, i) => ({ clock: end - i, value: i === 222 ? 95 : 22 }));
      }
      return Response.json({ result }, { headers: { date } });
    };
    const base = 'admin/zabbix/';
    const directory = (await call('zabbix/hosts', undefined, 'GET')).json();
    assert.equal(directory.hosts[0].hostgroups[0].name, 'Lab');
    const checks = (await call(base + 'diagnose')).json();
    assert.deepEqual(checks.map((c: any) => c.state), ['7.4.0', 'ok', 'ok', 'empty', 'empty']);
    const map = { cpu: 'custom.load', memory: '', disk: '' };
    assert.equal((await call(base + 'mapping', map, 'PUT')).statusCode, 200);
    assert.equal((await call(base + 'mapping', { ...map, disk: false }, 'PUT')).statusCode, 400);
    const rows = hosts.map(h => ({ hostId: h.hostid, name: h.name }));
    const input = { rows: rows.slice(0,2), room: 'Test room inventory', heightU: 2 };
    assert.deepEqual((await call(base + 'import', input)).json(), { created: 2, linked: 0 });
    assert.equal((await call(base + 'import', input)).statusCode, 409);
    assert.equal((await call(base + 'import', { ...input, rows: [rows[2], rows[0]], room: 'Never made' })).statusCode, 409);
    assert.equal(await prisma.room.count({ where: { name: 'Never made' } }), 0);
    const created = await prisma.device.findMany({ where: { zabbixHostId: { in: ['711', '712'] } }, orderBy: { uPosition: 'desc' } });
    assert.deepEqual(created.map(d => d.uPosition), [41,39]);
    const third = await prisma.device.create({ data: { name: 'SAMPLE 2', rackId: created[0].rackId, uPosition: 1, assetModelId: created[0].assetModelId } });
    assert.deepEqual((await call(base + 'import', { rows: [{ ...rows[2], deviceId: third.id }] })).json(), { created: 0, linked: 1 });
    await performSync();
    const devicePath = 'devices/' + created[0].id;
    assert.equal((await call(devicePath + '/status', undefined, 'GET')).json().metrics.cpu, 64);
    const sourcePath = 'admin/' + devicePath + '/sources/';
    assert.equal((await call(sourcePath + '712', undefined, 'GET')).statusCode, 404);
    const catalog = (await call(sourcePath + '711', undefined, 'GET')).json();
    assert.equal(catalog.items[0].key, 'custom.load');
    assert.ok(catalog.aliases.includes('711'));
    const save = (rules: object) => call(sourcePath + '711', rules, 'PUT');
    const table = { title: 'Usage', digits: 4, headers: ['Pool'], rows: [[['A ', { key: 'custom.load' }]]] };
    assert.equal((await save({ tables: [{ ...table, rows: [[[{ key: 'other-host-only' }]]] }] })).statusCode, 400);
    assert.equal((await save({ tables: [{ ...table, rows: [[null]] }] })).statusCode, 400);
    assert.equal((await save({ tables: [table] })).statusCode, 200);
    await performSync();
    const snapshot = (await call(devicePath + '/status', undefined, 'GET')).json();
    assert.deepEqual(snapshot.metrics.tables[0].rows[0][0], ['A ', { value: '64', units: '%' }]);
    assert.equal((await save({ tables: [] })).statusCode, 200);
    assert.equal((await save({ cpu: { key: 'unknown', mode: 'used' } })).statusCode, 400);
    assert.equal((await save({ netOut: { key: 'custom.load', mode: 'raw' } })).statusCode, 400);
    assert.equal((await save({ cpu: { key: 'custom.load', mode: 'free' } })).statusCode, 200);
    await performSync();
    assert.equal((await call(devicePath + '/status', undefined, 'GET')).json().metrics.cpu, 36);
    assert.equal((await save({})).statusCode, 200);
    assert.equal((await call(devicePath + '/status', undefined, 'GET')).json().metrics.cpu, 64);
    const history = (await call(devicePath + '/history', { key: 'custom.load', hours: 1 })).json();
    assert.equal(history.count, 800);
    await prisma.device.update({ where: { id: created[0].id }, data: { zabbixHostId: '712,711' } });
    const payload = { key: 'custom.load', hostId: '711', hours: 1, metric: 'cpu' };
    const trend = (data: object) => call(devicePath + '/history', { ...payload, ...data });
    assert.equal((await trend({})).json().count, 800);
    assert.equal(snapshot.metrics.interfaces.length,50);
    const idle = (hostId: string) => call(devicePath + '/idle-interfaces', { hostId });
    assert.equal((await idle('713')).statusCode,404);
    idleFailed = true;
    assert.equal((await idle('711')).statusCode, 502);
    idleFailed = false;
    for (const res of await Promise.all([idle('711'),idle('711')])) {
      assert.deepEqual(res.json(), { idle: [['net.if.in[port0]','net.if.out[port0]']] });
    }
    assert.equal(idleReads, 2, 'A failed query must be retried immediately, with simultaneous retries coalesced');
    assert.equal(idleItems, 10);
    const where = { hostId: '711' };
    const previous = await prisma.zabbixStatusCache.findUniqueOrThrow({ where });
    const next = JSON.parse(previous.metrics);
    next.interfaces.find((nic: any) => nic.netIn?.key === 'net.if.in[port0]').netIn.value = 25;
    await prisma.zabbixStatusCache.update({ where, data: { metrics: JSON.stringify(next) } });
    assert.deepEqual((await idle('711')).json(), { idle: [] });
    assert.equal(idleReads, 3, 'An active interface must not retain a cached idle result');
    assert.equal(idleItems, 8);
    await prisma.zabbixStatusCache.update({ where, data: { metrics: previous.metrics } });
    assert.ok(Number.isFinite((await call('sync/zabbix/status',undefined,'GET')).json().serverTime));
    assert.ok(!snapshot.metrics.items.some((item: any) => item.key === 'net.if.out[port49]'));
    assert.equal((await trend({ key: 'net.if.out[port49]', metric: 'netOut' })).json().count,800);
    assert.equal((await trend({ key: 'net.if.out[port49]', metric: 'netIn' })).statusCode,404);
    assert.equal((await trend({ key: 'net.if.out[port49]', metric: 'netOut', hostId: '712' })).statusCode,404);
    assert.equal((await trend({ hostId: '713' })).statusCode, 404);
    assert.equal((await trend({ hostId: null })).statusCode, 404);
    assert.equal((await trend({ metric: 'disk' })).statusCode, 404);
    assert.equal((await trend({ metric: 'unknown' })).statusCode, 400);
    await prisma.device.update({ where: { id: created[0].id }, data: { zabbixHostId: '711' } });
    assert.ok(history.points.length <= 480 && history.points.some((p: number[]) => p[1] === 95));
    assert.equal((await call(devicePath + '/history', { key: 'unrelated', hours: 1 })).statusCode, 404);
    assert.equal((await call(devicePath + '/history', { key: 'custom.load', hours: -4 })).statusCode, 400);
  });

});
