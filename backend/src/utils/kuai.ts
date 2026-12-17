// Shared by the room API and the placement preview. Metres, Z up, yaw in degrees.
export interface Pose { x: number; y: number; z: number; rotation: number; flat?: boolean; q?:Quaternion }
export type Snack = Pose & { id: string };
export type Solid = Pose & { width: number; depth: number; height: number };
export const packet = { width: .19, depth: .086, height: .255 };
export const unit = .05;
// A flexible bag can flatten in a narrow opening.
export const compressed = { width: packet.width, depth: packet.height, height: .043 };

type Device = {
  x?: number|null; y?: number|null; z?: number|null; rotation?: number|null;
  width?: number|null; depth?: number|null; height?: number|null;
  assetModel: { width?: number; depth?: number; height?: number; heightU: number };
};
type Rack = { x:number; y:number; width:number; depth:number; heightU:number; rotation:number;
  devices:{ uPosition:number|null; assetModel:{heightU:number} }[] };
export type Layout = {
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
  if(v.q!==undefined && (!Array.isArray(v.q) || v.q.length!==4 || !v.q.every(Number.isFinite)
    || Math.abs(Math.hypot(...v.q)-1)>1e-5))return false;
  return (v.flat === undefined || typeof v.flat === 'boolean') && [v.x,v.y,v.z,v.rotation].every(Number.isFinite) && v.rotation >= 0 && v.rotation < 360;
}

export type Vec=[number,number,number];
export type Quaternion=[number,number,number,number];
const rad=Math.PI/180;
export function localXY(p: Pick<Pose,'x'|'y'>, base: Pose) {
  const c = Math.cos(base.rotation*rad), s = Math.sin(base.rotation*rad);
  return { x:(p.x-base.x)*c - (p.y-base.y)*s, y:(p.x-base.x)*s + (p.y-base.y)*c };
}
export function halfSize(a: Solid, angle: number) {
  const diff = (a.rotation-angle)*rad, c=Math.abs(Math.cos(diff)), s=Math.abs(Math.sin(diff));
  return { x:(a.width*c+a.depth*s)/2, y:(a.width*s+a.depth*c)/2 };
}

// Render and simulate in Y-up coordinates. Storage uses z for the lowest
// point of the packet. Old records with only yaw / flat remain readable.
export function attitude(p:Pose):Quaternion {
  if(p.q)return p.q;
  const a=p.rotation*rad/2, c=Math.cos(a), s=Math.sin(a), k=Math.SQRT1_2;
  return p.flat?[-k*c,k*s,k*s,k*c]:[0,s,0,c];
}
export interface Box {
  center:Vec; half:Vec; q:Quaternion; axes:Vec[]; extent:Vec;
  device?:boolean;
}
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a:Vec,b:Vec):Vec=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function box(p:Pose,half:Vec,device=false):Box {
  const q=attitude(p),[x,y,z,w]=q;
  const axes:Vec[]=[
    [1-2*(y*y+z*z),2*(x*y+z*w),2*(x*z-y*w)],
    [2*(x*y-z*w),1-2*(x*x+z*z),2*(y*z+x*w)],
    [2*(x*z+y*w),2*(y*z-x*w),1-2*(x*x+y*y)]
  ];
  const extent=[0,1,2].map(i=>Math.abs(axes[0][i])*half[0]+Math.abs(axes[1][i])*half[1]+Math.abs(axes[2][i])*half[2]) as Vec;
  return {center:[p.x,p.z+extent[1],p.y],half,q,axes,extent,device};
}
export const bagBox=(p:Pose)=>box(p,[packet.width/2,packet.height/2,(p.flat?compressed.height:packet.depth)/2]);
export function bodyOf(p:Pose):Solid {
  const [x,y,z]=bagBox(p).extent;
  return {...p,rotation:0,width:2*x,height:2*y,depth:2*z};
}
// The same chassis faces drive pointer aiming, physics and server validation.
export function chassisSurfaces(r:Rack) {
  return r.devices.map(d=>{
    const bottom=((d.uPosition??1)-1)*unit;
    return {bottom,top:bottom+(d.assetModel.heightU||1)*unit};
  });
}
export function sceneBoxes(solids:Obstacle[]) {
  const result:Box[]=[];
  for(const s of solids){
    const r=s.rack;
    if(!r){result.push(box(s,[s.width/2,s.height/2,s.depth/2],true));continue;}
    const height=r.heightU*unit;
    result.push(box({...s,z:height},[r.width/2,.046,r.depth/2]));
    // Only the enclosure sides, crown and actual equipment are solid.
    // Empty U positions have no shelf.
    for(const sign of [-1,1]){
      const offset=sign*(r.width/2-.006);
      result.push(box({...s,x:r.x+offset*Math.cos(r.rotation*rad),y:r.y-offset*Math.sin(r.rotation*rad)},
        [.006,height/2,r.depth/2]));
    }
    for(const {bottom,top} of chassisSurfaces(r))result.push(box({...s,z:bottom},
      [.27,(top-bottom)/2,.45],true));
  }
  return result;
}
function radius(b:Box,n:Vec) {
  return b.half[0]*Math.abs(dot(b.axes[0],n))+b.half[1]*Math.abs(dot(b.axes[1],n))+b.half[2]*Math.abs(dot(b.axes[2],n));
}
// Sweep A vertically against B. The intersection of the 15 SAT intervals
// gives the range of bottom elevations at which the two boxes would overlap.
function interval(a:Box,b:Box){
  const dx=a.center[0]-b.center[0], dz=a.center[2]-b.center[2];
  if(Math.abs(dx)>=a.extent[0]+b.extent[0] || Math.abs(dz)>=a.extent[2]+b.extent[2])return;
  let lo=-Infinity,hi=Infinity;
  const axes=[...a.axes,...b.axes];
  for(const v of a.axes)for(const u of b.axes)axes.push(cross(v,u));
  for(const n of axes){
    if(dot(n,n)<1e-12)continue;
    const r=radius(a,n)+radius(b,n),d=dx*n[0]+dz*n[2];
    if(Math.abs(n[1])<1e-7){if(Math.abs(d)>=r-1e-7)return;continue}
    const mid=b.center[1]-a.extent[1]-d/n[1], span=r/Math.abs(n[1]);
    lo=Math.max(lo,mid-span);hi=Math.min(hi,mid+span);
    if(lo>=hi)return;
  }
  return {lo,hi};
}
export function intersects(a:Box,b:Box,tolerance=.0001){
  const hit=interval(a,b),z=a.center[1]-a.extent[1];
  return !!hit && z>hit.lo+tolerance && z<hit.hi-tolerance;
}
export function inRoom(room:Layout,bag:Box,tol=.00001){
  const [x,y,z]=bag.center,[w,h,d]=bag.extent;
  return x>=w-tol && x<=room.width-w+tol && z>=d-tol && z<=room.depth-d+tol &&
    y>=h-tol && y+h<=(room.height||3)+tol;
}
export function fits(room:Layout,solids:Obstacle[],others:Snack[],pose:Pose) {
  if(!isPose(pose))return false;
  const bag=bagBox(pose);
  return inRoom(room,bag) && !sceneBoxes(solids).some(b=>intersects(bag,b))
    && !others.some(other=>intersects(bag,bagBox(other)));
}

// Final authority on the server. Snap sub-millimetre solver drift to the
// supporting face and lower unsupported records instead of suspending them.
export function supported<T extends Pose>(room:Layout,blocks:Box[],pose:T,tol=.0001):T|null {
  const bag=bagBox(pose);
  if(!inRoom(room,bag,tol))return null;
  let bottom=0;
  for(const obstacle of blocks){
    const band=interval(bag,obstacle);
    if(!band || pose.z<=band.lo+tol)continue;
    if(pose.z<band.hi-tol)return null;
    bottom=Math.max(bottom,band.hi);
  }
  const next={...pose,z:bottom};
  const target=bagBox(next);
  if(!inRoom(room,target) || blocks.some(b=>intersects(target,b)))return null;
  return next;
}
export function settleBags(room:Layout,items:Snack[],removeConflicts=false) {
  const blocks=sceneBoxes(roomSolids(room));
  const result=new Map<string,Snack>();
  const ordered=[...items].sort((a,b)=>a.z-b.z);
  for(const [i,item] of ordered.entries()){
    let next=supported(room,blocks,item);
    // Restore old squeezed packets where there is headroom. Preserve the
    // lying orientation even for legacy records without a quaternion.
    if(next?.flat){
      const full={...next,q:attitude(next)};
      delete full.flat;
      const shape=bagBox(full);
      if(inRoom(room,shape) && !blocks.some(b=>intersects(shape,b)) &&
        !ordered.slice(i+1).some(other=>intersects(shape,bagBox(other))))next=full;
    }
    if(next){result.set(item.id,next);blocks.push(bagBox(next))}
    else if(!removeConflicts || !blocks.some(b=>b.device && intersects(bagBox(item),b)))result.set(item.id,item);
  }
  return items.flatMap(s=>result.get(s.id)??[]);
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
