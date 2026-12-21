import { hostAliasPrefix, validHostAliasSetting } from './hostAliases.js';
import { aliasPrefix, validAliasSetting } from './interfaceAliases.js';
import { vmPrefix, validPins } from './vmPins.js';
import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client.js';
import { GUIDE_OVERRIDES_KEY, validGuide } from '../routes/guide.js';
import { validRules, rulesKey } from './hostSummary.js';
import { metricMapKey, settingsKey, validMap, validOptions } from './zabbixSettings.js';
import { normalizeAndValidateContract } from '../utils/contractValidation.js';
import { parsePinnedMetricKeys, serializePinnedMetricKeys } from '../utils/pinnedMetrics.js';
import { RackPlacementError, validateStoredRacks } from '../utils/rackPlacement.js';
import { isPose, readSnacks, snackPrefix } from '../utils/kuai.js';

type Tx = Prisma.TransactionClient;
const byId = { id: 'asc' } as const;
const sources = rulesKey('');
const validators = new Map<string, (value: unknown) => boolean>([
  ['contractReminderDays', v => typeof v === 'number' && [7,14,30,60,90].includes(v)],
  ['inspectionOrder', v => Array.isArray(v) && v.length <= 5000 && new Set(v).size === v.length
    && v.every(id => typeof id === 'string' && id.length > 0 && id.length <= 128)],
  [GUIDE_OVERRIDES_KEY, validGuide],
  [settingsKey, validOptions],
  [metricMapKey, validMap],
]);
// Never enumerate all application settings. In particular, connection secrets
// must stay on the destination, even when a file includes an unexpected key.
const portable = { OR: [{ key: { in: [...validators.keys()] } }, { key: { startsWith: sources } }, {key:{ startsWith:vmPrefix }}, {key:{startsWith:aliasPrefix}}, {key:{startsWith:hostAliasPrefix}}] };
function check(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new RackPlacementError(reason);
}
function validateSetting(key: string, value: unknown) {
  if (key.startsWith(hostAliasPrefix)) {
    check(validHostAliasSetting(key, value), 'Unsupported or invalid host alias setting');
    return;
  }
  if (key.startsWith(aliasPrefix)) {
    check(validAliasSetting(key, value), 'Unsupported or invalid interface alias setting');
    return;
  }
  const validate = key.startsWith(vmPrefix) && key.length>vmPrefix.length ? validPins : key.startsWith(sources) && key.length > sources.length ? validRules : validators.get(key);
  check(validate?.(value), 'Unsupported or invalid inventory setting');
}

// Only a checksum for detecting incomplete or altered snapshots. Import
// validates independently and never treats a checksum as authorization.
export function checksum({ assetModels, rooms, connections, settings }: Inventory) {
  const json = JSON.stringify({ assetModels, rooms, connections, settings }, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  return createHash('sha256').update(json).digest('hex');
}

export async function readInventory(tx: Tx, admin: boolean) {
  const assetModels = await tx.assetModel.findMany({ orderBy: byId });
  const roomRows = await tx.room.findMany({ orderBy: byId });
  const rackRows = await tx.rack.findMany({ orderBy: byId });
  const devices = await tx.device.findMany({ orderBy: byId });
  const cables = await tx.deviceConnection.findMany({ orderBy: byId });
  const snackRows = await tx.appSetting.findMany({ where: { key: { in: roomRows.map(r => snackPrefix + r.id) } } });
  const snacks = new Map(snackRows.map(({key,value}) => {
    const state = readSnacks(value);
    check(state.revision, 'Invalid stored snack data');
    return [key, state.items] as const;
  }));
  const settings = admin ? (await tx.appSetting.findMany({ where: portable, orderBy: { key: 'asc' } }))
    .map(({key,value}) => {
      const parsed: unknown = JSON.parse(value);
      validateSetting(key, parsed);
      return { key, value: parsed };
    }) : [];
  const modelNames = new Map(assetModels.map(m => [m.id, m.name]));
  function mapDevice(d: typeof devices[number]) {
    const pins = parsePinnedMetricKeys(d.pinnedMetricKeys);
    return { ...d, assetModelName: modelNames.get(d.assetModelId)!, pinnedMetricKeys: pins.length ? pins : null };
  }
  type Device = ReturnType<typeof mapDevice>;
  const racks = rackRows.map(r => ({ ...r, devices: [] as Device[] }));
  const rooms = roomRows.map(r => ({
    ...r, snacks: snacks.get(snackPrefix + r.id) ?? [], devices: [] as Device[], racks: [] as typeof racks,
  }));
  const byRoom = new Map(rooms.map(r => [r.id, r]));
  const byRack = new Map(racks.map(r => [r.id, r]));
  for (const rack of racks) byRoom.get(rack.roomId)!.racks.push(rack);
  const endpoints = new Map<string, { room: string; rack: string | null; device: string }>();
  for (const d of devices) {
    const rack = d.rackId ? byRack.get(d.rackId) : undefined;
    const room = byRoom.get(rack?.roomId ?? d.roomId ?? '');
    check(room && (!d.rackId || rack), 'Device without a valid location');
    (rack ?? room).devices.push(mapDevice(d));
    endpoints.set(d.id, { room: room.name, rack: rack?.name ?? null, device: d.name });
  }
  const connections = cables.map(c => ({
    ...c, source: endpoints.get(c.sourceDeviceId)!, target: endpoints.get(c.targetDeviceId)!,
  }));
  return { assetModels, rooms, connections, settings };
}
type Inventory = Awaited<ReturnType<typeof readInventory>>;
type Snapshot = Inventory & { checksum: string };

export function validateSnapshot(data: Snapshot) {
  check(Array.isArray(data.connections) && Array.isArray(data.settings) &&
    data.checksum === checksum(data), 'Backup incomplete or changed. Export a fresh copy.');
  for (const {key,value} of data.settings) validateSetting(key, value);
  for (const m of data.assetModels) check(m.id && m.name.trim() && Number.isInteger(m.heightU) && m.heightU > 0, 'Invalid model');
  for (const r of data.rooms) {
    check(r.id && r.name.trim() && Array.isArray(r.racks) && Array.isArray(r.devices) && Array.isArray(r.snacks), 'Invalid room');
    const ids = new Set<string>();
    for (const b of r.snacks) {
      check(isPose(b) && typeof b.id === 'string' && b.id && b.id.length <= 64 && !ids.has(b.id), 'Invalid snack');
      ids.add(b.id);
    }
    for (const rack of r.racks) check(rack.id && rack.name.trim() && rack.roomId === r.id && Array.isArray(rack.devices), 'Invalid rack');
    for (const d of [...r.devices, ...r.racks.flatMap(k => k.devices)]) {
      check(d.id && d.name.trim() && (!d.roomId || d.roomId === r.id), 'Invalid device');
      normalizeAndValidateContract(d);
    }
  }
}

// v3 replace is exact. Legacy and merge imports retain their name-based path.
export async function replaceInventory(tx: Tx, data: Snapshot) {
  const rooms = data.rooms.map(({ racks, devices, snacks, ...r }) => r);
  const racks = data.rooms.flatMap(r => r.racks.map(({ devices, ...rack }) => rack));
  const devices = data.rooms.flatMap(r => [...r.devices, ...r.racks.flatMap(k => k.devices)])
    .map(({assetModelName, pinnedMetricKeys, ...d}) => ({...d, pinnedMetricKeys: serializePinnedMetricKeys(pinnedMetricKeys)}));
  const connections = data.connections.map(({source, target, ...c}) => c);
  const settings = data.settings.map(({key,value}) => ({key, value: JSON.stringify(value)}));
  for (const r of data.rooms) if (r.snacks.length) settings.push({
    key: snackPrefix + r.id, value: JSON.stringify({revision: randomUUID(), items: r.snacks}),
  });

  await tx.deviceConnection.deleteMany();
  await tx.device.deleteMany();
  await tx.rack.deleteMany();
  await tx.room.deleteMany();
  await tx.assetModel.deleteMany();
  await tx.appSetting.deleteMany({ where: { OR: [...portable.OR, { key: { startsWith: snackPrefix } }] } });
  if (data.assetModels.length) await tx.assetModel.createMany({ data: data.assetModels });
  if (rooms.length) await tx.room.createMany({ data: rooms });
  if (racks.length) await tx.rack.createMany({ data: racks });
  if (devices.length) await tx.device.createMany({ data: devices });
  if (connections.length) await tx.deviceConnection.createMany({ data: connections });
  if (settings.length) await tx.appSetting.createMany({ data: settings });
  await validateStoredRacks(tx, {});
  check(checksum(await readInventory(tx, true)) === data.checksum, 'Restored data differs from backup. Changes rolled back.');
  return {
    mode: 'replace', verified: true, rooms: rooms.length, racks: racks.length, devices: devices.length,
    assetModels: data.assetModels.length, connections: connections.length, settings: data.settings.length,
    roomsTotal: rooms.length, racksTotal: racks.length, devicesTotal: devices.length, connectionsTotal: connections.length,
    notesUpdated: devices.filter(d => d.notes?.trim()).length, connectionsInput: connections.length,
    skippedDevices: 0, skippedConnections: 0,
  };
}
