import { describe, expect, it } from 'vitest';
import {
  findDeviceInRooms,
  mergeDeviceMetrics,
  mergeSelectedDeviceFromRooms,
} from './selectionSync';

type TestDevice = {
  id: string;
  name: string;
  status?: string | null;
  metrics?: unknown;
};

type TestRoom = {
  id: string;
  racks?: Array<{ devices?: TestDevice[] }>;
  devices?: TestDevice[];
};

const rooms: TestRoom[] = [
  {
    id: 'room1',
    racks: [
      {
        devices: [
          { id: 'nodeA', name: 'Node A', status: 'OK', metrics: { cpu: 10 } },
          { id: 'nodeB', name: 'LabNode8', status: 'WARNING', metrics: { cpu: 50 } },
        ],
      },
    ],
  },
];

it('drops old details and item counts when the monitoring source changes for a linked VM', () => {
  const host = (site?:string) => ({metrics:{interfaceAliasScope:site}});
  const old = {itemsSkipped:3,linkedHosts:[host(),host('first')]};
  const fresh = {summaryOnly:true,linkedHosts:[host(),host('second')]};
  expect(mergeDeviceMetrics(fresh,old)).toEqual(fresh);
  expect(mergeDeviceMetrics({summaryOnly:true,linkedHosts:old.linkedHosts},old)).toBe(old);
  expect(mergeDeviceMetrics({cpu:null},{...old,interfaceAliasScope:'first'})).toEqual({cpu:null});
});

describe('findDeviceInRooms', () => {
  it('finds rack devices by id', () => {
    const hit = findDeviceInRooms(rooms, 'nodeB');
    expect(hit?.device.name).toBe('LabNode8');
    expect(hit?.room.id).toBe('room1');
  });
});

describe('mergeSelectedDeviceFromRooms', () => {
  it('returns null when nothing selected', () => {
    expect(mergeSelectedDeviceFromRooms(null, rooms)).toBeNull();
  });

  it('returns null when selected device left the rooms payload', () => {
    const prev = { id: 'gone', name: 'Removed' };
    expect(mergeSelectedDeviceFromRooms(prev, rooms)).toBeNull();
  });

  it('re-binds by prev.id (not a stale outer selection)', () => {
    // Simulate: rooms poll effect was scheduled while Node A was selected, but user
    // already switched to Node B — functional updater must use prev (Node B), not Node A.
    const prevEsxi = { id: 'nodeB', name: 'LabNode8 (panel)', status: 'UNKNOWN', metrics: { cpu: 1 } };
    const next = mergeSelectedDeviceFromRooms(prevEsxi, rooms, {});
    expect(next?.id).toBe('nodeB');
    expect(next?.name).toBe('LabNode8');
    expect(next?.status).toBe('WARNING');
    expect(next?.metrics).toEqual({ cpu: 50 });
  });

  it('never returns a different device id than prev', () => {
    const prevDell = { id: 'nodeA', name: 'Node A (panel)' };
    const next = mergeSelectedDeviceFromRooms(prevDell, rooms);
    expect(next?.id).toBe('nodeA');
    expect(next?.id).not.toBe('nodeB');
  });

  it('prefers devicesStatus when rooms status missing', () => {
    const roomsNoStatus: TestRoom[] = [
      {
        id: 'room1',
        racks: [{ devices: [{ id: 'nodeB', name: 'LabNode8', metrics: null }] }],
      },
    ];
    const prev = { id: 'nodeB', name: 'LabNode8', status: 'OK' };
    const next = mergeSelectedDeviceFromRooms(prev, roomsNoStatus, { nodeB: 'CRITICAL' });
    expect(next?.status).toBe('CRITICAL');
  });

  it('keeps itemsSkipped when rooms poll omits the field', () => {
    const prev = {
      id: 'nodeB',
      name: 'LabNode8',
      metrics: { items: [{ key: 'a' }], itemsSkipped: 3 },
    };
    const roomsPartial: TestRoom[] = [
      {
        id: 'room1',
        racks: [{
          devices: [{
            id: 'nodeB',
            name: 'LabNode8',
            metrics: { items: [{ key: 'a' }, { key: 'b' }], cpu: 10 },
          }],
        }],
      },
    ];
    const next = mergeSelectedDeviceFromRooms(prev, roomsPartial);
    expect((next?.metrics as any).itemsSkipped).toBe(3);
    expect((next?.metrics as any).cpu).toBe(10);
  });
});
