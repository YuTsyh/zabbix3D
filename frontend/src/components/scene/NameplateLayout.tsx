import { createContext, useContext, useLayoutEffect, useMemo, type ReactNode, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

interface Entry {
  group:THREE.Group; aspect:number; width:number; height:number; rank:number;
  cabinet:string; x:number; y:number; d:number; h:number; w:number; top:number;
}
const Plates=createContext<Set<Entry>|null>(null);
const point=new THREE.Vector3(), normal=new THREE.Vector3(), toEye=new THREE.Vector3();

export function useNameplate(group:RefObject<THREE.Group|null>, aspect:number, width:number, height:number, rank:number,cabinet:string) {
  const plates=useContext(Plates);
  const invalidate=useThree(state=>state.invalidate);
  useLayoutEffect(()=>{
    if(!plates || !group.current)return;
    const entry={group:group.current,aspect,width,height,rank,cabinet,x:0,y:0,d:0,h:0,w:0,top:0};
    plates.add(entry);
    invalidate();
    return ()=>{plates.delete(entry)};
  },[plates,group,aspect,width,height,rank,invalidate,cabinet]);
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

export function NameplateLayout({children}:{children:ReactNode}) {
  const entries=useMemo(()=>new Set<Entry>(),[]);
  useFrame(({camera,size})=>{
    if(!entries.size || size.height<10)return;
    const columns=new Map<string,Entry[]>();
    const focal=size.height*camera.projectionMatrix.elements[5]/2;
    for(const entry of entries){
      const {group,rank}=entry;
      group.visible=false;
      const parent=group.parent;
      if(!parent)continue;
      parent.getWorldPosition(point);
      normal.setFromMatrixColumn(parent.matrixWorld,2).normalize();
      if(normal.dot(toEye.subVectors(camera.position,point).normalize())<=.025)continue;
      point.applyMatrix4(camera.matrixWorldInverse);
      entry.d=-point.z;
      if(entry.d<.03 || entry.d>28)continue;
      point.applyMatrix4(camera.projectionMatrix);
      if(Math.abs(point.x)>1 || Math.abs(point.y)>1)continue;
      entry.x=(1+point.x)*size.width/2;
      entry.y=(1-point.y)*size.height/2;
      entry.h=THREE.MathUtils.clamp(entry.height*focal/entry.d,rank>=4?32:25,rank>=4?42:35);
      const key=entry.cabinet || parent.parent?.parent?.uuid || group.uuid;
      if(!columns.has(key))columns.set(key,[]);
      columns.get(key)!.push(entry);
    }
    const lanes=[...columns.values()].map(rows=>{
      rows.sort((a,b)=>a.y-b.y);
      const mid=rows[rows.length>>1];
      for(let i=0;i<rows.length;i++){
        const row=rows[i];
        const spacing=Math.min((rows[i+1]?.y??Infinity)-row.y,row.y-(rows[i-1]?.y??-Infinity));
        if(row.rank<4)row.h=Math.min(row.h,Math.max(16,spacing/.55));
      }
      packRows(rows,size.height);
      // Keep the two ends of a dense stack tied to the actual chassis.
      const first=rows[0],last=rows[rows.length-1];
      if(last.top-first.top>last.y-first.y+8 && rows.length>1){
        const start=Math.max(first.h*.275,first.y-4);
        const end=Math.min(size.height-last.h*.275,last.y+4);
        const scale=(end-start)/(last.top-first.top);
        const base=first.top;
        for(const row of rows){
          row.top=start+(row.top-base)*scale;
          if(row.rank<4)row.h*=scale;
        }
      }
      return {rows,mid};
    }).sort((a,b)=>a.mid.x-b.mid.x);
    for(const [index,{rows,mid}] of lanes.entries()){
      // Share the horizontal projection between neighbouring cabinets.
      const prev=lanes[index-1]?.mid,next=lanes[index+1]?.mid;
      const span=Math.min(mid.x-(prev?.x??-Infinity),(next?.x??Infinity)-mid.x);
      for(const row of rows){
        const focus=row.rank>=4;
        const metres=row.d/focal;
        const available=THREE.MathUtils.clamp(row.width/metres*1.2,84,360);
        const maxW=focus?Math.max(220,available):Math.min(available,Math.max(54,span+row.h*.28));
        row.w=Math.min(row.h*row.aspect,Math.max(maxW,Math.min(96,row.h*row.aspect*.75)),size.width*.93);
        const x=THREE.MathUtils.clamp(row.x,row.w/2,size.width-row.w/2);
        row.group.scale.set(row.w*metres,row.h*metres,1);
        row.group.position.copy(point.set((2*x/size.width-1)*row.d/camera.projectionMatrix.elements[0],
          (1-2*row.top/size.height)*row.d/camera.projectionMatrix.elements[5],-row.d)
          .applyMatrix4(camera.matrixWorld).applyMatrix4(inverse.copy(row.group.parent!.matrixWorld).invert()));
        row.group.visible=true;
      }
    }
  });
  return <Plates.Provider value={entries}>{children}</Plates.Provider>;
}
const inverse=new THREE.Matrix4();
