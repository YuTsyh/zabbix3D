import { expect, test } from 'vitest';
import { compatiblePeers } from './devicePorts';
import { buildCreateArgs } from '../components/dashboard/DeviceCablingPanel';
import { linkKind } from './connectionGraph';

test('pairing offers exactly the unused compatible sockets, in numerical order, from either cable end', () => {
  const model = { powerInputs: 4, powerOutlets: 4, networkPorts: 4 };
  const devices = ['a', 'b', 'c'].map(id => ({id, assetModel: model}));
  for (const [type, local, peer] of [
    ['INPUT', 'Power Input', 'Outlet'], ['OUTLET', 'Outlet', 'Power Input'], ['NET', 'Port', 'Port'],
  ] as const) {
    const source = {deviceId: 'a', deviceName: 'A', type, port: local + ' 1'};
    for (let mask = 0; mask < 16; mask++) {
      const sockets = [1,2,3,4].map(n => peer + ' ' + n);
      const free = sockets.filter((_, i) => !(mask & (1 << i)));
      const wires = sockets.flatMap((port, i) => free.includes(port) ? [] : [{
        sourceDeviceId: 'b', sourcePort: port, targetDeviceId: 'other', targetPort: local + ' ' + (i+1),
      }]);
      const reversed = wires.map(w => ({
        sourceDeviceId: w.targetDeviceId, sourcePort: w.targetPort,
        targetDeviceId: w.sourceDeviceId, targetPort: w.sourcePort,
      })).reverse();
      const expected = [{device: devices[2], freePorts: sockets}];
      if (free.length) expected.unshift({device: devices[1], freePorts: free});
      for (const rows of [wires, reversed, [...wires, ...reversed]]) {
        expect(compatiblePeers(devices, source, rows)).toEqual(expected);
      }
      for (const port of free) {
        const args = buildCreateArgs(source, 'b', port);
        expect(args.srcId).toBe(type === 'INPUT' ? 'b' : 'a');
        expect(linkKind(args.srcPort, args.tgtPort)).toBe(type === 'NET' ? 'network' : 'load');
      }
    }
  }
});
