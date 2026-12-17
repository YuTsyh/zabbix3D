// Shared by the room API and the placement preview. Metres, Z up, yaw in degrees.
export interface Pose { x: number; y: number; z: number; rotation: number; flat?: boolean }
export type Snack = Pose & { id: string };
export type Solid = Pose & { width: number; depth: number; height: number };
export const packet = { width: .19, depth: .086, height: .255 };
export const unit = .05;
// A flexible bag settles into a shallow tray, leaving clearance to the next U.
export const compressed = { width: packet.width, depth: packet.height, height: .043 };
export const bodyOf = (pose:Pose):Solid => ({ ...pose, ...(pose.flat ? compressed : packet) });
type Device = {
  x?: number|null; y?: number|null; z?: number|null; rotation?: number|null;
  width?: number|null; depth?: number|null; height?: number|null;
  assetModel: { width?: number; depth?: number; height?: number; heightU: number };
};
type Rack = { x:number; y:number; width:number; depth:number; heightU:number; rotation:number;
  devices:{ uPosition:number|null; assetModel:{heightU:number} }[] };
type Layout = {
  width: number; depth: number; height?: number;
  racks: Rack[];
  devices?: Device[];
};

export type Obstacle = Solid & { rack?:Rack };
export function roomSolids(room: Layout): Obstacle[] {
  // Include the .092m rack crown and room for chassis sticking out of shallow racks.
  return [
    ...room.racks.map(r => ({
      x:r.x, y:r.y, z:0, rotation:r.rotation, rack:r,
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
  return (v.flat === undefined || typeof v.flat === 'boolean') && [v.x,v.y,v.z,v.rotation].every(Number.isFinite) && v.rotation >= 0 && v.rotation < 360;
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
// Only exempt the one cabinet fully containing a flat bag in an empty U.
// A rack remains a solid obstacle for every other placement.
export function slotAt(s: Obstacle, pose: Pose): number | null {
  const rack=s.rack;
  if (!rack || !pose.flat) return null;
  const u=Math.round(pose.z/unit)+1;
  if (u<1 || u>rack.heightU || Math.abs(pose.z-((u-1)*unit+.003))>1e-5) return null;
  const center=localXY(pose,s), half=halfSize(bodyOf(pose),s.rotation);
  if (Math.abs(center.x)+half.x>rack.width/2-.03 || Math.abs(center.y)+half.y>rack.depth/2-.006) return null;
  if (rack.devices.some(d => u>=(d.uPosition??1) && u<(d.uPosition??1)+(d.assetModel.heightU || 1))) return null;
  return u;
}
export function fits(room: Layout, solids: Obstacle[], others: Snack[], pose: Pose) {
  if (!isPose(pose)) return false;
  const bag = bodyOf(pose);
  const host = pose.flat ? solids.find(s=>slotAt(s,pose)!==null) : undefined;
  if (pose.flat && !host) return false;
  const half = halfSize(bag,0);
  return bag.x >= half.x && bag.x <= room.width-half.x && bag.y >= half.y && bag.y <= room.depth-half.y
    && bag.z >= 0 && bag.z+bag.height <= (room.height || 3)-.01
    && !solids.some(obstacle => obstacle!==host && overlaps(bag,obstacle))
    && !others.some(other => overlaps(bag,bodyOf(other)));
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
