import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import { bodyOf, fits, roomSolids, slotAt, type Pose, type Snack } from '../../../../backend/src/utils/kuai';
import { useLanguage } from '../../context/LanguageContext';
import type { RoomData } from './roomTypes';
import { setBagPose } from './KuaiBag';
import { locate, pickBag, visibleSnacks } from './snackMotion';
import styles from './Kuai.module.css';

export type SnackScene = { camera: THREE.Camera; invalidate: () => void };
type EditorProps = {
  room:RoomData; scene:RefObject<SnackScene|null>; preview:RefObject<THREE.Group|null>;
  project:RefObject<((camera:THREE.Camera)=>void)|null>;
  refresh:()=>Promise<void>; editing:string|null; setEditing:(id:string|null)=>void;
};
type Hand = { id:number; x:number; y:number; time:number; twist:number; bag?:Snack; moved:boolean; revision:string };

export function SnackEditor({room,scene,preview,project,refresh,editing,setEditing}:EditorProps) {
  const zh=useLanguage().language==='zh';
  const t=(a:string,b:string)=>zh?a:b;
  const [recycle,setRecycle]=useState(false);
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const holder=useRef<HTMLDivElement>(null);
  const hand=useRef<Hand|null>(null);
  const saving=useRef(false);
  const frame=useRef(0);
  const solids=useMemo(()=>roomSolids(room),[room]);
  const bags=useMemo(()=>visibleSnacks(room),[room]);
  const items=room.snacks?.items ?? [];
  const revision=room.snacks?.revision ?? '';
  useEffect(()=>{
    if(!notice || recycle || editing!==null)return;
    const timer=window.setTimeout(()=>setNotice(''),2800);
    return ()=>clearTimeout(timer);
  },[notice,recycle,editing]);
  const markers=useRef(new Map<string,HTMLButtonElement>());
  const actions=useRef({down:(_e:PointerEvent)=>{},move:(_e:PointerEvent)=>{},up:(_e:PointerEvent)=>{},cancel:()=>{}});

  function hide(){
    if(preview.current)preview.current.visible=false;
    scene.current?.invalidate();
  }
  function reset(message=''){
    const pointer=hand.current?.id;
    hand.current=null;
    if(pointer!==undefined && holder.current?.hasPointerCapture(pointer))holder.current.releasePointerCapture(pointer);
    cancelAnimationFrame(frame.current);
    hide();setEditing(null);setRecycle(false);setNotice(message);
  }
  async function save(id:string|undefined,pose:Pose|null,version:string) {
    try{
      const response=await fetch('/api/rooms/'+encodeURIComponent(room.id)+'/snacks',{
        method:'PUT', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id,revision:version,pose}),
      });
      if(response.status===409){
        await refresh();reset(t('空間或資料有變動，請重試','Room changed or occupied. Try again.'));return;
      }
      if(!response.ok)throw new Error();
      await refresh();
      reset();
    }catch{reset(t('儲存失敗，請重試','Save failed. Try again.'))}
    finally{saving.current=false;setBusy(false)}
  }
  function remove(item:Snack) {
    if(saving.current)return;
    saving.current=true;setBusy(true);
    void save(item.id,null,revision);
  }

  // Project markers only during recovery. Separate overlapping targets (for
  // example several 1U slots), with a leader back to each actual bag.
  useLayoutEffect(()=>{
    if(!recycle)return;
    project.current=(camera)=>{
      const host=holder.current;
      if(!host)return;
      const w=host.clientWidth,h=host.clientHeight;
      const used:{x:number;y:number}[]=[];
      for(const bag of items){
        const btn=markers.current.get(bag.id);
        if(!btn)continue;
        const pt=new THREE.Vector3(bag.x,bag.z+bodyOf(bag).height*.5,bag.y).project(camera);
        const x=(pt.x+1)*w/2,y=(1-pt.y)*h/2;
        const clamp=THREE.MathUtils.clamp;
        let left=clamp(x,45,w-45),top=clamp(y-37,76,h-23);
        for(let i=1;i<120 && used.some(p=>Math.abs(p.x-left)<84 && Math.abs(p.y-top)<36);i++){
          const rows=Math.max(1,Math.floor((h-100)/38));
          const col=Math.floor(i/rows);
          top=76+((Math.round((y-113)/38)+i)%rows+rows)%rows*38;
          left=clamp(x+(col%2?1:-1)*Math.ceil(col/2)*88,45,w-45);
        }
        used.push({x:left,y:top});
        btn.style.transform=`translate(${left}px,${top}px) translate(-50%,-50%)`;
        const line=btn.firstElementChild as HTMLElement;
        line.style.width=clamp(Math.hypot(x-left,y-top),0,Math.hypot(w,h))+'px';
        line.style.transform=`rotate(${Math.atan2(y-top,x-left)}rad)`;
      }
    };
    scene.current?.invalidate();
    return ()=>{project.current=null};
  },[project,scene,recycle,items]);

  function rayAt(e:PointerEvent) {
    const box=holder.current!.getBoundingClientRect();
    const ray=new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX-box.left)/box.width*2-1,1-(e.clientY-box.top)/box.height*2),scene.current!.camera);
    return ray.ray;
  }

  function aim(e:PointerEvent,h:Hand|null){
    const bounds=holder.current!.getBoundingClientRect();
    if(e.clientX<bounds.left || e.clientX>bounds.right || e.clientY<bounds.top || e.clientY>bounds.bottom){
      hide();return;
    }
    const oldTwist=h?.twist ?? 0;
    if(h){
      const elapsed=Math.max(8,e.timeStamp-h.time);
      const dx=e.clientX-h.x;
      if(dx || e.clientY!==h.y) {
        h.twist=THREE.MathUtils.clamp(oldTwist*Math.exp(-elapsed/360)+dx*.20,-42,42);
        h.x=e.clientX;h.y=e.clientY;h.time=e.timeStamp;
      }
    }
    const twist=h?.twist ?? 0;
    const yaw=(h?.bag?.rotation ?? 0)+twist;
    const {pose,u}=locate(rayAt(e),solids,yaw,twist);
    const others=items.filter(b=>b.id!==h?.bag?.id);
    if(!pose || !fits(room,solids,others,pose)){
      hide();
      setNotice((u?u+'U · ':'')+t('空間不足','No space here'));
      return;
    }
    setNotice(u?u+'U · '+t('橫放','Flat'):'');
    const ghost=preview.current;
    if(!ghost)return;
    // Keep the entire vertical fall clear, even under a low ceiling. A flat
    // pouch in a 1U slot only has a few mm of travel.
    let lift=pose.flat ? .002:.095;
    const envelope=bodyOf(pose);
    if(!pose.flat){
      for(const obstacle of [...solids,...others.map(bodyOf)]){
        if(obstacle.z>=pose.z+envelope.height && obstacle.z<pose.z+envelope.height+lift){
          const high={...pose,z:obstacle.z-envelope.height+.0001};
          if(!fits(room,solids,others,high))lift=Math.max(0,obstacle.z-pose.z-envelope.height-.001);
        }
      }
      lift=Math.min(lift,Math.max(0,(room.height??3)-.01-pose.z-envelope.height));
    }
    const lean=pose.flat||lift<.05 ? 0 : -twist*.004;
    const safeLean=lean && [1,-1].every(sign=>fits(room,solids,others,{
      ...pose,z:pose.z+lift,x:pose.x+sign*.05*Math.cos(pose.rotation*Math.PI/180),
      y:pose.y-sign*.05*Math.sin(pose.rotation*Math.PI/180)
    })) ? lean : 0;
    ghost.visible=true;
    setBagPose(ghost,pose,lift,safeLean);
    scene.current?.invalidate();
    return {pose,lift,lean:safeLean};
  }
  function drop(h:Hand,landing:NonNullable<ReturnType<typeof aim>>){
    const {pose,lift,lean}=landing;
    saving.current=true;setBusy(true);setNotice('');
    const start=performance.now(), fall=Math.sqrt(2*lift/9.81);
    const reduced=window.matchMedia?.('(prefers-reduced-motion:reduce)').matches;
    function animate(now:number){
      const t=Math.max(0,(now-start)/1000),after=t-fall;
      if(!preview.current){ saving.current=false;setBusy(false);return; }
      if(reduced || after>=(pose.flat ? .05:.16)){
        setBagPose(preview.current,pose);
        scene.current?.invalidate();
        void save(h.bag?.id,pose,h.revision);
        return;
      }
      const height=t<fall ? lift-4.905*t*t : lift*.13*Math.abs(Math.sin(after*37))*Math.exp(-after*19);
      const angle=t<fall ? lean*(1-t/fall) : 0;
      setBagPose(preview.current,pose,height,angle);
      scene.current?.invalidate();
      frame.current=requestAnimationFrame(animate);
    }
    frame.current=requestAnimationFrame(animate);
  }

  function down(e:PointerEvent) {
    if(!scene.current || !e.isPrimary || e.button!==0 || hand.current || recycle || saving.current)return;
    if(!(e.target instanceof HTMLCanvasElement) && e.target!==holder.current)return;
    const bag=editing===null ? pickBag(rayAt(e),bags,solids) : undefined;
    if(editing===null && !bag)return;
    e.stopPropagation();e.preventDefault();
    holder.current!.setPointerCapture(e.pointerId);
    hand.current={id:e.pointerId,x:e.clientX,y:e.clientY,time:e.timeStamp,twist:0,bag,moved:false,revision};
    if(!bag)aim(e,hand.current);
  }
  function move(e:PointerEvent){
    const h=hand.current;
    if(!scene.current || saving.current || recycle)return;
    if(!h){
      if(editing==='' && (e.target===holder.current || e.target instanceof HTMLCanvasElement))aim(e,null);
      return;
    }
    if(h.id!==e.pointerId)return;
    e.stopPropagation();
    if(!h.moved && Math.hypot(h.x-e.clientX,h.y-e.clientY)<3)return;
    h.moved=true;
    if(h.bag && editing!==h.bag.id)setEditing(h.bag.id);
    aim(e,h);
  }
  function up(e:PointerEvent){
    const h=hand.current;
    if(!h || h.id!==e.pointerId)return;
    e.stopPropagation();hand.current=null;
    if(h.bag && !h.moved){ reset();return; }
    const landing=aim(e,h);
    if(landing)drop(h,landing);
    else if(h.bag)reset(t('空間不足，已放回原位','Occupied. Returned to original position.'));
  }
  actions.current={down,move,up,cancel:()=>{if(!saving.current)reset()}};
  useEffect(()=>{
    const host=holder.current!.parentElement!;
    const begin=(e:PointerEvent)=>actions.current.down(e);
    const drag=(e:PointerEvent)=>actions.current.move(e);
    const end=(e:PointerEvent)=>actions.current.up(e);
    const cancel=()=>{if(hand.current)actions.current.cancel()};
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape')actions.current.cancel()};
    host.addEventListener('pointerdown',begin,true);
    host.addEventListener('pointermove',drag,true);
    host.addEventListener('pointerup',end,true);
    host.addEventListener('pointercancel',cancel,true);
    host.addEventListener('lostpointercapture',cancel,true);
    window.addEventListener('keydown',key);
    return ()=>{
      cancelAnimationFrame(frame.current);
      host.removeEventListener('pointerdown',begin,true);
      host.removeEventListener('pointermove',drag,true);
      host.removeEventListener('pointerup',end,true);
      host.removeEventListener('pointercancel',cancel,true);
      host.removeEventListener('lostpointercapture',cancel,true);
      window.removeEventListener('keydown',key);
    };
  },[]);
  return <div className={styles.holder} ref={holder} data-placing={editing!==null} onPointerLeave={()=>{if(!hand.current&&!saving.current)hide()}}>
    <div className={styles.tools}>
      <button type="button" disabled={busy} aria-pressed={editing!==null} onClick={()=>{
        reset();if(editing===null)setEditing('');
      }}><i aria-hidden="true"/>{t('放乖乖','Place')}</button>
      <button type="button" disabled={busy||!items.length} aria-pressed={recycle}
        onClick={()=>{reset();setRecycle(!recycle)}}>{t('回收','Collect')} · {items.length}</button>
    </div>
    {recycle && items.map((s,i)=>{
      const u=solids.map(ob=>slotAt(ob,s)).find(v=>v!==null);
      return <button key={s.id} className={styles.pin} type="button" disabled={busy}
        ref={el=>{if(el)markers.current.set(s.id,el);else markers.current.delete(s.id)}}
        aria-label={t('回收乖乖','Collect bag')+' '+(i+1)} onClick={()=>remove(s)}>
        <span aria-hidden="true"/><b>#{i+1}{u?' · '+u+'U':''}{bags.includes(s)?'':' ⚠'}</b>
      </button>;
    })}
    {(notice||recycle||editing!==null) && <div role="status" className={styles.hint}>
      {busy?t('儲存中…','Saving…'):notice || (recycle?t('點選標記回收，⚠ 表示位置已被占用','Select a marker to collect. ⚠ means obstructed.')
        :t('點擊放置，拖曳可移動','Click to place, drag to move'))}
    </div>}
  </div>;
}
