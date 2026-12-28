import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { buildOperations } from '../lib/operations';
import { useCapacity } from './useCapacity';

const auth = vi.hoisted(() => ({ expireSession: vi.fn() }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
const pins = Array.from({ length: 14 }, (_, i) => 'host-' + i);
function inventory(prefix = 'A') {
  return buildOperations([{ id: 'room', name: 'Lab', racks: [], width: 10, depth: 10,
    devices: pins.map(id => ({ id, name: id, zabbixHostId: prefix + id, zabbixHostName: null, uPosition: null,
      assetModel: { name: 'Server', type: 'SERVER', heightU: 1, glbPath: null } })),
  }], 0, 30, {});
}
const scope = 'a'.repeat(64);
const data = inventory();
function reply(url: string) {
  const params = new URL(url, 'http://localhost').searchParams;
  const ids: string[] = JSON.parse(params.get('ids')!);
  return Response.json({ workspace: params.get('workspace'), rows: ids.map(id => ({
    id, binding: 'A' + id, forecasts: [{ metric: 'disk', quality: 'ready', current: 96, criticalHours: 0 }],
  })) });
}
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
function visibility() {
  let hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  return (value: boolean) => act(() => {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  });
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  auth.expireSession.mockClear();
});

test('only pins are fetched, three per request, up to twelve and only once before expiry', async () => {
  vi.useFakeTimers();
  const hide = visibility();
  const fetcher = vi.fn(async (url: string) => reply(url));
  vi.stubGlobal('fetch', fetcher);
  const { result, rerender } = renderHook((ids: string[]) => useCapacity(scope, ids, inventory()), { initialProps: [] as string[] });
  await advance(60000);
  expect(fetcher).not.toHaveBeenCalled();
  rerender(pins);
  await advance(1000);
  expect([...result.current.keys()]).toEqual(pins.slice(0, 12));
  expect(fetcher).toHaveBeenCalledTimes(4);
  for (const [url] of fetcher.mock.calls) {
    const params = new URL(url, 'http://localhost').searchParams;
    expect(params.get('workspace')).toBe(scope);
    expect(JSON.parse(params.get('ids')!)).toHaveLength(3);
  }
  rerender([...pins]);
  await advance(14 * 60_000);
  expect(fetcher).toHaveBeenCalledTimes(4);
  hide(true);
  await advance(60 * 60_000);
  expect(fetcher).toHaveBeenCalledTimes(4);
  hide(false);
  await advance(1000);
  expect(fetcher).toHaveBeenCalledTimes(8);
  rerender([]);
  expect(result.current.size).toBe(0);
});

test('late results and rebound devices never reuse estimates from another workspace or binding', async () => {
  vi.useFakeTimers();
  let finish!: () => void;
  const fetcher = vi.fn().mockImplementationOnce((url: string) => new Promise(resolve => {
    finish = () => resolve(reply(url));
  })).mockImplementation(async (url: string) => reply(url));
  vi.stubGlobal('fetch', fetcher);
  const { result, rerender } = renderHook(({ workspace, devices }) => useCapacity(workspace, [pins[0]], devices),
    { initialProps: { workspace: scope, devices: data } });
  await advance(1000);
  const workspace = 'b'.repeat(64);
  rerender({ workspace, devices: inventory('B') });
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => { finish(); });
  await advance(1000);
  expect(result.current.get(pins[0])?.forecasts).toEqual([]);
  rerender({ workspace, devices: data });
  expect(result.current.size).toBe(0);
  await advance(1000);
  expect(result.current.get(pins[0])?.forecasts[0].criticalHours).toBe(0);
});

test('expired sessions stop the batch and rapid changes stay within the per-minute request cap', async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn().mockImplementation(async () => new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', fetcher);
  const { result, rerender } = renderHook((ids: string[]) => useCapacity(scope, ids, data), { initialProps: [pins[0]] });
  for (const id of pins) {
    rerender([id]);
    await advance(500);
  }
  expect(fetcher).toHaveBeenCalledTimes(8);
  expect(result.current.size).toBe(0);
  fetcher.mockResolvedValueOnce(new Response(null, { status: 401 }));
  rerender(pins);
  await advance(60000);
  expect(auth.expireSession).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledTimes(9);
});
