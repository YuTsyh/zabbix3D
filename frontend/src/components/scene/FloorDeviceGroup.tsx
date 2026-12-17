import { useEffect, useState } from 'react';
import Device3D, { type Device3DProps } from '../Device3D';

type Props = Device3DProps & { roomWidth: number; roomDepth: number };

/** Keep the preview in world coordinates, even on a rotated chassis. */
export function FloorDeviceGroup({ roomWidth, roomDepth, ...props }: Props) {
  const { x = 0, y = 0, z = 0, rotation = 0 } = props.device;
  const [live, setLive] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (live && x === live.x && y === live.y) setLive(null);
  }, [x, y, live]);

  return (
    <group position={[live?.x ?? x ?? 0, z ?? 0, live?.y ?? y ?? 0]}
      rotation={[0, (rotation ?? 0) * Math.PI / 180, 0]}>
      <Device3D {...props} floorDrag={{ width: roomWidth, depth: roomDepth, preview: setLive }} />
    </group>
  );
}
