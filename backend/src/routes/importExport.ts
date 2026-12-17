import { reconcileBags } from '../services/snackLayout.js';
import { randomUUID } from 'node:crypto';
import { isPose, readSnacks, snackPrefix, type Snack } from '../utils/kuai.js';
import { RackPlacementError, validateRackPlacement, validateStoredRacks, type PlacementDevice } from '../utils/rackPlacement.js';
import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { parsePinnedMetricKeys, serializePinnedMetricKeys } from '../utils/pinnedMetrics.js';
import {
  ContractValidationError,
  normalizeAndValidateContract,
} from '../utils/contractValidation.js';

/**
 * Layout export / import (v2)
 *
 * Design principles:
 * 1. Export is a pure snapshot of DB — every entity carries stable `id`.
 * 2. Replace recreate uses those same ids so cables resolve 1:1 by device id.
 * 3. Merge matches by id first, then by (room/rack/device) name — never invent
 *    a second room when a name already exists (case-insensitive, trimmed).
 * 4. Connections prefer sourceDeviceId/targetDeviceId; name is fallback only.
 */

function trimStr(v: unknown): string {
  return v == null ? '' : String(v).trim();
}

function normalizeRackName(rack: string | null | undefined): string | null {
  const t = trimStr(rack);
  return t.length === 0 ? null : t;
}

function roomKey(name: string): string {
  return trimStr(name).toLowerCase();
}

/** Case-insensitive stable key for room/rack/device lookup during cable restore */
function deviceKey(roomName: string, rackName: string | null | undefined, deviceName: string): string {
  const room = trimStr(roomName).toLowerCase();
  const device = trimStr(deviceName).toLowerCase();
  const rack = normalizeRackName(rackName);
  const rackPart = rack ? rack.toLowerCase() : '__FLOOR__';
  return `${room}::${rackPart}::${device}`;
}

function resolveDeviceRoomName(device: {
  room?: { name: string } | null;
  rack?: { name: string; room?: { name: string } | null } | null;
}): string | null {
  return device.room?.name || device.rack?.room?.name || null;
}

function notesForCreate(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  return s.length === 0 ? null : s;
}

/** Accept export field as string[] or legacy JSON string; store as JSON string | null */
function pinnedKeysForWrite(raw: unknown): string | null {
  return serializePinnedMetricKeys(raw);
}

/** Only accept non-empty string ids from export payloads */
function exportId(raw: unknown): string | undefined {
  const id = trimStr(raw);
  return id.length > 0 ? id : undefined;
}

function asFiniteNumber(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function asOptionalFinite(raw: unknown): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

/** Normalize rack/floor rotation to 0|90|180|270 or keep existing */
function normalizeRotation(raw: unknown, fallback = 0): number {
  const n = asFiniteNumber(raw, fallback);
  const allowed = [0, 90, 180, 270];
  if (allowed.includes(n)) return n;
  // Common exports store floats / negatives — snap to nearest quadrant
  const snapped = ((Math.round(n / 90) % 4) + 4) % 4 * 90;
  return allowed.includes(snapped) ? snapped : fallback;
}

export default async function importExportRoutes(app: FastifyInstance) {
  // ─── EXPORT ─────────────────────────────────────────────────────────────
  app.get('/api/export/json', { preHandler: requireAuth as any }, async (_request, reply) => {
    const rooms = await prisma.room.findMany({
      include: {
        devices: {
          where: { rackId: null },
          include: { assetModel: true },
        },
        racks: {
          include: {
            devices: {
              include: { assetModel: true },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    const assetModels = await prisma.assetModel.findMany({ orderBy: { name: 'asc' } });
    const connectionTableCount = await prisma.deviceConnection.count();

    const allDevicesForNotes = await prisma.device.findMany({
      select: { id: true, notes: true },
    });
    const notesDeviceCount = allDevicesForNotes.filter(
      (d) => typeof d.notes === 'string' && d.notes.trim().length > 0,
    ).length;

    const connections = await prisma.deviceConnection.findMany({
      include: {
        sourceDevice: {
          include: {
            room: true,
            rack: { include: { room: true } },
          },
        },
        targetDevice: {
          include: {
            room: true,
            rack: { include: { room: true } },
          },
        },
      },
    });

    const exportedConnections = connections.map((c) => {
      const src = c.sourceDevice;
      const tgt = c.targetDevice;
      return {
        id: c.id,
        sourceDeviceId: c.sourceDeviceId,
        targetDeviceId: c.targetDeviceId,
        source: {
          room: src ? resolveDeviceRoomName(src) : null,
          rack: src ? normalizeRackName(src.rack?.name ?? null) : null,
          device: src?.name ?? null,
        },
        target: {
          room: tgt ? resolveDeviceRoomName(tgt) : null,
          rack: tgt ? normalizeRackName(tgt.rack?.name ?? null) : null,
          device: tgt?.name ?? null,
        },
        sourcePort: c.sourcePort ?? '',
        targetPort: c.targetPort ?? '',
        portLabel: c.portLabel ?? null,
      };
    });

    const mapDevice = (device: {
      id: string;
      name: string;
      zabbixHostId: string | null;
      zabbixHostName: string | null;
      x: number | null;
      y: number | null;
      z: number | null;
      rotation: number | null;
      width: number | null;
      depth: number | null;
      height: number | null;
      uPosition: number | null;
      notes: string | null;
      purchaseDate: string | null;
      contractStartDate: string | null;
      contractEndDate: string | null;
      serviceMethod: string | null;
      contractNotes: string | null;
      pinnedMetricKeys?: string | null;
      assetModel: { name: string };
    }, kind: 'floor' | 'rack') => {
      const notes =
        device.notes == null || String(device.notes).trim() === ''
          ? null
          : String(device.notes);
      const pins = parsePinnedMetricKeys(device.pinnedMetricKeys);
      const base = {
        id: device.id,
        name: device.name,
        zabbixHostId: device.zabbixHostId,
        zabbixHostName: device.zabbixHostName,
        assetModelName: device.assetModel.name,
        width: device.width,
        depth: device.depth,
        height: device.height,
        notes,
        purchaseDate: device.purchaseDate,
        contractStartDate: device.contractStartDate,
        contractEndDate: device.contractEndDate,
        serviceMethod: device.serviceMethod,
        contractNotes: device.contractNotes,
        // Export as array for readability; empty omitted as null
        pinnedMetricKeys: pins.length > 0 ? pins : null,
      };
      if (kind === 'floor') {
        return {
          ...base,
          x: device.x,
          y: device.y,
          z: device.z,
          rotation: device.rotation,
        };
      }
      return {
        ...base,
        uPosition: device.uPosition,
      };
    };

    const snackRows = await prisma.appSetting.findMany({ where:{ key:{ in:rooms.map(r=>snackPrefix+r.id) } } });
    const bags = new Map(snackRows.map(row=>[row.key,readSnacks(row.value).items]));
    const exportData = {
      version: '2.0',
      exportedAt: new Date().toISOString(),
      connectionCount: exportedConnections.length,
      connectionTableCount,
      notesDeviceCount,
      assetModels: assetModels.map((m) => ({
        id: m.id,
        name: m.name,
        type: m.type,
        heightU: m.heightU,
        glbPath: m.glbPath,
        authorAttribution: m.authorAttribution,
        width: m.width,
        depth: m.depth,
        height: m.height,
        powerInputs: m.powerInputs,
        powerOutlets: m.powerOutlets,
        networkPorts: m.networkPorts,
        portLayout: m.portLayout ?? null,
      })),
      rooms: rooms.map((room) => ({
        id: room.id,
        name: room.name,
        width: room.width,
        depth: room.depth,
        height: room.height,
        snacks: bags.get(snackPrefix+room.id) ?? [],
        devices: (room.devices || []).map((d) => mapDevice(d, 'floor')),
        racks: room.racks.map((rack) => ({
          id: rack.id,
          name: rack.name,
          x: rack.x,
          y: rack.y,
          width: rack.width,
          depth: rack.depth,
          heightU: rack.heightU,
          rotation: rack.rotation,
          devices: rack.devices.map((d) => mapDevice(d, 'rack')),
        })),
      })),
      connections: exportedConnections,
    };

    reply.header('Content-Disposition', 'attachment; filename="datacenter-export.json"');
    reply.header('Content-Type', 'application/json');
    return exportData;
  });

  // ─── IMPORT ─────────────────────────────────────────────────────────────
  app.post('/api/import/json', { preHandler: requireAdmin as any }, async (request, reply) => {
    const data = request.body as any;
    if (!data || !Array.isArray(data.rooms) || !Array.isArray(data.assetModels)) {
      return reply.code(400).send({
        error: 'Invalid import format. Must contain "rooms" and "assetModels" arrays.',
      });
    }

    const mode = data.mode === 'replace' || data.replace === true ? 'replace' : 'merge';

    try {
      const importedModelHeights = new Map<string, number>();
      for (const model of data.assetModels) {
        if (!model?.name || typeof model.name !== 'string' || model.name.trim().length === 0) {
          return reply.code(400).send({ error: 'Invalid import: asset model name must be a non-empty string' });
        }
        const name = trimStr(model.name);
        const existing = await prisma.assetModel.findFirst({ where: { name } });
        const heightU = asFiniteNumber(model.heightU, existing?.heightU ?? 2);
        if (!Number.isInteger(heightU) || heightU < 1) {
          return reply.code(400).send({ error: `Invalid import: invalid heightU for asset model '${name}'` });
        }
        importedModelHeights.set(name, heightU);
      }

      const modelHeightByName = new Map<string, number>();
      if (mode === 'merge') {
        for (const model of await prisma.assetModel.findMany()) {
          modelHeightByName.set(model.name, importedModelHeights.get(model.name) ?? model.heightU);
        }
      }
      for (const [name, heightU] of importedModelHeights) modelHeightByName.set(name, heightU);

      for (const roomData of data.rooms) {
        if (!roomData?.name || typeof roomData.name !== 'string' || roomData.name.trim().length === 0) {
          return reply.code(400).send({ error: 'Invalid import: room name must be a non-empty string' });
        }
        for (const deviceData of roomData.devices || []) {
          if (mode === 'replace') {
            const name = trimStr(deviceData?.name);
            const modelName = trimStr(deviceData?.assetModelName || deviceData?.assetModel);
            if (!name) return reply.code(400).send({ error: 'Invalid import: device name must be a non-empty string' });
            if (!modelName || !modelHeightByName.has(modelName)) {
              return reply.code(400).send({ error: `Invalid import: unknown asset model for device '${name}'` });
            }
          }
        }
        for (const rackData of roomData.racks || []) {
          for (const deviceData of rackData.devices || []) {
            const deviceName = trimStr(deviceData?.name);
            const modelName = trimStr(deviceData?.assetModelName || deviceData?.assetModel);
            if (mode === 'replace' && !deviceName) {
              return reply.code(400).send({ error: 'Invalid import: device name must be a non-empty string' });
            }
            if (mode === 'replace' && (!modelName || !modelHeightByName.has(modelName))) {
              return reply.code(400).send({ error: `Invalid import: unknown asset model for device '${deviceName}'` });
            }
            if (
              deviceData.uPosition !== undefined
              && deviceData.uPosition !== null
              && (!Number.isInteger(deviceData.uPosition) || deviceData.uPosition < 1)
            ) {
              return reply.code(400).send({
                error: `Invalid import: uPosition must be a positive integer for device '${deviceData.name}'`,
              });
            }
          }

          if (mode === 'replace') {
            const rackHeightU = asFiniteNumber(rackData.heightU, 42);
            validateRackPlacement(
              trimStr(rackData.name) || 'Rack',
              rackHeightU,
              (rackData.devices || []).map((deviceData: any) => ({
                id: exportId(deviceData.id),
                name: trimStr(deviceData.name),
                uPosition: asFiniteNumber(deviceData.uPosition, 1),
                heightU: modelHeightByName.get(trimStr(deviceData.assetModelName || deviceData.assetModel))!,
              })),
            );
          }
        }
      }

      if (mode === 'merge') {
        const existingRooms = await prisma.room.findMany();
        const existingRacks = await prisma.rack.findMany({
          include: { room: true },
        });
        const existingDevices = await prisma.device.findMany({
          include: { assetModel: true },
        });

        interface PlannedRack {
          key: string;
          id?: string;
          roomKey: string;
          name: string;
          heightU: number;
        }

        interface PlannedDevice extends PlacementDevice {
          key: string;
          rackKey: string | null;
          modelName: string;
        }

        const plannedRacks = new Map<string, PlannedRack>();
        const rackKeyById = new Map<string, string>();
        const rackKeyByRoomAndName = new Map<string, string>();
        const roomPlanKeyById = new Map(existingRooms.map((room) => [room.id, room.id]));
        const roomPlanKeyByName = new Map(existingRooms.map((room) => [roomKey(room.name), room.id]));

        for (const rack of existingRacks) {
          const key = rack.id;
          plannedRacks.set(key, {
            key,
            id: rack.id,
            roomKey: rack.roomId,
            name: rack.name,
            heightU: rack.heightU,
          });
          rackKeyById.set(rack.id, key);
          rackKeyByRoomAndName.set(`${rack.roomId}::${rack.name}`, key);
        }

        const plannedDevices = new Map<string, PlannedDevice>();
        for (const device of existingDevices) {
          plannedDevices.set(device.id, {
            key: device.id,
            id: device.id,
            name: device.name,
            rackKey: device.rackId ? rackKeyById.get(device.rackId) ?? null : null,
            uPosition: device.uPosition ?? 1,
            modelName: device.assetModel.name,
            heightU: modelHeightByName.get(device.assetModel.name) ?? device.assetModel.heightU,
          });
        }

        const findPlannedDevice = (
          deviceData: any,
          targetRackKey: string | null,
          targetRoomKey: string,
        ): PlannedDevice | undefined => {
          const id = exportId(deviceData.id);
          if (id) {
            const byId = plannedDevices.get(id);
            if (byId) return byId;
          }
          const name = trimStr(deviceData.name);
          if (!name) return undefined;
          return [...plannedDevices.values()].find((device) => {
            if (device.name !== name || device.rackKey !== targetRackKey) return false;
            if (targetRackKey) return true;
            const current = existingDevices.find((candidate) => candidate.id === device.id);
            return current?.roomId === targetRoomKey;
          });
        };

        for (let roomIndex = 0; roomIndex < data.rooms.length; roomIndex++) {
          const roomData = data.rooms[roomIndex];
          const roomExportId = exportId(roomData.id);
          const roomName = trimStr(roomData.name);
          const roomPlanKey =
            (roomExportId ? roomPlanKeyById.get(roomExportId) : undefined)
            ?? roomPlanKeyByName.get(roomKey(roomName))
            ?? `__new_room_${roomIndex}`;

          if (roomExportId) roomPlanKeyById.set(roomExportId, roomPlanKey);
          roomPlanKeyByName.set(roomKey(roomName), roomPlanKey);

          for (const deviceData of roomData.devices || []) {
            const existing = findPlannedDevice(deviceData, null, roomPlanKey);
            if (!existing) continue;
            const modelName = trimStr(deviceData.assetModelName || deviceData.assetModel) || existing.modelName;
            plannedDevices.set(existing.key, {
              ...existing,
              name: trimStr(deviceData.name) || existing.name,
              rackKey: null,
              modelName,
              heightU: modelHeightByName.get(modelName) ?? existing.heightU,
            });
          }

          for (let rackIndex = 0; rackIndex < (roomData.racks || []).length; rackIndex++) {
            const rackData = roomData.racks[rackIndex];
            const rackExportId = exportId(rackData.id);
            const rackName = trimStr(rackData.name) || 'Rack';
            const rackKeyFromId = rackExportId ? rackKeyById.get(rackExportId) : undefined;
            const rackFromId = rackKeyFromId ? plannedRacks.get(rackKeyFromId) : undefined;
            const existingRackKey = rackFromId?.roomKey === roomPlanKey
              ? rackKeyFromId
              : rackKeyByRoomAndName.get(`${roomPlanKey}::${rackName}`);
            const rackPlanKey = existingRackKey ?? `__new_rack_${roomIndex}_${rackIndex}`;
            const existingRack = existingRackKey ? plannedRacks.get(existingRackKey) : undefined;
            const rackHeightU = asFiniteNumber(rackData.heightU, existingRack?.heightU ?? 42);

            if (!Number.isInteger(rackHeightU) || rackHeightU < 1) {
              throw new RackPlacementError(`invalid heightU for rack '${rackName}'`);
            }

            plannedRacks.set(rackPlanKey, {
              key: rackPlanKey,
              id: existingRack?.id ?? rackExportId,
              roomKey: roomPlanKey,
              name: rackName,
              heightU: rackHeightU,
            });
            if (rackExportId) rackKeyById.set(rackExportId, rackPlanKey);
            rackKeyByRoomAndName.set(`${roomPlanKey}::${rackName}`, rackPlanKey);

            for (let deviceIndex = 0; deviceIndex < (rackData.devices || []).length; deviceIndex++) {
              const deviceData = rackData.devices[deviceIndex];
              const name = trimStr(deviceData.name);
              const modelName = trimStr(deviceData.assetModelName || deviceData.assetModel);
              const heightU = modelHeightByName.get(modelName);
              if (!name || !heightU) continue;

              const existing = findPlannedDevice(deviceData, rackPlanKey, roomPlanKey);
              const key = existing?.key ?? exportId(deviceData.id) ?? `__new_device_${roomIndex}_${rackIndex}_${deviceIndex}`;
              plannedDevices.set(key, {
                key,
                id: existing?.id ?? exportId(deviceData.id),
                name,
                rackKey: rackPlanKey,
                uPosition: deviceData.uPosition !== undefined
                  ? asFiniteNumber(deviceData.uPosition, 1)
                  : existing?.uPosition ?? 1,
                modelName,
                heightU,
              });
            }
          }
        }

        for (const rack of plannedRacks.values()) {
          const devices = [...plannedDevices.values()]
            .filter((device) => device.rackKey === rack.key)
            .map(({ id, name, uPosition, heightU }) => ({ id, name, uPosition, heightU }));
          validateRackPlacement(rack.name, rack.heightU, devices);
        }
      }

      if (mode === 'replace') {
        for (const roomData of data.rooms) {
          for (const deviceData of roomData.devices || []) {
            normalizeAndValidateContract(deviceData);
          }
          for (const rackData of roomData.racks || []) {
            for (const deviceData of rackData.devices || []) {
              normalizeAndValidateContract(deviceData);
            }
          }
        }
      }

      const result = await prisma.$transaction(async (tx) => {
        if (mode === 'replace') {
          // Order: connections → devices → racks → rooms
          await tx.deviceConnection.deleteMany({});
          await tx.device.deleteMany({});
          await tx.rack.deleteMany({});
          await tx.appSetting.deleteMany({ where:{ key:{ startsWith:snackPrefix } } });
          await tx.room.deleteMany({});
        }

        // ── Asset models (match by name; name is unique) ──
        const modelMap = new Map<string, string>(); // name → id
        for (const model of data.assetModels) {
          const name = trimStr(model.name);
          const existing = await tx.assetModel.findFirst({ where: { name } });
          if (existing) {
            await tx.assetModel.update({
              where: { id: existing.id },
              data: {
                type: model.type ?? existing.type,
                heightU: model.heightU ?? existing.heightU,
                glbPath: model.glbPath !== undefined ? model.glbPath : existing.glbPath,
                authorAttribution:
                  model.authorAttribution !== undefined
                    ? model.authorAttribution
                    : existing.authorAttribution,
                width: model.width !== undefined ? model.width : existing.width,
                depth: model.depth !== undefined ? model.depth : existing.depth,
                height: model.height !== undefined ? model.height : existing.height,
                powerInputs: model.powerInputs !== undefined ? model.powerInputs : existing.powerInputs,
                powerOutlets:
                  model.powerOutlets !== undefined ? model.powerOutlets : existing.powerOutlets,
                networkPorts:
                  model.networkPorts !== undefined ? model.networkPorts : existing.networkPorts,
                portLayout: model.portLayout !== undefined ? model.portLayout : existing.portLayout,
              },
            });
            modelMap.set(name, existing.id);
          } else {
            const created = await tx.assetModel.create({
              data: {
                name,
                type: model.type || 'SERVER',
                heightU: model.heightU || 2,
                glbPath: model.glbPath || null,
                authorAttribution: model.authorAttribution || null,
                width: model.width !== undefined ? model.width : 0.6,
                depth: model.depth !== undefined ? model.depth : 0.8,
                height: model.height !== undefined ? model.height : 1.8,
                powerInputs: model.powerInputs !== undefined ? model.powerInputs : 1,
                powerOutlets: model.powerOutlets !== undefined ? model.powerOutlets : 0,
                networkPorts: model.networkPorts !== undefined ? model.networkPorts : 0,
                portLayout: model.portLayout ?? null,
              },
            });
            modelMap.set(name, created.id);
          }
        }

        let roomsCreated = 0;
        let roomsUpdated = 0;
        let racksCreated = 0;
        let racksUpdated = 0;
        let devicesCreated = 0;
        let devicesUpdated = 0;
        let connectionCount = 0;
        let skippedConnections = 0;
        let skippedDevices = 0;
        let notesUpdated = 0;
        const skipDeviceSamples: Array<Record<string, unknown>> = [];

        /** export device id → db device id (1:1 when ids preserved) */
        const deviceIdMap = new Map<string, string>();
        /** room::rack::name → device id */
        const deviceIdByKey = new Map<string, string>();

        const registerDevice = (
          exportDeviceId: string | undefined,
          roomName: string,
          rackName: string | null,
          name: string,
          dbId: string,
        ) => {
          deviceIdByKey.set(deviceKey(roomName, rackName, name), dbId);
          if (exportDeviceId) deviceIdMap.set(exportDeviceId, dbId);
          // Always self-map current id
          deviceIdMap.set(dbId, dbId);
        };

        // Dedupe rooms in payload by id first, else by name (case-insensitive)
        const roomsSeenById = new Set<string>();
        const roomsSeenByName = new Set<string>();
        const roomsToImport: any[] = [];
        for (const roomData of data.rooms || []) {
          const rid = exportId(roomData?.id);
          const rname = roomKey(roomData?.name);
          if (!rname) continue;
          if (rid && roomsSeenById.has(rid)) continue;
          if (!rid && roomsSeenByName.has(rname)) continue;
          if (rid) roomsSeenById.add(rid);
          roomsSeenByName.add(rname);
          roomsToImport.push(roomData);
        }

        /** Never fall back to an arbitrary model — wrong U-height/ports break cabling. */
        const resolveAssetModelId = (deviceData: any): string | undefined => {
          const modelName = trimStr(deviceData.assetModelName || deviceData.assetModel);
          if (!modelName) return undefined;
          return modelMap.get(modelName);
        };

        const noteSkippedDevice = (deviceData: any, reason: string) => {
          skippedDevices++;
          if (skipDeviceSamples.length < 8) {
            skipDeviceSamples.push({
              reason,
              name: deviceData?.name ?? null,
              assetModelName: deviceData?.assetModelName || deviceData?.assetModel || null,
            });
          }
        };

        for (const roomData of roomsToImport) {
          const roomName = trimStr(roomData.name);
          const roomExportId = exportId(roomData.id);
          let room: { id: string; name: string };

          // Match existing: id → name (case-insensitive)
          let existingRoom =
            roomExportId
              ? await tx.room.findUnique({ where: { id: roomExportId } })
              : null;
          if (!existingRoom && mode === 'merge') {
            const allRooms = await tx.room.findMany();
            existingRoom =
              allRooms.find((r) => roomKey(r.name) === roomKey(roomName)) || null;
          }

          if (existingRoom && mode === 'merge') {
            room = await tx.room.update({
              where: { id: existingRoom.id },
              data: {
                name: roomName,
                width: asFiniteNumber(roomData.width, existingRoom.width),
                depth: asFiniteNumber(roomData.depth, existingRoom.depth),
                height: asFiniteNumber(roomData.height, existingRoom.height),
              },
            });
            roomsUpdated++;
          } else if (existingRoom && mode === 'replace') {
            // After wipe, existingRoom by id should only happen if we re-import same id
            // within one transaction after create — shouldn't hit. Still safe path:
            room = await tx.room.update({
              where: { id: existingRoom.id },
              data: {
                name: roomName,
                width: asFiniteNumber(roomData.width, 10),
                depth: asFiniteNumber(roomData.depth, 8),
                height: asFiniteNumber(roomData.height, 3),
              },
            });
            roomsUpdated++;
          } else {
            // Create with preserved export id when possible
            room = await tx.room.create({
              data: {
                ...(roomExportId ? { id: roomExportId } : {}),
                name: roomName,
                width: asFiniteNumber(roomData.width, 10),
                depth: asFiniteNumber(roomData.depth, 8),
                height: asFiniteNumber(roomData.height, 3),
              },
            });
            roomsCreated++;
          }

          // Preserve stable bag ids on merge. If the layout has changed, the
          // renderer keeps obstructed bags in the reposition list, never inside a rack.
          if (roomData.snacks !== undefined) {
            if (!Array.isArray(roomData.snacks)) throw new RackPlacementError('invalid snack list');
            const key = snackPrefix + room.id;
            const existing = readSnacks((await tx.appSetting.findUnique({ where:{ key } }))?.value);
            const merged = new Map(existing.items.map(item=>[item.id,item]));
            for (const bag of roomData.snacks as Snack[]) {
              if (!isPose(bag) || typeof bag.id !== 'string' || !bag.id || bag.id.length > 64)
                throw new RackPlacementError('invalid snack placement');
              const {id,x,y,z,rotation} = bag;
              merged.set(id,{id,x,y,z,rotation,...(bag.q?{q:bag.q}:{}),...(bag.flat ? {flat:true} : {})});
            }
            if (merged.size) {
              const value = JSON.stringify({revision:randomUUID(),items:[...merged.values()]});
              await tx.appSetting.upsert({where:{key},create:{key,value},update:{value}});
            }
          }

          // ── Floor devices ──
          for (const deviceData of roomData.devices || []) {
            const devName = trimStr(deviceData.name);
            if (!devName) {
              noteSkippedDevice(deviceData, 'missing_name');
              continue;
            }
            const assetModelId = resolveAssetModelId(deviceData);
            if (!assetModelId) {
              noteSkippedDevice(deviceData, 'unknown_asset_model');
              continue;
            }

            const devExportId = exportId(deviceData.id);
            const forceNotes = notesForCreate(deviceData.notes);
            const hasNotesField = Object.prototype.hasOwnProperty.call(deviceData, 'notes');
            const hasPurchaseDate = Object.prototype.hasOwnProperty.call(deviceData, 'purchaseDate');
            const hasContractStartDate = Object.prototype.hasOwnProperty.call(deviceData, 'contractStartDate');
            const hasContractEndDate = Object.prototype.hasOwnProperty.call(deviceData, 'contractEndDate');
            const hasServiceMethod = Object.prototype.hasOwnProperty.call(deviceData, 'serviceMethod');
            const hasContractNotes = Object.prototype.hasOwnProperty.call(deviceData, 'contractNotes');
            const hasPinsField = Object.prototype.hasOwnProperty.call(deviceData, 'pinnedMetricKeys');
            const forcePins = hasPinsField ? pinnedKeysForWrite(deviceData.pinnedMetricKeys) : undefined;

            let existingDev =
              devExportId
                ? await tx.device.findUnique({ where: { id: devExportId } })
                : null;
            if (!existingDev && mode === 'merge') {
              existingDev = await tx.device.findFirst({
                where: { roomId: room.id, rackId: null, name: devName },
              });
            }

            if (existingDev && mode === 'merge') {
              const contractPatch = normalizeAndValidateContract(deviceData, existingDev);
              await tx.device.update({
                where: { id: existingDev.id },
                data: {
                  assetModelId,
                  rackId: null,
                  roomId: room.id,
                  name: devName,
                  uPosition: null,
                  zabbixHostId:
                    deviceData.zabbixHostId !== undefined
                      ? deviceData.zabbixHostId || null
                      : existingDev.zabbixHostId,
                  zabbixHostName:
                    deviceData.zabbixHostName !== undefined
                      ? deviceData.zabbixHostName || null
                      : existingDev.zabbixHostName,
                  x: deviceData.x !== undefined ? asOptionalFinite(deviceData.x) ?? 0 : existingDev.x,
                  y: deviceData.y !== undefined ? asOptionalFinite(deviceData.y) ?? 0 : existingDev.y,
                  z: deviceData.z !== undefined ? asOptionalFinite(deviceData.z) ?? 0 : existingDev.z,
                  rotation:
                    deviceData.rotation !== undefined
                      ? normalizeRotation(deviceData.rotation, existingDev.rotation ?? 0)
                      : existingDev.rotation,
                  width:
                    deviceData.width !== undefined
                      ? asOptionalFinite(deviceData.width) ?? null
                      : existingDev.width,
                  depth:
                    deviceData.depth !== undefined
                      ? asOptionalFinite(deviceData.depth) ?? null
                      : existingDev.depth,
                  height:
                    deviceData.height !== undefined
                      ? asOptionalFinite(deviceData.height) ?? null
                      : existingDev.height,
                  notes: hasNotesField ? forceNotes : existingDev.notes,
                  purchaseDate: hasPurchaseDate ? contractPatch.purchaseDate : existingDev.purchaseDate,
                  contractStartDate: hasContractStartDate ? contractPatch.contractStartDate : existingDev.contractStartDate,
                  contractEndDate: hasContractEndDate ? contractPatch.contractEndDate : existingDev.contractEndDate,
                  serviceMethod: hasServiceMethod ? contractPatch.serviceMethod : existingDev.serviceMethod,
                  contractNotes: hasContractNotes ? contractPatch.contractNotes : existingDev.contractNotes,
                  ...(forcePins !== undefined ? { pinnedMetricKeys: forcePins } : {}),
                },
              });
              if (hasNotesField && forceNotes) notesUpdated++;
              registerDevice(devExportId || existingDev.id, roomName, null, devName, existingDev.id);
              devicesUpdated++;
              continue;
            }

            const contractFields = normalizeAndValidateContract(deviceData);
            const created = await tx.device.create({
              data: {
                ...(devExportId ? { id: devExportId } : {}),
                rackId: null,
                roomId: room.id,
                assetModelId,
                name: devName,
                uPosition: null,
                zabbixHostId: deviceData.zabbixHostId || null,
                zabbixHostName: deviceData.zabbixHostName || null,
                x: asFiniteNumber(deviceData.x, 0),
                y: asFiniteNumber(deviceData.y, 0),
                z: asFiniteNumber(deviceData.z, 0),
                rotation: normalizeRotation(deviceData.rotation, 0),
                width: asOptionalFinite(deviceData.width) ?? null,
                depth: asOptionalFinite(deviceData.depth) ?? null,
                height: asOptionalFinite(deviceData.height) ?? null,
                notes: forceNotes,
                purchaseDate: contractFields.purchaseDate ?? null,
                contractStartDate: contractFields.contractStartDate ?? null,
                contractEndDate: contractFields.contractEndDate ?? null,
                serviceMethod: contractFields.serviceMethod ?? null,
                contractNotes: contractFields.contractNotes ?? null,
                pinnedMetricKeys: forcePins !== undefined ? forcePins : null,
              },
            });
            if (forceNotes) notesUpdated++;
            registerDevice(devExportId || created.id, roomName, null, devName, created.id);
            devicesCreated++;
          }

          // ── Racks ──
          const racksSeen = new Set<string>();
          for (const rackData of roomData.racks || []) {
            const rackName = trimStr(rackData.name) || 'Rack';
            const rackExportId = exportId(rackData.id);
            const rackDedupeKey = rackExportId || rackName.toLowerCase();
            if (racksSeen.has(rackDedupeKey)) continue;
            racksSeen.add(rackDedupeKey);

            let existingRack =
              rackExportId
                ? await tx.rack.findUnique({ where: { id: rackExportId } })
                : null;
            if (!existingRack && mode === 'merge') {
              existingRack = await tx.rack.findFirst({
                where: { roomId: room.id, name: rackName },
              });
            }
            // If id exists but belongs to another room after merge, fall back to name
            if (existingRack && existingRack.roomId !== room.id && mode === 'merge') {
              existingRack = await tx.rack.findFirst({
                where: { roomId: room.id, name: rackName },
              });
            }

            let rack: { id: string; name: string };
            if (existingRack && (mode === 'merge' || existingRack.roomId === room.id)) {
              rack = await tx.rack.update({
                where: { id: existingRack.id },
                data: {
                  roomId: room.id,
                  name: rackName,
                  x: asFiniteNumber(rackData.x, existingRack.x),
                  y: asFiniteNumber(rackData.y, existingRack.y),
                  width: asFiniteNumber(rackData.width, existingRack.width),
                  depth: asFiniteNumber(rackData.depth, existingRack.depth),
                  heightU: asFiniteNumber(rackData.heightU, existingRack.heightU),
                  rotation: normalizeRotation(rackData.rotation, existingRack.rotation),
                },
              });
              racksUpdated++;
            } else {
              rack = await tx.rack.create({
                data: {
                  ...(rackExportId ? { id: rackExportId } : {}),
                  roomId: room.id,
                  name: rackName,
                  x: asFiniteNumber(rackData.x, 0),
                  y: asFiniteNumber(rackData.y, 0),
                  width: asFiniteNumber(rackData.width, 0.6),
                  depth: asFiniteNumber(rackData.depth, 1.0),
                  heightU: asFiniteNumber(rackData.heightU, 42),
                  rotation: normalizeRotation(rackData.rotation, 0),
                },
              });
              racksCreated++;
            }

            for (const deviceData of rackData.devices || []) {
              const devName = trimStr(deviceData.name);
              if (!devName) {
                noteSkippedDevice(deviceData, 'missing_name');
                continue;
              }
              const assetModelId = resolveAssetModelId(deviceData);
              if (!assetModelId) {
                noteSkippedDevice(deviceData, 'unknown_asset_model');
                continue;
              }

              const devExportId = exportId(deviceData.id);
              const forceNotes = notesForCreate(deviceData.notes);
              const hasNotesField = Object.prototype.hasOwnProperty.call(deviceData, 'notes');
              const hasPurchaseDate = Object.prototype.hasOwnProperty.call(deviceData, 'purchaseDate');
              const hasContractStartDate = Object.prototype.hasOwnProperty.call(deviceData, 'contractStartDate');
              const hasContractEndDate = Object.prototype.hasOwnProperty.call(deviceData, 'contractEndDate');
              const hasServiceMethod = Object.prototype.hasOwnProperty.call(deviceData, 'serviceMethod');
              const hasContractNotes = Object.prototype.hasOwnProperty.call(deviceData, 'contractNotes');
              const hasPinsField = Object.prototype.hasOwnProperty.call(deviceData, 'pinnedMetricKeys');
              const forcePins = hasPinsField ? pinnedKeysForWrite(deviceData.pinnedMetricKeys) : undefined;

              let existingDev =
                devExportId
                  ? await tx.device.findUnique({ where: { id: devExportId } })
                  : null;
              if (!existingDev && mode === 'merge') {
                existingDev = await tx.device.findFirst({
                  where: { rackId: rack.id, name: devName },
                });
              }

              if (existingDev && mode === 'merge') {
                const contractPatch = normalizeAndValidateContract(deviceData, existingDev);
                await tx.device.update({
                  where: { id: existingDev.id },
                  data: {
                    assetModelId,
                    rackId: rack.id,
                    roomId: room.id,
                    name: devName,
                    uPosition:
                      deviceData.uPosition !== undefined
                        ? asFiniteNumber(deviceData.uPosition, 1)
                        : existingDev.uPosition,
                    zabbixHostId:
                      deviceData.zabbixHostId !== undefined
                        ? deviceData.zabbixHostId || null
                        : existingDev.zabbixHostId,
                    zabbixHostName:
                      deviceData.zabbixHostName !== undefined
                        ? deviceData.zabbixHostName || null
                        : existingDev.zabbixHostName,
                    width:
                      deviceData.width !== undefined
                        ? asOptionalFinite(deviceData.width) ?? null
                        : existingDev.width,
                    depth:
                      deviceData.depth !== undefined
                        ? asOptionalFinite(deviceData.depth) ?? null
                        : existingDev.depth,
                    height:
                      deviceData.height !== undefined
                        ? asOptionalFinite(deviceData.height) ?? null
                        : existingDev.height,
                    notes: hasNotesField ? forceNotes : existingDev.notes,
                    purchaseDate: hasPurchaseDate ? contractPatch.purchaseDate : existingDev.purchaseDate,
                    contractStartDate: hasContractStartDate ? contractPatch.contractStartDate : existingDev.contractStartDate,
                    contractEndDate: hasContractEndDate ? contractPatch.contractEndDate : existingDev.contractEndDate,
                    serviceMethod: hasServiceMethod ? contractPatch.serviceMethod : existingDev.serviceMethod,
                    contractNotes: hasContractNotes ? contractPatch.contractNotes : existingDev.contractNotes,
                    ...(forcePins !== undefined ? { pinnedMetricKeys: forcePins } : {}),
                  },
                });
                if (hasNotesField && forceNotes) notesUpdated++;
                registerDevice(devExportId || existingDev.id, roomName, rack.name, devName, existingDev.id);
                devicesUpdated++;
                continue;
              }

              const contractFields = normalizeAndValidateContract(deviceData);
              const created = await tx.device.create({
                data: {
                  ...(devExportId ? { id: devExportId } : {}),
                  rackId: rack.id,
                  roomId: room.id,
                  assetModelId,
                  name: devName,
                  uPosition: asFiniteNumber(deviceData.uPosition, 1),
                  zabbixHostId: deviceData.zabbixHostId || null,
                  zabbixHostName: deviceData.zabbixHostName || null,
                  width: asOptionalFinite(deviceData.width) ?? null,
                  depth: asOptionalFinite(deviceData.depth) ?? null,
                  height: asOptionalFinite(deviceData.height) ?? null,
                  notes: forceNotes,
                  purchaseDate: contractFields.purchaseDate ?? null,
                  contractStartDate: contractFields.contractStartDate ?? null,
                  contractEndDate: contractFields.contractEndDate ?? null,
                  serviceMethod: contractFields.serviceMethod ?? null,
                  contractNotes: contractFields.contractNotes ?? null,
                  pinnedMetricKeys: forcePins !== undefined ? forcePins : null,
                },
              });
              if (forceNotes) notesUpdated++;
              registerDevice(devExportId || created.id, roomName, rack.name, devName, created.id);
              devicesCreated++;
            }
          }
        }

        // Authoritative placement validation must run inside this transaction so
        // model/rack/device updates are validated against the exact state that
        // will be committed. Throwing here rolls back every import write above.
        await validateStoredRacks(tx, {});
        await reconcileBags(tx);

        // ── Rebuild indexes from DB (authoritative) ──
        const allDevsNow = await tx.device.findMany({
          include: {
            room: true,
            rack: { include: { room: true } },
          },
        });
        const idsByDeviceName = new Map<string, string[]>();
        for (const d of allDevsNow) {
          const rName = resolveDeviceRoomName(d);
          if (rName) {
            deviceIdByKey.set(deviceKey(rName, d.rack?.name ?? null, d.name), d.id);
          }
          if (!deviceIdMap.has(d.id)) deviceIdMap.set(d.id, d.id);
          const n = trimStr(d.name).toLowerCase();
          if (!n) continue;
          const arr = idsByDeviceName.get(n) || [];
          arr.push(d.id);
          idsByDeviceName.set(n, arr);
        }

        const findDeviceIdByName = (
          room: string,
          rack: string | null,
          device: string,
        ): string | undefined => {
          const roomNorm = trimStr(room).toLowerCase();
          const rackNorm = normalizeRackName(rack);
          const rackKey = rackNorm ? rackNorm.toLowerCase() : null;
          const devNorm = trimStr(device).toLowerCase();
          if (!devNorm) return undefined;

          const direct = deviceIdByKey.get(deviceKey(room, rack, device));
          if (direct) return direct;

          for (const [key, id] of deviceIdByKey) {
            const parts = key.split('::');
            if (parts.length < 3) continue;
            const kRoom = parts[0];
            const kRack = parts[1];
            const kDev = parts.slice(2).join('::');
            if (kDev !== devNorm) continue;
            if (roomNorm && kRoom !== roomNorm) continue;
            if (rackKey == null) {
              if (!roomNorm || kRoom === roomNorm) return id;
            } else if (kRack === rackKey) {
              return id;
            }
          }
          if (roomNorm) {
            for (const [key, id] of deviceIdByKey) {
              const parts = key.split('::');
              if (parts.length < 3) continue;
              if (parts[0] === roomNorm && parts.slice(2).join('::') === devNorm) return id;
            }
          }
          // Globally unique name only — refuse ambiguous duplicates (wrong cable endpoint)
          const byName = idsByDeviceName.get(devNorm);
          if (byName && byName.length === 1) return byName[0];
          return undefined;
        };

        /**
         * Resolve cable endpoint:
         * 1) export→db id map (v2 preserve)
         * 2) id still present in DB
         * 3) name+room+rack (legacy v1.x exports without device ids)
         * Always try name when id fails — stale UUIDs from old files are common.
         */
        const resolveEndpointId = async (
          rawId: unknown,
          room: string,
          rack: string | null,
          device: string,
        ): Promise<string | undefined> => {
          const idStr = exportId(rawId);
          if (idStr && deviceIdMap.has(idStr)) return deviceIdMap.get(idStr);
          if (idStr) {
            const hit = await tx.device.findUnique({
              where: { id: idStr },
              select: { id: true },
            });
            if (hit) return hit.id;
          }
          const byName = findDeviceIdByName(room, rack, device);
          if (byName) return byName;
          return undefined;
        };

        const parsePortsFromLabel = (label: unknown): { s: string; t: string } | null => {
          if (label == null || typeof label !== 'string') return null;
          const parts = label.split(/\s*(?:➔|→|->|—|–)\s*/);
          if (parts.length < 2) return null;
          const s = parts[0].trim();
          const t = parts[1].trim();
          if (!s || !t) return null;
          return { s, t };
        };

        const rawConnections = Array.isArray(data.connections)
          ? data.connections
          : Array.isArray(data.cables)
            ? data.cables
            : [];

        const skipSamples: Array<Record<string, unknown>> = [];
        const seenConnKeys = new Set<string>();

        for (const conn of rawConnections) {
          const src = (conn && typeof conn.source === 'object' && conn.source) || {};
          const tgt = (conn && typeof conn.target === 'object' && conn.target) || {};
          const srcDevObj = conn.sourceDevice;
          const tgtDevObj = conn.targetDevice;

          const srcRoom = trimStr(src.room ?? conn.sourceRoom ?? conn.source_room ?? '');
          const srcRack = src.rack ?? conn.sourceRack ?? conn.source_rack ?? null;
          const srcDev = trimStr(
            src.device
              ?? (typeof srcDevObj === 'string' ? srcDevObj : srcDevObj?.name)
              ?? conn.source_device
              ?? '',
          );
          const tgtRoom = trimStr(tgt.room ?? conn.targetRoom ?? conn.target_room ?? '');
          const tgtRack = tgt.rack ?? conn.targetRack ?? conn.target_rack ?? null;
          const tgtDev = trimStr(
            tgt.device
              ?? (typeof tgtDevObj === 'string' ? tgtDevObj : tgtDevObj?.name)
              ?? conn.target_device
              ?? '',
          );

          let sourcePort = trimStr(conn.sourcePort ?? conn.source_port ?? '');
          let targetPort = trimStr(conn.targetPort ?? conn.target_port ?? '');
          if (!sourcePort || !targetPort) {
            const parsed = parsePortsFromLabel(conn.portLabel ?? conn.port_label);
            if (parsed) {
              if (!sourcePort) sourcePort = parsed.s;
              if (!targetPort) targetPort = parsed.t;
            }
          }
          if (!sourcePort) sourcePort = 'Port ?';
          if (!targetPort) targetPort = 'Port ?';

          const srcId = await resolveEndpointId(
            conn.sourceDeviceId ?? conn.source_device_id,
            srcRoom,
            srcRack,
            srcDev,
          );
          const tgtId = await resolveEndpointId(
            conn.targetDeviceId ?? conn.target_device_id,
            tgtRoom,
            tgtRack,
            tgtDev,
          );

          if (!srcId || !tgtId) {
            skippedConnections++;
            if (skipSamples.length < 5) {
              skipSamples.push({
                reason:
                  !srcId && !tgtId
                    ? 'both_devices_missing'
                    : !srcId
                      ? 'source_missing'
                      : 'target_missing',
                sourceDeviceId: conn.sourceDeviceId ?? null,
                targetDeviceId: conn.targetDeviceId ?? null,
                srcDev,
                tgtDev,
                srcRoom,
                tgtRoom,
                srcRack,
                tgtRack,
              });
            }
            continue;
          }
          if (srcId === tgtId && sourcePort === targetPort) {
            skippedConnections++;
            continue;
          }

          const dedupeKey = `${srcId}|${tgtId}|${sourcePort}|${targetPort}`;
          if (seenConnKeys.has(dedupeKey)) {
            connectionCount++;
            continue;
          }
          seenConnKeys.add(dedupeKey);

          const dup = await tx.deviceConnection.findFirst({
            where: {
              sourceDeviceId: srcId,
              targetDeviceId: tgtId,
              sourcePort,
              targetPort,
            },
            select: { id: true },
          });
          if (dup) {
            connectionCount++;
            continue;
          }

          await tx.deviceConnection.create({
            data: {
              sourceDeviceId: srcId,
              targetDeviceId: tgtId,
              sourcePort,
              targetPort,
              portLabel: conn.portLabel ?? conn.port_label ?? null,
            },
          });
          connectionCount++;
        }

        const finalRoomCount = await tx.room.count();
        const finalRackCount = await tx.rack.count();
        const finalDeviceCount = await tx.device.count();
        const finalConnectionCount = await tx.deviceConnection.count();

        await tx.systemLog.create({ data: {
          category: 'import', action: mode === 'replace' ? 'import.replace' : 'import.merge',
          detail: JSON.stringify({ rooms: finalRoomCount, racks: finalRackCount, devices: finalDeviceCount, connections: finalConnectionCount }),
          userId: request.user.id, username: request.user.username, ip: request.ip
        } });

        return {
          // Back-compat counts (UI historically showed "created" only)
          rooms: mode === 'replace' ? roomsCreated : roomsCreated,
          racks: mode === 'replace' ? racksCreated : racksCreated,
          devices: mode === 'replace' ? devicesCreated : devicesCreated,
          // New detailed stats
          roomsCreated,
          roomsUpdated,
          racksCreated,
          racksUpdated,
          devicesCreated,
          devicesUpdated,
          // Final totals in DB after import (prevents "ghost room" confusion)
          roomsTotal: finalRoomCount,
          racksTotal: finalRackCount,
          devicesTotal: finalDeviceCount,
          connectionsTotal: finalConnectionCount,
          assetModels: modelMap.size,
          connections: connectionCount,
          skippedConnections,
          skippedDevices,
          skipDeviceSamples,
          connectionsInput: rawConnections.length,
          skipSamples,
          notesUpdated,
          mode,
          deviceMapSize: deviceIdMap.size,
        };
      }, {
        maxWait: 15000,
        timeout: 60000,
      });

      return {
        status: 'ok',
        imported: result,
      };
    } catch (err) {
      if (err instanceof RackPlacementError) {
        return reply.code(400).send({ error: `Invalid import: ${err.message}` });
      }
      throw err;
    }
  });
}
