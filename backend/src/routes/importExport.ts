import { aliasPrefix } from '../services/interfaceAliases.js';
import { reconcileBags } from '../services/snackLayout.js';
import { randomUUID } from 'node:crypto';
import { isPose, readSnacks, snackPrefix, type Snack } from '../utils/kuai.js';
import { RackPlacementError, validateRackPlacement, validateStoredRacks } from '../utils/rackPlacement.js';
import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { defaults, settingsKey, validOptions } from '../services/zabbixSettings.js';
import { checksum, readInventory, replaceInventory, validateSnapshot } from '../services/inventorySnapshot.js';
import { serializePinnedMetricKeys } from '../utils/pinnedMetrics.js';
import {
  ContractValidationError,
  normalizeAndValidateContract,
} from '../utils/contractValidation.js';

/**
 * Inventory backups (v3) and legacy layout imports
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

function normalizedName(name: unknown): string {
  return trimStr(name).toLowerCase();
}

/** Only accept non-empty string ids from export payloads */
function exportId(raw: unknown): string | undefined {
  const id = trimStr(raw);
  return id.length > 0 ? id : undefined;
}

function asFiniteNumber(raw: unknown, fallback: number): number {
  return asOptionalFinite(raw) ?? fallback;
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
  const bodyLimit = 32 * 1024 * 1024;
  app.get('/api/export/json', { preHandler: requireAuth as any }, async (request, reply) => {
    const admin = request.user.role === 'ADMIN';
    const inventory = await prisma.$transaction(tx => readInventory(tx, admin), { timeout: 60000 });
    const { rooms, assetModels, connections } = inventory;
    const devices = rooms.flatMap(r => [...r.devices, ...r.racks.flatMap(k => k.devices)]);
    const snapshot = {
      version: admin ? '3.0' : '2.0', exportedAt: new Date().toISOString(),
      rooms, assetModels, connections, connectionCount: connections.length, connectionTableCount: connections.length,
      notesDeviceCount: devices.filter(d => d.notes?.trim()).length,
      ...(admin ? { settings: inventory.settings, checksum: checksum(inventory) } : {}),
    };
    if (Buffer.byteLength(JSON.stringify(snapshot)) > bodyLimit - 128)
      return reply.code(413).send({ error: 'Inventory exceeds the 32 MiB restore limit' });
    reply.header('Cache-Control', 'no-store');
    reply.header('Content-Disposition', 'attachment; filename="datacenter-export.json"');
    return snapshot;
  });

  // ─── IMPORT ─────────────────────────────────────────────────────────────
  app.post('/api/import/json', { bodyLimit, preHandler: requireAdmin as any }, async (request, reply) => {
    const data = request.body as any;
    if (!data || !Array.isArray(data.rooms) || !Array.isArray(data.assetModels)) {
      return reply.code(400).send({
        error: 'Invalid import format. Must contain "rooms" and "assetModels" arrays.',
      });
    }

    const mode = data.mode === 'replace' || data.replace === true ? 'replace' : 'merge';

    const v3 = data.version === '3.0';
    if (!v3 && (data.settings !== undefined || data.checksum !== undefined ||
      (data.version != null && !/^[12](?:[.]\d+)?$/.test(String(data.version))))) {
      return reply.code(400).send({ error: 'Unsupported backup version' });
    }
    if (v3) {
      try {
        validateSnapshot(data);
      } catch {
        return reply.code(400).send({ error: 'Backup incomplete, altered or invalid. No changes made.' });
      }
      if (mode === 'replace') {
        try {
          const imported = await prisma.$transaction(async tx => {
            if (data.expectedChecksum !== undefined && checksum(await readInventory(tx,true)) !== data.expectedChecksum)
              return null;
            const result = await replaceInventory(tx, data);
            await tx.systemLog.create({ data: {
              category: 'import', action: 'import.replace', userId: request.user.id,
              username: request.user.username, ip: request.ip,
              detail: JSON.stringify({ rooms: result.rooms, racks: result.racks, devices: result.devices, connections: result.connections }),
            } });
            return result;
          }, { maxWait: 15000, timeout: 60000 });
          if (!imported) return reply.code(409).send({error:'Inventory changed. Preview again.'});
          const options = data.settings.find((s: { key:string }) => s.key === settingsKey)?.value;
          app.rescheduleSync(validOptions(options) ? options : defaults());
          return { status: 'ok', imported };
        } catch (err) {
          if (err instanceof RackPlacementError) return reply.code(400).send({ error: err.message });
          throw err;
        }
      }
    }

    try {
      const modelHeights = new Map<string, number>();
      const stored = new Map((await prisma.assetModel.findMany({select: {name:true, heightU:true}}))
        .map(model => [model.name, model.heightU]));
      for (const model of data.assetModels) {
        if (typeof model?.name !== 'string' || !model.name.trim()) {
          throw new RackPlacementError('asset model name must be a non-empty string');
        }
        const name = model.name.trim();
        const height = asFiniteNumber(model.heightU, stored.get(name) ?? 2);
        if (!Number.isSafeInteger(height) || height < 1) {
          throw new RackPlacementError(`invalid heightU for asset model '${name}'`);
        }
        modelHeights.set(name, height);
      }

      // Validate raw values before integer coercion. Only the transaction knows the
      // final occupants of a merged rack (moves and resized models can affect peers).
      function checkDevice(device: any) {
        if (mode !== 'replace') return;
        const name = trimStr(device?.name);
        if (!name) throw new RackPlacementError('device name must be a non-empty string');
        if (!modelHeights.has(trimStr(device.assetModelName || device.assetModel))) {
          throw new RackPlacementError(`unknown asset model for device '${name}'`);
        }
        normalizeAndValidateContract(device);
      }
      for (const room of data.rooms) {
        if (typeof room?.name !== 'string' || !room.name.trim()) {
          throw new RackPlacementError('room name must be a non-empty string');
        }
        for (const device of room.devices || []) checkDevice(device);
        for (const rack of room.racks || []) {
          const height = asFiniteNumber(rack.heightU, 42);
          const name = trimStr(rack.name) || 'Rack';
          if (!Number.isSafeInteger(height) || height < 1) throw new RackPlacementError(`invalid heightU for rack '${name}'`);
          for (const device of rack.devices || []) {
            checkDevice(device);
            const position = asFiniteNumber(device.uPosition ?? 1, NaN);
            if (!Number.isSafeInteger(position) || position < 1) {
              throw new RackPlacementError(`uPosition must be a positive integer for device '${device.name}'`);
            }
          }
          if (mode === 'replace') {
            validateRackPlacement(name, height, (rack.devices || []).map((d: any) => ({
              name: trimStr(d.name), uPosition: asFiniteNumber(d.uPosition, 1),
              heightU: modelHeights.get(trimStr(d.assetModelName || d.assetModel))!,
            })));
          }
        }
      }

      const result = await prisma.$transaction(async (tx) => {
        if (mode === 'replace') {
          // Order: connections → devices → racks → rooms
          await tx.deviceConnection.deleteMany({});
          await tx.device.deleteMany({});
          await tx.rack.deleteMany({});
          await tx.appSetting.deleteMany({ where:{ OR:[{key:{ startsWith:snackPrefix }},{key:{startsWith:aliasPrefix}}] } });
          await tx.room.deleteMany({});
        }

        const modelMap = new Map<string, string>();
        for (const model of data.assetModels) {
          const name = trimStr(model.name);
          const fields = {
            width: model.width, depth: model.depth, height: model.height,
            powerInputs: model.powerInputs, powerOutlets: model.powerOutlets,
            networkPorts: model.networkPorts, portLayout: model.portLayout,
          };
          const saved = await tx.assetModel.upsert({
            where: { name },
            update: {
              ...fields, type: model.type ?? undefined, heightU: asOptionalFinite(model.heightU) ?? undefined,
              glbPath: model.glbPath, authorAttribution: model.authorAttribution,
            },
            create: {
              ...fields, name, type: model.type || 'SERVER', heightU: asFiniteNumber(model.heightU, 2),
              glbPath: model.glbPath || null, authorAttribution: model.authorAttribution || null,
            },
            select: { id: true },
          });
          modelMap.set(name, saved.id);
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

        // Dedupe rooms in payload by id first, else by name (case-insensitive)
        const roomsSeenById = new Set<string>();
        const roomsSeenByName = new Set<string>();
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

        for (const roomData of data.rooms) {
          const roomName = trimStr(roomData.name);
          const roomExportId = exportId(roomData.id);
          const key = normalizedName(roomName);
          if (roomExportId ? roomsSeenById.has(roomExportId) : roomsSeenByName.has(key)) continue;
          if (roomExportId) roomsSeenById.add(roomExportId);
          roomsSeenByName.add(key);

          const existingRoom = mode === 'merge'
            ? (roomExportId && await tx.room.findUnique({where:{id:roomExportId}})) ||
              (await tx.room.findMany()).find(r => normalizedName(r.name) === key)
            : null;
          const dimensions = {
            name: roomName,
            width: asFiniteNumber(roomData.width, existingRoom?.width ?? 10),
            depth: asFiniteNumber(roomData.depth, existingRoom?.depth ?? 8),
            height: asFiniteNumber(roomData.height, existingRoom?.height ?? 3),
          };
          const room = existingRoom
            ? await tx.room.update({where:{id:existingRoom.id}, data:dimensions})
            : await tx.room.create({data:{id:roomExportId, ...dimensions}});
          if (existingRoom) roomsUpdated++;
          else roomsCreated++;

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

          // Omitted values leave the stored field intact. Explicit null clears it.
          // Prisma applies schema defaults when creating a new row.
          const saveDevice = async (input: any, rack: { id: string; name: string } | null) => {
            const name = trimStr(input.name);
            if (!name) return noteSkippedDevice(input, 'missing_name');
            const assetModelId = modelMap.get(trimStr(input.assetModelName || input.assetModel));
            if (!assetModelId) return noteSkippedDevice(input, 'unknown_asset_model');

            const id = exportId(input.id);
            const place = {roomId: room.id, rackId: rack?.id ?? null};
            const existing = mode === 'merge'
              ? (id && await tx.device.findUnique({where:{id}})) ||
                await tx.device.findFirst({where: rack ? {rackId:rack.id, name} : {...place, name}})
              : null;
            const optional = (value: unknown) => value === undefined ? undefined : asOptionalFinite(value) ?? null;
            const notes = input.notes === undefined ? undefined : trimStr(input.notes) || null;
            const fields = {
              ...place, name, assetModelId,
              uPosition: !rack ? null : input.uPosition === undefined && existing
                ? existing.uPosition : asFiniteNumber(input.uPosition, 1),
              zabbixHostId: input.zabbixHostId === undefined ? undefined : input.zabbixHostId || null,
              zabbixHostName: input.zabbixHostName === undefined ? undefined : input.zabbixHostName || null,
              width: optional(input.width), depth: optional(input.depth), height: optional(input.height),
              notes, ...normalizeAndValidateContract(input, existing ?? undefined),
              pinnedMetricKeys: input.pinnedMetricKeys === undefined ? undefined : serializePinnedMetricKeys(input.pinnedMetricKeys),
              ...(!rack && {
                x: input.x === undefined && existing ? existing.x : asFiniteNumber(input.x, 0),
                y: input.y === undefined && existing ? existing.y : asFiniteNumber(input.y, 0),
                z: input.z === undefined && existing ? existing.z : asFiniteNumber(input.z, 0),
                rotation: input.rotation === undefined && existing ? existing.rotation :
                  normalizeRotation(input.rotation, existing?.rotation ?? 0),
              }),
            };
            const saved = existing
              ? await tx.device.update({where:{id:existing.id}, data:fields})
              : await tx.device.create({data:{id, ...fields}});
            if (id) deviceIdMap.set(id, saved.id);
            if (notes) notesUpdated++;
            if (existing) devicesUpdated++;
            else devicesCreated++;
          };
          for (const device of roomData.devices || []) await saveDevice(device, null);

          // ── Racks ──
          const racksSeen = new Set<string>();
          for (const rackData of roomData.racks || []) {
            const rackName = trimStr(rackData.name) || 'Rack';
            const rackExportId = exportId(rackData.id);
            const rackDedupeKey = rackExportId || rackName.toLowerCase();
            if (racksSeen.has(rackDedupeKey)) continue;
            racksSeen.add(rackDedupeKey);

            let existingRack = rackExportId ? await tx.rack.findUnique({where:{id:rackExportId}}) : null;
            if (mode === 'merge' && existingRack?.roomId !== room.id) {
              existingRack = await tx.rack.findFirst({where:{roomId:room.id, name:rackName}});
            }
            const fields = {
              roomId: room.id, name: rackName,
              x: asFiniteNumber(rackData.x, existingRack?.x ?? 0),
              y: asFiniteNumber(rackData.y, existingRack?.y ?? 0),
              width: asFiniteNumber(rackData.width, existingRack?.width ?? .6),
              depth: asFiniteNumber(rackData.depth, existingRack?.depth ?? 1),
              heightU: asFiniteNumber(rackData.heightU, existingRack?.heightU ?? 42),
              rotation: normalizeRotation(rackData.rotation, existingRack?.rotation ?? 0),
            };
            const update = existingRack?.roomId === room.id ? existingRack : null;
            const rack = update
              ? await tx.rack.update({where:{id:update.id}, data:fields})
              : await tx.rack.create({data:{id:rackExportId, ...fields}});
            if (update) racksUpdated++;
            else racksCreated++;

            for (const device of rackData.devices || []) await saveDevice(device, rack);
          }
        }

        // Authoritative placement validation must run inside this transaction so
        // model/rack/device updates are validated against the exact state that
        // will be committed. Throwing here rolls back every import write above.
        await validateStoredRacks(tx, {});
        await reconcileBags(tx);

        // Index the final locations, using structural keys. A name may
        // contain any delimiter and a partial scope must have a unique match.
        const byName = new Map<string, string | null>();
        const addName = (id: string, ...parts: (string | null)[]) => {
          const key = JSON.stringify(parts);
          byName.set(key, byName.has(key) && byName.get(key) !== id ? null : id);
        };
        const devices = await tx.device.findMany({select: {
          id: true, name: true, room: {select:{name:true}},
          rack: {select:{name:true, room:{select:{name:true}}}},
        }});
        for (const d of devices) {
          if (!deviceIdMap.has(d.id)) deviceIdMap.set(d.id, d.id);
          const room = normalizedName(d.rack?.room.name ?? d.room?.name ?? '');
          const rack = d.rack ? normalizedName(d.rack.name) : null;
          const name = normalizedName(d.name);
          addName(d.id, name);
          addName(d.id, name, room);
          addName(d.id, name, room, rack);
          if (rack) addName(d.id, name, null, rack);
        }
        const endpoint = (wire: any, side: 'source'|'target') => {
          const nested = wire[side];
          const ref = wire[side+'Device'];
          const name = trimStr(nested?.device ?? (typeof ref === 'string' ? ref : ref?.name) ?? wire[side+'_device']);
          const room = trimStr(nested?.room ?? wire[side+'Room'] ?? wire[side+'_room']);
          const rack = nested?.rack ?? wire[side+'Rack'] ?? wire[side+'_rack'] ?? null;
          const id = exportId(wire[side+'DeviceId'] ?? wire[side+'_device_id']);
          const mapped = id && deviceIdMap.get(id);
          if (mapped || !name) return {id:mapped, name, room, rack};
          const key = normalizedName(name), r = normalizedName(room), k = normalizedName(rack) || null;
          const scopes = [[key, r || null, k], ...(r ? [[key,r]] : []), [key]];
          for (const parts of scopes) {
            const match = byName.get(JSON.stringify(parts));
            if (match !== undefined) return {id:match, name, room, rack};
          }
          return {id:undefined, name, room, rack};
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
        const cableKey = (c: {sourceDeviceId:string; targetDeviceId:string; sourcePort:string; targetPort:string}) =>
          JSON.stringify([c.sourceDeviceId, c.targetDeviceId, c.sourcePort, c.targetPort]);
        const existing = mode === 'merge' && rawConnections.length
          ? await tx.deviceConnection.findMany({select:{sourceDeviceId:true,targetDeviceId:true,sourcePort:true,targetPort:true}})
          : [];
        const seen = new Set(existing.map(cableKey));
        const pending = [];
        for (const conn of rawConnections) {
          const {id:srcId, room:srcRoom, rack:srcRack, name:srcDev} = endpoint(conn,'source');
          const {id:tgtId, room:tgtRoom, rack:tgtRack, name:tgtDev} = endpoint(conn,'target');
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

          connectionCount++;
          const wire = {sourceDeviceId:srcId, targetDeviceId:tgtId, sourcePort, targetPort,
            portLabel:conn.portLabel ?? conn.port_label ?? null};
          const key = cableKey(wire);
          if (seen.has(key)) continue;
          seen.add(key);
          pending.push(wire);
        }
        if (pending.length) await tx.deviceConnection.createMany({data:pending});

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
          rooms: roomsCreated,
          racks: racksCreated,
          devices: devicesCreated,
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
      if (err instanceof RackPlacementError || err instanceof ContractValidationError) {
        return reply.code(400).send({ error: `Invalid import: ${err.message}` });
      }
      throw err;
    }
  });
}
