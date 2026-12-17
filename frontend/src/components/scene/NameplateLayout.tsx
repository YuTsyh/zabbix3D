import { createContext, useContext, useLayoutEffect, useMemo, type ReactNode, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

interface Entry {
  group: THREE.Group;
  aspect: number;
  width: number;
  height: number;
  rank: number;
  distance: number;
  x: number; y: number; halfW: number; halfH: number;
}
const Plates=createContext<Set<Entry>|null>(null);
const point=new THREE.Vector3(), normal=new THREE.Vector3(), toEye=new THREE.Vector3();

export function useNameplate(group:RefObject<THREE.Group|null>, aspect:number, width:number, height:number, rank:number) {
  const plates=useContext(Plates);
  const invalidate=useThree(state=>state.invalidate);
  useLayoutEffect(()=>{
    if(!plates || !group.current)return;
    const entry={group:group.current,aspect,width,height,rank,distance:0,x:0,y:0,halfW:0,halfH:0};
    plates.add(entry);
    invalidate();
    return ()=>{plates.delete(entry)};
  },[plates,group,aspect,width,height,rank,invalidate]);
}

// Screen-space limits use CSS pixels, independent of WebGL pixel ratio. A
// shared pass reserves the legible part of each label before drawing it.
export function NameplateLayout({children}:{children:ReactNode}) {
  const entries=useMemo(()=>new Set<Entry>(),[]);
  const candidates=useMemo<Entry[]>(()=>[],[]);
  const rows=useMemo(()=>new Map<number,Entry[]>(),[]);
  useFrame(({camera,size})=>{
    candidates.length=0;
    for(const row of rows.values())row.length=0;
    const focal=size.height*camera.projectionMatrix.elements[5]/2;
    for(const entry of entries) {
      const {group,aspect,rank}=entry;
      const parent=group.parent;
      group.visible=false;
      if(!parent)continue;
      parent.getWorldPosition(point);
      normal.setFromMatrixColumn(parent.matrixWorld,2).normalize();
      const facing=normal.dot(toEye.subVectors(camera.position,point).normalize());
      if(facing<.13)continue;
      point.applyMatrix4(camera.matrixWorldInverse);
      const d=-point.z;
      if(d<.03 || d>28)continue;
      point.applyMatrix4(camera.projectionMatrix);
      if(Math.abs(point.x)>1.04 || Math.abs(point.y)>1.03)continue;
      const metres=d/focal;
      const focus=rank>=4;
      const available=entry.width/metres;
      const preferred=THREE.MathUtils.clamp(entry.height/metres,focus?33:rank>0?27:25,focus?42:35);
      const maxW=Math.min(size.width*.82,Math.max(focus?220:84,available*1.15));
      const height=Math.min(preferred,Math.max(focus?27:21,maxW/aspect));
      const width=Math.min(height*aspect,Math.max(maxW,Math.min(size.width*.78,height*aspect*.82)));
      // The mask has a soft fade around the edges. Overlap that margin only.
      entry.halfW=Math.max(8,width/2-height*.20);
      entry.halfH=height*.27;
      entry.x=(1+point.x)*size.width/2;
      entry.y=(1-point.y)*size.height/2;
      entry.distance=d;
      // The third scale component stores a small depth bias. Only the depth
      // changes, so the text stays centred on its U when the view is oblique.
      const bias=.018+Math.min(.21, .5*metres*(width+height)*Math.sqrt(1-facing*facing)/facing);
      group.scale.set(width*metres,height*metres,Math.min(d*.3,bias));
      candidates.push(entry);
    }
    candidates.sort((a,b)=>b.rank-a.rank || a.distance-b.distance);
    for(const entry of candidates) {
      const first=Math.floor((entry.y-entry.halfH)/24), last=Math.floor((entry.y+entry.halfH)/24);
      let blocked=false;
      for(let i=first;i<=last && !blocked;i++){
        const row=rows.get(i);
        if(row)for(const other of row){
          if(Math.abs(entry.x-other.x)<entry.halfW+other.halfW &&
            Math.abs(entry.y-other.y)<entry.halfH+other.halfH){blocked=true;break}
        }
      }
      if(blocked)continue;
      entry.group.visible=true;
      for(let i=first;i<=last;i++){
        if(!rows.has(i))rows.set(i,[]);
        rows.get(i)!.push(entry);
      }
    }
  });
  return <Plates.Provider value={entries}>{children}</Plates.Provider>;
}
