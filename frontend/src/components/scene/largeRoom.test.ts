import {test,expect} from 'vitest';
import {Vector3} from 'three';
import {labelVisibility} from './NameplateLayout';
import type {RoomData} from './roomTypes';
import {buildOperations} from '../../lib/operations';
import {buildGraph,impact,sharedPeers} from '../../lib/connectionGraph';
import {capacity} from '../dashboard/capacity';
import {occupiedPorts} from '../../lib/devicePorts';

const room:RoomData={id:'lab',name:'Lab',width:17,depth:20,height:4,
  racks:Array.from({length:50},(_,i)=>({
    id:'r'+i,name:'Rack '+i,x:1+1.35*(i%10),y:1+Math.floor(i/10)*3,rotation:0,width:.6,depth:1,heightU:42,
    devices:Array.from({length:20},(_,j)=>({id:String(20*i+j),name:'Server '+(20*i+j),uPosition:1+2*j,
      zabbixHostName:null,zabbixHostId:null,
      assetModel:{name:'Host',type:'SERVER',heightU:2,glbPath:null,networkPorts:4}}))
  }))};

test('50 racks, 1000 assets and 2000 cables retain correct ports, capacity and shared neighbours',()=>{
  const wires=Array.from({length:2000},(_,i)=>({sourceDeviceId:String(i%1000),targetDeviceId:String((i+(i<1000?1:20))%1000),
    sourcePort:i<1000?'Port 1':'Port 3',targetPort:i<1000?'Port 2':'Port 4'}));
  const graph=buildGraph(wires),ops=buildOperations([room],0,30,{});
  expect(ops.byId.size).toBe(1000);
  expect(graph.size).toBe(1000);
  expect(impact(graph,'0').segments[0]).toHaveLength(999);
  expect(sharedPeers(graph,new Set(['0','2'])).map(g=>g.id)).toEqual(['1']);
  expect(capacity(room.racks[0],occupiedPorts(wires),ops,30)).toMatchObject({used:40,free:2,largest:2,start:41,connected:80});
});

test('measure visibility of 1000 moving sight lines',()=>{
  const sight=labelVisibility(room);
  const targets=room.racks.flatMap(r=>r.devices.map(d=>({id:r.id,p:new Vector3(r.x,d.uPosition!*.05,r.y+.5)})));
  const runs:number[]=[];
  let visible=0;
  for(let i=0;i<36;i++){
    const start=performance.now();
    sight.update(new Vector3(2+i*.32,2,16));
    for(const t of targets)if(!sight.blocked(t.id,t.p))visible++;
    if(i>=6)runs.push(performance.now()-start);
  }
  expect(visible).toBe(8740);
  console.info('visibility median ms',runs.sort((a,b)=>a-b)[15].toFixed(3),'visible',visible);
});
