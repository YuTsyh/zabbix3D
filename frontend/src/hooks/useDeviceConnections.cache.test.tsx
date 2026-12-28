// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useDeviceConnections } from './useDeviceConnections';

const wire = { id: 'a', sourceDeviceId: 'a1', targetDeviceId: 'a2', sourcePort: 'Port 1', targetPort: 'Port 1' };
const otherWire = { ...wire, id: 'b' };
const tagA = 'W/"links-a"';
const tagB = 'W/"links-b"';
const success = (row: typeof wire, etag: string) => Response.json([row], { headers: { etag } });
const unchanged = () => new Response(null, { status: 304, headers: { etag: tagA } });
const noAction = () => { /* no history changes in a read */ };
const useTest = ({ revision, enabled }: { revision: number; enabled: boolean }) =>
  useDeviceConnections({ roomsVersion: revision, enabled, language: 'en', pushAction: noAction });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('conditional refresh keeps the same indexed snapshot; error recovery and revised wires replace it only on 200', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(success(wire, tagA))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(unchanged())
    .mockResolvedValueOnce(success(otherWire, tagB));
  vi.stubGlobal('fetch', request);
  const { result, rerender } = renderHook(useTest, { initialProps: { revision: 1, enabled: true } });
  await waitFor(() => expect(result.current.connectionsReady).toBe(true));
  const snapshot = result.current.allConnections;
  const index = result.current.connectionIndex;
  const graph = index.getGraph();
  rerender({ revision: 2, enabled: true });
  await waitFor(() => expect(result.current.connectionError).toBe(true));
  expect(result.current.connectionIndex).toBe(index);
  rerender({ revision: 3, enabled: true });
  await waitFor(() => expect(result.current.connectionError).toBe(false));
  expect(result.current.allConnections).toBe(snapshot);
  expect(result.current.connectionIndex).toBe(index);
  expect(result.current.connectionIndex.getGraph()).toBe(graph);
  expect(request.mock.calls[2][1].headers).toEqual({ 'If-None-Match': tagA });
  rerender({ revision: 4, enabled: true });
  await waitFor(() => expect(result.current.allConnections).toEqual([otherWire]));
  expect(result.current.connectionIndex).not.toBe(index);
  expect(result.current.connectionIndex.byId('a')).toBeUndefined();
});

test('retiring a snapshot ignores an in-flight response and does not send its validator on re-enable', async () => {
  let resolveLate!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { resolveLate = resolve; });
  const request = vi.fn()
    .mockResolvedValueOnce(success(wire, tagA))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(success(otherWire, tagB));
  vi.stubGlobal('fetch', request);
  const { result, rerender } = renderHook(useTest, { initialProps: { revision: 1, enabled: true } });
  await waitFor(() => expect(result.current.connectionsReady).toBe(true));
  rerender({ revision: 2, enabled: true });
  expect(request.mock.calls[1][1].headers).toEqual({ 'If-None-Match': tagA });
  rerender({ revision: 2, enabled: false });
  expect(request.mock.calls[1][1].signal?.aborted).toBe(true);
  expect(result.current.allConnections).toEqual([]);
  await act(async () => resolveLate(success(wire, tagA)));
  expect(result.current.connectionsReady).toBe(false);
  expect(result.current.allConnections).toEqual([]);
  rerender({ revision: 3, enabled: true });
  await waitFor(() => expect(result.current.allConnections).toEqual([otherWire]));
  expect(request.mock.calls[2][1].headers).toEqual({});
});

test('a temporary cable failure recovers even if the room keeps returning 304', async () => {
  vi.useFakeTimers();
  try {
    const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(success(wire, tagA));
    vi.stubGlobal('fetch', request);
    const { result } = renderHook(useTest, { initialProps: { revision: 1, enabled: true } });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.connectionError).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(30000));
    expect(result.current.allConnections).toEqual([wire]);
    expect(result.current.connectionError).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(60000));
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
