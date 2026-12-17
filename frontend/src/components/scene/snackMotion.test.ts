import { test,expect } from 'vitest';
import { Ray, Vector3 } from 'three';
import { fits, roomSolids, slotAt } from '../../../../backend/src/utils/kuai';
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
    const {pose,u}=locate(ray,obstacles,0,8);
    expect(u).toBe(3);
    expect(pose?.flat).toBe(true);
    expect(slotAt(obstacles[0],pose!)).toBe(3);
    expect(fits(room,obstacles,[],pose!)).toBe(true);
    const item={id:'bag',...pose!};
    expect(pickBag(ray,[item],obstacles)?.id).toBe('bag');
    expect(fits(room,obstacles,[item],pose!)).toBe(false);
  }
});
test('occupied U, out-of-room and stale positions never render through a device',()=>{
  for(const y of [.025,.075,.175,.225]){
    const pose=locate(face(y,1),obstacles,0,0).pose!;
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
