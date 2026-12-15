import * as THREE from 'three';

/** Always-opaque glowing port marker (readable even when chassis is dimmed). */
export function PortMarker({
  position,
  color,
  size = 0.03,
  emphasis = false,
}: {
  position: THREE.Vector3;
  color: string;
  size?: number;
  emphasis?: boolean;
}) {
  const core = emphasis ? size : size * 0.85;
  const halo = core * 1.85;
  return (
    <group position={position} renderOrder={12}>
      <mesh renderOrder={12} raycast={() => null}>
        <sphereGeometry args={[halo, 16, 16]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={emphasis ? 0.28 : 0.18}
          depthTest={false} depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <mesh renderOrder={13} raycast={() => null}>
        <sphereGeometry args={[core, 16, 16]} />
        <meshBasicMaterial color={color} depthTest={false} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}


