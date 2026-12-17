// Run from backend with node --import tsx ../scripts/bench-pairing.mts
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { compatiblePeers } from '../frontend/src/lib/devicePorts.ts';

for (const count of [100, 1000, 5000]) {
  const devices = Array.from({length: count}, (_, i) => ({
    id: i.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000',
    assetModel: { networkPorts: 6 },
  }));
  const wires = Array.from({length: count * 2}, (_, i) => ({
    sourceDeviceId: devices[i % count].id, sourcePort: i < count ? 'Port 1' : 'Port 3',
    targetDeviceId: devices[(i + (i < count ? 1 : 20)) % count].id, targetPort: i < count ? 'Port 2' : 'Port 4',
  }));
  const source = { deviceId: devices[0].id, type: 'NET' as const };
  const query = () => compatiblePeers(devices, source, wires);
  const expected = devices.slice(1).map(device => ({device, freePorts: ['Port 5', 'Port 6']}));
  const times = [];
  for (let i = 0; i < 10; i++) {
    const start = performance.now();
    const result = query();
    const ms = performance.now() - start;
    assert.deepEqual(result, expected);
    if (i >= 3) times.push(ms);
  }
  console.log(count, 'devices,', wires.length, 'cables, median ms', times.sort((a,b) => a-b)[3].toFixed(3));
}
