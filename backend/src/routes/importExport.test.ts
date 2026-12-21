import { randomBytes } from 'node:crypto';
const fixturePassword = randomBytes(24).toString('hex');
process.env.FIXTURE_PASSWORD = fixturePassword;
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./importExport.test.db';
import { test } from 'node:test';
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { prisma, resetPrismaClient } from '../prisma.js';

async function loginAs(app: any, username: string) {
  const loginRes = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username, password: fixturePassword }
  });
  const cookies = loginRes.headers['set-cookie'];
  const cookieHeader = Array.isArray(cookies) ? cookies[0] : cookies;
  return cookieHeader ? cookieHeader.split(';')[0] : '';
}

test('Import/Export APIs (JSON only)', async (t) => {
  let app: any;

  t.before(async () => {
    try {
      fs.closeSync(fs.openSync(process.env.DATABASE_URL!.slice(7), 'a'));
      execSync('npx prisma db push --force-reset --accept-data-loss', {
        env: { ...process.env, DATABASE_URL: 'file:./importExport.test.db' },
        stdio: 'pipe'
      });
      execSync('node --import tsx prisma/seed.ts', {
        env: { ...process.env, DATABASE_URL: 'file:./importExport.test.db' },
        stdio: 'pipe'
      });
      await resetPrismaClient();
      const { buildApp } = await import('../app.js');
      app = await buildApp();
    } catch (err: any) {
      console.error('Test database setup failed:', err.stdout?.toString() || err.message);
      throw err;
    }
  });

  t.after(async () => {
    if (app) await app.close();
    await resetPrismaClient();
    try {
      if (fs.existsSync('importExport.test.db')) fs.unlinkSync('importExport.test.db');
      if (fs.existsSync('importExport.test.db-journal')) fs.unlinkSync('importExport.test.db-journal');
    } catch { /* ignore */ }
  });

  let adminCookie = '';
  let viewerCookie = '';

  t.beforeEach(async () => {
    adminCookie = await loginAs(app, 'admin');
    viewerCookie = await loginAs(app, 'viewer');
  });

  await t.test('CSV routes are removed', async () => {
    const exportCsv = await app.inject({
      method: 'GET',
      url: '/api/export/csv',
      headers: { cookie: adminCookie }
    });
    assert.strictEqual(exportCsv.statusCode, 404);

    const importCsv = await app.inject({
      method: 'POST',
      url: '/api/import/csv',
      headers: { cookie: adminCookie, 'content-type': 'text/csv' },
      payload: 'a,b\n1,2'
    });
    assert.strictEqual(importCsv.statusCode, 404);
  });

  await t.test('JSON Export and Import lifecycle', async () => {
    const exportRes = await app.inject({
      method: 'GET',
      url: '/api/export/json',
      headers: { cookie: viewerCookie }
    });
    assert.strictEqual(exportRes.statusCode, 200);
    assert.ok(exportRes.headers['content-type']?.includes('application/json'));
    const exportData = JSON.parse(exportRes.body);
    assert.ok(exportData.rooms);
    assert.ok(exportData.assetModels);
    assert.ok(Array.isArray(exportData.connections), 'export must include connections array');
    assert.ok(exportData.version);

    const newExportData = {
      ...exportData,
      connections: [],
      assetModels: [
        {
          name: 'Generic 2U',
          type: 'SERVER',
          heightU: 2,
          glbPath: null,
          authorAttribution: null
        }
      ],
      rooms: [
        {
          name: 'Imported Room JSON',
          width: 15,
          depth: 12,
          height: 3,
          racks: [
            {
              name: 'Rack Import J1',
              x: 2.5,
              y: 4.0,
              width: 0.6,
              depth: 1.0,
              heightU: 42,
              rotation: 90,
              devices: [
                {
                  name: 'Imported Web Server',
                  uPosition: 5,
                  zabbixHostId: 'zabbix-json-id',
                  zabbixHostName: 'zabbix-json-name',
                  assetModelName: 'Generic 2U'
                }
              ]
            }
          ]
        }
      ]
    };

    const importViewerRes = await app.inject({
      method: 'POST',
      url: '/api/import/json',
      headers: { cookie: viewerCookie },
      payload: newExportData
    });
    assert.strictEqual(importViewerRes.statusCode, 403);

    const importAdminRes = await app.inject({
      method: 'POST',
      url: '/api/import/json',
      headers: { cookie: adminCookie },
      payload: newExportData
    });
    assert.strictEqual(importAdminRes.statusCode, 200);
    const importResult = JSON.parse(importAdminRes.body);
    assert.strictEqual(importResult.status, 'ok');
    assert.strictEqual(importResult.imported.rooms, 1);
    assert.strictEqual(importResult.imported.racks, 1);
    assert.strictEqual(importResult.imported.devices, 1);

    const dbRoom = await prisma.room.findFirst({
      where: { name: 'Imported Room JSON' },
      include: { racks: { include: { devices: true } } }
    });
    assert.ok(dbRoom);
    assert.strictEqual(dbRoom!.racks.length, 1);
    assert.strictEqual(dbRoom!.racks[0].name, 'Rack Import J1');
    assert.strictEqual(dbRoom!.racks[0].devices.length, 1);
    assert.strictEqual(dbRoom!.racks[0].devices[0].name, 'Imported Web Server');
  });

  await t.test('JSON replace restores cables end-to-end', async () => {
    // Build a known layout with two devices + one cable
    await prisma.deviceConnection.deleteMany({});
    await prisma.device.deleteMany({});
    await prisma.rack.deleteMany({});
    await prisma.room.deleteMany({});

    const model = await prisma.assetModel.findFirst({ where: { name: 'Generic 2U' } });
    assert.ok(model, 'seed model required');

    const room = await prisma.room.create({
      data: { name: 'Cable Room', width: 10, depth: 8, height: 3 }
    });
    const rack = await prisma.rack.create({
      data: {
        roomId: room.id,
        name: 'Cable Rack',
        x: 1, y: 1, width: 0.6, depth: 1, heightU: 42, rotation: 0
      }
    });
    const devA = await prisma.device.create({
      data: {
        name: 'Server A',
        rackId: rack.id,
        roomId: room.id,
        assetModelId: model!.id,
        uPosition: 1
      }
    });
    const devB = await prisma.device.create({
      data: {
        name: 'Server B',
        rackId: rack.id,
        roomId: room.id,
        assetModelId: model!.id,
        uPosition: 5
      }
    });
    await prisma.deviceConnection.create({
      data: {
        sourceDeviceId: devA.id,
        targetDeviceId: devB.id,
        sourcePort: 'ETH0',
        targetPort: 'ETH1',
        portLabel: 'A-B'
      }
    });

    const exportRes = await app.inject({
      method: 'GET',
      url: '/api/export/json',
      headers: { cookie: adminCookie }
    });
    assert.strictEqual(exportRes.statusCode, 200);
    const snapshot = JSON.parse(exportRes.body);
    assert.ok(Array.isArray(snapshot.connections));
    assert.strictEqual(snapshot.connections.length, 1, 'export must include the cable');
    assert.strictEqual(snapshot.connectionTableCount, 1);
    assert.strictEqual(snapshot.connections[0].sourcePort, 'ETH0');
    assert.strictEqual(snapshot.connections[0].targetPort, 'ETH1');
    assert.strictEqual(snapshot.connections[0].source.device, 'Server A');
    assert.strictEqual(snapshot.connections[0].target.device, 'Server B');
    assert.ok(snapshot.connections[0].sourceDeviceId, 'export must include sourceDeviceId');
    assert.ok(snapshot.connections[0].targetDeviceId, 'export must include targetDeviceId');

    // Marker room to prove wipe
    await prisma.room.create({
      data: { name: '__TEMP_REPLACE_MARKER__', width: 1, depth: 1, height: 1 }
    });

    const replaceRes = await app.inject({
      method: 'POST',
      url: '/api/import/json',
      headers: { cookie: adminCookie },
      payload: { ...snapshot, mode: 'replace' }
    });
    assert.strictEqual(replaceRes.statusCode, 200);
    const body = JSON.parse(replaceRes.body);
    assert.strictEqual(body.imported.mode, 'replace');
    assert.strictEqual(body.imported.connections, 1, 'import must restore cable count');
    assert.strictEqual(body.imported.skippedConnections ?? 0, 0);

    assert.strictEqual(
      await prisma.room.findFirst({ where: { name: '__TEMP_REPLACE_MARKER__' } }),
      null
    );

    const connCount = await prisma.deviceConnection.count();
    assert.strictEqual(connCount, 1, 'DB must have exactly one cable after replace');

    const restored = await prisma.deviceConnection.findFirst({
      include: {
        sourceDevice: true,
        targetDevice: true
      }
    });
    assert.ok(restored);
    assert.strictEqual(restored!.sourcePort, 'ETH0');
    assert.strictEqual(restored!.targetPort, 'ETH1');
    assert.strictEqual(restored!.sourceDevice.name, 'Server A');
    assert.strictEqual(restored!.targetDevice.name, 'Server B');
  });

  await t.test('JSON replace preserves device ids so cables + notes restore', async () => {
    await prisma.deviceConnection.deleteMany({});
    await prisma.device.deleteMany({});
    await prisma.rack.deleteMany({});
    await prisma.room.deleteMany({});

    const model = await prisma.assetModel.findFirst({ where: { name: 'Generic 2U' } });
    assert.ok(model);

    const room = await prisma.room.create({
      data: { name: 'Preserve Room', width: 10, depth: 8, height: 3 }
    });
    const rack = await prisma.rack.create({
      data: {
        roomId: room.id, name: 'R1', x: 1, y: 1, width: 0.6, depth: 1, heightU: 42, rotation: 0
      }
    });
    const fixedIdA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const fixedIdB = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    await prisma.device.create({
      data: {
        id: fixedIdA, name: 'UPS1', rackId: rack.id, roomId: room.id,
        assetModelId: model!.id, uPosition: 1, notes: 'note-a'
      }
    });
    await prisma.device.create({
      data: {
        id: fixedIdB, name: 'SRV1', rackId: rack.id, roomId: room.id,
        assetModelId: model!.id, uPosition: 10, notes: 'note-b'
      }
    });
    await prisma.deviceConnection.create({
      data: {
        sourceDeviceId: fixedIdA,
        targetDeviceId: fixedIdB,
        sourcePort: 'Outlet 1',
        targetPort: 'Power Input 1',
      }
    });

    const exportRes = await app.inject({
      method: 'GET',
      url: '/api/export/json',
      headers: { cookie: adminCookie }
    });
    const snapshot = JSON.parse(exportRes.body);
    assert.strictEqual(snapshot.connections.length, 1);
    assert.strictEqual(snapshot.notesDeviceCount, 2);

    // Wipe marker
    await prisma.room.create({ data: { name: '__WIPE__', width: 1, depth: 1, height: 1 } });

    const res = await app.inject({
      method: 'POST',
      url: '/api/import/json',
      headers: { cookie: adminCookie },
      payload: { ...snapshot, mode: 'replace' }
    });
    assert.strictEqual(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.imported.connections, 1, JSON.stringify(body.imported));
    assert.ok((body.imported.notesUpdated ?? 0) >= 1, 'notes should be applied');

    // IDs preserved
    const a = await prisma.device.findUnique({ where: { id: fixedIdA } });
    const b = await prisma.device.findUnique({ where: { id: fixedIdB } });
    assert.ok(a, 'device A id preserved');
    assert.ok(b, 'device B id preserved');
    assert.strictEqual(a!.notes, 'note-a');
    assert.strictEqual(b!.notes, 'note-b');
    assert.strictEqual(await prisma.deviceConnection.count(), 1);
  });

  await t.test('JSON replace restores cables from live-API shaped connections (ids only)', async () => {
    // Mimics client export repair: connections have sourceDeviceId/targetDeviceId
    // and minimal source/target name fields (room/rack may be null).
    await prisma.deviceConnection.deleteMany({});
    await prisma.device.deleteMany({});
    await prisma.rack.deleteMany({});
    await prisma.room.deleteMany({});

    const model = await prisma.assetModel.findFirst({ where: { name: 'Generic 2U' } });
    assert.ok(model, 'seed model required');

    const room = await prisma.room.create({
      data: { name: 'LiveShape Room', width: 10, depth: 8, height: 3 }
    });
    const rack = await prisma.rack.create({
      data: {
        roomId: room.id, name: 'R1', x: 1, y: 1, width: 0.6, depth: 1, heightU: 42, rotation: 0
      }
    });
    const a = await prisma.device.create({
      data: { name: 'PDU1', rackId: rack.id, roomId: room.id, assetModelId: model!.id, uPosition: 1 }
    });
    const b = await prisma.device.create({
      data: { name: 'SRV1', rackId: rack.id, roomId: room.id, assetModelId: model!.id, uPosition: 5 }
    });
    await prisma.deviceConnection.create({
      data: {
        sourceDeviceId: a.id,
        targetDeviceId: b.id,
        sourcePort: 'Outlet 1',
        targetPort: 'Power Input 1',
        portLabel: 'Outlet 1 ➔ Power Input 1',
      }
    });

    const snapshot = {
      version: '1.3',
      mode: 'replace',
      assetModels: [{
        name: model!.name, type: model!.type, heightU: model!.heightU,
        width: model!.width, depth: model!.depth, height: model!.height,
        powerInputs: model!.powerInputs, powerOutlets: model!.powerOutlets, networkPorts: model!.networkPorts,
      }],
      rooms: [{
        name: room.name, width: 10, depth: 8, height: 3,
        devices: [],
        racks: [{
          name: 'R1', x: 1, y: 1, width: 0.6, depth: 1, heightU: 42, rotation: 0,
          devices: [
            { id: a.id, name: 'PDU1', uPosition: 1, assetModelName: model!.name },
            { id: b.id, name: 'SRV1', uPosition: 5, assetModelName: model!.name },
          ],
        }],
      }],
      // Shape after frontend live-API fill (room/rack null is common when byId incomplete)
      connections: [{
        sourceDeviceId: a.id,
        targetDeviceId: b.id,
        source: { room: null, rack: null, device: 'PDU1' },
        target: { room: null, rack: null, device: 'SRV1' },
        sourcePort: 'Outlet 1',
        targetPort: 'Power Input 1',
        portLabel: 'Outlet 1 ➔ Power Input 1',
      }],
    };

    const res = await app.inject({
      method: 'POST',
      url: '/api/import/json',
      headers: { cookie: adminCookie },
      payload: snapshot,
    });
    assert.strictEqual(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.imported.connections, 1, `expected 1 cable, got ${JSON.stringify(body.imported)}`);
    assert.strictEqual(body.imported.skippedConnections ?? 0, 0, JSON.stringify(body.imported.skipSamples));
    assert.strictEqual(await prisma.deviceConnection.count(), 1);
  });

  await t.test('JSON merge updates notes on existing devices', async () => {
    const model = await prisma.assetModel.findFirst();
    assert.ok(model, 'seed model required');

    const room = await prisma.room.create({
      data: { name: `NotesRoom-${Date.now()}`, width: 10, depth: 8, height: 3 }
    });
    const rack = await prisma.rack.create({
      data: {
        roomId: room.id,
        name: 'NotesRack',
        x: 1, y: 1, width: 0.6, depth: 1, heightU: 42, rotation: 0
      }
    });
    const dev = await prisma.device.create({
      data: {
        name: 'NotesServer',
        rackId: rack.id,
        roomId: room.id,
        assetModelId: model!.id,
        uPosition: 1,
        notes: null
      }
    });

    const payload = {
      version: '1.3',
      mode: 'merge',
      assetModels: [{ name: model!.name, type: model!.type, heightU: model!.heightU }],
      rooms: [{
        name: room.name,
        width: 10,
        depth: 8,
        height: 3,
        devices: [],
        racks: [{
          name: 'NotesRack',
          x: 1, y: 1, width: 0.6, depth: 1, heightU: 42, rotation: 0,
          devices: [{
            id: dev.id,
            name: 'NotesServer',
            uPosition: 1,
            assetModelName: model!.name,
            notes: 'imported note text'
          }]
        }]
      }],
      connections: []
    };

    const res = await app.inject({
      method: 'POST',
      url: '/api/import/json',
      headers: { cookie: adminCookie },
      payload
    });
    assert.strictEqual(res.statusCode, 200, res.body);

    const updated = await prisma.device.findUnique({ where: { id: dev.id } });
    assert.ok(updated);
    assert.strictEqual(updated!.notes, 'imported note text');
  });

  await t.test('Import invalid JSON returns 400', async () => {
    const res1 = await app.inject({
      method: 'POST',
      url: '/api/import/json',
      headers: { cookie: adminCookie },
      payload: { invalid: 'format' }
    });
    assert.strictEqual(res1.statusCode, 400);
  });

  await t.test('Export includes room/rack/device ids (v3)', async () => {
    await prisma.deviceConnection.deleteMany({});
    await prisma.device.deleteMany({});
    await prisma.rack.deleteMany({});
    await prisma.room.deleteMany({});

    const model = await prisma.assetModel.findFirst();
    assert.ok(model);
    const room = await prisma.room.create({
      data: { name: 'IdRoom', width: 10, depth: 8, height: 3 }
    });
    const rack = await prisma.rack.create({
      data: {
        roomId: room.id, name: 'IdRack', x: 1, y: 1, width: 0.6, depth: 1, heightU: 42, rotation: 0
      }
    });
    const dev = await prisma.device.create({
      data: {
        name: 'IdDev', rackId: rack.id, roomId: room.id, assetModelId: model!.id, uPosition: 1, notes: 'n1'
      }
    });

    const exportRes = await app.inject({
      method: 'GET',
      url: '/api/export/json',
      headers: { cookie: adminCookie }
    });
    assert.strictEqual(exportRes.statusCode, 200);
    const snap = JSON.parse(exportRes.body);
    assert.strictEqual(snap.version, '3.0');
    assert.strictEqual(snap.rooms[0].id, room.id);
    assert.strictEqual(snap.rooms[0].racks[0].id, rack.id);
    assert.strictEqual(snap.rooms[0].racks[0].devices[0].id, dev.id);
    assert.strictEqual(snap.rooms[0].racks[0].devices[0].notes, 'n1');
  });

  await t.test('Replace preserves room/rack/device ids and does not create ghosts', async () => {
    await prisma.deviceConnection.deleteMany({});
    await prisma.device.deleteMany({});
    await prisma.rack.deleteMany({});
    await prisma.room.deleteMany({});

    const model = await prisma.assetModel.findFirst({ where: { name: 'Generic 2U' } });
    assert.ok(model);

    const roomId = '11111111-1111-1111-1111-111111111111';
    const rackId = '22222222-2222-2222-2222-222222222222';
    const devA = '33333333-3333-3333-3333-333333333333';
    const devB = '44444444-4444-4444-4444-444444444444';

    await prisma.room.create({
      data: { id: roomId, name: 'Stable Room', width: 10, depth: 8, height: 3 }
    });
    await prisma.rack.create({
      data: {
        id: rackId, roomId, name: 'Stable Rack', x: 1, y: 1, width: 0.6, depth: 1, heightU: 42, rotation: 0
      }
    });
    await prisma.device.create({
      data: {
        id: devA, name: 'A', rackId, roomId, assetModelId: model!.id, uPosition: 1, notes: 'na'
      }
    });
    await prisma.device.create({
      data: {
        id: devB, name: 'B', rackId, roomId, assetModelId: model!.id, uPosition: 5, notes: 'nb'
      }
    });
    await prisma.deviceConnection.create({
      data: {
        sourceDeviceId: devA,
        targetDeviceId: devB,
        sourcePort: 'P1',
        targetPort: 'P2',
      }
    });

    const exportRes = await app.inject({
      method: 'GET',
      url: '/api/export/json',
      headers: { cookie: adminCookie }
    });
    const snapshot = JSON.parse(exportRes.body);

    // Extra junk that must vanish on replace
    await prisma.room.create({ data: { name: 'GHOST_SHOULD_DIE', width: 1, depth: 1, height: 1 } });

    const res = await app.inject({
      method: 'POST',
      url: '/api/import/json',
      headers: { cookie: adminCookie },
      payload: { ...snapshot, mode: 'replace' }
    });
    assert.strictEqual(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.imported.mode, 'replace');
    assert.strictEqual(body.imported.roomsTotal, 1, 'exactly one room after replace');
    assert.strictEqual(body.imported.racksTotal, 1);
    assert.strictEqual(body.imported.devicesTotal, 2);
    assert.strictEqual(body.imported.connections, 1);
    assert.strictEqual(body.imported.connectionsTotal, 1);
    assert.strictEqual(body.imported.skippedConnections ?? 0, 0);

    assert.ok(await prisma.device.findUnique({ where: { id: devA } }));
    assert.ok(await prisma.device.findUnique({ where: { id: devB } }));
    assert.ok(await prisma.room.findUnique({ where: { id: roomId } }));
    assert.ok(await prisma.rack.findUnique({ where: { id: rackId } }));
    assert.strictEqual(
      await prisma.room.findFirst({ where: { name: 'GHOST_SHOULD_DIE' } }),
      null
    );
    assert.strictEqual((await prisma.device.findUnique({ where: { id: devA } }))!.notes, 'na');
  });

  await t.test('Merge does not create ghost room for same name (case-insensitive)', async () => {
    await prisma.deviceConnection.deleteMany({});
    await prisma.device.deleteMany({});
    await prisma.rack.deleteMany({});
    await prisma.room.deleteMany({});

    const model = await prisma.assetModel.findFirst();
    assert.ok(model);

    const room = await prisma.room.create({
      data: { name: 'Main Room', width: 10, depth: 8, height: 3 }
    });
    const rack = await prisma.rack.create({
      data: {
        roomId: room.id, name: 'R1', x: 1, y: 1, width: 0.6, depth: 1, heightU: 42, rotation: 0
      }
    });
    await prisma.device.create({
      data: {
        name: 'Srv', rackId: rack.id, roomId: room.id, assetModelId: model!.id, uPosition: 1
      }
    });

    const beforeRooms = await prisma.room.count();

    const payload = {
      version: '2.0',
      mode: 'merge',
      assetModels: [{ name: model!.name, type: model!.type, heightU: model!.heightU }],
      rooms: [{
        // different id, same name with different case/spacing
        id: '99999999-9999-9999-9999-999999999999',
        name: '  main room  ',
        width: 12,
        depth: 9,
        height: 3,
        devices: [],
        racks: [{
          name: 'R1',
          x: 2, y: 2, width: 0.6, depth: 1, heightU: 42, rotation: 0,
          devices: [{
            name: 'Srv',
            uPosition: 2,
            assetModelName: model!.name,
            notes: 'merged-note'
          }]
        }]
      }],
      connections: []
    };

    const res = await app.inject({
      method: 'POST',
      url: '/api/import/json',
      headers: { cookie: adminCookie },
      payload
    });
    assert.strictEqual(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.imported.roomsTotal, beforeRooms, 'must not add a ghost room');
    assert.strictEqual(body.imported.roomsCreated, 0);

    const roomsNamed = await prisma.room.findMany({
      where: { name: { contains: 'main room' } }
    });
    // Prisma SQLite contains is case-sensitive sometimes; check count by key
    const all = await prisma.room.findMany();
    const sameName = all.filter((r) => r.name.trim().toLowerCase() === 'main room');
    assert.strictEqual(sameName.length, 1, 'only one Main Room');

    const updated = await prisma.device.findFirst({ where: { name: 'Srv' } });
    assert.ok(updated);
    assert.strictEqual(updated!.notes, 'merged-note');
    assert.strictEqual(updated!.uPosition, 2);
    // room dimensions updated on merge
    const r = await prisma.room.findUnique({ where: { id: room.id } });
    assert.strictEqual(r!.width, 12);
  });

  await t.test('Legacy v1.2 export (no device ids) restores cables by name', async () => {
    await prisma.deviceConnection.deleteMany({});
    await prisma.device.deleteMany({});
    await prisma.rack.deleteMany({});
    await prisma.room.deleteMany({});

    const model = await prisma.assetModel.findFirst({ where: { name: 'Generic 2U' } });
    assert.ok(model);

    // Legacy-shaped payload: no room/rack/device ids, connections only by name
    const payload = {
      version: '1.2',
      mode: 'replace',
      assetModels: [{
        name: model!.name, type: model!.type, heightU: model!.heightU,
      }],
      rooms: [{
        name: 'Legacy Room',
        width: 10, depth: 8, height: 3,
        devices: [],
        racks: [{
          name: 'Rack-A',
          x: 1, y: 1, width: 0.6, depth: 1, heightU: 42, rotation: 0,
          devices: [
            { name: 'legacy-src', uPosition: 1, assetModelName: model!.name, notes: 'n1' },
            { name: 'legacy-tgt', uPosition: 5, assetModelName: model!.name },
          ],
        }],
      }],
      connections: [{
        // No sourceDeviceId / targetDeviceId (old export)
        source: { room: 'Legacy Room', rack: 'Rack-A', device: 'legacy-src' },
        target: { room: 'Legacy Room', rack: 'Rack-A', device: 'legacy-tgt' },
        sourcePort: 'ETH0',
        targetPort: 'ETH1',
      }],
    };

    const res = await app.inject({
      method: 'POST',
      url: '/api/import/json',
      headers: { cookie: adminCookie },
      payload,
    });
    assert.strictEqual(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.imported.connections, 1, JSON.stringify(body.imported));
    assert.strictEqual(body.imported.skippedConnections ?? 0, 0);
    assert.strictEqual(await prisma.deviceConnection.count(), 1);
    const notesDev = await prisma.device.findFirst({ where: { name: 'legacy-src' } });
    assert.strictEqual(notesDev!.notes, 'n1');
  });

  await t.test('Replace with 13-cable live-shaped snapshot restores all', async () => {
    await prisma.deviceConnection.deleteMany({});
    await prisma.device.deleteMany({});
    await prisma.rack.deleteMany({});
    await prisma.room.deleteMany({});

    const model = await prisma.assetModel.findFirst({ where: { name: 'Generic 2U' } });
    assert.ok(model);

    const roomId = 'aaaaaaaa-0000-0000-0000-000000000001';
    const rackId = 'aaaaaaaa-0000-0000-0000-000000000002';
    const devices: { id: string; name: string }[] = [];
    for (let i = 0; i < 14; i++) {
      devices.push({
        id: `bbbbbbbb-0000-0000-0000-${String(i).padStart(12, '0')}`,
        name: `Dev${i}`,
      });
    }

    await prisma.room.create({
      data: { id: roomId, name: 'DC1', width: 10, depth: 8, height: 3 }
    });
    await prisma.rack.create({
      data: {
        id: rackId, roomId, name: 'RackA', x: 1, y: 1, width: 0.6, depth: 1, heightU: 42, rotation: 0
      }
    });
    for (let i = 0; i < devices.length; i++) {
      await prisma.device.create({
        data: {
          id: devices[i].id,
          name: devices[i].name,
          rackId,
          roomId,
          assetModelId: model!.id,
          uPosition: i * model.heightU + 1,
          notes: i === 0 ? 'first' : null,
        }
      });
    }
    for (let i = 0; i < 13; i++) {
      await prisma.deviceConnection.create({
        data: {
          sourceDeviceId: devices[i].id,
          targetDeviceId: devices[i + 1].id,
          sourcePort: `Out${i}`,
          targetPort: `In${i}`,
        }
      });
    }

    const exportRes = await app.inject({
      method: 'GET',
      url: '/api/export/json',
      headers: { cookie: adminCookie }
    });
    const snapshot = JSON.parse(exportRes.body);
    assert.strictEqual(snapshot.connections.length, 13);

    // Reproduce a legacy unchecksummed v2 file. A modified v3 is rejected below.
    snapshot.version = '2.0';
    delete snapshot.checksum;
    delete snapshot.settings;
    // Corrupt name fields like live-API repair sometimes does (ids only)
    snapshot.connections = snapshot.connections.map((c: any) => ({
      sourceDeviceId: c.sourceDeviceId,
      targetDeviceId: c.targetDeviceId,
      source: { room: null, rack: null, device: null },
      target: { room: null, rack: null, device: null },
      sourcePort: c.sourcePort,
      targetPort: c.targetPort,
      portLabel: null,
    }));

    await prisma.room.create({ data: { name: 'EXTRA', width: 1, depth: 1, height: 1 } });

    const res = await app.inject({
      method: 'POST',
      url: '/api/import/json',
      headers: { cookie: adminCookie },
      payload: { ...snapshot, mode: 'replace' }
    });
    assert.strictEqual(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.imported.connections, 13, JSON.stringify(body.imported));
    assert.strictEqual(body.imported.skippedConnections ?? 0, 0);
    assert.strictEqual(body.imported.roomsTotal, 1);
    assert.strictEqual(await prisma.deviceConnection.count(), 13);
    assert.strictEqual((await prisma.device.findUnique({ where: { id: devices[0].id } }))!.notes, 'first');
  });

  await t.test('legacy restore inherits existing model size and rejects an out-of-bounds placement atomically', async () => {
    const inherited=await prisma.assetModel.create({data:{name:'Legacy 4U fixture', type:'SERVER', heightU:4}});
    const backup=(uPosition:number)=>({
      version:'2.0', mode:'replace', assetModels:[{name:inherited.name}],
      rooms:[{name:'Legacy restore fixture',width:5,depth:4,height:3,racks:[
        {name:'Four slots',x:2,y:2,heightU:4,devices:[{name:'Server',assetModelName:inherited.name,uPosition}]},
      ]}],
      connections:[],
    });
    const restore=(uPosition:number)=>app.inject({
      method:'POST',url:'/api/import/json',headers:{cookie:adminCookie},payload:backup(uPosition),
    });
    const before=await prisma.room.findMany({orderBy:{id:'asc'}});
    const rejected=await restore(2);
    assert.equal(rejected.statusCode,400,rejected.body);
    assert.deepEqual(await prisma.room.findMany({orderBy:{id:'asc'}}),before);
    const accepted=await restore(1);
    assert.equal(accepted.statusCode,200,accepted.body);
    const room=await prisma.room.findFirstOrThrow({where:{name:'Legacy restore fixture'},
      include:{racks:{include:{devices:{include:{assetModel:true}}}}}});
    assert.equal(room.racks[0].devices[0].assetModel.id,inherited.id);
    assert.equal(room.racks[0].devices[0].assetModel.heightU,4);
    assert.equal(room.racks[0].devices[0].uPosition,1);
  });

  await t.test('v3 restores a complete inventory to empty and populated targets, without credentials', async () => {
    const { checksum } = await import('../services/inventorySnapshot.js');
    const clear = async () => {
      await prisma.deviceConnection.deleteMany();
      await prisma.device.deleteMany();
      await prisma.rack.deleteMany();
      await prisma.room.deleteMany();
      await prisma.assetModel.deleteMany();
      await prisma.appSetting.deleteMany();
    };
    await clear();
    const admin = { cookie: adminCookie };
    const snapshot = async (cookie = adminCookie) => {
      const res = await app.inject({ method:'GET', url:'/api/export/json', headers:{cookie} });
      assert.equal(res.statusCode, 200, res.body);
      return res.json();
    };
    const replace = (data: object, cookie = adminCookie) => app.inject({
      method:'POST', url:'/api/import/json', headers:{cookie}, payload:{ ...data, mode:'replace' },
    });
    const room = await prisma.room.create({ data: {name:'Restore lab', width:7, depth:8, height:3} });
    const rack = await prisma.rack.create({ data: {roomId:room.id, name:'Test rack', x:3,y:4,rotation:37} });
    const model = await prisma.assetModel.create({ data: {
      name:'Storage', type:'SERVER', heightU:2, networkPorts:6, glbPath:'/models/sample.glb',
      authorAttribution:'Example', portLayout:'{"networkPorts":{"face":"rear","rows":2}}',
    } });
    const first = await prisma.device.create({data:{
      name:'Same',rackId:rack.id,uPosition:4,assetModelId:model.id,zabbixHostId:'17,18',
      zabbixHostName:'Alpha,Beta',pinnedMetricKeys:'["system.cpu.util"]',notes:'  note\n  ',
      purchaseDate:'2025-01-01',contractStartDate:'2025-02-01',contractEndDate:'2028-02-01',
      serviceMethod:'On site',contractNotes:'Contract A',
    }});
    const floor = await prisma.device.create({data:{
      name:'Same',roomId:room.id,assetModelId:model.id,x:1.2,y:1.5,z:.02,rotation:127,width:.8,depth:.6,height:.5,
    }});
    const wire = await prisma.deviceConnection.create({data:{
      sourceDeviceId:first.id,targetDeviceId:floor.id,sourcePort:'',targetPort:'eth3',portLabel:'custom',
    }});
    const settings = [
      {key:'host.alias.v1.demo.demo:compute-a',value:JSON.stringify('Demo Application')},
      {key:'vm.pins.v1.18',value:'["system.cpu.util"]'},
      {key:'contractReminderDays',value:'60'},
      {key:'inspectionOrder',value:JSON.stringify([first.id])},
      {key:'user_guide_overrides',value:'{"room":{"titleZh":"測試機房"}}'},
      {key:'zabbix.sync.v1',value:'{"intervalSec":40,"batchSize":10,"timeoutMs":5000}'},
      {key:'zabbix.mapping.v1',value:'{"cpu":"cpu.used","memory":"","disk":""}'},
      {key:'zabbix.sources.v1.17',value:JSON.stringify({disk:{key:'fs.free',mode:'free'},
        tables:[{title:'Storage',headers:['Used'],digits:2,rows:[[[{key:'fs.used'},' %']]]}]})},
    ];
    const bag = {id:'sample',x:5,y:5,z:0,rotation:0,q:[0,0,0,1]};
    const connection = 'zabbix.connection.v1';
    await prisma.appSetting.createMany({data:[...settings,
      {key:'room.snacks.'+room.id,value:JSON.stringify({revision:'old',items:[bag]})},
      {key:connection,value:'secret-source'},{key:'future.private',value:'secret-other'}]});
    const pin = (host:string) => app.inject({method:'PATCH',url:'/api/devices/'+first.id+'/vm-pins',headers:admin,
      payload:{host,keys:['system.cpu.util']}});
    assert.equal((await pin('17')).statusCode,404);
    assert.equal((await pin('18')).statusCode,200);
    const rooms = await app.inject({method:'GET',url:'/api/rooms',headers:admin});
    assert.deepEqual(rooms.json()[0].racks[0].devices[0].vmPins,{'18':['system.cpu.util']});
    const data = await snapshot();
    assert.equal(data.settings.length,settings.length);
    assert.equal(JSON.stringify(data).includes('secret-'),false);
    assert.equal((await snapshot(viewerCookie)).settings,undefined);
    assert.equal((await replace(data,viewerCookie)).statusCode,403);
    const users = await prisma.user.findMany({orderBy:{id:'asc'}});
    for (const existing of [false,true]) {
      await clear();
      if (existing) {
        await prisma.assetModel.create({data:{name:model.name,type:'OTHER',heightU:4}});
        await prisma.assetModel.create({data:{name:'Spare',type:'OTHER',heightU:1}});
        await prisma.room.create({data:{name:'Extra',width:4,depth:4,height:3}});
        await prisma.appSetting.createMany({data:[{key:connection,value:'target-only'},
          {key:'future.private',value:'protected'},{key:'contractReminderDays',value:'7'},
          {key:'zabbix.sources.v1.999',value:'{}'}]});
      }
      const res=await replace(data);
      assert.equal(res.statusCode,200,res.body);
      assert.equal(res.json().imported.verified,true);
      assert.deepStrictEqual(await prisma.assetModel.findMany(),[model]);
      assert.deepStrictEqual(await prisma.room.findMany(),[room]);
      assert.deepStrictEqual(await prisma.rack.findMany(),[rack]);
      assert.deepStrictEqual(await prisma.device.findUnique({where:{id:first.id}}),first);
      assert.deepStrictEqual(await prisma.device.findUnique({where:{id:floor.id}}),floor);
      assert.deepStrictEqual(await prisma.deviceConnection.findMany(),[wire]);
      assert.deepStrictEqual(await prisma.user.findMany({orderBy:{id:'asc'}}),users);
      assert.equal((await prisma.appSetting.findUnique({where:{key:connection}}))?.value,existing?'target-only':undefined);
      assert.equal((await prisma.appSetting.findUnique({where:{key:'future.private'}}))?.value,existing?'protected':undefined);
      const after = await snapshot();
      assert.equal(after.checksum,data.checksum);
      assert.deepStrictEqual(after.settings,data.settings);
      assert.deepStrictEqual(after.rooms[0].snacks,[bag]);
    }
    const marker=await prisma.room.create({data:{name:'Rollback',width:4,depth:4,height:3}});
    assert.equal((await replace({...data,expectedChecksum:data.checksum})).statusCode,409);
    const altered=structuredClone(data);
    altered.connections=[];
    assert.equal((await replace(altered)).statusCode,400);
    const unsafe=structuredClone(data);
    unsafe.settings.push({key:connection,value:'overwrite'});
    unsafe.checksum=checksum(unsafe);
    assert.equal((await replace(unsafe)).statusCode,400);
    const broken=structuredClone(data);
    broken.rooms[0].racks[0].devices[0].uPosition=100;
    broken.checksum=checksum(broken);
    assert.equal((await replace(broken)).statusCode,400);
    assert.ok(await prisma.room.findUnique({where:{id:marker.id}}));
    assert.equal((await prisma.appSetting.findUnique({where:{key:connection}}))?.value,'target-only');
    assert.deepStrictEqual(await prisma.deviceConnection.findMany(),[wire]);
  });
  await t.test('legacy imports preserve omitted fields and roll back invalid placements or contracts', async () => {
    const headers = { cookie: adminCookie };
    const send = (payload: object) => app.inject({method:'POST', url:'/api/import/json', headers, payload});
    const snapshot = async () => (await app.inject({url:'/api/export/json', headers})).json();
    const model = { name: 'Property 2U', heightU: 2, type: 'SERVER' };
    const inventory = (floor: object, rack: object, heightU = 8) => ({
      assetModels: [model],
      rooms: [{name:'Property room', devices:[{name:'Floor', assetModelName:model.name,...floor}],
        racks:[{name:'Rack', heightU, devices:[
          {name:'Base', assetModelName:model.name, uPosition:1},
          {name:'Top', assetModelName:model.name, uPosition:6,...rack},
        ]}]}],
    });
    for (const mode of ['replace','merge']) {
      const result = await send({...inventory({}, {uPosition:'6'}), mode});
      assert.equal(result.statusCode,200,'legacy files may encode a slot as a numeric string');
      assert.equal((await snapshot()).rooms[0].racks[0].devices.find((d:any)=>d.name==='Top').uPosition,6);
    }
    const saved = {notes:'Keep', contractStartDate:'2026-02-01', contractEndDate:'2026-05-01', pinnedMetricKeys:['cpu']};
    const first = await send({...inventory(saved,saved), mode:'replace'});
    assert.equal(first.statusCode,200,first.body);
    for (const patch of [{}, {notes:null}, {pinnedMetricKeys:[]}, {serviceMethod:' Field '}]) {
      const before = await snapshot();
      const result = await send(inventory(patch,patch));
      assert.equal(result.statusCode,200,result.body);
      const after = await snapshot();
      const pair = (data:any) => [data.rooms[0].devices[0],data.rooms[0].racks[0].devices.find((d:any)=>d.name==='Top')];
      for (const [i, device] of pair(after).entries()) {
        const expected = {...pair(before)[i], ...patch};
        if ('serviceMethod' in patch) expected.serviceMethod = 'Field';
        if ('pinnedMetricKeys' in patch) expected.pinnedMetricKeys = null;
        assert.deepStrictEqual(device, expected);
      }
    }
    const checksum = (await snapshot()).checksum;
    for (const mode of ['merge','replace']) {
      for (const data of [
        ...[0, 1, 2, 3.5, 8, 9].map(uPosition => inventory({notes:'rollback'}, {uPosition})),
        ...[0, 4, 6, 7.5].map(h => inventory({notes:'rollback'}, {}, h)),
        inventory({notes:'rollback'}, {contractEndDate:'2025-02-29'}),
        inventory({contractStartDate:'2026-06-01', contractEndDate:'2026-02-01'}, {}),
      ]) {
        const result = await send({...data, mode});
        assert.equal(result.statusCode,400,mode+' '+JSON.stringify(data)+' '+result.body);
        assert.equal((await snapshot()).checksum,checksum);
      }
    }
  });
  await t.test('legacy cable endpoints remain distinct under separator characters and ambiguous names', async () => {
    const headers = {cookie:adminCookie};
    const model = {name:'Test switch',heightU:1,type:'SWITCH'};
    const device = (id:string,name:string) => ({id,name,assetModelName:model.name});
    for (const flip of [false,true]) {
      const rooms = [
        {name:'North::A',racks:[{name:'B',devices:[device('a|b','peer')]}],devices:[device('c','one')]},
        {name:'North',racks:[{name:'A::B',devices:[device('a','peer')]}],devices:[device('b|c','two')]},
      ];
      if (flip) rooms.reverse();
      const port = {sourcePort:'Port 1',targetPort:'Port 1'};
      const connections = [
        {...port,source:{room:'North::A',rack:'B',device:'peer'},targetDeviceId:'c'},
        {...port,source:{room:'North',rack:'A::B',device:'peer'},targetDeviceId:'b|c'},
        {...port,sourceDevice:'peer',targetDeviceId:'c',sourcePort:'Port 2'},
      ];
      const result = await app.inject({method:'POST',url:'/api/import/json',headers,
        payload:{mode:'replace',assetModels:[model],rooms,connections}});
      assert.equal(result.statusCode,200,result.body);
      assert.equal(result.json().imported.skippedConnections,1);
      const data = (await app.inject({url:'/api/export/json',headers})).json();
      assert.deepEqual(data.connections.map((c:any)=>[c.sourceDeviceId,c.targetDeviceId]).sort(),[['a','b|c'],['a|b','c']]);
    }
  });
});
