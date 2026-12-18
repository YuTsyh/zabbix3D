import { useHardware } from './scene/hardware';
import { RackTrim } from './scene/RoomSurfaces';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import * as THREE from 'three';
import Device3D, { DeviceData, DeviceTransformPatch } from './Device3D';
import { Edges } from '@react-three/drei';

/** Disable raycasting on a subtree (glass must not hide Html labels with occlude). */
function NoRaycast({ children }: { children: ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useLayoutEffect(() => {
    ref.current?.traverse((obj) => {
      obj.raycast = () => undefined;
    });
  });
  return <group ref={ref}>{children}</group>;
}

export interface RackData {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  depth: number;
  heightU: number;
  rotation: number;
  devices: DeviceData[];
}

interface Rack3DProps {
  rack: RackData;
  rackSelected?: boolean;
  onSelectRack?: (id: string) => void;
  selectedDevice: DeviceData | null;
  onSelectDevice: (device: DeviceData) => void;
  devicesStatus: Record<string, 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN'>;
  /** Per-device label visibility (selected focus → related only) */
  showDeviceLabel?: (deviceId: string) => boolean;
  onHoverDevice?: (device: DeviceData | null, x: number, y: number) => void;
  /** Opacity per device id (cable focus mode) */
  deviceOpacity?: (deviceId: string) => number;
  rackOpacity?: number;
  allowManipulate?: boolean;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onDeviceTransform?: (deviceId: string, patch: DeviceTransformPatch) => void;
}

export default function Rack3D({
  rack,
  rackSelected,
  onSelectRack,
  selectedDevice,
  onSelectDevice,
  devicesStatus,
  showDeviceLabel,
  onHoverDevice,
  deviceOpacity,
  rackOpacity = 1,
  allowManipulate = false,
  onDragStart,
  onDragEnd,
  onDeviceTransform,
}: Rack3DProps) {
  const finish = useHardware();
  const height = rack.heightU * 0.05; // 5cm per U slot
  const width = rack.width || 0.6;
  const depth = rack.depth || 1.0;

  // Convert degrees to radians
  const rotRad = (rack.rotation * Math.PI) / 180;
  // Follow rackOpacity so unrelated cabinets ghost with cable focus
  const enclosureOpacity = Math.max(0.04, 0.15 * Math.max(0.25, rackOpacity));

  return (
    <group position={[rack.x, 0, rack.y]} rotation={[0, rotRad, 0]}>
      {/*
        Semi-transparent glass enclosure.
        - depthWrite=false: cables depth-test through the volume
        - entire subtree no-raycast: Html occlude must NOT treat the glass box as a
          solid occluder (that was why rack device labels stayed invisible)
      */}
      <RackTrim width={width} depth={depth} height={height} name={rack.name} units={rack.heightU} opacity={rackOpacity}
        selected={rackSelected} onSelect={onSelectRack && (() => onSelectRack(rack.id))} />
      <NoRaycast>
        <mesh position={[0, height / 2, 0]}>
          <boxGeometry args={[width, height, depth]} />
          <meshStandardMaterial
            color={finish.recess}
            transparent
            opacity={enclosureOpacity}
            roughness={0.1}
            metalness={0.9}
            depthWrite={false}
            depthTest
          />
          <Edges
            threshold={15}
            color={finish.edge}
            opacity={0.4 * rackOpacity}
          />
        </mesh>
      </NoRaycast>

      {/* Render devices positioned in this cabinet */}
      {rack.devices.map((device) => {
        const status = devicesStatus[device.id] || 'UNKNOWN';
        const isSelected = selectedDevice?.id === device.id;
        const opacity = deviceOpacity ? deviceOpacity(device.id) : 1;
        const labelOn = showDeviceLabel ? showDeviceLabel(device.id) : false;
        return (
          <Device3D
            key={device.id}
            device={device}
            status={status}
            isSelected={isSelected}
            onSelect={onSelectDevice}
            showLabel={labelOn}
            onHoverDevice={onHoverDevice}
            opacity={opacity}
            allowDrag={allowManipulate}
            rackHeightU={rack.heightU}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onTransform={onDeviceTransform}
          />
        );
      })}
    </group>
  );
}
