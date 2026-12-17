import { describe, expect, test } from 'vitest';
import { indexDeviceConnections } from './connectionIndex';
import { traceNetworkNeighbors, tracePowerUpstream } from './topology';

function cable(id: string, sourceDeviceId: string, sourcePort: string, targetDeviceId: string, targetPort: string) {
  return { id, sourceDeviceId, sourcePort, targetDeviceId, targetPort };
}

const network = [
  cable('n1', 'switch', 'Port 1', 'srv', 'Port 1'),
  cable('n2', 'srv', 'Port 2', 'switch', 'Port 2'),
  cable('unknown', 'other', 'Legacy Port A', 'srv', 'Port 3'),
  cable('self', 'srv', 'Port 4', 'srv', 'Port 5'),
];
const power = [
  cable('p1', 'pdu', 'Outlet 7', 'srv', 'Power Input 1'),
  cable('p2', 'srv', 'Power Input 2', 'pdu2', 'Outlet 2'),
  cable('p3', 'pdu', 'Power Input 1', 'ups', 'Outlet 1'),
  cable('p4', 'ups', 'Outlet 2', 'pdu2', 'Power Input 1'),
];
const wires = [...network, ...power];
const nameIndex = new Map(['switch','srv','other','pdu','pdu2','ups'].map(id => [id, { name: id.toUpperCase() }]));

describe('connection snapshots', () => {
  test('retain raw row order, direction and unknown endpoints with stable references', () => {
    const index = indexDeviceConnections(wires);
    const server = index.forDevice('srv');
    expect(server.incident.map(w => w.id)).toEqual(['n1', 'n2', 'unknown', 'self', 'p1', 'p2']);
    expect(server.outbound.map(w => w.id)).toEqual(['n2', 'self', 'p2']);
    expect(server.inbound.map(w => w.id)).toEqual(['n1', 'unknown', 'self', 'p1']);
    expect(index.forDevice('srv')).toBe(server);
    expect(index.forDevice(null).incident).toBe(index.forDevice('missing').incident);
    expect(index.byId('unknown')).toBe(network[2]);
  });

  test('classifies once and updates when the snapshot changes, keeping distinct parallel ports', () => {
    const index = indexDeviceConnections(wires);
    const graph = index.getGraph();
    expect(index.getGraph()).toBe(graph);
    expect(index.occupied()).toBe(index.occupied());
    expect(index.occupied().get('srv')?.has('Port 1')).toBe(true);
    expect(graph.get('srv')?.map(e => [e.id, e.kind, e.local])).toEqual([
      ['switch', 'network', 'Port 1'], ['switch', 'network', 'Port 2'],
      ['pdu', 'feed', 'Power Input 1'], ['pdu2', 'feed', 'Power Input 2'],
    ]);
    const add = cable('n3', 'srv', 'Port 6', 'other', 'Port 4');
    const revised = indexDeviceConnections([add, ...wires.filter(w => w.id !== 'p2')]);
    expect(revised.getGraph()).not.toBe(graph);
    expect(revised.occupied().get('srv')?.has('Port 6')).toBe(true);
    expect(index.occupied().get('srv')?.has('Port 6')).toBe(false);
    expect(revised.getGraph().get('srv')?.map(e => e.id)).toEqual(['other','switch','switch','pdu']);
    expect(revised.byId('p2')).toBeUndefined();
  });

  test('indexed power and network traversal match legacy array semantics', () => {
    const index = indexDeviceConnections(wires);
    const lookup = (key: string) => index.forDevice(key).incident;
    expect(tracePowerUpstream('srv', lookup, nameIndex)).toEqual(tracePowerUpstream('srv', wires, nameIndex));
    // Both power inputs reach the same UPS; this does not imply independent power.
    expect(tracePowerUpstream('srv', lookup, nameIndex).map(path => path.map(h => h.deviceId)))
      .toEqual([['pdu','ups'], ['pdu2','ups']]);
    expect(traceNetworkNeighbors('srv', lookup, nameIndex)).toEqual(traceNetworkNeighbors('srv', wires, nameIndex));
  });
});
