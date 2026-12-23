import { createContext, useContext, useLayoutEffect, useMemo, type ReactNode, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { fontScaleEvent } from '../../lib/preferences';
import type { RoomData } from './roomTypes';
import { roomSolids } from '../../../../backend/src/utils/kuai';
import * as THREE from 'three';

interface Entry {
  group:THREE.Group; aspect:number; width:number; height:number; rank:number;
  cabinet:string; reveal?:()=>void; x:number; y:number; d:number; pixels:number; outside:boolean; h:number; w:number; top:number;
}
const Plates=createContext<ReturnType<typeof createLabelLayout>|null>(null);
const point=new THREE.Vector3(), normal=new THREE.Vector3(), toEye=new THREE.Vector3();

// The layout caps glyph planes at 42 CSS pixels. Dense rooms can use the
// actual display resolution without changing the layout or dropping labels.
export function maskHeight(deviceCount:number, dpr:number) {
  return deviceCount > 200 ? Math.ceil(42 * Math.max(1, Math.min(2, dpr))) : 168;
}

export function useNameplateMaskHeight() {
  const count = useContext(Plates)?.deviceCount ?? 0;
  return maskHeight(count, useThree(state => state.viewport.dpr));
}

export function useNameplate(group:RefObject<THREE.Group|null>, aspect:number, width:number, height:number, rank:number,cabinet:string,reveal:()=>void) {
  const plates=useContext(Plates);
  const invalidate=useThree(state=>state.invalidate);
  useLayoutEffect(()=>{
    if(!plates || !group.current)return;
    const remove = plates.add({group:group.current, aspect, width, height, rank, cabinet, reveal});
    invalidate();
    return remove;
  },[plates,group,aspect,width,height,rank,invalidate,cabinet,reveal]);
}

type Row={y:number;h:number;top:number};
// Isotonic regression packs crowded rows in U order with the minimum
// squared displacement from their projected centres. Never drop every other U.
export function packRows(rows:Row[],height:number) {
  const blocks:{first:number;count:number;sum:number}[]=[];
  const total=rows.reduce((n,r)=>n+r.h*.55,0);
  const factor=Math.min(1,(height-4)/Math.max(1,total));
  let offset=0;
  for(const [i,row] of rows.entries()){
    row.h*=factor;
    row.top=offset+row.h*.275;
    offset+=row.h*.55;
    blocks.push({first:i,count:1,sum:row.y-row.top});
    while(blocks.length>1){
      const b=blocks[blocks.length-1],a=blocks[blocks.length-2];
      if(a.sum/a.count<=b.sum/b.count)break;
      a.sum+=b.sum;a.count+=b.count;blocks.pop();
    }
  }
  for(const b of blocks){
    const dy=THREE.MathUtils.clamp(b.sum/b.count,2,height-offset-2);
    for(let i=b.first;i<b.first+b.count;i++)rows[i].top+=dy;
  }
}

// Intersect the sight line with oriented enclosures, including glass and
// cabinets with labels disabled. Ignore the label's own chassis and rails.
export function labelVisibility(room:RoomData) {
  const owners=new Map<string,string>();
  for(const rack of room.racks)for(const d of rack.devices)owners.set(d.id,rack.id);
  const blockers=roomSolids(room).map((s,i)=>{
    const id=i<room.racks.length?room.racks[i].id:room.devices![i-room.racks.length].id;
    const local=new THREE.Matrix4().makeRotationY(-s.rotation*Math.PI/180)
      .multiply(new THREE.Matrix4().makeTranslation(-s.x,-s.z,-s.y));
    const box=new THREE.Box3(new THREE.Vector3(-s.width/2,0,-s.depth/2),new THREE.Vector3(s.width/2,s.height,s.depth/2));
    // Broad phase uses the world XZ footprint. Keep the oriented test for every candidate.
    const world=box.clone().applyMatrix4(local.clone().invert());
    const half=world.getSize(new THREE.Vector3()).multiplyScalar(.5);
    return {id,local,box,eye:new THREE.Vector3(),x:s.x,z:s.y,hx:half.x+.00001,hz:half.z+.00001};
  });
  const ray=new THREE.Ray(),hit=new THREE.Vector3(),origin=new THREE.Vector3();
  return {
    owner:(id:string)=>owners.get(id)??id,
    update(eye:THREE.Vector3){
      origin.copy(eye);
      for(const b of blockers)b.eye.copy(eye).applyMatrix4(b.local);
    },
    blocked(owner:string,target:THREE.Vector3){
      const dx=target.x-origin.x,dz=target.z-origin.z;
      const ax=Math.abs(dx),az=Math.abs(dz);
      const mx=(target.x+origin.x)*.5,mz=(target.z+origin.z)*.5;
      for(const b of blockers){
        const x=b.x-mx,z=b.z-mz;
        if(Math.abs(x)>b.hx+ax*.5 || Math.abs(z)>b.hz+az*.5 ||
          Math.abs(x*dz-z*dx)>b.hx*az+b.hz*ax || owner===b.id)continue;
        ray.origin.copy(b.eye);
        ray.direction.copy(target).applyMatrix4(b.local).sub(b.eye);
        const distance=ray.direction.length();
        ray.direction.normalize();
        if(ray.intersectBox(b.box,hit) && hit.distanceTo(b.eye)<distance-.002)return true;
      }
      return false;
    }
  };
}

// Status pulses, cable flow and lighting can redraw a stationary view. Reuse
// the projected transforms only until a layout input changes.
export function createLabelLayout(room: RoomData) {
  const sight = labelVisibility(room);
  const entries = new Set<Entry>();
  const view = new THREE.Matrix4(), projection = new THREE.Matrix4();
  let dirty = true, width = 0, height = 0, textScale = 1;
  function setFontScale(level:number) {
    const next=level===3 ? 1.2 : level===2 ? 1.1 : 1;
    if (next===textScale) return;
    textScale=next;
    dirty=true;
  }

  function add(label: Pick<Entry, 'group'|'aspect'|'width'|'height'|'rank'|'cabinet'|'reveal'>) {
    const entry = {...label, x:0, y:0, d:0, pixels:0, outside:false, h:0, w:0, top:0};
    entries.add(entry);
    dirty = true;
    return () => { entries.delete(entry); dirty = true; };
  }

  function update(camera: THREE.Camera, size: {width:number; height:number}, moving = false) {
    if (!entries.size || size.height < 10 || size.width < 1) return false;
    camera.updateWorldMatrix(true, false);
    if (!dirty && !moving && width === size.width && height === size.height &&
        view.equals(camera.matrixWorld) && projection.equals(camera.projectionMatrix)) return false;
    view.copy(camera.matrixWorld);
    projection.copy(camera.projectionMatrix);
    width = size.width;
    height = size.height;
    dirty = moving;
    sight.update(camera.position);
    const columns=new Map<string,Entry[]>();
    const focal=size.height*camera.projectionMatrix.elements[5]/2;
    for(const entry of entries){
      const {group,rank}=entry;
      group.visible=false;
      const parent=group.parent;
      if(!parent)continue;
      parent.getWorldPosition(point);
      normal.setFromMatrixColumn(parent.matrixWorld,2).normalize();
      const distance=toEye.subVectors(camera.position,point).length();
      if(normal.dot(toEye)<=distance*.025)continue;
      const key=sight.owner(entry.cabinet);
      normal.copy(point);
      point.applyMatrix4(camera.matrixWorldInverse);
      entry.d=-point.z;
      if(entry.d<.03 || entry.d>28)continue;
      point.applyMatrix4(camera.projectionMatrix);
      // Retain one line of neighbours beyond the crop for spacing only.
      // Otherwise the terminal 1U label jumps as its neighbour leaves the screen.
      const outsideY=Math.abs(point.y)-1;
      if(Math.abs(point.x)>1 || outsideY*size.height>56 || sight.blocked(key,normal))continue;
      entry.outside=outsideY>0;
      entry.x=(1+point.x)*size.width/2;
      entry.y=(1-point.y)*size.height/2;
      // Use radial distance for desired size. Optical depth changes on a pan
      // even without zooming, so use depth only to project the final quad.
      entry.pixels=focal/distance;
      const preferred=THREE.MathUtils.clamp(entry.height*entry.pixels,rank>=4?32:25,rank>=4?42:35);
      entry.h=Math.min(42,preferred*textScale);
      if(!columns.has(key))columns.set(key,[]);
      columns.get(key)!.push(entry);
    }
    for(const [owner,rows] of columns){
      rows.sort((a,b)=>a.y-b.y);
      for(let i=0;i<rows.length;i++){
        const row=rows[i];
        const spacing=Math.min((rows[i+1]?.y??Infinity)-row.y,row.y-(rows[i-1]?.y??-Infinity));
        // A single scale for both axes. Neighbouring cabinets crossing in
        // screen space must never squeeze the glyphs horizontally.
        const maxWidth=row.rank>=4?360:THREE.MathUtils.clamp(row.width*row.pixels*1.24,100*textScale,360);
        row.h=Math.min(row.h,Math.min(maxWidth,size.width*.93)/row.aspect);
        if(row.rank<4)row.h=Math.min(row.h,Math.max(16,spacing/.55));
      }
      let visible=0;
      for(const row of rows) if(!row.outside)rows[visible++]=row;
      if(!visible) continue;
      rows.length=visible;
      packRows(rows,size.height);
      // Keep the two ends of a dense stack tied to the actual chassis.
      const first=rows[0],last=rows[rows.length-1];
      if(last.top-first.top>last.y-first.y+8 && rows.length>1){
        const start=Math.max(first.h*.275,first.y-4);
        const end=Math.min(size.height-last.h*.275,last.y+4);
        // Clipping at a viewport edge can invert the proposed span. In that
        // case keep the packed positions and avoid flipping every label.
        if (end > start) {
          const base = first.top;
          const scale = (end - start) / (last.top - base);
          for (const row of rows) {
            row.top = start + (row.top - base) * scale;
            if (row.rank < 4) row.h *= scale;
          }
        }
      }
      for(const row of rows){
        const metres=row.d/focal;
        row.w=row.h*row.aspect;
        const x=THREE.MathUtils.clamp(row.x,row.w/2,size.width-row.w/2);
        point.set((2*x/size.width-1)*row.d/camera.projectionMatrix.elements[0],
          (1-2*row.top/size.height)*row.d/camera.projectionMatrix.elements[5],-row.d).applyMatrix4(camera.matrixWorld);
        // Check the visible ends too when looking past a neighbouring cabinet.
        toEye.setFromMatrixColumn(camera.matrixWorld,0).multiplyScalar(row.w*metres*.42);
        if(sight.blocked(owner,normal.copy(point).sub(toEye)) ||
           sight.blocked(owner,normal.copy(point).add(toEye)))continue;
        row.group.scale.set(row.w*metres,row.h*metres,1);
        row.group.position.copy(point.applyMatrix4(inverse.copy(row.group.parent!.matrixWorld).invert()));
        row.reveal?.();
        row.group.visible=true;
      }
    }
    return true;
  }
  const deviceCount = room.racks.reduce((n,rack) => n + rack.devices.length, room.devices?.length ?? 0);
  return { add, update, deviceCount, setFontScale };
}

export function NameplateLayout({room, moving, children}:{room:RoomData; moving:boolean; children:ReactNode}) {
  const layout = useMemo(() => createLabelLayout(room), [room]);
  const invalidate=useThree(state=>state.invalidate);
  useLayoutEffect(()=>{
    function sync() {
      layout.setFontScale(Number(document.documentElement.dataset.fontScale));
      invalidate();
    }
    sync();
    window.addEventListener(fontScaleEvent,sync);
    return ()=>window.removeEventListener(fontScaleEvent,sync);
  },[layout,invalidate]);
  useFrame(({camera, size}) => { layout.update(camera, size, moving); });
  return <Plates.Provider value={layout}>{children}</Plates.Provider>;
}
const inverse=new THREE.Matrix4();
