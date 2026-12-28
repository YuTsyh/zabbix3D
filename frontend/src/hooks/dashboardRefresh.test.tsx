import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useInventory } from './useInventory';
import { useMonitoringSync } from './useMonitoringSync';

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
