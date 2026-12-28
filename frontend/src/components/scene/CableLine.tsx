import * as THREE from 'three';
import { useRef, type ComponentRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Line, Html } from '@react-three/drei';
import { useReducedMotion } from './useReducedMotion';

const noPick = () => null;

function Flow({ points, reverse, color }: { points: THREE.Vector3[]; reverse: boolean; color: string }) {
  const reduceMotion = useReducedMotion();
  const line = useRef<ComponentRef<typeof Line>>(null);
  useFrame(({ invalidate }, dt) => {
    if (!line.current) return;
    line.current.material.dashOffset += (reverse ? 1 : -1) * Math.min(dt, .05) * .24;
    invalidate();
  });
  if (reduceMotion) return null;
  return <Line ref={line} points={points} color={color} raycast={noPick}
    dashed dashSize={.055} gapSize={.16} lineWidth={1.7}
    transparent depthWrite={false} toneMapped={false} renderOrder={214} />;
}

type Props = {
  points: THREE.Vector3[];
  light: boolean;
  color: string;
  isReversed: boolean;
  dimmed: boolean;
  focused: boolean;
  showFlow?: boolean;
  guided: boolean;
  label: string;
  onHoverChange: (hovered: boolean) => void;
  onSelect: () => void;
};

export function CableLine({ points, light, color, isReversed, dimmed, focused, showFlow = true, guided, label, onHoverChange, onSelect }: Props) {
  const ink = light ? '#083da7' : '#f5fcff';
  const width = focused ? 4.2 : dimmed ? 1.35 : 1.9;
  const stroke = focused ? ink : color;
  // Use screen-space widths at every zoom. Only the front line handles input.
  // Fragments behind hardware stay faint, even on overlapping cable runs.
  return <group>
    <Line points={points} color={stroke} raycast={noPick}
      transparent opacity={focused ? .68 : dimmed ? .045 : .23}
      lineWidth={width} depthFunc={THREE.GreaterDepth} depthWrite={false}
      toneMapped={false} renderOrder={focused ? 210 : 200} />
    {focused && <Line points={points} color={light ? '#f4fbff' : '#082237'} raycast={noPick}
      lineWidth={7} transparent opacity={.84} depthWrite={false} toneMapped={false} renderOrder={211} />}
    <Line points={points} color={stroke} lineWidth={width}
      transparent opacity={focused ? 1 : dimmed ? .18 : .9}
      depthWrite={false} toneMapped={false} renderOrder={focused ? 213 : 201}
      onPointerOver={e => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
        onHoverChange(true);
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'default';
        onHoverChange(false);
      }}
      onPointerDown={e => e.stopPropagation()}
      onPointerUp={e => e.stopPropagation()}
      onClick={e => {
        e.stopPropagation();
        onSelect();
      }}
    />
    {focused && showFlow && <Flow points={points} color={light ? '#b8f3ff' : color} reverse={isReversed} />}
    {focused && guided && [points[0], points[points.length - 1]].map((point, i) => (
      <Html key={i} position={point} center pointerEvents="none" zIndexRange={[30, 20]}>
        <span data-tour="cable-end" style={{
          display: 'grid', placeItems: 'center', width: 25, height: 25, borderRadius: '50%',
          font: 'bold 14px var(--font-mono)', pointerEvents: 'none', transform: 'translateY(-20px)',
          background: i ? '#fed388' : '#7ce9ed', color: '#0e2332', border: '2px solid #0e2332',
          boxShadow: '0 0 0 1px #fff, 0 3px 10px #0007',
        }}>{i ? 'B' : 'A'}</span>
      </Html>
    ))}
    {focused && !guided && <Html position={points[0]} center pointerEvents="none"
      style={{ pointerEvents: 'none' }} zIndexRange={[30, 20]}>
      <div style={{
        transform: 'translateY(-65px)', pointerEvents: 'none', width: 'max-content', maxWidth: 'min(44vw, 320px)',
        overflowWrap: 'anywhere', background: light ? '#fafdff' : '#0b1725', borderLeft: '3px solid ' + color,
        color: light ? '#0e2844' : '#eff8ff', font: '600 11px/1.5 var(--font-mono, monospace)',
        padding: '4px 9px', borderRadius: 4, boxShadow: '0 2px 8px #0004',
      }}>{label}</div>
    </Html>}
  </group>;
}
