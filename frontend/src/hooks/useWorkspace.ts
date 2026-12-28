import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { RoomData } from '../components/scene/roomTypes';
import type { CameraViewState } from '../components/scene/cameraTypes';
import { parseView, serialize } from '../components/dashboard/viewLinks';
import type { Operations } from '../lib/operations';
import { readPreference, writePreference } from '../lib/preferences';

export const pinLimit = 12;
const viewsCleared = 'twin:views-cleared';

function workspaceKey(workspace?: string) {
  if (workspace && /^[a-f0-9]{64}$/.test(workspace)) return 'twin.workspace.v1.' + workspace;
}

export function roomKey(workspace: string | undefined, roomId: string) {
  const key = workspaceKey(workspace);
  if (key) return key + '.room.' + JSON.stringify(roomId);
}

export function clearRoomViews(workspace: string | undefined, roomId: string) {
  const key = roomKey(workspace, roomId);
  if (!key) return;
  const lastRoom = workspaceKey(workspace) + '.lastRoom';
  for (const name of [key, key + '.home', key + '.last']) localStorage.removeItem(name);
  if (localStorage.getItem(lastRoom) === roomId) localStorage.removeItem(lastRoom);
  window.dispatchEvent(new CustomEvent(viewsCleared, { detail: key }));
}

function loadPins(key?: string) {
  let pins: string[] = [];
  let storageError = false;
  if (key) {
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(key + '.pins') ?? '[]');
      if (Array.isArray(ids)) pins = [...new Set(ids.filter(id => typeof id === 'string'))].slice(0, pinLimit);
    } catch { storageError = true; }
  }
  return { key, pins, storageError, dirty: false };
}

export function useWorkspace(
  workspace: string | undefined, data: Operations, rooms: RoomData[],
  camera: RefObject<CameraViewState | null>, roomId: string | undefined,
  restore: (room: RoomData, view: CameraViewState) => void,
) {
  const key = workspaceKey(workspace);
  const [saved, setSaved] = useState(() => loadPins(key));
  if (saved.key !== key) setSaved(loadPins(key));

  const pins = useMemo(() => saved.key === key
    ? saved.pins.filter(id => data.byId.get(id)?.monitored) : [], [saved, key, data.byId]);
  useEffect(() => {
    if (!key || saved.key !== key || !rooms.length || (!saved.dirty && pins.length === saved.pins.length)) return;
    let storageError = false;
    try {
      if (pins.length) localStorage.setItem(key + '.pins', JSON.stringify(pins));
      else localStorage.removeItem(key + '.pins');
    } catch { storageError = true; }
    setSaved(current => current === saved ? { key, pins, storageError, dirty: false } : current);
  }, [saved, pins, key, rooms.length]);

  function togglePin(id: string) {
    if (!key || !data.byId.get(id)?.monitored) return;
    setSaved(current => {
      if (current.key !== key) return current;
      const pinned = current.pins.includes(id);
      if (!pinned && current.pins.length >= pinLimit) return current;
      return { ...current, dirty: true, pins: pinned ? current.pins.filter(pin => pin !== id) : [...current.pins, id] };
    });
  }
  function clearPins() {
    if (key) setSaved(current => current.key === key ? { ...current, pins: [], dirty: true } : current);
  }

  const restored = useRef<string | undefined>(undefined);
  const activeRoom = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    activeRoom.current = rooms.some(room => room.id === roomId) ? roomId : undefined;
  }, [roomId, rooms]);

  useLayoutEffect(() => {
    if (!key) return;
    const inheritedView = restored.current && restored.current !== key && camera.current
      ? serialize(camera.current) : undefined;
    const cleared = new Set<string>();
    function forget(event: Event) { cleared.add((event as CustomEvent<string>).detail); }
    function remember() {
      const id = activeRoom.current;
      if (!id || !camera.current) return;
      const target = roomKey(workspace, id);
      if (!target || cleared.has(target)) return;
      const view = serialize(camera.current);
      if (view === inheritedView || !parseView(view)) return;
      writePreference(target + '.last', view);
      writePreference(key + '.lastRoom', id);
    }
    window.addEventListener('pagehide', remember);
    window.addEventListener(viewsCleared, forget);
    return () => {
      window.removeEventListener('pagehide', remember);
      window.removeEventListener(viewsCleared, forget);
      remember();
    };
  }, [key, workspace, camera]);

  useLayoutEffect(() => {
    if (!key || !rooms.length || restored.current === key) return;
    restored.current = key;
    if (/^#(device|host|room)=/.test(location.hash)) return;
    const last = readPreference(key + '.lastRoom');
    const room = rooms.find(candidate => candidate.id === last);
    if (!room) return;
    const view = parseView(readPreference(roomKey(workspace, room.id) + '.last'));
    if (view) restore(room, view);
  }, [key, workspace, rooms, restore]);

  return { pins, togglePin, clearPins, storageError: saved.storageError };
}
