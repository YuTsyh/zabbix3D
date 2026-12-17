import { labelVisibility, packRows } from './NameplateLayout';
import { makeDrop,handPose,releaseSpin,resolveContact } from './snackPhysics';
import { test,expect } from 'vitest';
import { Ray, Vector3 } from 'three';
import { fits, roomSolids, packet, sceneBoxes, settleBags, bagBox } from '../../../../backend/src/utils/kuai';
import { locate, pickBag, visibleSnacks } from './snackMotion';
import type { RoomData } from './roomTypes';

const room:RoomData={id:'lab',name:'Room',width:5,depth:5,height:3,racks:[{
  id:'rack',name:'Rack',x:2,y:2,rotation:0,width:.6,depth:1,heightU:42,
  devices:[1,4].map(u=>({id:'dev'+u,name:'Test',uPosition:u,zabbixHostName:null,zabbixHostId:null,
    assetModel:{name:'Test',type:'SERVER',heightU:2,glbPath:null}}))
}]};
const obstacles=roomSolids(room);
const face=(height:number,side:number)=>new Ray(new Vector3(2,height,2+side*2),new Vector3(0,0,-side));
test('either rack face accepts exactly one free U and the bag can be grabbed again',()=>{
  for(const side of [1,-1]){
    const ray=face(.125,side);
    const {pose}=locate(ray,obstacles,0,8);
    expect(pose?.flat).toBe(true);
    expect(pose!.z).toBeCloseTo(.1035);
    expect(fits(room,obstacles,[],pose!)).toBe(true);
    const item={id:'bag',...pose!};
    expect(pickBag(ray,[item],obstacles)?.id).toBe('bag');
    expect(fits(room,obstacles,[item],pose!)).toBe(false);
  }
});
test('occupied U, out-of-room and stale positions never render through a device',()=>{
  for(const y of [.025,.075,.175,.225]){
    const top=locate(face(y,1),obstacles,0,0).pose!;
    expect(top.z).toBeCloseTo(y<.1 ? .101 : .251);
    const pose={x:2,y:2,z:y-.022,flat:true,rotation:0};
    expect(fits(room,obstacles,[],pose)).toBe(false);
    expect(visibleSnacks({...room,snacks:{revision:'x',items:[{id:'bag',...pose}]}})).toEqual([]);
  }
  expect(fits(room,obstacles,[],{x:-1,y:1,z:0,rotation:0})).toBe(false);
});
test('gravity targets the floor or the top surface and preserves drag rotation',()=>{
  for(const x of [2,4]){
    const ray=new Ray(new Vector3(x,4,2),new Vector3(0,-1,0));
    const {pose}=locate(ray,obstacles,14,14);
    expect(pose?.z).toBeCloseTo(x===2?2.192:0);
    expect(pose?.rotation).toBe(14);
    expect(pose?.flat).toBeUndefined();
  }
});

test('36 adjacent labels stay ordered without dropping rows',()=>{
  const rows=Array.from({length:36},(_,i)=>({y:200+i*9,h:i===19?32:17,top:0}));
  packRows(rows,680);
  for(let i=1;i<rows.length;i++){
    expect(rows[i].top-rows[i-1].top).toBeGreaterThanOrEqual((rows[i].h+rows[i-1].h)*.275-1e-6);
  }
});
test('a legacy floating packet lowers to the actual device below, without a shelf',()=>{
  const result=settleBags(room,[{id:'packet',x:2,y:2,z:1.5,rotation:0,flat:true}]);
  expect(result[0].z).toBeCloseTo(.25);
  expect(2*bagBox(result[0]).extent[1]).toBeCloseTo(packet.depth);
  expect(settleBags(room,result)).toEqual(result);
});
test('one active body topples on the floor, falls through open air and sleeps in a 1U gap',async()=>{
  const blocks=sceneBoxes(obstacles);
  for(const p of [{x:4,y:4,z:0},{x:2,y:2,z:1.2},{x:2,y:2,z:.103,flat:true}]){
    const start=handPose(room,blocks,{...p,rotation:0},0,0)!;
    const sim=await makeDrop(room,blocks,start,0);
    try{
      let frames=0,midway=false,step;
      do{
        step=sim.advance();frames++;
        const axis=Math.abs(step.pose?.q?.[0]??0);
        if(axis>.25 && axis<.57)midway=true;
      }while(!step.done && frames<361);
      expect(frames).toBeLessThan(360);
      expect(step.pose).toBeTruthy();
      if(!p.flat)expect(midway).toBe(true);
      const rest=step.pose!;
      expect(rest.z).toBeCloseTo(p.flat ? .1:p.x===4?0:.25,4);
      expect(bagBox(rest).extent[1]).toBeLessThan(.05);
      expect(fits(room,obstacles,[],rest)).toBe(true);
    }finally{sim.dispose()}
  }
});

test('standing and lying poses use actual clearance and continuous pointer height',()=>{
  const rack={...room.racks[0],devices:room.racks[0].devices.map((d,i)=>({...d,uPosition:i?7:1}))};
  const solids=roomSolids({...room,racks:[rack]});
  const low=locate(face(.17,1),solids,0,0).pose!;
  const high=locate(face(.18,1),solids,0,0).pose!;
  expect(high.z-low.z).toBeCloseTo(.01);
  expect(high.flat).toBeUndefined();
  const held=handPose(room,sceneBoxes(solids),high,0,0)!;
  expect(bagBox(held).extent[1]*2).toBeCloseTo(packet.depth);
});
test('a slight lateral rail contact resolves locally, deep overlap stays invalid',()=>{
  const blocks=sceneBoxes(obstacles);
  const p={x:2+.288-packet.width/2+.0007,y:2,z:.25,rotation:0};
  const fixed=resolveContact(room,blocks,p);
  expect(fixed).toBeTruthy();
  expect(fits(room,obstacles,[],fixed!)).toBe(true);
  expect(resolveContact(room,blocks,{...p,x:p.x+.03})).toBeNull();
});
test('steady releases can remain upright, taps may wobble and flicks can topple',async()=>{
  expect(releaseSpin(0,30,.2)).toBeLessThan(1);
  expect(releaseSpin(0,30,.9)).toBeGreaterThan(4);
  expect(releaseSpin(.8,700,.1)).toBeGreaterThan(4);
  const start=handPose(room,[],{x:4,y:4,z:0,rotation:39},0,0)!;
  const sim=await makeDrop(room,[],start,0,releaseSpin(0,500,.9));
  try{
    let step;
    do{step=sim.advance()}while(!step.done);
    expect(bagBox(step.pose!).axes[1][1]).toBeGreaterThan(.99);
  }finally{sim.dispose()}
});
test('rack labels ignore their own rails but never show through a nearer enclosure',()=>{
  const sight=labelVisibility(room);
  sight.update(new Vector3(2,1,4));
  const rear=new Vector3(2,1,.5);
  expect(sight.blocked('rear',rear)).toBe(true);
  expect(sight.blocked(sight.owner('dev1'),new Vector3(2,1,2.47))).toBe(false);
  sight.update(new Vector3(4.5,1,4));
  expect(sight.blocked('rear',rear)).toBe(false);
});

test('held releases are direction symmetric and a valid 1U placement excludes a second bag', () => {
  for (let i=0; i<=20; i++) {
    const swing = i/20;
    expect(releaseSpin(swing,500,0)).toEqual(releaseSpin(-swing,500,1));
    if (swing<=.3) expect(releaseSpin(swing,500,.9)).toBeLessThan(1);
    if (swing>=.4) expect(releaseSpin(swing,500,.1)).toBeGreaterThan(4);
    for (const side of [-1,1]) {
      const ray = face(.11+i*.001,side);
      const pose = locate(ray,obstacles,0,0).pose!;
      expect(fits(room,obstacles,[],pose)).toBe(true);
      expect(fits(room,obstacles,[{...pose,id:'one'}],pose)).toBe(false);
    }
  }
});
