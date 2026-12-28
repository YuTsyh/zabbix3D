import { createContext, useLayoutEffect, useMemo, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import { Color, Matrix4, Vector3, type InstancedMesh } from 'three';
import type { DeviceData } from '../../domain/device';
import { deviceDimensions } from '../../lib/devicePorts';
import { heatColor } from '../../lib/heatmap';
import type { RoomData } from './roomTypes';

export const AnalysisMode = createContext(false);
const overlayClearance = new Vector3(.003, .0005, .006);

export function analysisLayout(room: RoomData) {
  const boxes: { id: string; matrix: Matrix4 }[] = [];
  const add = (device: DeviceData, x: number, y: number, z: number, rotation: number) => {
    const { width, height, depth } = deviceDimensions(device);
    const matrix = new Matrix4().makeRotationY(rotation * Math.PI / 180)
      .scale(new Vector3(width, height, depth).add(overlayClearance))
      .setPosition(x, z + height / 2, y);
    boxes.push({ id: device.id, matrix });
  };
  for (const rack of room.racks) {
    for (const device of rack.devices) {
      add(device, rack.x, rack.y, ((device.uPosition ?? 1) - 1) * .05, rack.rotation);
    }
  }
  for (const device of room.devices ?? []) {
    add(device, device.x ?? 0, device.y ?? 0, device.z ?? 0, device.rotation ?? 0);
  }
  return boxes;
}

export function paintAnalysis(mesh: InstancedMesh, boxes: ReturnType<typeof analysisLayout>, colors: ReadonlyMap<string, string>) {
  const color = new Color();
  boxes.forEach(({ id }, index) => mesh.setColorAt(index, color.set(colors.get(id) ?? heatColor(null))));
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

export function AnalysisLayer({ room, colors }: { room: RoomData; colors: ReadonlyMap<string, string> }) {
  const boxes = useMemo(() => analysisLayout(room), [room]);
  const layer = useRef<InstancedMesh>(null);
  const invalidate = useThree(state => state.invalidate);
  useLayoutEffect(() => {
    const mesh = layer.current;
    if (!mesh) return;
    boxes.forEach(({ matrix }, index) => mesh.setMatrixAt(index, matrix));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [boxes]);
  useLayoutEffect(() => {
    if (!layer.current) return;
    paintAnalysis(layer.current, boxes, colors);
    invalidate();
  }, [boxes, colors, invalidate]);
  if (!boxes.length) return null;
  return <instancedMesh key={boxes.length} ref={layer} args={[undefined, undefined, boxes.length]}
    raycast={() => null} renderOrder={20}>
    <boxGeometry />
    <meshBasicMaterial transparent opacity={.74} depthWrite={false} toneMapped={false} />
  </instancedMesh>;
}
