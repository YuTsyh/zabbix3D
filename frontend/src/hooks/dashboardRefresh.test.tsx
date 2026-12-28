import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useInventory } from './useInventory';
import { useMonitoringSync } from './useMonitoringSync';
import { useDeviceConnections } from './useDeviceConnections';

const session = vi.hoisted(() => ({ expireSession: vi.fn() }));
const locale = vi.hoisted(() => ({ language: 'en' }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => session }));
vi.mock('../context/LanguageContext', () => ({ useLanguage: () => locale }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  locale.language = 'en';
});

test('telemetry and room refreshes reuse wiring until an external edit changes its version', async () => {
  vi.useFakeTimers();
  const room = { id:'room', name:'Room', racks:[], devices:[] };
  const selection = { current: null };
  let revision = 'a'.repeat(43);
  let reads = 0;
  let inventory = 0;
  const requests = vi.fn(async (url: string) => {
    const headers = { 'X-Twin-Wiring':revision, etag:'W/"' + revision + '"' };
    if (url.startsWith('/api/rooms?')) {
      inventory++;
      return Response.json([{...room, name:String(inventory)}], { headers });
    }
    expect(url).toBe('/api/device-connections');
    reads++;
    return Response.json([{id:'wire',sourceDeviceId:'source',targetDeviceId:revision}], { headers });
  });
  vi.stubGlobal('fetch',requests);
  const { result } = renderHook(() => {
    const { rooms, wiringVersion } = useInventory(selection);
    return useDeviceConnections({ roomsVersion:wiringVersion ?? rooms, enabled:!!rooms.length,
      language:'zh', pushAction:vi.fn() });
  });
  await act(() => vi.advanceTimersByTimeAsync(0));
  const previous = result.current.connectionIndex;
  expect(previous.byId('wire')?.targetDeviceId).toBe(revision);
  for (let i=0;i<5;i++) await act(() => vi.advanceTimersByTimeAsync(10000));
  expect(inventory).toBe(6);
  expect(reads).toBe(1);
  expect(result.current.connectionIndex).toBe(previous);
  revision = 'b'.repeat(43);
  await act(() => vi.advanceTimersByTimeAsync(10000));
  expect(reads).toBe(2);
  expect(result.current.connectionIndex.byId('wire')?.targetDeviceId).toBe(revision);
  revision = '';
  await act(() => vi.advanceTimersByTimeAsync(10000));
  await act(() => vi.advanceTimersByTimeAsync(10000));
  expect(reads).toBe(4);
});

test('a local edit reversed by another tab before the next poll cannot leave a ghost connection', async () => {
  vi.useFakeTimers();
  const initial = 'a'.repeat(43);
  let revision = initial;
  const selection = { current: null };
  const room = { id:'room', name:'Room', racks:[], devices:[] };
  const fetcher = vi.fn(async (url: string) => {
    const headers = { 'X-Twin-Wiring':revision };
    if (url.startsWith('/api/rooms?')) return Response.json([room], { headers });
    return Response.json(revision === initial ? [] : [{id:'temp'}], { headers });
  });
  vi.stubGlobal('fetch',fetcher);
  const { result } = renderHook(() => {
    const { rooms, wiringVersion, setWiringVersion } = useInventory(selection);
    return useDeviceConnections({ roomsVersion:wiringVersion ?? rooms, enabled:!!rooms.length,
      onWiring:setWiringVersion, language:'zh', pushAction:vi.fn() });
  });
  await act(() => vi.advanceTimersByTimeAsync(0));
  revision = 'b'.repeat(43);
  await act(() => result.current.refreshAllConnections());
  expect(result.current.connectionIndex.byId('temp')).toBeDefined();
  revision = initial;
  await act(() => vi.advanceTimersByTimeAsync(10000));
  expect(result.current.connectionIndex.byId('temp')).toBeUndefined();
  expect(fetcher.mock.calls.filter(([url]) => url === '/api/device-connections')).toHaveLength(3);
});

test('changing language translates a failed refresh without restarting the polling cycle', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json([]));
  vi.stubGlobal('fetch', request);
  const selection = { current: null };
  const { result, rerender } = renderHook(() => useInventory(selection));
  await act(() => vi.advanceTimersByTimeAsync(5000));
  const error = result.current.loadError;
  expect(error).toBeTruthy();
  locale.language = 'zh';
  rerender();
  expect(result.current.loadError).toBeTruthy();
  expect(result.current.loadError).not.toBe(error);
  expect(request).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(request).toHaveBeenCalledTimes(2);
  expect(result.current.loadError).toBeNull();
});

test('overlapping manual syncs send one request and cannot replace an offline demo', async () => {
  let resolve!: (response: Response) => void;
  const reply = new Promise<Response>(done => { resolve = done; });
  const refresh = vi.fn().mockResolvedValue(undefined);
  const request = vi.fn().mockResolvedValueOnce(Response.json({ configured: true }))
    .mockReturnValue(reply);
  vi.stubGlobal('fetch', request);
  const { result, rerender } = renderHook((offline: boolean) =>
    useMonitoringSync(offline, true, refresh), { initialProps: false });
  await act(async () => {});
  const sync = result.current.handleForceZabbixSync;
  let pending!: Promise<void[]>;
  act(() => { pending = Promise.all([sync(), sync()]); });
  rerender(true);
  await act(async () => {
    resolve(Response.json({ sync: { ok: true, serverTime: Date.now() } }));
    await pending;
  });
  expect(refresh).not.toHaveBeenCalled();
  expect(request.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
  expect(result.current.syncingZabbix).toBe(false);
  expect(result.current.syncComplete).toBe(false);
});

function trackTabVisibility() {
  let hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  return (value: boolean) => act(() => {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

test('switching tabs leaves a manual synchronization running and does not replay it', async () => {
  vi.useFakeTimers();
  const setHidden = trackTabVisibility();
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  const refresh = vi.fn().mockResolvedValue(undefined);
  const request = vi.fn().mockResolvedValueOnce(Response.json({ configured: true }))
    .mockReturnValueOnce(pending);
  vi.stubGlobal('fetch', request);
  const { result } = renderHook(() => useMonitoringSync(false, true, refresh));
  await act(async () => {});
  let sync!: Promise<void>;
  act(() => { sync = result.current.handleForceZabbixSync(); });
  setHidden(true);
  await act(() => vi.advanceTimersByTimeAsync(120000));
  setHidden(false);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1][1].method).toBe('POST');
  expect(request.mock.calls[1][1].signal.aborted).toBe(false);
  await act(async () => {
    finish(Response.json({ sync: { ok: true, serverTime: Date.now(), lastSuccessAt: 'manual' } }));
    await sync;
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(result.current.zabbixSyncStatus?.lastSuccessAt).toBe('manual');
});

test('returning to a tab checks current status even if the previous read is still pending', async () => {
  vi.useFakeTimers();
  const setHidden = trackTabVisibility();
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  const request = vi.fn().mockReturnValueOnce(pending)
    .mockResolvedValueOnce(Response.json({ lastSuccessAt: 'current', serverTime: Date.now() }));
  vi.stubGlobal('fetch', request);
  const { result } = renderHook(() => useMonitoringSync(false, true, vi.fn()));
  setHidden(true);
  await act(() => vi.advanceTimersByTimeAsync(120000));
  expect(request).toHaveBeenCalledTimes(1);
  setHidden(false);
  setHidden(false);
  await act(async () => { finish(Response.json({ lastSuccessAt:'obsolete', lastError:'failed' })); });
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.every(([url]) => url === '/api/sync/zabbix/status')).toBe(true);
  expect(result.current.zabbixSyncStatus).toMatchObject({ lastSuccessAt:'current', lastError:null });
});

test('a stalled status body becomes unavailable until the next successful poll', async () => {
  vi.useFakeTimers();
  const stalled = (_url: string, { signal }: RequestInit) => Promise.resolve({
    ok: true, status: 200,
    json: () => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason))),
  });
  const request = vi.fn().mockResolvedValueOnce(Response.json({ lastSuccessAt: 'first' }))
    .mockImplementationOnce(stalled).mockResolvedValueOnce(Response.json({ lastSuccessAt: 'latest' }));
  vi.stubGlobal('fetch', request);
  const { result } = renderHook(() => useMonitoringSync(false, false, vi.fn()));
  await act(() => vi.advanceTimersByTimeAsync(45000));
  expect(result.current.zabbixSyncStatus).toMatchObject({ lastSuccessAt: 'first', lastError: 'unavailable' });
  await act(() => vi.advanceTimersByTimeAsync(15000));
  expect(result.current.zabbixSyncStatus).toMatchObject({ lastSuccessAt: 'latest', lastError: null });
});

test('a pending inventory read cannot delay a tab return or overwrite its new snapshot', async () => {
  vi.useFakeTimers();
  const setHidden = trackTabVisibility();
  const rooms = (id: string) => Response.json([{ id, name: id, racks: [], devices: [] }]);
  let resolve!: (value: Response) => void;
  const held = new Promise<Response>(done => { resolve = done; });
  const request = vi.fn().mockResolvedValueOnce(rooms('first')).mockReturnValueOnce(held)
    .mockResolvedValueOnce(rooms('current')).mockResolvedValueOnce(rooms('next'));
  vi.stubGlobal('fetch', request);
  const selection = { current: null };
  const { result } = renderHook(() => useInventory(selection));
  await act(() => vi.advanceTimersByTimeAsync(10000));
  setHidden(true);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(result.current.rooms[0].id).toBe('first');
  expect(request).toHaveBeenCalledTimes(2);
  setHidden(false);
  setHidden(false);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.rooms[0].id).toBe('current');
  await act(async () => { resolve(rooms('stale')); });
  expect(result.current.rooms[0].id).toBe('current');
  expect(result.current.loadError).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(10000));
  expect(request).toHaveBeenCalledTimes(4);
  expect(result.current.rooms[0].id).toBe('next');
});

test('hiding the dashboard does not abort an explicit inventory read after an edit', async () => {
  vi.useFakeTimers();
  const setHidden = trackTabVisibility();
  let finish!: (value: Response) => void;
  const request = vi.fn().mockResolvedValueOnce(Response.json([]))
    .mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
  vi.stubGlobal('fetch', request);
  const selection = { current: null };
  const { result } = renderHook(() => useInventory(selection));
  await act(() => vi.advanceTimersByTimeAsync(0));
  const pending = result.current.readRooms();
  setHidden(true);
  expect(request.mock.calls[1][1].signal.aborted).toBe(false);
  await act(async () => {
    finish(Response.json([{ id: 'updated', name:'Updated', racks:[], devices:[] }]));
    expect(await pending).toBe('ok');
  });
  expect(result.current.rooms[0].id).toBe('updated');
});

test('72 virtual hours alternating visible and hidden keep inventory and status on one schedule each', async () => {
  vi.useFakeTimers();
  const setHidden = trackTabVisibility();
  const selection = { current: null };
  const calls = { inventory: 0, status: 0, hidden: 0 };
  vi.stubGlobal('fetch', async (url: string) => {
    if (document.hidden) calls.hidden++;
    if (url === '/api/sync/zabbix/status') {
      calls.status++;
      return calls.status % 60 === 1 ? new Response(null, { status: 503 }) :
        Response.json({ serverTime: Date.now(), lastSuccessAt: String(calls.status) });
    }
    calls.inventory++;
    return calls.inventory === 1 ? Response.json([{ id: 'a', name:'A', racks:[], devices:[] }]) :
      new Response(null, { status: 304 });
  });
  const { result, unmount } = renderHook(() => {
    const inventory = useInventory(selection);
    return useMonitoringSync(false, false, inventory.fetchDashboardData);
  });
  for (let hour = 1; hour <= 72; hour++) {
    if (hour > 1) setHidden(false);
    await act(() => vi.advanceTimersByTimeAsync(1_799_999));
    expect(result.current.zabbixSyncStatus).toMatchObject({ lastError: null, lastSuccessAt: String(60 * hour) });
    setHidden(true);
    await act(() => vi.advanceTimersByTimeAsync(1_800_001));
    expect(calls).toEqual({ inventory: 180 * hour, status: 60 * hour, hidden: 0 });
  }
  unmount();
  expect(vi.getTimerCount()).toBe(0);
}, 30000);

test('72 virtual hours of status polling keep a single schedule and stop on unmount', async () => {
  vi.useFakeTimers();
  let polls = 0;
  vi.stubGlobal('fetch', async () => Response.json({ serverTime: Date.now(), lastSuccessAt: String(++polls) }));
  const { result, unmount } = renderHook(() => useMonitoringSync(false, false, vi.fn()));
  await act(() => vi.advanceTimersByTimeAsync(72 * 3600_000));
  expect(polls).toBe(8641);
  expect(result.current.zabbixSyncStatus?.lastSuccessAt).toBe('8641');
  unmount();
  expect(vi.getTimerCount()).toBe(0);
}, 30000);
