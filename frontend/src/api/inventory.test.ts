import { describe, expect, it, vi, afterEach } from 'vitest';
import { assembleInventory } from './inventory';
import { assetCommand, deleteAsset, updateCommand } from './assets';
import type { RoomData } from '../components/scene/roomTypes';

afterEach(() => { vi.unstubAllGlobals(); });

describe('dashboard updates', () => {
  const asset = { id: 'dev', name: 'Switch', assetModel: { id: 'model' } };
  const rooms = [{ id: 'floor', racks: [], devices: [asset] }] as unknown as RoomData[];
  const reading = (cpu: number) => ({
    id: 'dev', metrics: { cpu, linkedHosts: [
      { hostId: 'host', metrics: { cpu, disk: 15 }, status: 'OK' as const },
      { hostId: 'guest', metrics: { cpu: 24 }, status: 'OK' as const },
    ] },
  });

  it('reuses the geometry between polls while updating telemetry and VM details', () => {
    const first = assembleInventory({ layoutVersion: 'a', rooms, telemetry: [reading(50)] });
    const next = assembleInventory({ layoutVersion: 'a', telemetry: [reading(63)] }, first.layout);
    expect(first.layout?.rooms).toBe(next.layout?.rooms);
    expect(first.rooms[0].devices?.[0].metrics?.cpu).toBe(50);
    const metrics = next.rooms[0].devices?.[0].metrics;
    expect(metrics?.cpu).toBe(63);
    expect(metrics?.disk).toBe(15);
    expect(metrics?.virtualMachines?.[0].hostId).toBe('guest');
    expect(metrics?.virtualMachines?.[0]).toBe(metrics?.linkedHosts?.[1]);
    expect(() => assembleInventory({ layoutVersion: 'b', telemetry: [] }, first.layout)).toThrow();
    expect(assembleInventory(rooms).rooms).toBe(rooms);
  });
});

it('retains the deletion token for a failed restore and uses the new token after redo', async () => {
  const refresh = vi.fn();
  const respond = (data: object, status = 200) => new Response(JSON.stringify(data), { status });
  const api = vi.fn()
    .mockResolvedValueOnce(respond({ undoToken: 'first' }))
    .mockResolvedValueOnce(respond({ error: 'Busy' }, 409))
    .mockResolvedValueOnce(respond({ status: 'ok' }))
    .mockResolvedValueOnce(respond({ undoToken: 'second' }))
    .mockResolvedValueOnce(respond({ status: 'ok' }));
  vi.stubGlobal('fetch', api);
  const command = assetCommand('device', 'd', refresh, await deleteAsset('device', 'd'));
  await expect(command.undo()).rejects.toThrow('Busy');
  expect(refresh).not.toHaveBeenCalled();
  await command.undo();
  await command.redo();
  await command.undo();
  expect(api.mock.calls[2][1].body).toBe('{"token":"first"}');
  expect(api.mock.calls[4][1].body).toBe('{"token":"second"}');
  expect(refresh).toHaveBeenCalledTimes(3);
});

it('rejects failed edit commands without advancing the visible layout', async () => {
  const refresh = vi.fn();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 403 })));
  await expect(updateCommand('room', 'r', {}, {}, refresh).redo()).rejects.toMatchObject({ status: 403 });
  expect(refresh).not.toHaveBeenCalled();
});
