import { hostAliases, hostAliasScope } from '../services/hostAliases.js';
import { clearDeviceAliases } from '../services/interfaceAliases.js';
import { registerHistory, recordAsset, recordWire, record } from '../services/deviceHistory.js';
import { registerVmPins, validPins, vmPinsForRooms } from '../services/vmPins.js';
import { reconcileBags,snackLayout } from '../services/snackLayout.js';
import { bagBox, supported, sceneBoxes, isPose, roomSolids, readSnacks, snackPrefix,settleBags } from '../utils/kuai.js';
import { demoTick } from '../services/demoTelemetry.js';
import { splitHostIds } from '../utils/hostIds.js';
import { validateStoredRacks } from '../utils/rackPlacement.js';
import { createHash, randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { resolveSqliteDatabaseUrl } from '../utils/sqliteUrl.js';
import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { enrichDeviceWithStatus } from '../utils/metrics.js';
import { serializePinnedMetricKeys } from '../utils/pinnedMetrics.js';
import {
  ContractValidationError,
  normalizeAndValidateContract,
} from '../utils/contractValidation.js';

// --- JSON SCHEMA DEFINITIONS FOR VALIDATION ---

// Only read caches referenced by the devices in this response. Prior bindings may
// leave cached metrics in SQLite for a long time; they don't belong on this path.
async function linkedStatusCache(devices: readonly { zabbixHostId: string | null }[]) {
  const ids = [...new Set(devices.flatMap(device => splitHostIds(device.zabbixHostId)))];
  const cacheMap = new Map<string, { hostId: string; status: string; metrics: string }>();
  // Keep comfortably below SQLite's bound-variable limit for large inventories.
  for (let offset = 0; offset < ids.length; offset += 500) {
    const rows = await prisma.zabbixStatusCache.findMany({
      where: { hostId: { in: ids.slice(offset, offset + 500) } },
      select: { hostId: true, status: true, metrics: true },
    });
    for (const row of rows) cacheMap.set(row.hostId, row);
  }
  return cacheMap;
}

function hasMatchingValidator(header: string | undefined, etag: string) {
  if (!header) return false;
  if (header.trim() === '*') return true;
  // GET uses weak comparison. An opaque tag may contain a comma, so don't
  // split the header on commas without respecting its quoted strings.
  for (const [, tag] of header.matchAll(/(?:^|,)\s*(?:W\/)?("[\x21\x23-\x7e\x80-\xff]*")\s*(?=,|$)/g)) {
    if (tag === etag.slice(2)) return true;
  }
  return false;
}

const roomPostSchema = {
  body: {
    type: 'object',
    required: ['name', 'width', 'depth', 'height'],
    properties: {
      name: { type: 'string', minLength: 1 },
      width: { type: 'number', minimum: 0.01 },
      depth: { type: 'number', minimum: 0.01 },
      height: { type: 'number', minimum: 0.01 }
    }
  }
};

const roomPatchSchema = {
  body: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1 },
      width: { type: 'number', minimum: 0.01 },
      depth: { type: 'number', minimum: 0.01 },
      height: { type: 'number', minimum: 0.01 }
    }
  }
};

const rackPostSchema = {
  body: {
    type: 'object',
    required: ['roomId', 'name', 'x', 'y'],
    properties: {
      roomId: { type: 'string', minLength: 1 },
      name: { type: 'string', minLength: 1 },
      x: { type: 'number' },
      y: { type: 'number' },
      width: { type: 'number', minimum: 0 },
      depth: { type: 'number', minimum: 0 },
      heightU: { type: 'integer', minimum: 1 },
      rotation: { type: 'integer', enum: [0, 90, 180, 270] }
    }
  }
};

const rackPatchSchema = {
  body: {
    type: 'object',
    properties: {
      roomId: { type: 'string', minLength: 1 },
      name: { type: 'string', minLength: 1 },
      x: { type: 'number' },
      y: { type: 'number' },
      width: { type: 'number', minimum: 0 },
      depth: { type: 'number', minimum: 0 },
      heightU: { type: 'integer', minimum: 1 },
      rotation: { type: 'integer', enum: [0, 90, 180, 270] }
    }
  }
};

const assetModelPostSchema = {
  body: {
    type: 'object',
    required: ['name', 'type', 'heightU'],
    properties: {
      name: { type: 'string', minLength: 1 },
      type: { type: 'string', enum: ['SERVER', 'SWITCH', 'ROUTER', 'UPS', 'PDU', 'OTHER'] },
      heightU: { type: 'integer', minimum: 1 },
      glbPath: { type: ['string', 'null'] },
      authorAttribution: { type: ['string', 'null'] },
      width: { type: 'number', minimum: 0.01 },
      depth: { type: 'number', minimum: 0.01 },
      height: { type: 'number', minimum: 0.01 },
      powerInputs: { type: 'integer', minimum: 0 },
      powerOutlets: { type: 'integer', minimum: 0 },
      networkPorts: { type: 'integer', minimum: 0 },
      portLayout: { type: ['string', 'null'] }
    }
  }
};

const assetModelPatchSchema = {
  body: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1 },
      type: { type: 'string', enum: ['SERVER', 'SWITCH', 'ROUTER', 'UPS', 'PDU', 'OTHER'] },
      heightU: { type: 'integer', minimum: 1 },
      glbPath: { type: ['string', 'null'] },
      authorAttribution: { type: ['string', 'null'] },
      width: { type: 'number', minimum: 0.01 },
      depth: { type: 'number', minimum: 0.01 },
      height: { type: 'number', minimum: 0.01 },
      powerInputs: { type: 'integer', minimum: 0 },
      powerOutlets: { type: 'integer', minimum: 0 },
      networkPorts: { type: 'integer', minimum: 0 },
      portLayout: { type: ['string', 'null'] }
    }
  }
};

const devicePostSchema = {
  body: {
    type: 'object',
    required: ['assetModelId', 'name'],
    properties: {
      rackId: { type: ['string', 'null'] },
      roomId: { type: ['string', 'null'] },
      assetModelId: { type: 'string', minLength: 1 },
      name: { type: 'string', minLength: 1 },
      uPosition: { type: ['integer', 'null'], minimum: 1 },
      zabbixHostId: { type: ['string', 'null'] },
      zabbixHostName: { type: ['string', 'null'] },
      x: { type: ['number', 'null'] },
      y: { type: ['number', 'null'] },
      z: { type: ['number', 'null'] },
      // anyOf required: enum alone rejects null even when type includes null
      rotation: {
        anyOf: [
          { type: 'integer', enum: [0, 90, 180, 270] },
          { type: 'null' },
        ],
      },
      width: { anyOf: [{ type: 'number', minimum: 0.01 }, { type: 'null' }] },
      depth: { anyOf: [{ type: 'number', minimum: 0.01 }, { type: 'null' }] },
      height: { anyOf: [{ type: 'number', minimum: 0.01 }, { type: 'null' }] },
      notes: { type: ['string', 'null'] },
      // JSON string or string[] of Zabbix item keys
      pinnedMetricKeys: {
        anyOf: [
          { type: 'array', items: { type: 'string' } },
          { type: 'string' },
          { type: 'null' },
        ],
      },
    }
  }
};

const devicePatchSchema = {
  body: {
    type: 'object',
    properties: {
      rackId: { type: ['string', 'null'] },
      roomId: { type: ['string', 'null'] },
      assetModelId: { type: 'string', minLength: 1 },
      name: { type: 'string', minLength: 1 },
      uPosition: { type: ['integer', 'null'], minimum: 1 },
      zabbixHostId: { type: ['string', 'null'] },
      zabbixHostName: { type: ['string', 'null'] },
      x: { type: ['number', 'null'] },
      y: { type: ['number', 'null'] },
      z: { type: ['number', 'null'] },
      // Root cause of undo A→B failure: type+enum together rejects null
      // ("body/rotation must be equal to one of the allowed values")
      rotation: {
        anyOf: [
          { type: 'integer', enum: [0, 90, 180, 270] },
          { type: 'null' },
        ],
      },
      width: { anyOf: [{ type: 'number', minimum: 0.01 }, { type: 'null' }] },
      depth: { anyOf: [{ type: 'number', minimum: 0.01 }, { type: 'null' }] },
      height: { anyOf: [{ type: 'number', minimum: 0.01 }, { type: 'null' }] },
      notes: { type: ['string', 'null'] },
      pinnedMetricKeys: {
        anyOf: [
          { type: 'array', items: { type: 'string' } },
          { type: 'string' },
          { type: 'null' },
        ],
      },
    }
  }
};

const contractFieldProperties = {
  purchaseDate: { type: ['string', 'null'], pattern: '^$|^\\d{4}-\\d{2}-\\d{2}$' },
  contractStartDate: { type: ['string', 'null'], pattern: '^$|^\\d{4}-\\d{2}-\\d{2}$' },
  contractEndDate: { type: ['string', 'null'], pattern: '^$|^\\d{4}-\\d{2}-\\d{2}$' },
  serviceMethod: { type: ['string', 'null'], maxLength: 200 },
  contractNotes: { type: ['string', 'null'], maxLength: 4000 },
};

const contractPatchSchema = {
  body: {
    type: 'object',
    minProperties: 1,
    properties: contractFieldProperties,
  },
};

export default async function assetRoutes(app: FastifyInstance) {
  
  registerVmPins(app);
  registerHistory(app);
  const reminderKey = 'contractReminderDays';
  app.put<{ Body: { days: number } }>('/api/settings/contract-reminder', {
    preHandler: requireAdmin as any,
    schema: { body: { type: 'object', required: ['days'], additionalProperties: false,
      properties: { days: { type: 'integer', enum: [7, 14, 30, 60, 90] } } } }
  }, async request => {
    const value = String(request.body.days);
    await prisma.appSetting.upsert({ where: { key: reminderKey },
      create: { key: reminderKey, value }, update: { value } });
    return { days: request.body.days };
  });

  const orderKey = 'inspectionOrder';
  app.put<{ Body: { ids: string[] } }>('/api/settings/inspection-order', {
    preHandler: requireAdmin as any,
    schema: { body: { type: 'object', required: ['ids'], additionalProperties: false,
      properties: { ids: { type: 'array', uniqueItems: true, maxItems: 5000,
        items: { type: 'string', minLength: 1, maxLength: 128 } } } } }
  }, async (request, reply) => {
    const { ids } = request.body;
    const value = JSON.stringify(ids);
    const saved = await prisma.$transaction(async tx => {
      if (ids.length) {
        const devices = await tx.device.findMany({ select: { id: true, zabbixHostId: true } });
        const linked = new Set(devices.filter(d => splitHostIds(d.zabbixHostId).length).map(d => d.id));
        if (ids.length !== linked.size || ids.some(id => !linked.has(id))) return false;
      }
      await tx.appSetting.upsert({ where: { key: orderKey },
        create: { key: orderKey, value }, update: { value } });
      return true;
    });
    if (!saved) return reply.code(409).send({ error: 'Monitored devices changed' });
    return { ids };
  });

  // --- ROOMS ENDPOINTS ---
  // data_version changes when another connection commits, including external imports.
  let observer: Database.Database | undefined;
  const databaseRevision = (): number => {
    observer ??= new Database(resolveSqliteDatabaseUrl().slice(5), { readonly: true });
    return Number(observer.pragma('data_version', { simple: true }));
  };
  let samples = false;
  const instanceId = randomUUID();
  app.addHook('onClose', async () => { observer?.close(); });
  app.get('/api/rooms', { preHandler: requireAuth as any }, async (request, reply) => {
    const revision = databaseRevision();
    const etag = `W/"${instanceId}-${revision}-${samples ? demoTick() : 0}"`;
    reply.header('Cache-Control', 'private, no-store').header('ETag', etag);
    if (request.headers['if-none-match'] === etag) return reply.code(304).send();

    const settings = await prisma.appSetting.findMany({ where: { key: { in: [reminderKey, orderKey] } } });
    reply.header('X-Contract-Reminder-Days', settings.find(s => s.key === reminderKey)?.value ?? '30');
    const ranks = new Map<string, number>();
    try {
      const order: unknown = JSON.parse(settings.find(s => s.key === orderKey)?.value ?? '[]');
      if (Array.isArray(order) && order.every(id => typeof id === 'string')) {
        order.forEach((id, i) => ranks.set(id, i));
      }
    } catch {
      request.log.warn('Invalid inspection order, using location order');
    }

    const rooms = await prisma.room.findMany({
      include: {
        devices: {
          where: { rackId: null },
          include: {
            assetModel: true
          }
        },
        racks: {
          include: {
            devices: {
              include: {
                assetModel: true
              }
            }
          }
        }
      }
    });

    const pinsFor = await vmPinsForRooms();
    const snackRows = await prisma.appSetting.findMany({ where:{ key:{ in:rooms.map(room => snackPrefix + room.id) } } });
    const snacks = new Map(snackRows.map(row => [row.key,readSnacks(row.value)]));
    const aliases = await hostAliases(hostAliasScope(app));
    const cacheMap = await linkedStatusCache(rooms.flatMap(room =>
      [...room.devices, ...room.racks.flatMap(rack => rack.devices)]));

    samples = [...cacheMap.keys()].some(hostId => hostId.startsWith('demo:'));
    if (samples) reply.header('ETag', `W/"${instanceId}-${revision}-${demoTick()}"`);
    return rooms.map(room => ({
      ...room,
      snacks: (() => {
        const state=snacks.get(snackPrefix+room.id) ?? readSnacks();
        return state.items.length ? {...state,items:settleBags(room,state.items)} : state;
      })(),
      devices: (room.devices || []).map(device => enrichDeviceWithStatus({ ...device, vmPins:pinsFor(device.zabbixHostId), inspectionRank: ranks.get(device.id) ?? null }, cacheMap, aliases)),
      racks: room.racks.map(rack => ({
        ...rack,
        devices: rack.devices.map(device => enrichDeviceWithStatus({ ...device, vmPins:pinsFor(device.zabbixHostId), inspectionRank: ranks.get(device.id) ?? null }, cacheMap, aliases))
      }))
    }));
  });

  app.put<{ Params: { id: string } }>('/api/rooms/:id/snacks', { preHandler: requireAdmin }, async (req, reply) => {
    const input = req.body as { id?: string; revision?: string; pose?: unknown } | null;
    if (!input || typeof input.revision !== 'string' || (input.id !== undefined && typeof input.id !== 'string')
      || (input.pose === null ? !input.id : !isPose(input.pose))) return reply.code(400).send({ error:'invalid' });
    const key = snackPrefix + req.params.id;
    const result = await prisma.$transaction(async tx => {
      const room = await tx.room.findUnique({ where:{ id:req.params.id }, include:snackLayout });
      if (!room) return 'missing';
      const current = readSnacks((await tx.appSetting.findUnique({ where:{ key } }))?.value);
      const items = settleBags(room,current.items).filter(s => s.id !== input.id);
      if (input.revision !== current.revision || (input.id !== undefined && items.length === current.items.length)) return 'stale';
      if (isPose(input.pose)) {
        const landing=supported(room,[...sceneBoxes(roomSolids(room)),...items.map(bagBox)],input.pose);
        if(!landing)return 'collision';
        const { x,y,z,rotation,q } = landing;
        items.push({ id:input.id ?? randomUUID(), x,y,z,rotation, ...(q?{q}:{}), ...(input.pose.flat ? {flat:true} : {}) });
      }
      const next = { revision:randomUUID(), items:settleBags(room,items) };
      const value = JSON.stringify(next);
      await tx.appSetting.upsert({ where:{ key }, create:{ key,value }, update:{ value } });
      return next;
    });
    if (typeof result === 'string') return reply.code(result === 'missing' ? 404 : 409).send({ error:result });
    return result;
  });

  app.post('/api/rooms', { preHandler: requireAdmin as any, schema: roomPostSchema }, async (request, reply) => {
    const { name, width, depth, height } = request.body as any;
    const room = await prisma.room.create({
      data: { name, width, depth, height }
    });
    return reply.code(201).send(room);
  });

  app.patch('/api/rooms/:id', { preHandler: requireAdmin as any, schema: roomPatchSchema }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { name, width, depth, height } = request.body as any;
    const room = await prisma.room.update({
      where: { id },
      data: { name, width, depth, height }
    });
    return room;
  });

  app.delete('/api/rooms/:id', { preHandler: requireAdmin as any }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await prisma.$transaction(async tx => {
      const devices = await tx.device.findMany({ where: { OR: [{ roomId: id }, { rack: { roomId: id } }] }, select: { id: true } });
      await clearDeviceAliases(tx, devices.map(d => d.id));
      await tx.appSetting.deleteMany({ where:{ key:snackPrefix + id } });
      const removed = await tx.room.delete({ where: { id }, select: { name: true } });
      await tx.systemLog.create({ data: {
        category: 'assets', action: 'delete.room', detail: removed.name,
        userId: request.user.id, username: request.user.username, ip: request.ip
      } });
    });
    return { status: 'ok' };
  });

  // --- RACKS ENDPOINTS ---
  app.get('/api/racks', { preHandler: requireAuth as any }, async (request, reply) => {
    const racks = await prisma.rack.findMany({
      include: {
        devices: {
          include: {
            assetModel: true
          }
        }
      }
    });
    const aliases = await hostAliases(hostAliasScope(app));
    const cacheMap = await linkedStatusCache(racks.flatMap(rack => rack.devices));

    return racks.map(rack => ({
      ...rack,
      devices: rack.devices.map(device => enrichDeviceWithStatus(device, cacheMap, aliases))
    }));
  });

  app.post('/api/racks', { preHandler: requireAdmin as any, schema: rackPostSchema }, async (request, reply) => {
    const { roomId, name, x, y, width, depth, heightU, rotation } = request.body as any;
    const rack = await prisma.rack.create({
      data: { roomId, name, x, y, width, depth, heightU, rotation }
    });
    return reply.code(201).send(rack);
  });

  app.patch('/api/racks/:id', { preHandler: requireAdmin as any, schema: rackPatchSchema }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { roomId, name, x, y, width, depth, heightU, rotation } = request.body as any;
    return prisma.$transaction(async tx => {
      const rack = await tx.rack.update({
        where: { id },
        data: { roomId, name, x, y, width, depth, heightU, rotation }
      });
      if (heightU !== undefined) await validateStoredRacks(tx, { id });
      if (roomId !== undefined) {
        await tx.device.updateMany({ where: { rackId: id }, data: { roomId: rack.roomId } });
      }
      await reconcileBags(tx,roomId ? undefined : [rack.roomId]);
      return rack;
    });
  });

  app.delete('/api/racks/:id', { preHandler: requireAdmin as any }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await prisma.$transaction(async tx => {
      const devices = await tx.device.findMany({ where: { rackId: id }, select: { id: true } });
      await clearDeviceAliases(tx, devices.map(d => d.id));
      const removed = await tx.rack.delete({ where: { id }, select: { name: true,roomId:true } });
      await reconcileBags(tx,[removed.roomId]);
      await tx.systemLog.create({ data: {
        category: 'assets', action: 'delete.rack', detail: removed.name,
        userId: request.user.id, username: request.user.username, ip: request.ip
      } });
    });
    return { status: 'ok' };
  });

  // --- ASSET MODELS ENDPOINTS ---
  app.get('/api/asset-models', { preHandler: requireAuth as any }, async (request, reply) => {
    const models = await prisma.assetModel.findMany();
    return models;
  });

  app.post('/api/asset-models', { preHandler: requireAdmin as any, schema: assetModelPostSchema }, async (request, reply) => {
    const { name, type, heightU, glbPath, authorAttribution, width, depth, height, powerInputs, powerOutlets, networkPorts, portLayout } = request.body as any;
    const model = await prisma.assetModel.create({
      data: { name, type, heightU, glbPath, authorAttribution, width, depth, height, powerInputs, powerOutlets, networkPorts, portLayout: portLayout ?? null }
    });
    return reply.code(201).send(model);
  });

  app.patch('/api/asset-models/:id', { preHandler: requireAdmin as any, schema: assetModelPatchSchema }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { name, type, heightU, glbPath, authorAttribution, width, depth, height, powerInputs, powerOutlets, networkPorts, portLayout } = request.body as any;
    return prisma.$transaction(async tx => {
      const model = await tx.assetModel.update({
        where: { id },
        data: { name, type, heightU, glbPath, authorAttribution, width, depth, height, powerInputs, powerOutlets, networkPorts, ...(portLayout !== undefined ? { portLayout } : {}) }
      });
      if (heightU !== undefined) {
        await validateStoredRacks(tx, { devices: { some: { assetModelId: id } } });
      }
      if([width,depth,height,heightU].some(v=>v!==undefined)) await reconcileBags(tx);
      return model;
    });
  });

  app.delete('/api/asset-models/:id', { preHandler: requireAdmin as any }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await prisma.$transaction(async tx => {
      const removed = await tx.assetModel.delete({ where: { id }, select: { name: true } });
      await tx.systemLog.create({ data: {
        category: 'assets', action: 'delete.assetModel', detail: removed.name,
        userId: request.user.id, username: request.user.username, ip: request.ip
      } });
    });
    return { status: 'ok' };
  });

  // --- DEVICES ENDPOINTS ---
  app.get('/api/devices', { preHandler: requireAuth as any }, async (request, reply) => {
    const devices = await prisma.device.findMany();
    const aliases = await hostAliases(hostAliasScope(app));
    const cacheMap = await linkedStatusCache(devices);

    return devices.map(d => enrichDeviceWithStatus(d, cacheMap, aliases));
  });

  app.post('/api/devices', { preHandler: requireAdmin as any, schema: devicePostSchema }, async (request, reply) => {
    const {
      rackId,
      roomId,
      assetModelId,
      name,
      uPosition,
      zabbixHostId,
      zabbixHostName,
      x,
      y,
      z,
      rotation,
      width,
      depth,
      height,
      notes,
      pinnedMetricKeys,
    } = request.body as any;

    const pinnedStored =
      pinnedMetricKeys !== undefined ? serializePinnedMetricKeys(pinnedMetricKeys) : undefined;

    const assetModel = await prisma.assetModel.findUnique({ where: { id: assetModelId } });
    if (!assetModel) {
      return reply.code(400).send({ error: 'Asset model not found' });
    }

    if (rackId) {
      const rack = await prisma.rack.findUnique({ where: { id: rackId } });
      if (!rack) {
        return reply.code(400).send({ error: 'Rack not found' });
      }

      const uPos = uPosition || 1;
      const start = uPos;
      const end = start + assetModel.heightU - 1;

      if (start < 1 || end > rack.heightU) {
        return reply.code(400).send({ error: 'Device placement is out of bounds for the rack' });
      }

      const device = await prisma.$transaction(async tx => {
        const currentRack = await tx.rack.findUniqueOrThrow({ where: { id: rackId }, select: { roomId: true } });
        const created = await tx.device.create({
          data: {
            rackId,
            roomId: currentRack.roomId,
            assetModelId,
            name,
            uPosition: uPos,
            zabbixHostId,
            zabbixHostName,
            x: null,
            y: null,
            z: null,
            rotation: null,
            width,
            depth,
            height,
            notes,
            ...(pinnedStored !== undefined ? { pinnedMetricKeys: pinnedStored } : {}),
          }
        });
        await validateStoredRacks(tx, { id: rackId });
        await reconcileBags(tx,[currentRack.roomId]);
        await recordAsset(tx,request,created);
        return created;
      });
      return reply.code(201).send(device);
    } else {
      if (!roomId) {
        return reply.code(400).send({ error: 'Either rackId or roomId must be specified' });
      }
      const room = await prisma.room.findUnique({ where: { id: roomId } });
      if (!room) {
        return reply.code(400).send({ error: 'Room not found' });
      }

      const posX = x !== undefined && x !== null ? x : 0;
      const posY = y !== undefined && y !== null ? y : 0;

      if (posX < 0 || posX > room.width || posY < 0 || posY > room.depth) {
        return reply.code(400).send({ error: 'Device coordinates are out of bounds for the room' });
      }

      const device = await prisma.$transaction(async tx=>{
        const saved=await tx.device.create({
        data: {
          rackId: null,
          roomId,
          assetModelId,
          name,
          uPosition: null,
          zabbixHostId,
          zabbixHostName,
          x: posX,
          y: posY,
          z: z !== undefined && z !== null ? z : 0,
          rotation: rotation !== undefined && rotation !== null ? rotation : 0,
          width,
          depth,
          height,
          notes,
          ...(pinnedStored !== undefined ? { pinnedMetricKeys: pinnedStored } : {}),
        }
      });
        await reconcileBags(tx,[roomId]);
        await recordAsset(tx,request,saved);
        return saved;
      });
      return reply.code(201).send(device);
    }
  });

  app.patch('/api/devices/:id', { preHandler: requireAdmin as any, schema: devicePatchSchema }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const {
      rackId,
      roomId,
      assetModelId,
      name,
      uPosition,
      zabbixHostId,
      zabbixHostName,
      x,
      y,
      z,
      rotation,
      width,
      depth,
      height,
      notes,
      pinnedMetricKeys,
    } = request.body as any;

    const pinnedPatch =
      pinnedMetricKeys !== undefined ? serializePinnedMetricKeys(pinnedMetricKeys) : undefined;

    const existingDevice = await prisma.device.findUnique({
      where: { id },
      include: { assetModel: true }
    });
    if (!existingDevice) {
      return reply.code(404).send({ error: 'Device not found' });
    }

    const targetRackId = rackId !== undefined ? rackId : existingDevice.rackId;
    const targetAssetModelId = assetModelId !== undefined ? assetModelId : existingDevice.assetModelId;
    const targetRoomId = roomId !== undefined ? roomId : existingDevice.roomId;

    const assetModel = await prisma.assetModel.findUnique({ where: { id: targetAssetModelId } });
    if (!assetModel) {
      return reply.code(400).send({ error: 'Asset model not found' });
    }

    if (targetRackId) {
      const rack = await prisma.rack.findUnique({ where: { id: targetRackId } });
      if (!rack) {
        return reply.code(400).send({ error: 'Rack not found' });
      }

      const rawUPos = uPosition !== undefined ? uPosition : existingDevice.uPosition;
      const targetUPosition = rawUPos || 1;
      const start = targetUPosition;
      const end = start + assetModel.heightU - 1;

      if (start < 1 || end > rack.heightU) {
        return reply.code(400).send({ error: 'Device placement is out of bounds for the rack' });
      }

      const otherDevices = await prisma.device.findMany({
        where: {
          rackId: targetRackId,
          NOT: { id }
        },
        include: { assetModel: true }
      });

      const H_A = assetModel.heightU;
      const placed = new Map<string, { start: number; end: number }>();
      placed.set(id, { start: targetUPosition, end: targetUPosition + H_A - 1 });

      const sortedOthers = [...otherDevices].sort((a, b) => {
        const uPosA = a.uPosition || 1;
        const uPosB = b.uPosition || 1;
        return Math.abs(uPosA - targetUPosition) - Math.abs(uPosB - targetUPosition);
      });

      const updates: { id: string; uPosition: number }[] = [];

      // Cross-rack move: do not use old rack U as displacement bias
      const sameRack = existingDevice.rackId === targetRackId;
      const baseUPos = sameRack ? (existingDevice.uPosition || 1) : targetUPosition;

      for (const other of sortedOthers) {
        if (!other.uPosition) continue;
        let curStart = other.uPosition;
        const curHeight = other.assetModel.heightU;
        let curEnd = curStart + curHeight - 1;

        // Prefer pushing others away from the inserted start U
        let direction = curStart >= targetUPosition ? 1 : -1;
        if (sameRack && targetUPosition !== baseUPos) {
          direction = targetUPosition > baseUPos ? -1 : 1;
        }

        let attempts = 0;
        let resolved = false;
        while (attempts < 100) {
          let hasOverlap = false;
          for (const [, pCoords] of placed.entries()) {
            if (curStart <= pCoords.end && curEnd >= pCoords.start) {
              hasOverlap = true;
              break;
            }
          }

          if (!hasOverlap) {
            resolved = true;
            break;
          }

          curStart += direction;
          curEnd = curStart + curHeight - 1;

          if (curStart < 1 || curEnd > rack.heightU) {
            direction = -direction;
            curStart += direction * 2;
            curEnd = curStart + curHeight - 1;
          }
          attempts += 1;
        }

        // Do not persist unresolved overlaps (previously placed even after 100 failed shifts)
        if (!resolved || curStart < 1 || curEnd > rack.heightU) {
          return reply.code(400).send({
            error: 'Slot conflict: Rack layout is full and cannot fit the devices after displacement shifting'
          });
        }

        placed.set(other.id, { start: curStart, end: curEnd });
        if (curStart !== other.uPosition) {
          updates.push({ id: other.id, uPosition: curStart });
        }
      }

      // Final pass: bounds + pairwise overlap among all placed intervals
      const placedList = [...placed.entries()];
      for (const [pId, pCoords] of placedList) {
        if (pCoords.start < 1 || pCoords.end > rack.heightU) {
          return reply.code(400).send({
            error: 'Slot conflict: Rack layout is full and cannot fit the devices after displacement shifting'
          });
        }
      }
      for (let i = 0; i < placedList.length; i++) {
        for (let j = i + 1; j < placedList.length; j++) {
          const a = placedList[i][1];
          const b = placedList[j][1];
          if (a.start <= b.end && a.end >= b.start) {
            return reply.code(400).send({
              error: 'Slot conflict: devices would still overlap after displacement'
            });
          }
        }
      }

      const device = await prisma.$transaction(async (tx) => {
        for (const upd of updates) {
          await tx.device.update({
            where: { id: upd.id },
            data: { uPosition: upd.uPosition }
          });
        }
        const currentRack = await tx.rack.findUniqueOrThrow({ where: { id: targetRackId }, select: { roomId: true } });
        const saved = await tx.device.update({
          where: { id },
          data: {
            rackId: targetRackId,
            roomId: currentRack.roomId,
            assetModelId: targetAssetModelId,
            name: name !== undefined ? name : existingDevice.name,
            uPosition: targetUPosition,
            zabbixHostId: zabbixHostId !== undefined ? zabbixHostId : existingDevice.zabbixHostId,
            zabbixHostName: zabbixHostName !== undefined ? zabbixHostName : existingDevice.zabbixHostName,
            x: null,
            y: null,
            z: null,
            rotation: null,
            width: width !== undefined ? width : existingDevice.width,
            depth: depth !== undefined ? depth : existingDevice.depth,
            height: height !== undefined ? height : existingDevice.height,
            notes: notes !== undefined ? notes : (existingDevice as any).notes,
            ...(pinnedPatch !== undefined ? { pinnedMetricKeys: pinnedPatch } : {}),
          }
        });
        await validateStoredRacks(tx, { id: targetRackId });
        await reconcileBags(tx,[currentRack.roomId,existingDevice.roomId]);
        await recordAsset(tx,request,saved,existingDevice);
        return saved;
      });

      return device;
    } else {
      if (!targetRoomId) {
        return reply.code(400).send({ error: 'Either rackId or roomId must be specified' });
      }
      const room = await prisma.room.findUnique({ where: { id: targetRoomId } });
      if (!room) {
        return reply.code(400).send({ error: 'Room not found' });
      }

      const posX = x !== undefined ? x : existingDevice.x || 0;
      const posY = y !== undefined ? y : existingDevice.y || 0;

      if (posX < 0 || posX > room.width || posY < 0 || posY > room.depth) {
        return reply.code(400).send({ error: 'Device coordinates are out of bounds for the room' });
      }

      const device = await prisma.$transaction(async tx=>{
        const saved=await tx.device.update({
        where: { id },
        data: {
          rackId: null,
          roomId: targetRoomId,
          assetModelId: targetAssetModelId,
          name: name !== undefined ? name : existingDevice.name,
          uPosition: null,
          zabbixHostId: zabbixHostId !== undefined ? zabbixHostId : existingDevice.zabbixHostId,
          zabbixHostName: zabbixHostName !== undefined ? zabbixHostName : existingDevice.zabbixHostName,
          x: posX,
          y: posY,
          z: z !== undefined ? z : existingDevice.z,
          rotation: rotation !== undefined ? rotation : existingDevice.rotation,
          // Explicit null clears overrides so new AssetModel dimensions apply in 3D
          width: width !== undefined ? width : existingDevice.width,
          depth: depth !== undefined ? depth : existingDevice.depth,
          height: height !== undefined ? height : existingDevice.height,
          notes: notes !== undefined ? notes : (existingDevice as any).notes,
          ...(pinnedPatch !== undefined ? { pinnedMetricKeys: pinnedPatch } : {}),
        },
        include: { assetModel: true }
      });
        await reconcileBags(tx,[targetRoomId,existingDevice.roomId]);
        await recordAsset(tx,request,saved,existingDevice);
        return saved;
      });
      return device;
    }
  });

  app.delete('/api/devices/:id', { preHandler: requireAdmin as any }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await prisma.$transaction(async tx => {
      await clearDeviceAliases(tx, [id]);
      const removed = await tx.device.delete({ where: { id }, select: { name: true,roomId:true } });
      await reconcileBags(tx,[removed.roomId]);
      await tx.systemLog.create({ data: {
        category: 'assets', action: 'delete.device', detail: removed.name,
        userId: request.user.id, username: request.user.username, ip: request.ip
      } });
    });
    return { status: 'ok' };
  });

  /**
   * Notes-only update — any logged-in user (not full device PATCH / requireAdmin).
   * UI relies on this so blur/save does not silently 403 for VIEWER and stays lightweight.
   */
  app.patch(
    '/api/devices/:id/notes',
    {
      preHandler: requireAuth as any,
      schema: {
        body: {
          type: 'object',
          required: ['notes'],
          properties: {
            notes: { type: ['string', 'null'] },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { notes } = request.body as { notes: string | null };
      const existing = await prisma.device.findUnique({ where: { id }, select: { id: true } });
      if (!existing) {
        return reply.code(404).send({ error: 'Device not found' });
      }
      const device = await prisma.device.update({
        where: { id },
        data: { notes: notes == null ? null : String(notes) },
        select: { id: true, notes: true },
      });
      return device;
    }
  );

  /** Contract information — any logged-in user, matching notes edit permissions. */
  app.patch(
    '/api/devices/:id/contract',
    {
      preHandler: requireAuth as any,
      schema: contractPatchSchema,
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as Record<string, unknown>;
      const allowedFields = new Set(Object.keys(contractFieldProperties));
      if (Object.keys(body).some((key) => !allowedFields.has(key))) {
        return reply.code(400).send({ error: 'Unknown contract field' });
      }
      const existing = await prisma.device.findUnique({ where: { id } });
      if (!existing) {
        return reply.code(404).send({ error: 'Device not found' });
      }

      let patch;
      try {
        patch = normalizeAndValidateContract(body, existing);
      } catch (error: unknown) {
        if (error instanceof ContractValidationError) {
          return reply.code(400).send({ error: error.message });
        }
        throw error;
      }

      return prisma.$transaction(async tx=>{
        const updated=await tx.device.update({
        where: { id },
        data: {
          ...(patch.purchaseDate !== undefined ? { purchaseDate: patch.purchaseDate } : {}),
          ...(patch.contractStartDate !== undefined ? { contractStartDate: patch.contractStartDate } : {}),
          ...(patch.contractEndDate !== undefined ? { contractEndDate: patch.contractEndDate } : {}),
          ...(patch.serviceMethod !== undefined ? { serviceMethod: patch.serviceMethod } : {}),
          ...(patch.contractNotes !== undefined ? { contractNotes: patch.contractNotes } : {}),
        },
        select: {
          id: true,
          purchaseDate: true,
          contractStartDate: true,
          contractEndDate: true,
          serviceMethod: true,
          contractNotes: true,
        },
      });
        const fields=Object.keys(patch).filter(key=>key in updated && updated[key as keyof typeof updated]!==existing[key as keyof typeof existing]);
        if(fields.length)await record(tx,request,[id],'contract',existing.name+' · '+fields.join(', ')+
          (fields.includes('contractEndDate')?' · '+(existing.contractEndDate||'—')+' → '+(updated.contractEndDate||'—'):''));
        return updated;
      });
    }
  );

  /**
   * Pinned Zabbix metric keys (常用監控) — any logged-in user.
   * Body: { keys: string[] }  (empty array clears)
   */
  app.patch(
    '/api/devices/:id/pinned-metrics',
    {
      preHandler: requireAuth as any,
      schema: {
        body: {
          type: 'object',
          required: ['keys'],
          properties: {
            keys: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { keys } = request.body as { keys: string[] };
      // Never acknowledge a silently truncated selection; same contract as VM pins.
      if (!validPins(keys)) return reply.code(400).send({ error: 'Invalid pins' });
      const existing = await prisma.device.findUnique({ where: { id }, select: { id: true } });
      if (!existing) {
        return reply.code(404).send({ error: 'Device not found' });
      }
      const stored = serializePinnedMetricKeys(keys);
      const device = await prisma.device.update({
        where: { id },
        data: { pinnedMetricKeys: stored },
        select: { id: true, pinnedMetricKeys: true },
      });
      return {
        id: device.id,
        pinnedMetricKeys: device.pinnedMetricKeys
          ? JSON.parse(device.pinnedMetricKeys)
          : [],
      };
    }
  );

  // --- DEVICE CONNECTIONS ENDPOINTS ---
  let cableSnapshot: { revision: number; body: string; etag: string } | undefined;
  app.get('/api/device-connections', { preHandler: requireAuth as any }, async (request, reply) => {
    const { sourceDeviceId, targetDeviceId } = request.query as { sourceDeviceId?: string; targetDeviceId?: string };
    const where: any = {};
    if (sourceDeviceId) where.sourceDeviceId = sourceDeviceId;
    if (targetDeviceId) where.targetDeviceId = targetDeviceId;

    // Only retain the full graph, not an unbounded map of filtered requests.
    const full = !sourceDeviceId && !targetDeviceId;
    const revision = full ? databaseRevision() : -1;
    const sendSnapshot = ({ body, etag }: NonNullable<typeof cableSnapshot>) => {
      reply.header('Cache-Control', 'private, no-store').header('ETag', etag);
      if (hasMatchingValidator(request.headers['if-none-match'], etag)) return reply.code(304).send();
      return reply.type('application/json; charset=utf-8').send(body);
    };
    if (full && cableSnapshot?.revision === revision) return sendSnapshot(cableSnapshot);

    const connections = await prisma.deviceConnection.findMany({
      where,
      // Byte-stable across unrelated inventory and telemetry writes.
      orderBy: full ? [{ createdAt: 'asc' }, { id: 'asc' }] : undefined,
      include: {
        sourceDevice: { select: { id: true, name: true } },
        targetDevice: { select: { id: true, name: true } }
      }
    });
    if (!full) return connections;
    const body = JSON.stringify(connections);
    const etag = `W/"links-${createHash('sha256').update(body).digest('base64url')}"`;
    const snapshot = { revision, body, etag };
    // A commit during the read must not become a cached snapshot for a newer
    // version. Recalculate on the next request rather than guessing.
    if (databaseRevision() === revision) cableSnapshot = snapshot;
    return sendSnapshot(snapshot);
  });

  app.post('/api/device-connections', {
    preHandler: requireAdmin as any,
    schema: {
      body: {
        type: 'object',
        required: ['sourceDeviceId', 'targetDeviceId', 'sourcePort', 'targetPort'],
        properties: {
          sourceDeviceId: { type: 'string', minLength: 1 },
          targetDeviceId: { type: 'string', minLength: 1 },
          sourcePort: { type: 'string', minLength: 1 },
          targetPort: { type: 'string', minLength: 1 },
          portLabel: { type: 'string' }
        }
      }
    }
  }, async (request, reply) => {
    const { sourceDeviceId, targetDeviceId, sourcePort, targetPort, portLabel } = request.body as any;
    const srcPort = String(sourcePort || '').trim();
    const tgtPort = String(targetPort || '').trim();

    if (sourceDeviceId === targetDeviceId) {
      return reply.code(400).send({ error: 'Cannot connect a device to itself' });
    }
    if (!srcPort || !tgtPort) {
      return reply.code(400).send({ error: 'sourcePort and targetPort are required' });
    }

    const [srcDev, tgtDev] = await Promise.all([
      prisma.device.findUnique({
        where: { id: sourceDeviceId },
        include: { assetModel: true },
      }),
      prisma.device.findUnique({
        where: { id: targetDeviceId },
        include: { assetModel: true },
      }),
    ]);
    if (!srcDev) {
      return reply.code(400).send({ error: 'Source device not found' });
    }
    if (!tgtDev) {
      return reply.code(400).send({ error: 'Target device not found' });
    }

    // Soft port-type compatibility (same rules as UI)
    const portKind = (p: string): 'input' | 'outlet' | 'net' | 'other' => {
      if (/^power\s*input/i.test(p) || /^input/i.test(p)) return 'input';
      if (/^outlet/i.test(p)) return 'outlet';
      if (/^port\s*\d+/i.test(p) || /^eth/i.test(p) || /^net/i.test(p)) return 'net';
      return 'other';
    };
    const sk = portKind(srcPort);
    const tk = portKind(tgtPort);
    if (sk !== 'other' && tk !== 'other') {
      const ok =
        (sk === 'input' && tk === 'outlet')
        || (sk === 'outlet' && tk === 'input')
        || (sk === 'net' && tk === 'net');
      if (!ok) {
        return reply.code(400).send({
          error: `Incompatible ports: ${srcPort} cannot connect to ${tgtPort}`,
        });
      }
    }

    // Port already used on either device (any link involving that device+port)
    const connection = await prisma.$transaction(async tx => {
      const portBusy = await tx.deviceConnection.findFirst({
        where: {
          OR: [
            { sourceDeviceId, sourcePort: srcPort },
            { targetDeviceId: sourceDeviceId, targetPort: srcPort },
            { sourceDeviceId: targetDeviceId, sourcePort: tgtPort },
            { targetDeviceId, targetPort: tgtPort },
          ],
        },
        select: { id: true },
      });
      if (portBusy) return null;
      const wire=await tx.deviceConnection.create({
        data: {
          sourceDeviceId,
          targetDeviceId,
          sourcePort: srcPort,
          targetPort: tgtPort,
          portLabel: portLabel || `${srcPort} ➔ ${tgtPort}`,
        },
      });
      await recordWire(tx,request,wire,true);
      return wire;
    });
    if (!connection) {
      return reply.code(409).send({ error: 'One or both ports are already connected' });
    }
    return reply.code(201).send(connection);
  });

  app.delete('/api/device-connections/:id', { preHandler: requireAdmin as any }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await prisma.$transaction(async tx=>{
      const wire=await tx.deviceConnection.delete({where:{id}});
      await recordWire(tx,request,wire,false);
    });
    return { status: 'ok' };
  });
}
