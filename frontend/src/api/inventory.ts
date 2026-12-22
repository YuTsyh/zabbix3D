import type { RoomData } from '../components/scene/roomTypes';
import type { DeviceData } from '../domain/device';
import { requestJson } from './client';

type Update = Pick<DeviceData, 'id' | 'status'> & { metrics: Partial<NonNullable<DeviceData['metrics']>> };
type Feed = { layoutVersion: string; rooms?: RoomData[]; telemetry: Update[] };
export type LayoutCache = { version: string; rooms: RoomData[] };

export function assembleInventory(payload: Feed | RoomData[], previous?: LayoutCache) {
  if (Array.isArray(payload)) return { rooms: payload, layout: undefined };
  const { layoutVersion, telemetry } = payload;
  const inventory = previous?.version === layoutVersion ? previous.rooms : payload.rooms;
  if (!Array.isArray(inventory) || !Array.isArray(telemetry)) throw new Error('Missing inventory');
  const readings = new Map(telemetry.map(row => [row.id, row]));
  const hydrate = (asset: DeviceData): DeviceData => {
    const data = readings.get(asset.id);
    if (!data?.metrics) throw new Error('Incomplete device summary');
    const hosts = data.metrics.linkedHosts ?? [];
    const metrics = { ...hosts[0]?.metrics, ...data.metrics, virtualMachines: hosts.slice(1) };
    return { ...asset, status: data.status, metrics };
  };
  const rooms = inventory.map(room => ({
    ...room, devices: room.devices?.map(hydrate),
    racks: room.racks.map(rack => ({ ...rack, devices: rack.devices.map(hydrate) })),
  }));
  return { rooms, layout: { version: layoutVersion, rooms: inventory } };
}

export function loadDeviceStatus(id: string, signal: AbortSignal) {
  return requestJson<Pick<DeviceData, 'status' | 'metrics'>>('/api/devices/' + encodeURIComponent(id) + '/status', { signal });
}
