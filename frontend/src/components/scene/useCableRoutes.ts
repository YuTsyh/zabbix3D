import { useMemo } from 'react';
import * as THREE from 'three';
import { bodyOf } from '../../../../backend/src/utils/kuai';
import { worldPort } from '../../lib/devicePorts';
import { buildCableControlPoints, orderCableLanes, roundCableCorners, collectCableObstacles } from '../../utils';
import type { DeviceData } from '../../domain/device';
import type { RoomData, ThreeCanvasProps } from './roomTypes';
import type { visibleSnacks } from './snackMotion';

export function useCableRoutes(room: RoomData, deviceConnections: NonNullable<ThreeCanvasProps['deviceConnections']>,
  selectedId: string | undefined, bags: ReturnType<typeof visibleSnacks>) {
  const getPortWorldPosition = useMemo(() => {
    const devices = new Map<string, { device: DeviceData; x: number; y: number; z: number; rotation: number }>();
    for (const d of room.devices ?? []) {
      devices.set(d.id, { device: d, x: d.x ?? 0, y: d.y ?? 0, z: d.z ?? 0, rotation: d.rotation ?? 0 });
    }
    for (const rack of room.racks) {
      for (const d of rack.devices) {
        devices.set(d.id, { device: d, x: rack.x, y: rack.y, z: 0, rotation: rack.rotation });
      }
    }
    return (deviceId?: string, port?: string) => {
      const origin = deviceId && devices.get(deviceId);
      if (!origin || !port) return null;
      const hit = worldPort(origin.device, port, origin);
      return { ...hit, name: origin.device.name, position: new THREE.Vector3(hit.x, hit.y, hit.z) };
    };
  }, [room]);

  // Build each route once per layout/selection change. Hover and pin only change paint.
  const runs = useMemo(() => {
    if (!selectedId || !deviceConnections.length) return [];
    const obstacles = collectCableObstacles({
      racks: room.racks,
      devices: [...(room.devices ?? []), ...bags.map(bag => ({...bag,...bodyOf(bag)}))],
    });
    const endpoints = deviceConnections.flatMap(conn => {
      const forward = conn.sourceDeviceId === selectedId;
      const port = forward ? conn.sourcePort : conn.targetPort;
      const peerPort = forward ? conn.targetPort : conn.sourcePort;
      const start = getPortWorldPosition(selectedId, port);
      const end = getPortWorldPosition(forward ? conn.targetDeviceId : conn.sourceDeviceId, peerPort);
      if (!start || !end || !port || !peerPort || !conn.id) return [];
      const power = [port, peerPort].some(p => p.startsWith('Outlet') || p.startsWith('Power Input'));
      return [{ id: conn.id, start, end, power, reverse: power ? port.startsWith('Power Input') : !forward,
        label: port + ' ↔ ' + end.name + ' · ' + peerPort }];
    });
    return orderCableLanes(endpoints).map(run => {
      const { start, end, lane, count } = run;
      const controls = buildCableControlPoints(start, end, lane, count, start.outward, end.outward, {
        sourceBend: start.bend, targetBend: end.bend, obstacles,
      });
      return { ...run, points: roundCableCorners(controls).map(p => new THREE.Vector3(p.x, p.y, p.z)) };
    });
  }, [selectedId, deviceConnections, getPortWorldPosition, room, bags]);
  return { getPortWorldPosition, runs };
}
