import { useHardware, type Hardware } from './hardware';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRackTexturePool } from './rackTextures';
import * as THREE from 'three';

type Paint = (ctx: CanvasRenderingContext2D) => void;
export function texture(width: number, height: number, paint: Paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d')!);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;
  return map;
}

export function useMap(make: () => THREE.CanvasTexture, key: string) {
  // Retain the last two finishes per mounted surface. The map allocation
  // is bounded even if the user repeatedly renames or resizes a rack.
  const cache = useRef(new Map<string,THREE.CanvasTexture>());
  const map = useMemo(() => cache.current.get(key) ?? make(), [key]);
  useEffect(() => {
    const maps = cache.current;
    maps.delete(key);
    maps.set(key,map);
    if (maps.size > 2) {
      const oldest = maps.keys().next().value!;
      maps.get(oldest)?.dispose();
      maps.delete(oldest);
    }
  }, [key,map]);
  useEffect(() => () => {
    for (const texture of cache.current.values()) texture.dispose();
    cache.current.clear();
  }, []);
  return map;
}

function rect(c: CanvasRenderingContext2D, color: string, x: number, y: number, w: number, h: number) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}

// One repeat per metre. Minor half-metre seams stay within the floor footprint.
export function TileMaterial({ width, depth, light }: { light: boolean; width: number; depth: number }) {
  const map = useMap(() => {
    const tile = texture(256, 256, c => {
      rect(c, light ? '#8b9db0' : '#1a2b3e', 0, 0, 256, 256);
      for (const x of [0, 128]) for (const y of [0, 128]) {
        rect(c, light ? '#f3faff' : '#45586c', x + 1, y + 1, 127, 127);
        rect(c, light ? (x === y ? '#d9e2e9' : '#d3dfe6') : (x === y ? '#334457' : '#304154'), x + 2, y + 2, 126, 126);
      }
      rect(c, '#7294a7', 0, 0, 15, 2);
      rect(c, '#7294a7', 0, 0, 2, 15);
    });
    tile.repeat.set(width, depth);
    return tile;
  }, width + '/' + depth + light);
  return <meshStandardMaterial map={map} roughness={.82} />;
}

function WallMaterial({ span, light }: { light: boolean; span: number }) {
  const map = useMap(() => {
    const surface = texture(256, 512, c => {
      const gradient = c.createLinearGradient(0, 0, 0, 512);
      for (const [y, color] of [[0, light ? '#7b90a2' : '#172738'], [.1, light ? '#f7fbfc' : '#435970'], [.5, light ? '#d1ddea' : '#293d50'],
        [.89, light ? '#b1c4d5' : '#203045'], [1, light ? '#7a90a3' : '#111a25']] as const) gradient.addColorStop(y, color);
      c.fillStyle = gradient;
      c.fillRect(0, 0, 256, 512);
      rect(c, light ? '#879ead' : '#172839', 0, 0, 3, 512);
      rect(c, light ? '#ecfaff' : '#42556a', 3, 44, 1, 419);
      for (const y of [20, 45, 385, 463, 498]) rect(c, light ? '#748da1' : '#101f31', 0, y, 256, 5);
      rect(c, '#52758d', 0, 390, 256, 3);
      for (let y = 414; y < 453; y += 5) rect(c, light ? '#738898' : '#101b27', 21, y, 215, 3);
      const glow = c.createLinearGradient(0, 34, 0, 105);
      glow.addColorStop(0, '#8adeff55');
      glow.addColorStop(1, '#8adeff00');
      c.fillStyle = glow;
      c.fillRect(0, 34, 256, 71);
      rect(c, light ? '#ffffff' : '#bfefff', 10, 32, 236, 4);
      rect(c, '#5396b4', 0, 478, 256, 3);
    });
    surface.repeat.x = Math.max(1, Math.round(span / 1.4));
    return surface;
  }, String(span) + light);
  return <meshBasicMaterial map={map} toneMapped={false} side={THREE.FrontSide} />;
}

// Inward-facing walls disappear from outside the room, so orbiting never hides a rack.
export function RoomWalls({ width, depth, height, light }: { light: boolean; width: number; depth: number; height: number }) {
  return <>
    {[[width / 2, 0, 0, width], [width / 2, depth, Math.PI, width],
      [0, depth / 2, Math.PI / 2, depth], [width, depth / 2, -Math.PI / 2, depth]]
      .map(([x, z, angle, span]) => <mesh key={angle} position={[x, height / 2 - .01, z]}
        rotation={[0, angle, 0]} raycast={() => null}>
        <planeGeometry args={[span, height]} />
        <WallMaterial light={light} span={span} />
      </mesh>)}
  </>;
}

const rackTexturePool = createRackTexturePool<THREE.CanvasTexture>();
function useSharedRackMap(key: string, make: () => THREE.CanvasTexture) {
  const entry = useMemo(() => rackTexturePool.get(key, make), [key]);
  useLayoutEffect(() => rackTexturePool.retain(entry), [entry]);
  return entry.value;
}

export function RackTrim({ width, height, depth, name, units, opacity, selected, onSelect }: {
  selected?: boolean; onSelect?: () => void;
  width: number; height: number; depth: number; name: string; units: number; opacity: number;
}) {
  const finish = useHardware();
  const [hovered, setHovered] = useState(false);
  const interactive = !!onSelect && opacity >= .75;
  useEffect(() => {
    if (!interactive) setHovered(false);
    if (!hovered || !interactive) return;
    document.body.style.cursor = 'pointer';
    return () => { if (document.body.style.cursor === 'pointer') document.body.style.cursor = 'default'; };
  }, [hovered, interactive]);
  const plate = useMap(() => texture(512, 80, c => {
    rect(c, finish.label, 0, 0, 512, 80);
    rect(c, finish.accent, 0, 0, 10, 80);
    rect(c, finish.lip, 10, 0, 502, 3);
    c.font = '600 46px "Segoe UI", sans-serif';
    c.fillStyle = finish.labelText;
    c.textBaseline = 'middle';
    c.fillText(name, 26, 38, 462);
  }), finish.name + name);
  // Each .03 m rail is 60% of the height of one U. Match that ratio
  // so engraved numerals keep their shape on short and full-height racks.
  const rail = useSharedRackMap('rail/' + finish.name + '/' + units, () => texture(64, Math.min(4096, Math.round(units * 64 / .6)), c => {
    const stride = c.canvas.height / units;
    rect(c, finish.rail, 0, 0, 64, c.canvas.height);
    c.font = '500 ' + Math.floor(stride * .34) + 'px monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let u = 1; u <= units; u++) {
      const y = (units - u) * stride;
      rect(c, finish.tick, 0, y, u % 5 ? 14 : 25, 2);
      c.fillStyle = finish.engraving;
      c.fillText(String(u), 32, y + stride * .5);
    }
  }));
  const shadow = useSharedRackMap('shadow', () => texture(128, 128, c => {
    const shade = c.createRadialGradient(64, 64, 24, 64, 64, 64);
    shade.addColorStop(0, '#030912d0');
    shade.addColorStop(1, '#03091200');
    c.fillStyle = shade;
    c.fillRect(0, 0, 128, 128);
  }));
  if (opacity < .75) return null;
  return <>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -.007, 0]} raycast={() => null}>
      <planeGeometry args={[width * 2.25, depth * 1.8]} />
      <meshBasicMaterial transparent map={shadow} depthWrite={false} />
    </mesh>
    {/* Only the existing cap above the last U is interactive. The glass, rails and slots stay transparent to picks. */}
    <mesh position={[0, height + .046, 0]}
      raycast={interactive ? THREE.Mesh.prototype.raycast : () => null}
      onPointerOver={interactive ? e => { e.stopPropagation(); setHovered(true); } : undefined}
      onPointerOut={() => setHovered(false)}
      onPointerMove={interactive ? e => e.stopPropagation() : undefined}
      onPointerDown={interactive ? e => e.stopPropagation() : undefined}
      onPointerUp={interactive ? e => e.stopPropagation() : undefined}
      onClick={interactive ? e => {
        e.stopPropagation();
        if (e.button === 0 && e.delta <= 6) onSelect?.();
      } : undefined}>
      <boxGeometry args={[width, .092, depth]} />
      <meshStandardMaterial color={selected ? finish.selected : hovered ? finish.hover : finish.body} roughness={.62} />
    </mesh>
    {(selected || hovered) && <mesh position={[0, height + .006, depth / 2 + .002]} raycast={() => null}>
      <planeGeometry args={[width, .012]} />
      <meshBasicMaterial color={selected ? finish.selection : finish.hoverEdge} toneMapped={false} />
    </mesh>}
    <mesh position={[0, height + .046, depth / 2 + .001]} raycast={() => null}>
      <planeGeometry args={[width, .092]} />
      <meshBasicMaterial map={plate} toneMapped={false} />
    </mesh>
    {[-1, 1].map(sign => <mesh key={sign} position={[sign * (width / 2 - .015), height / 2, depth / 2]} raycast={() => null}>
      <planeGeometry args={[.03, height]} />
      <meshBasicMaterial map={rail} toneMapped={false} side={THREE.DoubleSide} />
    </mesh>)}
  </>;
}

// Six shared textures per theme, independent of device count and polling.
const fascias = new Map<string, THREE.CanvasTexture>();
function fascia(type: string, finish: Hardware) {
  const key = ['UPS', 'PDU', 'SWITCH', 'NETWORK', 'STORAGE'].includes(type) ? type : 'SERVER';
  const cacheKey = finish.name + key;
  const existing = fascias.get(cacheKey);
  if (existing) return existing;
  const map = texture(512, 128, c => {
    rect(c, finish.recess, 0, 0, 512, 128);
    rect(c, finish.lip, 0, 1, 512, 4);
    rect(c, finish.panel, 0, 6, 512, 114);
    for (let x = 15; x < 505; x += 8) for (let y = 13; y < 115; y += 8)
      rect(c, finish.vent, x, y, 5, 5);
    if (key === 'UPS') {
      rect(c, finish.recess, 164, 25, 184, 78);
      rect(c, '#4e8296', 182, 37, 148, 45);
      for (let x = 185; x < 325; x += 30) rect(c, finish.legend, x, 90, 18, 5);
    } else if (key === 'PDU') {
      for (let x = 29; x < 460; x += 58) {
        rect(c, finish.lip, x, 24, 44, 80);
        rect(c, finish.recess, x + 3, 29, 38, 70);
        for (const i of [11, 28]) rect(c, finish.insert, x + i, 56, 5, 22);
      }
    } else {
      const network = key === 'NETWORK' || key === 'SWITCH';
      const step = network ? 32 : key === 'STORAGE' ? 56 : 84;
      for (let x = 23; x + step <= (network ? 485 : 388); x += step) for (const y of [14, 65]) {
        rect(c, finish.lip, x, y, step - 3, 47);
        rect(c, finish.recess, x + 2, y + 3, step - 7, 41);
        rect(c, network ? '#a49158' : finish.insert, x + 6, y + 9, step - 15, network ? 6 : 26);
        rect(c, finish.accent, x + step - 15, y + 36, 7, 4);
      }
    }
    rect(c, finish.recess, 488, 8, 21, 111);
  });
  fascias.set(cacheKey, map);
  return map;
}

const unitPanel = new THREE.PlaneGeometry();

export function DeviceFace({ type, width, height, depth, color }: {
  type: string; width: number; height: number; depth: number; color: string;
}) {
  const finish = useHardware();
  return <group position={[0, 0, depth / 2 + .001]}>
    <mesh geometry={unitPanel} scale={[width, height, 1]} raycast={() => null}>
      <meshBasicMaterial map={fascia(type, finish)} toneMapped={false} />
    </mesh>
    <mesh geometry={unitPanel} scale={[width * .024, Math.min(.16, height * .72), 1]}
      position={[width * .47, 0, .001]} raycast={() => null}>
      <meshBasicMaterial color={color} toneMapped={false} />
    </mesh>
  </group>;
}
