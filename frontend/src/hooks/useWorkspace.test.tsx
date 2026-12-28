import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ViewTools } from '../components/dashboard/ViewTools';
import type { CameraViewState } from '../components/scene/cameraTypes';
import type { RoomData } from '../components/scene/roomTypes';
import { buildOperations } from '../lib/operations';
import { useWorkspace } from './useWorkspace';

const a = 'a'.repeat(64);
const b = 'b'.repeat(64);
const view: CameraViewState = { position: [3, 4, 5], target: [1, 2, 3] };
const room: RoomData = {
  id: 'lab', name: 'Lab', width: 10, depth: 8, racks: [],
  devices: Array.from({ length: 14 }, (_, i) => ({
    id: 'd' + i, name: 'Private device ' + i, zabbixHostId: i ? String(i) : null,
    zabbixHostName: null, uPosition: null, assetModel: { name: 'Blade', type: 'SERVER', heightU: 1, glbPath: null },
  })),
};
const other = { ...room, id: 'other', name: 'Other', devices: [] };
const rooms = [other, room];
const data = buildOperations(rooms, 0, 30, {});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  history.replaceState(null, '', '/');
});

test('only monitored IDs persist, with a limit of 12 and no device names', () => {
  const camera = { current: null };
  const { result, unmount } = renderHook(() => useWorkspace(a, data, rooms, camera, room.id, vi.fn()));
  act(() => { for (let i = 0; i < 14; i++) result.current.togglePin('d' + i); });
  expect(result.current.pins).toEqual(Array.from({ length: 12 }, (_, i) => 'd' + (i + 1)));
  act(() => { result.current.togglePin('d2'); result.current.togglePin('d13'); });
  expect(result.current.pins).not.toContain('d2');
  expect(result.current.pins.at(-1)).toBe('d13');
  unmount();
  expect(localStorage).toHaveLength(1);
  expect(JSON.parse(localStorage.getItem(localStorage.key(0)!)!)).toEqual(result.current.pins);
});

test('workspace changes isolate pins and reject old actions, removed devices stay removed', () => {
  const camera = { current: null };
  const { result, rerender } = renderHook(({ scope, list }) =>
    useWorkspace(scope, buildOperations(list, 0, 30, {}), list, camera, room.id, vi.fn()),
    { initialProps: { scope: a, list: rooms } });
  act(() => result.current.togglePin('d1'));
  const old = result.current;
  rerender({ scope: b, list: rooms });
  expect(result.current.pins).toEqual([]);
  act(() => result.current.togglePin('d3'));
  act(() => { old.clearPins(); old.togglePin('d2'); });
  expect(result.current.pins).toEqual(['d3']);
  rerender({ scope: a, list: [] });
  rerender({ scope: a, list: rooms });
  expect(result.current.pins).toEqual(['d1']);
  act(() => result.current.clearPins());
  rerender({ scope: b, list: rooms });
  expect(result.current.pins).toEqual(['d3']);
  rerender({ scope: b, list: [other] });
  expect(result.current.pins).toEqual([]);
  rerender({ scope: a, list: rooms });
  expect(result.current.pins).toEqual([]);
  rerender({ scope: b, list: rooms });
  expect(result.current.pins).toEqual([]);
});

test('blocked storage keeps this tab usable, missing workspace never saves', () => {
  const camera = { current: view };
  const { result, rerender } = renderHook(scope => useWorkspace(scope, data, rooms, camera, room.id, vi.fn()),
    { initialProps: 'invalid' });
  act(() => result.current.togglePin('d1'));
  fireEvent(window, new Event('pagehide'));
  expect(localStorage).toHaveLength(0);
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error(); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error(); });
  rerender(a);
  act(() => result.current.togglePin('d1'));
  expect(result.current.pins).toEqual(['d1']);
  expect(result.current.storageError).toBe(true);
  fireEvent(window, new Event('pagehide'));
});

test('last room and view restore once after rooms load, without displacing shared links', () => {
  const camera: { current: CameraViewState | null } = { current: view };
  const restore = vi.fn();
  const first = renderHook(() => useWorkspace(a, data, rooms, camera, room.id, restore));
  fireEvent(window, new Event('pagehide'));
  camera.current = null;
  first.unmount();
  const open = (scope: string, list: RoomData[]) => renderHook(
    current => useWorkspace(scope, data, current, camera, other.id, restore), { initialProps: list });
  open(b, rooms).unmount();
  open(a, [other]).unmount();
  for (const hash of ['device=d1', 'room=other', 'host=3']) {
    history.replaceState(null, '', '/#' + hash);
    open(a, rooms).unmount();
  }
  expect(restore).not.toHaveBeenCalled();
  history.replaceState(null, '', '/');
  const next = open(a, []);
  next.rerender(rooms);
  next.rerender([...rooms]);
  expect(restore).toHaveBeenCalledExactlyOnceWith(room, view);
});

test('a workspace switch cannot save the previous camera into the next account', () => {
  const camera: { current: CameraViewState | null } = { current: view };
  const restore = vi.fn();
  const open = (scope: string) => useWorkspace(scope, data, rooms, camera, room.id, restore);
  const first = renderHook(open, { initialProps: a });
  first.rerender(b);
  fireEvent(window, new Event('pagehide'));
  first.unmount();
  camera.current = null;
  renderHook(open, { initialProps: b }).unmount();
  expect(restore).not.toHaveBeenCalled();
  renderHook(open, { initialProps: a });
  expect(restore).toHaveBeenCalledExactlyOnceWith(room, view);
});

test('clearing a room removes favorites, default and last view even after logout', () => {
  const camera = { current: view };
  const restore = vi.fn();
  const useRoom = () => useWorkspace(a, data, rooms, camera, room.id, restore);
  renderHook(useRoom).unmount();
  const session = renderHook(useRoom);
  const otherSession = renderHook(() => useWorkspace(b, data, rooms, camera, room.id, vi.fn()));
  otherSession.unmount();
  expect(restore).toHaveBeenCalledExactlyOnceWith(room, view);
  const { container } = render(<ViewTools lang="en" workspace={a} camera={camera} room={room} go={vi.fn()} admin={false}/>);
  const dialog = document.querySelector('dialog')!;
  dialog.showModal = () => { dialog.open = true; };
  fireEvent.keyDown(container.querySelector('button')!, { key: 'F10', shiftKey: true });
  fireEvent.click(screen.getByRole('button', { name: 'Set current view as default' }));
  fireEvent.click(screen.getByText(/Saved views/));
  fireEvent.change(screen.getByRole('textbox', { name: 'View name' }), { target: { value: 'Front row' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save 0/8' }));
  expect(screen.getByRole('button', { name: 'Front row' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Clear views for this room' }));
  expect(screen.queryByRole('button', { name: /Front row|Reset default|Last view/ })).toBeNull();
  fireEvent(window, new Event('pagehide'));
  session.unmount();
  expect(Object.keys(localStorage).every(key => key.includes(b))).toBe(true);
  renderHook(useRoom);
  expect(restore).toHaveBeenCalledTimes(1);
  renderHook(() => useWorkspace(b, data, rooms, camera, room.id, restore));
  expect(restore).toHaveBeenCalledTimes(2);
});
