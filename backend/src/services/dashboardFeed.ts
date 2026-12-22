import { createHash } from 'node:crypto';

type Reading = Record<string, unknown>;
type Host = { hostId: string; metrics: Reading };
type Device = { id: string; status: string; metrics: Reading & { linkedHosts?: Host[] } };
type Layout = { devices: Device[]; racks: { devices: Device[] }[] };

function compact(reading: Reading, full: boolean) {
  if (full) return reading;
  const { items, volumes, interfaces, tables, sources, sourceRules, ...summary } = reading;
  return { ...summary, itemsStored: Array.isArray(items) ? items.length : summary.itemsStored };
}

// Only the dashboard opts in. Other clients still receive the complete rooms array.
// Hosts are serialized once. The primary summary and VM list are views of the same data.
export function dashboardFeed(rooms: Layout[], knownLayout?: string, detail?: string) {
  const telemetry: { id: string; status: string; metrics: Reading }[] = [];
  const split = ({ status, metrics, ...asset }: Device) => {
    const full = detail === asset.id;
    const { linkedHosts = [], virtualMachines, ...main } = metrics;
    const hosts = linkedHosts.map(({ metrics, ...host }) => ({ ...host, metrics: compact(metrics, full) }));
    const summary = hosts.length ? {
      cpu: main.cpu, memory: main.memory, disk: main.disk, problems: main.problems,
      hostCount: main.hostCount, peakCpu: main.peakCpu, peakMemory: main.peakMemory, peakDisk: main.peakDisk,
    } : compact(main, full);
    telemetry.push({ id: asset.id, status, metrics: { ...summary, summaryOnly: !full, linkedHosts: hosts } });
    return asset;
  };
  const inventory = rooms.map(room => ({
    ...room, devices: room.devices.map(split),
    racks: room.racks.map(rack => ({ ...rack, devices: rack.devices.map(split) })),
  }));
  const layoutVersion = createHash('sha256').update(JSON.stringify(inventory)).digest('base64url');
  return { layoutVersion, rooms: layoutVersion === knownLayout ? undefined : inventory, telemetry };
}
