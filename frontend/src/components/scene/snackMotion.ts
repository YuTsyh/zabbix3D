import * as THREE from 'three';
import { attitude, chassisSurfaces, bagBox, compressed, halfSize, packet, roomSolids, settleBags, sceneBoxes, intersects, inRoom, unit,
  type Obstacle, type Pose, type Snack, type Solid } from '../../../../backend/src/utils/kuai';
import type { RoomData } from './roomTypes';

const rad=Math.PI/180;
const norm=(deg:number)=>(deg%360+360)%360;
export function visibleSnacks(room: RoomData) {
  const solids = roomSolids(room);
  const staticBoxes=sceneBoxes(solids);
  return settleBags(room,room.snacks?.items??[]).filter(b=>{
    const shape=bagBox(b);
    if(!inRoom(room,shape)||staticBoxes.some(o=>intersects(shape,o)))return false;
    staticBoxes.push(shape);
    return true;
  });
}

function hitBox(ray:THREE.Ray,s:Solid){
  const local=ray.clone().applyMatrix4(new THREE.Matrix4().makeRotationY(-s.rotation*rad)
    .multiply(new THREE.Matrix4().makeTranslation(-s.x,-s.z,-s.y)));
  const hit=local.intersectBox(new THREE.Box3(new THREE.Vector3(-s.width/2,0,-s.depth/2),
    new THREE.Vector3(s.width/2,s.height,s.depth/2)),new THREE.Vector3());
  return hit && { point:hit, distance:local.origin.distanceTo(hit) };
}

export function pickBag(ray:THREE.Ray, bags:Snack[], solids:Obstacle[]) {
  let selected:Snack|undefined, distance=Infinity;
  const hit=(box:ReturnType<typeof bagBox>)=>{
    const local=ray.clone();
    const inv=new THREE.Quaternion(...box.q).invert();
    local.origin.sub(new THREE.Vector3(...box.center)).applyQuaternion(inv);
    local.direction.applyQuaternion(inv);
    const half=new THREE.Vector3(...box.half);
    const pt=local.intersectBox(new THREE.Box3(half.clone().negate(),half),new THREE.Vector3());
    return pt?local.origin.distanceTo(pt):Infinity;
  };
  for(const item of bags){
    const d=hit(bagBox(item));
    if(d<distance){distance=d;selected=item}
  }
  if(selected && !sceneBoxes(solids).some(box=>hit(box)<distance-.001))return selected;
}

function worldPoint(local:THREE.Vector3, s:Solid, rotation:number):Pose{
  const p=local.applyAxisAngle(new THREE.Vector3(0,1,0),s.rotation*rad);
  return {x:s.x+p.x,y:s.y+p.z,z:s.z+p.y,rotation:norm(rotation)};
}

// This is only an aim point. The simulation determines the actual resting surface.
export function locate(ray:THREE.Ray, solids:Obstacle[], yaw:number, twist:number) {
  let distance=Infinity, pose:Pose|null=null;
  const floor=ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),.01),new THREE.Vector3());
  if(floor) {
    distance=ray.origin.distanceTo(floor);
    pose={x:floor.x,y:floor.z,z:0,rotation:norm(yaw)};
  }
  for(const s of solids){
    const hit=hitBox(ray,s);
    if(!hit || hit.distance>=distance)continue;
    distance=hit.distance;
    const p=hit.point;
    const rack=s.rack;
    if(rack && p.y<rack.heightU*unit && Math.abs(Math.abs(p.z)-s.depth/2)<1e-5){
      const side=p.z<0?-1:1;
      const turn=s.rotation+(side<0?180:0)+THREE.MathUtils.clamp(twist,-12,12);
      const surfaces=chassisSurfaces(rack);
      // Continuous cursor height. Pointing at a server targets its top,
      // unless another chassis seals that face.
      const below=Math.max(0,...surfaces.filter(d=>d.bottom<=p.y).map(d=>d.top));
      const above=Math.min(rack.heightU*unit,...surfaces.filter(d=>d.bottom>p.y).map(d=>d.bottom));
      const gap=above-below;
      if(gap<compressed.height+.003){
        p.z=side*(s.depth/2+.17);
        pose=worldPoint(p,s,turn);
        continue;
      }
      const lying=gap<Math.hypot(packet.height,packet.depth)+.025;
      const squeeze=gap<packet.depth+.003;
      const half=halfSize({...s,...(lying?compressed:packet),rotation:turn},s.rotation);
      const limit=Math.max(0,rack.width/2-half.x-.028);
      const thickness=lying?(squeeze?compressed.height:packet.depth):packet.height;
      const height=THREE.MathUtils.clamp(p.y-thickness/2,below+.001,above-thickness-.002);
      const inset=lying?half.y+.012:.21;
      p.set(THREE.MathUtils.clamp(p.x,-limit,limit),height,side*Math.max(0,Math.min(.45,rack.depth/2)-inset));
      pose=worldPoint(p,s,turn);
      if(lying)pose.q=attitude({...pose,flat:true});
      if(squeeze)pose.flat=true;
    } else {
      const rotation=s.rotation+twist;
      const half=halfSize({...s,...packet,rotation},s.rotation);
      const dx=Math.max(0,s.width/2-half.x-.004), dy=Math.max(0,s.depth/2-half.y-.004);
      p.set(THREE.MathUtils.clamp(p.x,-dx,dx),s.height,THREE.MathUtils.clamp(p.z,-dy,dy));
      pose=worldPoint(p,s,rotation);
    }
  }
  return {pose};
}
