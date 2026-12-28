import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { buildApp } from '../app.js';
import { prisma, resetPrismaClient } from '../prisma.js';

test('dashboard and full graph agree on wiring across telemetry, external imports and undo', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'wiring-'));
  const path = join(folder, 'test.db');
  await writeFile(path, '', { flag: 'wx' });
  process.env.DATABASE_URL = 'file:' + path;
  process.env.NODE_ENV = 'test';
  delete process.env.ZABBIX_URL;
  delete process.env.ZABBIX_API_TOKEN;
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push'], { stdio: 'pipe' });
  const app = await buildApp();
  const external = new Database(path);
  t.after(async () => {
    external.close();
    await app.close();
    await resetPrismaClient();
    await rm(folder, { recursive: true, force: true });
  });

  async function session(role: string) {
    const user = await prisma.user.create({
      data: { username: role, role, passwordHash: 'disabled' },
      select: { id: true, username: true, role: true, sessionVersion: true },
    });
    return { token: app.jwt.sign(user) };
  }
  const viewer = await session('VIEWER');
  const admin = await session('ADMIN');
  const room = await prisma.room.create({ data: { name: 'Room', width: 5, depth: 5, height: 3 } });
  const model = await prisma.assetModel.create({ data: { name: 'Node', type: 'SERVER', heightU: 1 } });
  for (const id of ['a', 'b', 'c']) {
    await prisma.device.create({ data: { id, name: id, roomId: room.id, assetModelId: model.id } });
  }

  const rooms = '/api/rooms?view=dashboard';
  const links = '/api/device-connections';
  const header = 'x-twin-wiring';
  const get = (url: string, tag?: string) => app.inject({
    url, cookies: viewer, headers: tag ? { 'if-none-match': tag } : {},
  });
  const first = await get(rooms);
  const empty = first.headers[header];
  assert.match(String(empty), /^[\w-]{43}$/);
  assert.equal((await get(links)).headers[header], empty);
  assert.equal((await get('/api/rooms')).headers[header], undefined);
  assert.equal((await app.inject({ url: rooms })).headers[header], undefined);
  const unchanged = await get(rooms, first.headers.etag);
  assert.equal(unchanged.statusCode, 304);
  assert.equal(unchanged.headers[header], empty);

  const created = await app.inject({ method: 'POST', url: links, cookies: admin,
    payload: { sourceDeviceId: 'a', targetDeviceId: 'b', sourcePort: 'Port 1', targetPort: 'Port 2' },
  });
  assert.equal(created.statusCode, 201);
  const id = created.json().id;
  const wired = await get(rooms, first.headers.etag);
  const graph = await get(links);
  assert.notEqual(wired.headers[header], empty);
  assert.equal(graph.headers[header], wired.headers[header]);
  assert.equal(graph.json()[0].id, id);
  const filtered = await get(links + '?sourceDeviceId=a', graph.headers.etag);
  assert.equal(filtered.statusCode, 200);
  assert.equal(filtered.headers[header], undefined);
  assert.deepEqual(filtered.json(), graph.json());

  await prisma.zabbixStatusCache.create({ data: { hostId: 'test', metrics: '{}', status: 'OK' } });
  const telemetry = await get(rooms, wired.headers.etag);
  assert.equal(telemetry.statusCode, 200);
  assert.equal(telemetry.headers[header], wired.headers[header]);
  external.prepare("UPDATE Device SET name='Other' WHERE id='c'").run();
  const cached = await get(links, graph.headers.etag);
  assert.equal(cached.statusCode, 304);
  assert.equal(cached.headers[header], graph.headers[header]);

  external.prepare("UPDATE DeviceConnection SET targetPort='Port 3' WHERE id=?").run(id);
  const moved = await get(rooms, telemetry.headers.etag);
  assert.notEqual(moved.headers[header], graph.headers[header]);
  const rerouted = await get(links, graph.headers.etag);
  assert.equal(rerouted.headers[header], moved.headers[header]);
  assert.equal(rerouted.json()[0].targetPort, 'Port 3');
  external.prepare("UPDATE Device SET name='Renamed' WHERE id='b'").run();
  const renamed = await get(links, rerouted.headers.etag);
  assert.notEqual(renamed.headers[header], moved.headers[header]);
  assert.equal(renamed.json()[0].targetDevice.name, 'Renamed');
  external.transaction(() => {
    external.prepare('DELETE FROM DeviceConnection WHERE id=?').run(id);
    external.prepare(`INSERT INTO DeviceConnection
      (id,sourceDeviceId,targetDeviceId,sourcePort,targetPort,portLabel)
      VALUES (?, 'a','c','Port 1','Port 3','Imported')`).run(id);
  })();
  const imported = await get(links, renamed.headers.etag);
  assert.notEqual(imported.headers[header], renamed.headers[header]);
  assert.equal((await get(rooms)).headers[header], imported.headers[header]);
  assert.equal(imported.json()[0].targetDevice.name, 'Other');

  const deleted = await app.inject({ method: 'DELETE', url: '/api/devices/c', cookies: admin,
    headers: { 'x-asset-history': 'capture' },
  });
  assert.equal(deleted.statusCode, 200);
  assert.equal((await get(rooms)).headers[header], empty);
  assert.deepEqual((await get(links, imported.headers.etag)).json(), []);
  const restored = await app.inject({ method: 'POST', url: '/api/assets/restore', cookies: admin,
    payload: { token: deleted.json().undoToken },
  });
  assert.equal(restored.statusCode, 200);
  const after = await get(links);
  assert.equal((await get(rooms)).headers[header], after.headers[header]);
  assert.deepEqual(after.json(), imported.json());

  const relabel = external.prepare('UPDATE DeviceConnection SET portLabel=? WHERE id=?');
  relabel.run('First', id);
  const delegate = prisma.deviceConnection;
  const read = delegate.findMany;
  delegate.findMany = new Proxy(read, {
    apply(target, receiver, args) {
      relabel.run('Second', id);
      return Reflect.apply(target, receiver, args);
    },
  });
  const concurrent = await get(links).finally(() => { delegate.findMany = read; });
  assert.equal(concurrent.json()[0].portLabel, 'Second');
  assert.equal(concurrent.headers[header], undefined);
  relabel.run('First', id);
  const latest = await get(links, concurrent.headers.etag);
  assert.equal(latest.json()[0].portLabel, 'First');
  assert.equal(latest.headers[header], (await get(rooms)).headers[header]);
});
