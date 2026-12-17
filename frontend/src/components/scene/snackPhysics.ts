import * as THREE from 'three';
import { bagBox, inRoom, intersects, supported, type Pose, type Layout, type Box, type Quaternion } from '../../../../backend/src/utils/kuai';

// The WebAssembly engine is a separate chunk. A read-only visit never loads it.
async function load(){
  const engine=await import('@dimforge/rapier3d-compat');
  await engine.init();
  return engine;
}
let loader:ReturnType<typeof load>|undefined;
export const warmPhysics=()=>loader??=load().catch(error=>{loader=undefined;throw error});

const angle=(pose:Pose,pitch:number,roll:number):Quaternion=>
  new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch,pose.rotation*Math.PI/180,roll,'YXZ')).toArray();

// Bind the hand to the top of the bag, with the centre of mass trailing.
// Move towards a reachable position when the aim hits a chassis or wall.
export function handPose(room:Layout,blocks:Box[],target:Pose,tilt:number,lean:number){
  const lying=!!target.flat || !!target.q;
  for(const f of [1,.45,0]){
    const pose={...target,q:angle(target,lying ? -Math.PI/2 : tilt*f,lying ? 0 : lean*f)};
    const box=bagBox(pose);
    const maxZ=(room.height??3)-2*box.extent[1];
    if(maxZ<0)continue;
    pose.x=THREE.MathUtils.clamp(target.x,box.extent[0]+.001,room.width-box.extent[0]-.001);
    pose.y=THREE.MathUtils.clamp(target.y,box.extent[2]+.001,room.depth-box.extent[2]-.001);
    for(const lift of lying?[0,.002]:[.09,.04,.002,.18,.28,0]){
      pose.z=Math.min(maxZ,target.z+lift);
      const held=bagBox(pose);
      if(inRoom(room,held) && !blocks.some(o=>intersects(held,o)))return pose;
    }
  }
  return null;
}

const stepTime=1/120;
// Slow, deliberate releases are steady. A quick tap gives the flexible
// packet a varying initial wobble. Never force the final orientation.
export function releaseSpin(swing:number,heldMs:number,sample=Math.random()){
  const speed=Math.abs(swing);
  if(speed>.32)return 3.8+speed;
  return heldMs>=350 || sample<.35 ? .45+speed : 4.6+speed;
}

// Rapier permits small contact overlap. A millimetre against a nearly
// vertical rail can correspond to a very large *vertical* correction.
// Try nearby horizontal separation, always rechecking the exact shapes.
export function resolveContact(room:Layout,blocks:Box[],pose:Pose) {
  const supportedHere=(p:Pose)=>{
    const result=supported(room,blocks,p,.004);
    return result && Math.abs(result.z-pose.z)<.012 ? result : null;
  };
  const exact=supportedHere(pose);
  if(exact)return exact;
  const box=bagBox(pose);
  const contacts=blocks.filter(b=>intersects(box,b,0));
  const axes=contacts.flatMap(b=>[b.axes[0],b.axes[2]]);
  axes.push(...box.axes);
  for(const dist of [.0005,.0015,.003,.005]){
    for(const [x,,z] of axes){
      const norm=Math.hypot(x,z);
      if(norm<.01)continue;
      for(const dir of [1,-1]){
        const shift=dir*dist/norm;
        const fixed=supportedHere({...pose,x:pose.x+x*shift,y:pose.y+z*shift});
        if(fixed)return fixed;
      }
    }
  }
  return null;
}

export async function makeDrop(room:Layout,blocks:Box[],pose:Pose,swing:number,spin=4.6) {
  const R=await warmPhysics();
  const world=new R.World({x:0,y:-9.81,z:0});
  world.timestep=stepTime;
  const w=room.width,d=room.depth,h=room.height??3;
  const solid=(x:number,y:number,z:number,a:number,b:number,c:number,q?:Quaternion)=>{
    const shape=R.ColliderDesc.cuboid(a,b,c).setTranslation(x,y,z).setFriction(.68);
    if(q)shape.setRotation({x:q[0],y:q[1],z:q[2],w:q[3]});
    world.createCollider(shape);
  };
  solid(w/2,-.05,d/2,w/2,.05,d/2);
  solid(w/2,h+.05,d/2,w/2,.05,d/2);
  for(const x of [-.05,w+.05])solid(x,h/2,d/2,.05,h/2,d/2);
  for(const z of [-.05,d+.05])solid(w/2,h/2,z,w/2,h/2,.05);
  for(const b of blocks)solid(...b.center,...b.half,b.q);

  const {center,half,q}=bagBox(pose);
  const a=pose.rotation*Math.PI/180;
  const body=world.createRigidBody(R.RigidBodyDesc.dynamic()
    .setTranslation(...center).setRotation({x:q[0],y:q[1],z:q[2],w:q[3]})
    .setLinearDamping(.55).setAngularDamping(1.9).setCcdEnabled(true));
  world.createCollider(R.ColliderDesc.cuboid(...half).setMass(.052).setFriction(.68).setRestitution(.075),body);
  if(Math.abs(bagBox(pose).axes[1][1])>.01){
    body.setLinvel({x:swing*.15*Math.cos(a),y:0,z:-swing*.15*Math.sin(a)},true);
    body.setAngvel({x:-spin*Math.cos(a),y:swing*1.1,z:spin*Math.sin(a)+swing*2},true);
  }
  let quiet=0,ticks=0;
  function advance(){
    world.step();
    const p=body.translation(),r=body.rotation(),v=body.linvel(),av=body.angvel();
    const quat=new THREE.Quaternion(r.x,r.y,r.z,r.w).normalize();
    const next:Pose={...pose,x:p.x,y:p.z,q:quat.toArray()};
    next.z=p.y-bagBox(next).extent[1];
    const slow=Math.hypot(v.x,v.y,v.z)<.024 && Math.hypot(av.x,av.y,av.z)<.17;
    quiet=slow?quiet+1:0;
    ticks++;
    const done=body.isSleeping() || quiet>18 || ticks>=360;
    if(!done)return {pose:next,done:false};
    // Small solver tolerances are removed once, never integrated while idle.
    const box=bagBox(next);
    next.x=THREE.MathUtils.clamp(next.x,box.extent[0],w-box.extent[0]);
    next.y=THREE.MathUtils.clamp(next.y,box.extent[2],d-box.extent[2]);
    const resting=resolveContact(room,blocks,next);
    return {pose:resting,done:true};
  }
  return {advance,stepTime,dispose:()=>world.free()};
}
