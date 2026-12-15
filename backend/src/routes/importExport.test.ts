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

  await t.test('Export includes room/rack/device ids (v2)', async () => {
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
    assert.strictEqual(snap.version, '2.0');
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
});

