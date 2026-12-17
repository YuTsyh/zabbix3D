import { expect, test } from 'vitest';
import { Group, PerspectiveCamera, Vector3 } from 'three';
import { acceptGestureDevicePick } from '../../lib/selectionGesture';
import { mergeSelectedDeviceFromRooms } from '../../lib/selectionSync';
import { buildCableControlPoints, roundCableCorners } from '../../lib/cableGeometry';
import { buildGraph, impact, sharedPeers } from '../../lib/connectionGraph';
import { tracePowerUpstream, traceNetworkNeighbors } from '../../lib/topology';
import { fitCable, fitRoom } from './cameraTypes';
import { motionKind } from '../guide/NavigationPractice';
import { navigationPose } from '../guide/spotlightTypes';
import { createLabelLayout, packRows } from './NameplateLayout';

test('all five-hit gestures lock the first ID through refreshes, reordering and disappearance', () => {
  const devices = ['a','b','c'].map(id => ({id, status:'OK', metrics:{cpu:0}}));
  for (let n=0; n<3**5; n++) {
    let lock: string | null = null;
    const first = devices[n%3];
    for (let i=0; i<5; i++) {
      const hit = devices[Math.floor(n/3**i)%3];
      const pick = acceptGestureDevicePick(lock,hit.id);
      expect(pick.accept).toBe(hit.id===first.id);
      lock = pick.nextLockedId;
      expect(lock).toBe(first.id);
      const others = devices.filter(d=>d!==first);
      const room = {id:'room', devices:others, racks:[{devices:[first]}]};
      const prev = {id:lock, metrics:{itemsSkipped:i, cpu:92}};
      expect(mergeSelectedDeviceFromRooms(prev,[room])).toMatchObject({
        id:first.id, metrics:{cpu:0,itemsSkipped:i},
      });
      expect(mergeSelectedDeviceFromRooms(prev,[{...room,racks:[]}])).toBeNull();
    }
  }
});

test('power direction, independent feeds, common peers and network cycles survive every storage orientation', () => {
  const pairs = [['ups','pdu'],['pdu','db'],['pdu','api'],['other','api'],['db','sw'],['api','sw'],['api','db']];
  for (let mask=0; mask<2**pairs.length; mask++) {
    const wires = pairs.map(([a,b],i) => {
      const x = i<4 ? 'Outlet '+(i+1) : 'Port '+i, y = i<4 ? 'Power Input '+(i+1) : 'Port '+(i+1);
      const [sourceDeviceId,targetDeviceId,sourcePort,targetPort] = mask & 1<<i ? [a,b,x,y] : [b,a,y,x];
      return {sourceDeviceId,targetDeviceId,sourcePort,targetPort};
    });
    if (mask%2) wires.reverse();
    const graph = buildGraph(wires);
    expect(impact(graph,'ups').lost.sort()).toEqual(['db','pdu']);
    expect(impact(graph,'ups').alternate).toEqual(['api']);
    expect(impact(graph,'sw').segments.map(s=>s.sort())).toEqual([['api','db']]);
    const peers = sharedPeers(graph,new Set(['db','api']));
    expect(peers.map(p=>p.id).sort()).toEqual(['pdu','sw']);
    expect(tracePowerUpstream('db',wires,new Map())[0].map(p=>p.deviceId)).toEqual(['pdu','ups']);
    expect(traceNetworkNeighbors('sw',wires,new Map()).map(p=>p.deviceId).sort()).toEqual(['api','db']);
  }
});

test('the camera contains the room and every routed cable point on portrait and landscape screens', () => {
  for (const aspect of [.3,.5,1,1.777,3]) for (const angle of [0,45,90,180,270]) {
    const camera = new PerspectiveCamera(45,aspect,.01,500);
    const check = (pose:ReturnType<typeof fitRoom>, points: {x:number;y:number;z:number}[]) => {
      camera.position.set(...pose.position);
      camera.lookAt(...pose.target);
      camera.updateMatrixWorld();
      for (const p of points) {
        const v = new Vector3(p.x,p.y,p.z).project(camera);
        expect(Math.max(...v.toArray().map(Math.abs))).toBeLessThanOrEqual(1);
      }
    };
    const corners = [0,12].flatMap(x=>[0,4].flatMap(y=>[0,7].map(z=>({x,y,z}))));
    const initial = fitRoom(12,7,4,aspect);
    check(initial,corners);
    let last = initial;
    for (const step of [0,1,2]) {
      const next = navigationPose(initial,step);
      expect(motionKind(last,next)).toBe(step);
      last = next;
    }
    const a = {x:1,y:1,z:2}, b = {x:6,y:.5,z:5};
    const n = {x:Math.sin(angle*Math.PI/180),z:Math.cos(angle*Math.PI/180)};
    const path = roundCableCorners(buildCableControlPoints(a,b,2,5,n,{x:-n.x,z:-n.z}));
    expect(path[0]).toEqual(a);
    expect(path.at(-1)).toEqual(b);
    expect(path.every(p=>p.y>=0)).toBe(true);
    check(fitCable(path,aspect),path);
  }
});

test('dense rows are ordered and packed into the viewport, including coincident projections', () => {
  for (const height of [60,320,800]) for (let count=1; count<=64; count++) {
    const rows = Array.from({length:count}, (_,i)=>({y:i%2 ? 0 : height, h:16+i%24, top:0})).sort((a,b)=>a.y-b.y);
    packRows(rows,height);
    let bottom = 2;
    for (const row of rows) {
      expect(row.top-row.h*.275).toBeGreaterThanOrEqual(bottom-1e-8);
      bottom = row.top+row.h*.275;
    }
    expect(bottom).toBeLessThanOrEqual(height-2+1e-8);
  }
});

test('labels keep positive scale and U order when a dense rack clips the top of the viewport', () => {
  const size = {width:800,height:600};
  for (const y of [.2,.5,1,2,3,4]) {
    const camera = new PerspectiveCamera(45,size.width/size.height,.01,100);
    camera.position.z = 5;
    const layout = createLabelLayout({id:'r',name:'r',width:8,depth:8,racks:[]});
    const groups = [0,1,2].map(i => {
      const parent = new Group(), group = new Group();
      parent.position.y = (1-2*(y+i)/size.height)*5*Math.tan(Math.PI/8);
      parent.add(group);
      layout.add({group,cabinet:'a',aspect:2,height:.08,width:.5,rank:i ? 0 : 5});
      return group;
    });
    layout.update(camera,size);
    const centers = groups.map(g=>g.getWorldPosition(new Vector3()).y);
    expect(groups.every(g=>g.visible && g.scale.x>0 && g.scale.y>0)).toBe(true);
    expect(centers[0]).toBeGreaterThan(centers[1]);
    expect(centers[1]).toBeGreaterThan(centers[2]);
  }
});
