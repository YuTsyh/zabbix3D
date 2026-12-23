import {test,expect} from 'vitest';
import {Group, PerspectiveCamera, Vector3} from 'three';
import {createLabelLayout, labelVisibility, maskHeight} from './NameplateLayout';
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


test('static label frames agree with fresh projection after camera, layout, size and drag changes', () => {
  const camera = new PerspectiveCamera(45, 1.6, .01, 500);
  const layout = createLabelLayout(room);
  const groups = room.racks.flatMap(r => r.devices.map(d => {
    const parent = new Group(), group = new Group();
    parent.position.set(r.x, d.uPosition! * .05, r.y + .474);
    parent.add(group);
    return { group, cabinet: d.id, aspect: 3.4, width: .46, height: .09, rank: 0 };
  }));
  const remove = groups.map(g => layout.add(g));
  const size = {width: 1280, height: 800};
  const snapshot = () => groups.map(({group:g}) => [g.visible, ...(g.visible ? [...g.scale, ...g.position] : [])]);
  const times = [], cached = [];
  for (let i=0; i<16; i++) {
    camera.position.set(4+i*.5, 3, 18);
    camera.lookAt(7, 1, 10);
    camera.updateMatrixWorld();
    const changed = layout.update(camera, size);
    expect(changed).toBe(true);
    // Same camera and data. Force the previous per-frame work for comparison.
    const t = performance.now();
    layout.update(camera, size, true);
    times.push(performance.now()-t);
    layout.update(camera, size);
    const visible = snapshot();
    expect(visible.some(row => row[0])).toBe(true);
    const start = performance.now();
    for (let j=0; j<100; j++) if (layout.update(camera, size)) throw Error('recomputed static layout');
    cached.push((performance.now() - start)/100);
    expect(snapshot()).toEqual(visible);
    const fresh = createLabelLayout(room);
    groups.forEach(g => fresh.add(g));
    fresh.update(camera, size);
    expect(snapshot()).toEqual(visible);
  }
  console.info('1000 label layout median ms, forced and cached',
    ...[times,cached].map(a => a.sort((a,b)=>a-b)[8].toFixed(5)));
  size.height = 540;
  expect(layout.update(camera,size)).toBe(true);
  camera.zoom = 1.1;
  camera.updateProjectionMatrix();
  expect(layout.update(camera,size)).toBe(true);
  const moving = groups.find(g => g.group.visible)!;
  moving.group.parent!.position.y = 100;
  expect(layout.update(camera,size,true)).toBe(true);
  expect(moving.group.visible).toBe(false);
  remove[0]();
  expect(layout.update(camera,size)).toBe(true);
});

test('dense rooms bound mask uploads by rendered pixel density without reducing display size',()=>{
  const count=createLabelLayout(room).deviceCount;
  expect(count).toBe(1000);
  expect(maskHeight(40,1)).toBe(168);
  expect(maskHeight(count,1)).toBe(42);
  expect(maskHeight(count,1.5)).toBe(63);
  expect(maskHeight(count,2)).toBe(84);
});

test('free rack ranges include both boundaries and never bridge an installed device', () => {
  const rack = room.racks[0];
  const ops = buildOperations([room], 0, 30, {});
  const inspect = (devices: typeof rack.devices) =>
    capacity({ ...rack, heightU: 10, devices }, occupiedPorts([]), ops, 30);
  expect(inspect([]).gaps).toEqual([{ start: 1, end: 10, size: 10 }]);
  expect(inspect(rack.devices.slice(0, 5)).gaps).toEqual([]);
  expect(inspect([{ ...rack.devices[0], uPosition: 2 }, rack.devices[3]])).toMatchObject({
    free: 6, largest: 3,
    gaps: [{ start: 1, end: 1, size: 1 }, { start: 4, end: 6, size: 3 }, { start: 9, end: 10, size: 2 }],
  });
});

test('pan preserves label size, font levels invalidate once and zoom stays capped',()=>{
  const size={width:1280,height:800};
  const camera=new PerspectiveCamera(45,1.6,.01,50);
  const layout=createLabelLayout({id:'r',name:'Lab',width:8,depth:8,racks:[]});
  const parent=new Group(),group=new Group();
  parent.add(group);
  layout.add({group,cabinet:'a',aspect:3.2,height:.09,width:.6,rank:0});
  const cssHeight=()=>{
    const center=group.getWorldPosition(new Vector3()).applyMatrix4(camera.matrixWorldInverse);
    return group.scale.y * size.height * camera.projectionMatrix.elements[5] / (-2*center.z);
  };
  camera.position.z=3.2;
  layout.update(camera,size);
  const before=cssHeight();
  camera.lookAt(1.55,0,0);
  layout.update(camera,size);
  expect(group.visible).toBe(true);
  expect(cssHeight()).toBeCloseTo(before,5);
  layout.setFontScale(2);
  expect(layout.update(camera,size)).toBe(true);
  expect(cssHeight()).toBeCloseTo(before*1.1,5);
  expect(layout.update(camera,size)).toBe(false);
  layout.setFontScale(3);
  layout.update(camera,size);
  expect(cssHeight()).toBeCloseTo(before*1.2,5);
  camera.position.z=.7;
  camera.lookAt(0,0,0);
  layout.update(camera,size);
  expect(cssHeight()).toBeCloseTo(42);
  expect(group.scale.x/group.scale.y).toBeCloseTo(3.2);
});

test('dense 1U stacks keep all neighbours, including a neighbour crossing the frame edge',()=>{
  const size={width:1000,height:700};
  const camera=new PerspectiveCamera(45,10/7,.01,40);
  camera.position.z=3;
  const layout=createLabelLayout({id:'r',name:'Lab',width:8,depth:8,racks:[]});
  const groups=Array.from({length:30},(_,i)=>{
    const parent=new Group(),group=new Group();
    parent.position.y=i*.04445;
    parent.add(group);
    layout.add({group,cabinet:'a',aspect:4,height:.09,width:.5,rank:0});
    return group;
  });
  layout.setFontScale(3);
  camera.position.y=.65;
  layout.update(camera,size);
  expect(groups.every(g=>g.visible)).toBe(true);
  for(let i=1;i<groups.length;i++) {
    const y=(g:Group)=>g.getWorldPosition(new Vector3()).y;
    expect(y(groups[i])-y(groups[i-1])).toBeGreaterThanOrEqual((groups[i].scale.y+groups[i-1].scale.y)*.275-1e-7);
  }
  const edge=29*.04445-3*Math.tan(Math.PI/8);
  camera.position.y=edge+.0001; layout.update(camera,size);
  const before=groups[28].scale.y;
  camera.position.y=edge-.0001; layout.update(camera,size);
  expect(groups[29].visible).toBe(false);
  expect(groups[28].scale.y).toBeCloseTo(before,5);
});
