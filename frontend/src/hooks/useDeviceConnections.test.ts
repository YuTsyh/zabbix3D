import { describe, expect, test, vi } from 'vitest';
import { splitHostIds } from '../utils/hostIds';
import { splitConnectionsForDevice, cableHistory } from './useDeviceConnections';

// Connection uniqueness is enforced on the API; this file keeps host-id helpers
// used alongside multi-host cabling UI covered.

describe('connection-related helpers', () => {
  test('multi-host ids split consistently for topology', () => {
    expect(splitHostIds('a，b,c')).toEqual(['a', 'b', 'c']);
  });

  test('splitConnectionsForDevice filters without network', () => {
    const all = [
      { id: '1', sourceDeviceId: 'a', targetDeviceId: 'b' },
      { id: '2', sourceDeviceId: 'c', targetDeviceId: 'a' },
      { id: '3', sourceDeviceId: 'x', targetDeviceId: 'y' },
    ];
    expect(splitConnectionsForDevice(all, null)).toEqual({ outbound: [], inbound: [] });
    const { outbound, inbound } = splitConnectionsForDevice(all, 'a');
    expect(outbound.map((c) => c.id)).toEqual(['1']);
    expect(inbound.map((c) => c.id)).toEqual(['2']);
  });
});

test('cable replay shares recreated IDs and refuses to advance after failed deletes', async () => {
  const id = { current: 'a' };
  const refs = new Map([['a', id]]);
  const refresh = vi.fn(async () => {});
  const create = cableHistory('create', id, {}, refs, refresh);
  const remove = cableHistory('delete', id, {}, refs, refresh);
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ id: 'b' }))
    .mockResolvedValueOnce(Response.json({ error: 'Conflict' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ id: 'c' }))
    .mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal('fetch', request);
  try {
    await remove.undo();
    await expect(create.undo()).rejects.toThrow('Conflict');
    expect(refs.get('b')).toBe(id);
    await create.undo();
    await create.redo();
    await remove.redo();
    expect(request.mock.calls.filter(([, init]) => init.method === 'DELETE').map(([url]) => url))
      .toEqual(['/api/device-connections/b', '/api/device-connections/b', '/api/device-connections/c']);
    expect(refresh).toHaveBeenCalledTimes(4);
  } finally {
    vi.unstubAllGlobals();
  }
});
