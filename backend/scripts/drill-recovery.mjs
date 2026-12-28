// From backend after npm run build. Only a fresh, disconnected lab is accepted.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
for (const key of Object.keys(process.env)) {
  if (!/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TMP|TEMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA)$/i.test(key)) {
    delete process.env[key];
  }
}
process.env.NODE_ENV = 'test';
process.env.CHECKPOINT_DISABLE = '1';
const { prisma, resetPrismaClient } = await import('../dist/prisma.js');
const { hashPassword } = await import('../dist/utils/crypto.js');
const { healthSnapshot } = await import('../dist/services/deviceHealth.js');
const { archive, capture, hour } = await import('../dist/services/inspections.js');
const { saveReplay, replayInterval } = await import('../dist/services/replay.js');

function triangle() {
  // One unindexed triangle with three little-endian VEC3 positions.
  const vertices = Buffer.alloc(36);
  vertices.writeFloatLE(1, 12);
  vertices.writeFloatLE(1, 28);
  const json = JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0,0,0], max: [1,1,0] }],
    bufferViews: [{ buffer: 0, byteLength: vertices.length }], buffers: [{ byteLength: vertices.length }],
  });
  const chunk = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + chunk.length + vertices.length, 8);
  header.writeUInt32LE(chunk.length, 12);
  header.write('JSON', 16);
  const bin = Buffer.alloc(8);
  bin.writeUInt32LE(vertices.length);
  bin.write('BIN', 4);
  return Buffer.concat([header, chunk, bin, vertices]);
}

function recovery(...args) {
  const python = process.platform === 'win32' ? 'python' : 'python3';
  execFileSync(python, ['-I', '-B', '../scripts/recovery.py', ...args], { timeout: 30000 });
}

const username = 'viewer';
const password = randomBytes(24).toString('hex');
const hostId = 'demo:compute-a';
const glbPath = 'servers/unit.glb';
const model = triangle();
const lab = mkdtempSync(join(tmpdir(), 'twin-drill-'));
const source = join(lab, 'source.db');
const models = join(lab, 'models');
const snapshot = join(lab, 'snapshot');
const target = join(lab, 'recovered');

async function seed() {
  process.env.DATABASE_URL = 'file:' + source;
  writeFileSync(source, '', { flag: 'wx', mode: 0o600 });
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push'], { timeout: 60000 });
  mkdirSync(join(models, 'servers'), { recursive: true });
  writeFileSync(join(models, glbPath), model);
  await prisma.user.create({ data: { username, passwordHash: await hashPassword(password), role: 'VIEWER' } });
  await prisma.room.create({ data: { id: 'lab', name: 'Lab', width: 6, depth: 6, height: 3 } });
  await prisma.rack.create({ data: { id: 'rack', roomId: 'lab', name: 'A', x: 1, y: 1 } });
  await prisma.assetModel.create({ data: {
    id: 'unit', name: 'Unit', type: 'SERVER', heightU: 1, networkPorts: 2, glbPath,
  } });
  await prisma.device.createMany({ data: [
    { id: 'a', name: 'A', rackId: 'rack', assetModelId: 'unit', zabbixHostId: hostId, uPosition: 1 },
    { id: 'b', name: 'B', rackId: 'rack', assetModelId: 'unit', uPosition: 2 },
  ] });
  await prisma.deviceConnection.create({ data: {
    sourceDeviceId: 'a', targetDeviceId: 'b', sourcePort: 'Port 1', targetPort: 'Port 2',
  } });
  const at = Date.now() - hour;
  const problems = [{ name: 'Drill alert', severity: 4, clock: Math.floor(at / 1000) }];
  await prisma.zabbixStatusCache.create({ data: { hostId, status: 'CRITICAL', metrics: JSON.stringify({ problems }) } });
  const sample = capture(await healthSnapshot(at, 30, false, 'offline'), at, 30);
  await archive(source + '.inspections-offline.json', sample);
  const frame = { at: Date.now() - replayInterval, states: 'OW' };
  await saveReplay(source + '.replay-offline.json', { ...frame, deviceIds: ['a', 'b'], roomIds: ['lab', 'lab'] });
  return { at, frame };
}

async function verify(app, { at, frame }) {
  await app.ready();
  assert.equal(app.monitoring.info().configured, false);
  assert.equal((await app.inject({ url: '/health' })).json().status, 'ok');
  assert.equal((await app.inject({ url: '/api/rooms' })).statusCode, 401);
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
  assert.equal(login.statusCode, 200);
  assert.equal(login.json().role, 'VIEWER');
  const token = login.cookies.find(cookie => cookie.name === 'token').value;
  async function get(url) {
    const response = await app.inject({ url, cookies: { token } });
    assert.equal(response.statusCode, 200, url);
    return response.json();
  }
  const rooms = await get('/api/rooms');
  assert.deepEqual(rooms.map(room => room.id), ['lab']);
  const [rack] = rooms[0].racks;
  assert.equal(rack.id, 'rack');
  assert.deepEqual(rack.devices.map(d => d.id).sort(), ['a', 'b']);
  const device = rack.devices.find(d => d.id === 'a');
  assert.equal(device.assetModel.glbPath, glbPath);
  assert.deepEqual(readFileSync(join(target, 'models', device.assetModel.glbPath)), model);
  const [wire] = await get('/api/device-connections');
  assert.deepEqual([wire.sourceDevice.id, wire.targetDevice.id], ['a', 'b']);
  const timeline = await get('/api/operations/events');
  assert.equal(timeline.source, 'demo');
  assert.deepEqual(timeline.events.find(row => row.name === 'Drill alert')?.deviceIds, ['a']);
  const inspections = await get('/api/operations/inspections');
  assert.equal(inspections.unavailable, false);
  assert.equal(inspections.days.find(day => day.first === at)?.attention[0]?.id, 'a');
  const replay = await get('/api/operations/replay?roomId=lab');
  assert.equal(replay.unavailable, false);
  assert.deepEqual(replay.deviceIds, ['a', 'b']);
  assert.deepEqual(replay.frames[0], frame);
  assert.equal(replay.frames.at(-1).states, 'CU');
}

let app;
try {
  const history = await seed();
  const started = performance.now();
  recovery('backup', source, snapshot, '--models', models);
  const backupMs = performance.now() - started;
  // The cache row was the last committed database change before the snapshot.
  const later = await prisma.room.create({ data: {
    id: 'later', name: 'Later', width: 4, depth: 4, height: 3, createdAt: new Date(),
  } });
  const sourceRooms = await prisma.room.count();
  assert.equal(sourceRooms, 2);
  await resetPrismaClient();

  const restore = performance.now();
  recovery('drill', snapshot, target);
  const drillMs = performance.now() - restore;
  process.env.DATABASE_URL = 'file:' + join(target, 'inventory.db');
  const { buildApp } = await import('../dist/app.js');
  app = await buildApp();
  await verify(app, history);
  const missedWrites = sourceRooms - await prisma.room.count();
  assert.equal(missedWrites, 1);
  const lastSaved = await prisma.zabbixStatusCache.findUniqueOrThrow({ where: { hostId } });
  const writeGapMs = later.createdAt.getTime() - lastSaved.updatedAt.getTime();
  assert.ok(writeGapMs >= 0);
  console.log(JSON.stringify({
    backupMs: Math.round(backupMs), drillMs: Math.round(drillMs),
    restoreThroughChecksMs: Math.round(performance.now() - restore),
    writeGapMs, missedWrites,
    verified: ['viewer login', 'room', 'rack', 'devices', 'wiring', 'GLB', 'alert target', 'inspections', 'replay'],
  }));
} finally {
  await app?.close();
  await resetPrismaClient();
  rmSync(lab, { recursive: true, force: true });
}
