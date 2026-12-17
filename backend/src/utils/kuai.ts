// Shared by the room API and the placement preview. Metres, Z up, yaw in degrees.
export interface Pose { x: number; y: number; z: number; rotation: number }
export type Snack = Pose & { id: string };
export type Solid = Pose & { width: number; depth: number; height: number };
export const packet = { width: .19, depth: .086, height: .255 };
type Device = {
  x?: number|null; y?: number|null; z?: number|null; rotation?: number|null;
  width?: number|null; depth?: number|null; height?: number|null;
  assetModel: { width?: number; depth?: number; height?: number; heightU: number };
};
type Layout = {
  width: number; depth: number; height?: number;
  racks: {x:number; y:number; width:number; depth:number; heightU:number; rotation:number; devices:unknown[]}[];
  devices?: Device[];
};

export function roomSolids(room: Layout): Solid[] {
  // Include the .092m rack crown and room for chassis sticking out of shallow racks.
  return [
    ...room.racks.map(r => ({
      x:r.x, y:r.y, z:0, rotation:r.rotation,
      width: Math.max(r.width || .6, r.devices.length ? .54 : 0),
      depth: Math.max(r.depth || 1, r.devices.length ? .94 : 0),
      height:r.heightU * .05 + .092,
    })),
    ...(room.devices || []).map(d => ({
      x:d.x || 0, y:d.y || 0, z:d.z || 0, rotation:d.rotation || 0,
      width:d.width || d.assetModel.width || .6,
      depth:d.depth || d.assetModel.depth || .8,
      height:d.height || d.assetModel.height || (d.assetModel.heightU || 1) * .05,
    })),
  ];
}

export function isPose(p: unknown): p is Pose {
  if (!p || typeof p !== 'object') return false;
  const v = p as Pose;
  return [v.x,v.y,v.z,v.rotation].every(Number.isFinite) && v.rotation >= 0 && v.rotation < 360;
}

const rad = Math.PI / 180;
export function localXY(p: Pick<Pose,'x'|'y'>, base: Pose) {
  const c = Math.cos(base.rotation*rad), s = Math.sin(base.rotation*rad);
  return { x:(p.x-base.x)*c - (p.y-base.y)*s, y:(p.x-base.x)*s + (p.y-base.y)*c };
}
export function halfSize(a: Solid, angle: number) {
  const diff = (a.rotation-angle)*rad, c=Math.abs(Math.cos(diff)), s=Math.abs(Math.sin(diff));
  return { x:(a.width*c+a.depth*s)/2, y:(a.width*s+a.depth*c)/2 };
}
function separated(a: Solid, b: Solid) {
  const local = localXY(b,a), half = halfSize(b,a.rotation);
  return Math.abs(local.x) >= a.width/2 + half.x + .003 || Math.abs(local.y) >= a.depth/2 + half.y + .003;
}
function overlaps(a: Solid, b: Solid) {
  return a.z < b.z+b.height-1e-6 && b.z < a.z+a.height-1e-6 && !separated(a,b) && !separated(b,a);
}
export function fits(room: Layout, solids: Solid[], others: Snack[], pose: Pose) {
  if (!isPose(pose)) return false;
  const bag = { ...pose, ...packet };
  const half = halfSize(bag,0);
  return bag.x >= half.x && bag.x <= room.width-half.x && bag.y >= half.y && bag.y <= room.depth-half.y
    && bag.z >= 0 && bag.z+bag.height <= (room.height || 3)-.01
    && !solids.some(obstacle => overlaps(bag,obstacle))
    && !others.some(other => overlaps(bag,{ ...other, ...packet }));
}

export const snackPrefix = 'room.snacks.';
export function readSnacks(raw?: string): { revision:string; items:Snack[] } {
  if (raw) {
    try {
      const state = JSON.parse(raw);
      if (typeof state.revision === 'string' && Array.isArray(state.items)
        && state.items.every((s: Snack) => isPose(s) && typeof s.id === 'string')) return state;
    } catch { /* Ignore a malformed setting without blocking the room list. */ }
  }
  return { revision:'', items:[] };
}
