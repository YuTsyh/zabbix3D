import {createContext, useEffect, useRef} from 'react';
import type {CameraViewState as View} from '../scene/cameraTypes';
import type {RoomData} from '../scene/roomTypes';
import type {OperationRow, Operations} from '../../lib/operations';
import {splitHostIds} from '../../utils/hostIds';

export const ZabbixWeb = createContext<string | undefined>(undefined);
export function eventLink(web?:string, trigger?:string, event?:string) {
  if(web && trigger && event && /^\d+$/.test(trigger) && /^\d+$/.test(event))
    return web+'tr_events.php?triggerid='+trigger+'&eventid='+event;
}
export function parseView(raw:string|null): View | undefined {
  if(!raw || raw.length>128 || !/^-?\d+(?:\.\d+)?(,-?\d+(?:\.\d+)?){5}$/.test(raw)) return;
  const [x,y,z,a,b,c]=raw.split(',').map(Number);
  if([x,y,z,a,b,c].some(n=>Math.abs(n)>10000) || Math.hypot(x-a,y-b,z-c)<.01) return;
  return {position:[x,y,z],target:[a,b,c]};
}
export function serialize(view:View) {
  return [...view.position,...view.target].map(n=>Number(n.toFixed(4))).join(',');
}
export function resolveView(hash:string,rooms:RoomData[],operations:Operations) {
  const q=new URLSearchParams(hash.slice(1));
  const id=q.get('device'), host=q.get('host');
  const matches=host ? operations.inventory.filter(r=>splitHostIds(r.device.zabbixHostId).includes(host)) : [];
  const row=id ? operations.byId.get(id) : matches.length===1 ? matches[0] : undefined;
  const room=row?.room ?? rooms.find(r=>r.id===q.get('room'));
  if(!room || ((id||host) && !row)) return;
  return {row,room,view:parseView(q.get('view'))};
}
export function useViewLinks(rooms:RoomData[],operations:Operations,visit:(row:OperationRow|undefined,room:RoomData,view?:View)=>void,missing:()=>void){
  const last=useRef('');
  useEffect(()=>{
    if(!rooms.length)return;
    function apply(){
      const hash=window.location.hash;
      if(last.current===hash)return;
      last.current=hash;
      if(!/^#(device|host|room)=/.test(hash))return;
      const target=resolveView(hash,rooms,operations);
      if(target)visit(target.row,target.room,target.view);
      else missing();
    }
    apply();
    window.addEventListener('hashchange',apply);
    return ()=>window.removeEventListener('hashchange',apply);
  },[rooms,operations,visit,missing]);
}

export function preset(room:RoomData,row:OperationRow|undefined,index:number,base:View):View {
  const [x,y,z]=base.target;
  const distance=Math.hypot(...base.position.map((p,i)=>p-base.target[i]));
  const yaw=(row?.rack?.rotation ?? row?.device.rotation ?? 0)*Math.PI/180+index*Math.PI;
  return {target:base.target, position:index===2
    ? [x,y+Math.max(distance,row?1:room.height??3),z+.001]
    : [x+distance*Math.sin(yaw),y+.12,z+distance*Math.cos(yaw)]};
}

export const ActiveAlerts=createContext<Operations | undefined>(undefined);
