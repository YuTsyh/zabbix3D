import { hostAliases, hostAliasScope } from '../services/hostAliases.js';
import { recordAsset, record } from '../services/deviceHistory.js';
import { validPins } from '../services/vmPins.js';
import { reconcileBags } from '../services/snackLayout.js';
import { validateStoredRacks } from '../utils/rackPlacement.js';
import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { enrichDeviceWithStatus } from '../utils/metrics.js';
import { serializePinnedMetricKeys } from '../utils/pinnedMetrics.js';
import { ContractValidationError, normalizeAndValidateContract } from '../utils/contractValidation.js';
import { monitoringSite, scopedStatusCache } from '../services/linkedStatusCache.js';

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

export function registerDevices(app: FastifyInstance) {
  // --- DEVICES ENDPOINTS ---
  app.get('/api/devices', { preHandler: requireAuth as any }, async (request, reply) => {
    const site = monitoringSite(app);
    const devices = await prisma.device.findMany();
    const aliases = await hostAliases(hostAliasScope(app));
    const cacheMap = await scopedStatusCache(devices, site);
    if (site !== monitoringSite(app)) return reply.code(409).send({error:'changed'});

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
}
