import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import Database from 'better-sqlite3';
import fastify from 'fastify';
import { resetPrismaClient } from '../prisma.js';
import { saveReplay } from '../services/replay.js';
import { interfaceSourceScope, loadConnection } from '../services/zabbixConnection.js';
import replay from './replay.js';

test('only authenticated users can replay their selected room and reading does not write samples', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'room-history-'));
  const path = join(dir, 'test.db');
  process.env.DATABASE_URL = 'file:' + path;
  process.env.NODE_ENV = 'test';
  delete process.env.ZABBIX_URL;
  delete process.env.ZABBIX_API_TOKEN;
  const app = fastify();
  t.after(async () => {
    await app.close();
    await resetPrismaClient();
    await rm(dir, { recursive: true, force: true });
  });
  const db = new Database(path);
  db.exec('CREATE TABLE User(id TEXT, username TEXT, role TEXT, sessionVersion INTEGER, disabled BOOLEAN);' +
    "INSERT INTO User VALUES('reader','viewer','VIEWER',0,0);" +
    'CREATE TABLE Room(id TEXT PRIMARY KEY);' +
    "INSERT INTO Room VALUES('a'),('b');" +
    'CREATE TABLE Rack(id TEXT PRIMARY KEY, roomId TEXT);' +
    "INSERT INTO Rack VALUES('rack','a');" +
    'CREATE TABLE Device(id TEXT PRIMARY KEY, roomId TEXT, rackId TEXT, zabbixHostId TEXT, contractEndDate TEXT);' +
    "INSERT INTO Device VALUES('floor','a',NULL,NULL,NULL),('unit',NULL,'rack','42',NULL),('other','b',NULL,'57',NULL);" +
    'CREATE TABLE ZabbixStatusCache(hostId TEXT PRIMARY KEY, status TEXT, metrics TEXT, updatedAt DATETIME);');
  const source = { url: 'https://example.invalid/api', token: randomBytes(16).toString('hex'), web: true as const };
  const scope = interfaceSourceScope(source);
  db.prepare('INSERT INTO ZabbixStatusCache VALUES(?,?,?,?)').run('42', 'WARNING',
    JSON.stringify({ interfaceAliasScope: scope, cpu: 50, memory: 50, disk: 20 }), new Date().toISOString());
  db.prepare('INSERT INTO ZabbixStatusCache VALUES(?,?,?,?)').run('57', 'OK',
    JSON.stringify({ interfaceAliasScope: scope, cpu: 8, memory: 22 }), new Date().toISOString());
  db.close();
  const before = await readFile(path);
  await app.register(cookie);
  await app.register(jwt, { secret: randomBytes(32).toString('hex') });
  app.decorate('syncOptions', () => ({ intervalSec: 30, timeoutMs: 1000, batchSize: 10 }));
  const monitoring = await loadConnection(false);
  monitoring.set(source);
  app.decorate('monitoring', monitoring);
  await app.register(replay);
  const url = '/api/operations/replay';
  const cookies = { token: app.jwt.sign({ id: 'reader', username: 'viewer', role: 'VIEWER', sessionVersion: 0 }) };
  const get = (query = '?roomId=a') => app.inject({ url: url + query, cookies });
  assert.equal((await app.inject({ url })).statusCode, 401);
  assert.equal((await get('')).statusCode, 400);
  assert.equal((await get('?roomId=a&roomId=b')).statusCode, 400);
  assert.equal((await get('?roomId=unknown')).statusCode, 404);
  assert.equal((await get('?roomId=b')).json().frames[0].states, 'O', 'missing disk readings do not change monitoring status');
  const fresh = await get();
  assert.equal(fresh.statusCode, 200);
  assert.equal(fresh.headers['cache-control'], 'private, no-store');
  const now = fresh.json().frames[0].at;
  assert.deepEqual(fresh.json(), {
    deviceIds: ['floor', 'unit'], intervalSec: 300, unavailable: false, frames: [{ at: now, states: 'UW' }],
  });
  assert.deepEqual(await readdir(dir), ['test.db']);
  const archive = path + '.replay-' + scope + '.json';
  const at = now - 300_000;
  await saveReplay(archive, { at, deviceIds: ['unit', 'other'], roomIds: ['a', 'b'], states: 'CO' });
  const original = await readFile(archive);
  const past = await get();
  assert.deepEqual(past.json().frames, [{ at, states: '-C' }, { at: past.json().frames[1].at, states: 'UW' }]);
  assert.ok(!past.body.includes('other'));
  assert.deepEqual(await readFile(archive), original);
  source.url += '/new';
  const switched = await get();
  assert.deepEqual(switched.json().frames, [{ at: switched.json().frames[0].at, states: 'UU' }]);
  source.url = 'https://example.invalid/api';
  await writeFile(archive, '{');
  const degraded = (await get()).json();
  assert.equal(degraded.unavailable, true);
  assert.deepEqual(degraded.frames, [{ at: degraded.frames[0].at, states: 'UW' }]);
  assert.deepEqual(await readFile(path), before);
});
