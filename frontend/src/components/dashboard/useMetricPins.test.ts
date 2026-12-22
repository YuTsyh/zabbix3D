import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceData } from '../../domain/device';
import { useMetricPins, withConfirmedPins } from './useMetricPins';

const request = vi.fn();
const refresh = vi.fn();
function device(id = 'demo', pinnedMetricKeys: string[] | null = []) {
  return {
    id, name: 'Server ' + id,
    pinnedMetricKeys, vmPins: {},
    metrics: { virtualMachines: [{ hostId: 'vm1' }] },
  } as unknown as DeviceData;
}
const receipt = (keys: string[], id = 'demo') => Response.json({ id, pinnedMetricKeys: keys });
const setup = (initial = device()) => renderHook(
  ({ selected, disabled }) => useMetricPins(selected, disabled, refresh, 'en'),
  { initialProps: { selected: initial, disabled: false } },
);

describe('shared primary and VM pins', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', request.mockReset());
    refresh.mockReset().mockResolvedValue(undefined);
    localStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('serializes rapid edits, includes the previous click and reconciles the last receipt once', async () => {
    let release!: (response: Response) => void;
    request.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
      .mockResolvedValueOnce(receipt(['cpu', 'ram']));
    const { result } = setup();
    act(() => {
      result.current.togglePinKey('cpu');
      result.current.togglePinKey('ram');
    });
    expect(result.current.pinnedKeys).toEqual(['cpu', 'ram']);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ keys: ['cpu'] });
    await act(async () => release(receipt(['cpu'])));
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ keys: ['cpu', 'ram'] });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(result.current.pinError).toBeUndefined();
  });

  it('keeps a VM and a primary device independent when switching selection', async () => {
    let release!: (response: Response) => void;
    request.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
      .mockResolvedValueOnce(Response.json({ host: 'vm1', keys: ['load'] }));
    const { result, rerender } = setup(device('a/b'));
    act(() => {
      result.current.togglePinKey('cpu');
      result.current.toggleVmPinKey('vm1', 'load');
    });
    expect(result.current.vmPinnedKeys.vm1).toEqual(['load']);
    rerender({ selected: device('next', ['disk']), disabled: false });
    expect(result.current.pinnedKeys).toEqual(['disk']);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(request.mock.calls.map(call => call[0])).toEqual([
      '/api/devices/a%2Fb/pinned-metrics', '/api/devices/a%2Fb/vm-pins',
    ]);
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ host: 'vm1', keys: ['load'] });
    await act(async () => release(receipt(['cpu'], 'a/b')));
    expect(result.current.pinnedKeys).toEqual(['disk']);
    expect(result.current.pinError).toBeUndefined();
  });

  it('never saves on view, does not fall back to admin PATCH on 404, and keeps legacy data on failure', async () => {
    localStorage.setItem('pinnedKeys_demo', '["cpu","cpu","  "]');
    localStorage.setItem('vmPinnedKeys_vm1', '["load"]');
    request.mockResolvedValueOnce(new Response('', {status: 404})).mockResolvedValueOnce(receipt([]));
    const { result } = setup(device('demo', null));
    expect(result.current.pinnedKeys).toEqual(['cpu']);
    expect(result.current.vmPinnedKeys.vm1).toEqual(['load']);
    expect(request).not.toHaveBeenCalled();
    await act(async () => result.current.togglePinKey('cpu'));
    expect(request).toHaveBeenCalledTimes(1);
    expect(result.current.pinError).toContain('not confirmed');
    expect(result.current.pinnedKeys).toEqual(['cpu']);
    expect(localStorage.getItem('pinnedKeys_demo')).toBeTruthy();
    await act(async () => result.current.togglePinKey('cpu'));
    expect(localStorage.getItem('pinnedKeys_demo')).toBeNull();
    expect(result.current.pinnedKeys).toEqual([]);
    expect(result.current.pinError).toBeUndefined();
  });

  it('does not accept the wrong receipt, and a refresh failure cannot jam later edits', async () => {
    request.mockResolvedValueOnce(receipt(['cpu'], 'other')).mockResolvedValueOnce(receipt(['ram']))
      .mockResolvedValueOnce(receipt(['cpu']));
    const { result } = setup();
    await act(async () => result.current.togglePinKey('cpu'));
    expect(result.current.pinError).toContain('not confirmed');
    refresh.mockRejectedValueOnce(new Error('offline'));
    await act(async () => result.current.togglePinKey('ram'));
    expect(result.current.pinError).toContain('refresh');
    await act(async () => result.current.togglePinKey('cpu'));
    expect(result.current.pinError).toBeUndefined();
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('rejects over-limit or unlinked keys and all edits to in-memory fallback data', () => {
    const selected = device('demo', Array.from({ length: 40 }, (_, i) => 'metric.' + i));
    const { result, rerender } = setup(selected);
    act(() => result.current.togglePinKey('another'));
    expect(result.current.pinError).toContain('40');
    act(() => result.current.toggleVmPinKey('vm1', 'x'.repeat(257)));
    expect(result.current.pinError).toContain('256');
    act(() => result.current.toggleVmPinKey('other', 'cpu'));
    rerender({ selected, disabled: true });
    act(() => {
      result.current.togglePinKey('metric.1');
      result.current.toggleVmPinKey('vm1', 'cpu');
    });
    expect(result.current.pinnedKeys).toHaveLength(40);
    expect(result.current.vmPinnedKeys.vm1).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });

  it('preserves the last verified receipt if an overlapping edit and the reconciliation both fail', async () => {
    request.mockResolvedValueOnce(receipt(['cpu'])).mockResolvedValueOnce(new Response(null, { status: 503 }));
    refresh.mockRejectedValueOnce(new Error('offline'));
    const { result } = setup();
    await act(async () => {
      result.current.togglePinKey('cpu');
      result.current.togglePinKey('ram');
    });
    expect(result.current.pinError).toContain('not confirmed');
    const [saved] = refresh.mock.calls[0];
    expect(saved).toEqual({ id: 'demo', keys: ['cpu'], host: undefined });
    expect(withConfirmedPins(device(), saved).pinnedMetricKeys).toEqual(['cpu']);
    const other = device('other');
    expect(withConfirmedPins(other, saved)).toBe(other);
    expect(withConfirmedPins(other, { ...saved, host: 'vm1' }).vmPins).toEqual({ vm1: ['cpu'] });
    expect(withConfirmedPins(other, { ...saved, host: 'unlinked' })).toBe(other);
  });

  it.each(['logout', 'fallback'])('cancels active and queued edits on %s', async exit => {
    request.mockImplementationOnce((_: string, { signal }: RequestInit) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    const { result, unmount, rerender } = setup();
    act(() => {
      result.current.togglePinKey('cpu');
      result.current.togglePinKey('ram');
    });
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    await act(async () => {
      if (exit === 'logout') unmount();
      else rerender({ selected: device(), disabled: true });
    });
    if (exit === 'fallback') expect(result.current.pinnedKeys).toEqual([]);
    expect(request.mock.calls[0][1].signal.aborted).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });
});
