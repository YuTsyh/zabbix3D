import * as THREE from 'three';
import { bagBox, compressed, halfSize, packet, roomSolids, settleBags, sceneBoxes, intersects, inRoom, unit,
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

function worldPoint(local:THREE.Vector3, s:Solid, rotation:number, flat=false):Pose{
  const p=local.applyAxisAngle(new THREE.Vector3(0,1,0),s.rotation*rad);
  return {x:s.x+p.x,y:s.y+p.z,z:s.z+p.y,rotation:norm(rotation),...(flat?{flat:true}:{})};
}

// This is only an aim point. The simulation determines the actual resting surface.
export function locate(ray:THREE.Ray, solids:Obstacle[], yaw:number, twist:number) {
  let distance=Infinity, pose:Pose|null=null, u=0;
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
    const flat=!!s.rack && p.y<s.rack.heightU*unit && Math.abs(Math.abs(p.z)-s.depth/2)<1e-5;
    if(flat){
      u=Math.floor(p.y/unit)+1;
      const side=p.z<0?-1:1;
      const turn=s.rotation+(side<0?180:0)+THREE.MathUtils.clamp(twist,-12,12);
      const half=halfSize({...s,...compressed,rotation:turn},s.rotation);
      const limit=Math.max(0,s.rack!.width/2-half.x-.034);
      p.set(THREE.MathUtils.clamp(p.x,-limit,limit),(u-1)*unit+.003,side*(Math.min(.45,s.rack!.depth/2)-half.y-.006));
      const blocked=s.rack!.devices.some(d=>u>=(d.uPosition??1) && u<(d.uPosition??1)+d.assetModel.heightU);
      if(blocked){
        // A closed face is an obstacle: let go in front of it, not inside it.
        p.z=side*(s.depth/2+.17);
        pose=worldPoint(p,s,turn);
        u=0;
      }else{
        // Enter narrow gaps edge-on. In an open bay leave the packet free
        // to swing, turn and fall onto the first device under the pointer.
        const below=Math.max(0,...s.rack!.devices.map(d=>(d.uPosition??1)-1+d.assetModel.heightU).filter(end=>end<u));
        const above=Math.min(s.rack!.heightU,...s.rack!.devices.map(d=>(d.uPosition??1)-1).filter(start=>start>=u));
        if((above-below)*unit>.4){
          p.y=THREE.MathUtils.clamp(p.y-.12,below*unit,above*unit-.37);
          p.z=side*(Math.min(.45,s.rack!.depth/2)-.21);
          pose=worldPoint(p,s,turn);
        }else pose=worldPoint(p,s,turn,true);
      }
    } else {
      u=0;
      const rotation=s.rotation+twist;
      const half=halfSize({...s,...packet,rotation},s.rotation);
      const dx=Math.max(0,s.width/2-half.x-.004), dy=Math.max(0,s.depth/2-half.y-.004);
      p.set(THREE.MathUtils.clamp(p.x,-dx,dx),s.height,THREE.MathUtils.clamp(p.z,-dy,dy));
      pose=worldPoint(p,s,rotation);
    }
  }
  return {pose,u};
}
