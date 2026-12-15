import * as THREE from 'three';
import { useEffect, useRef, useState } from 'react';
import Device3D, { DeviceData } from '../Device3D';

const _floorHit = new THREE.Vector3();

/** Freestanding device: optional floor-plane drag in admin mode. */
export function FloorDeviceGroup({
  device,
  status,
  isSelected,
  onSelect,
  showLabel,
  onHoverDevice,
  opacity,
  allowManipulate,
  onDragStart,
  onDragEnd,
  onDeviceTransform,
  roomWidth,
  roomDepth,
}: {
  device: DeviceData;
  status: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
  isSelected: boolean;
  onSelect: (device: DeviceData) => void;
  showLabel?: boolean;
  onHoverDevice?: (device: DeviceData | null, x: number, y: number) => void;
  opacity: number;
  allowManipulate?: boolean;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onDeviceTransform?: (deviceId: string, patch: { x?: number; y?: number; z?: number }) => void;
  roomWidth: number;
  roomDepth: number;
}) {
  const elev = device.z || 0;
  const [live, setLive] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{
    plane: THREE.Plane;
    moved: boolean;
    startX: number;
    startY: number;
  } | null>(null);

  const x = live?.x ?? (device.x || 0);
  const y = live?.y ?? (device.y || 0);

  useEffect(() => {
    if (live && device.x === live.x && device.y === live.y) setLive(null);
  }, [device.x, device.y, live]);

  const finishDrag = (e: any) => {
    if (!drag.current) return;
    const { moved, startX, startY } = drag.current;
    drag.current = null;
    try {
      e.target?.releasePointerCapture?.(e.pointerId);
    } catch { /* ignore */ }
    onDragEnd?.();
    document.body.style.cursor = 'default';
    if (moved && live && (live.x !== startX || live.y !== startY) && onDeviceTransform) {
      onDeviceTransform(device.id, {
        x: Number(live.x.toFixed(3)),
        y: Number(live.y.toFixed(3)),
      });
    } else if (!moved) {
      setLive(null);
    }
  };

  return (
    <group
      position={[x, elev, y]}
      rotation={[0, ((device.rotation || 0) * Math.PI) / 180, 0]}
      onPointerDown={(e) => {
        if (!allowManipulate) return;
        e.stopPropagation();
        onSelect(device);
        // Horizontal plane at device elevation
        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -elev);
        drag.current = {
          plane,
          moved: false,
          startX: device.x || 0,
          startY: device.y || 0,
        };
        setLive({ x: device.x || 0, y: device.y || 0 });
        onDragStart?.();
        document.body.style.cursor = 'grabbing';
        try {
          (e.target as any)?.setPointerCapture?.(e.pointerId);
        } catch { /* ignore */ }
      }}
      onPointerMove={(e) => {
        if (!drag.current || !allowManipulate) return;
        e.stopPropagation();
        if (e.ray.intersectPlane(drag.current.plane, _floorHit)) {
          const nx = Math.max(0, Math.min(roomWidth, _floorHit.x));
          const ny = Math.max(0, Math.min(roomDepth, _floorHit.z));
          drag.current.moved = true;
          setLive({ x: nx, y: ny });
        }
      }}
      onPointerUp={(e) => {
        if (drag.current) {
          e.stopPropagation();
          finishDrag(e);
        }
      }}
      onPointerCancel={(e) => {
        if (drag.current) finishDrag(e);
      }}
    >
      <Device3D
        device={device}
        status={status}
        isSelected={isSelected}
        onSelect={onSelect}
        showLabel={showLabel}
        onHoverDevice={onHoverDevice}
        opacity={opacity}
        allowDrag={false}
        dragMode="floor"
      />
    </group>
  );
}


