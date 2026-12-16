import type { Prisma } from '../generated/prisma/client.js';

const DAY = 86400000;

/** Called inside the first administrator transaction. Never merge samples into existing inventory. */
export async function createDemoRoom(tx: Prisma.TransactionClient) {
  if (await tx.room.count() || await tx.assetModel.count() || await tx.zabbixStatusCache.count()) return false;
  const room = await tx.room.create({ data: {
    name: 'Demo Lab', width: 7.2, depth: 5.6, height: 3,
  } });
  const server = await tx.assetModel.create({ data: {
    name: 'Demo Compute 2U', type: 'SERVER', heightU: 2, networkPorts: 4,
  } });
  const storage = await tx.assetModel.create({ data: {
    name: 'Demo Storage 4U', type: 'SERVER', heightU: 4, networkPorts: 2,
  } });
  const bridge = await tx.assetModel.create({ data: {
    name: 'Demo Switch 1U', type: 'SWITCH', heightU: 1, networkPorts: 16,
  } });
  const bank = await tx.assetModel.create({ data: {
    name: 'Demo Duplex 6×2', type: 'PDU', heightU: 1,
    width: 1.52, height: .22, depth: .32, powerInputs: 0, powerOutlets: 12,
    portLayout: JSON.stringify({ powerOutlets: { face: 'front', rows: 1, cols: 12 } }),
  } });

  const now = Date.now();
  const taipeiDate = (days: number) => new Date(now + 8 * 3600000 + days * DAY).toISOString().slice(0, 10);
  const cache = async (name: string, cpu: number, memory: number, disk: number, alert?: 'critical' | 'warning') => {
    const hostId = 'demo:' + name.toLowerCase();
    const items = [
      { key: 'system.cpu.util', name: 'CPU utilization', value: String(cpu), units: '%' },
      { key: 'vm.memory.size[pused]', name: 'Memory utilization', value: String(memory), units: '%' },
      { key: 'vfs.fs.size[/,pused]', name: 'Disk utilization', value: String(disk), units: '%' },
    ];
    const problems = alert ? [{
      name: alert === 'critical' ? 'Demo · Disk space low' : 'Demo · High memory usage',
      eventid: hostId + '-event', severity: alert === 'critical' ? 4 : 2,
      clock: Math.floor(now / 1000) - (alert === 'critical' ? 2700 : 780),
    }] : [];
    await tx.zabbixStatusCache.create({ data: {
      hostId, status: alert === 'critical' ? 'CRITICAL' : alert ? 'WARNING' : 'OK',
      metrics: JSON.stringify({ hostName: name, cpu, memory, disk, items, problems, itemsTotal: items.length, itemsUsable: items.length }),
    } });
    return hostId;
  };
  const connect = (sourceDeviceId: string, sourcePort: string, targetDeviceId: string, targetPort: string) =>
    tx.deviceConnection.create({ data: { sourceDeviceId, sourcePort, targetDeviceId, targetPort } });

  const outlets = [];
  for (const [i, x] of [2.65, 4.55].entries()) {
    outlets.push(await tx.device.create({ data: {
      name: 'Demo Power ' + (i + 1), assetModelId: bank.id, roomId: room.id, x, y: 1.72, z: 0,
    } }));
  }
  const switches: string[] = [];
  for (const [i, zone] of ['A', 'B', 'C'].entries()) {
    const rack = await tx.rack.create({ data: {
      roomId: room.id, name: 'Demo Rack ' + zone, x: 2.45 + 1.15 * i, y: 2.95, heightU: 36,
    } });
    for (const [j, label] of ['Switch', 'Compute', 'API', 'Worker', 'Storage'].entries()) {
      const name = label + '-' + zone;
      const critical = i === 1 && j === 4;
      const ids = [await cache(name, 12 + i * 8 + j * 4, 34 + 6 * j, critical ? 96 : 21 + 8 * j,
        critical ? 'critical' : undefined)];
      const names = [name];
      if (i === 0 && j === 1) {
        names.push('Demo-Web', 'Demo-Queue', 'Demo-Cache');
        ids.push(await cache(names[1], 24, 48, 39), await cache(names[2], 61, 88, 62, 'warning'),
          await cache(names[3], 17, 62, 29));
      }
      const model = j === 0 ? bridge : j === 4 ? storage : server;
      const device = await tx.device.create({ data: {
        name: 'Demo ' + name, rackId: rack.id, assetModelId: model.id, uPosition: [34, 28, 22, 15, 5][j],
        zabbixHostId: ids.join(','), zabbixHostName: names.join(';;'),
        ...(i === 2 && j === 2 ? {
          contractStartDate: taipeiDate(-353), contractEndDate: taipeiDate(12), serviceMethod: 'Demo support',
        } : {}),
      } });
      if (j === 0) switches.push(device.id);
      else await connect(device.id, 'Port 1', switches[i], 'Port ' + j);
      const port = i * 5 + j;
      await connect(device.id, 'Power Input 1', outlets[Math.floor(port / 8)].id, 'Outlet ' + (port % 8 + 1));
    }
  }
  await connect(switches[0], 'Port 15', switches[1], 'Port 15');
  await connect(switches[1], 'Port 16', switches[2], 'Port 16');
  return true;
}
