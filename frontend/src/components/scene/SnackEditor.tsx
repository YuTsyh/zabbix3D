import { adminShellText } from '../../i18n/adminShell';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import { bagBox, bodyOf, sceneBoxes, roomSolids, type Pose, type Snack } from '../../../../backend/src/utils/kuai';
import { useLanguage } from '../../context/LanguageContext';
import type { RoomData } from './roomTypes';
import { handPose,makeDrop,releaseSpin,warmPhysics } from './snackPhysics';
import { setBagPose } from './KuaiBag';
import { locate, pickBag, visibleSnacks } from './snackMotion';
import styles from './Kuai.module.css';

export type SnackScene = { camera: THREE.Camera; invalidate: () => void };
type EditorProps = {
  room:RoomData; scene:RefObject<SnackScene|null>; preview:RefObject<THREE.Group|null>;
  project:RefObject<((camera:THREE.Camera)=>void)|null>;
  refresh:()=>Promise<void>; editing:string|null; setEditing:(id:string|null)=>void;
};
type Hand = { id:number; x:number; y:number; time:number; since:number; twist:number; lean:number;velocity:number;pitch:number; bag?:Snack; moved:boolean; revision:string };

export function SnackEditor({room,scene,preview,project,refresh,editing,setEditing}:EditorProps) {
  const lang=useLanguage().language;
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
  useEffect(()=>{if(!items.length)setRecycle(false)},[items.length]);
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
    last.current=null;hide();setEditing(null);setRecycle(false);setNotice(message);
  }
  async function save(id:string|undefined,pose:Pose|null,version:string) {
    try{
      const response=await fetch('/api/rooms/'+encodeURIComponent(room.id)+'/snacks',{
        method:'PUT', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id,revision:version,pose}),
      });
      if(response.status===409){
        await refresh();reset(adminShellText(lang, 'snackEditor.roomChangedOrOccupiedTryAgain'));return;
      }
      if(!response.ok)throw new Error();
      const more=pose===null && (await response.json()).items?.length>0;
      await refresh();
      if(more){setNotice('');hide()}
      else reset();
    }catch{reset(adminShellText(lang, 'snackEditor.saveFailedTryAgain'))}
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

  const fixed=useMemo(()=>sceneBoxes(solids),[solids]);
  const last=useRef<Pose|null>(null);
  const stopDrop=useRef<(()=>void)|null>(null);
  const epoch=useRef(0);

  function aim(e:PointerEvent,h:Hand|null){
    const bounds=holder.current!.getBoundingClientRect();
    if(e.clientX<bounds.left || e.clientX>bounds.right || e.clientY<bounds.top || e.clientY>bounds.bottom){
      hide();last.current=null;return;
    }
    if(h){
      const elapsed=Math.max(8,e.timeStamp-h.time);
      const dx=e.clientX-h.x,dy=e.clientY-h.y;
      h.twist=THREE.MathUtils.clamp(h.twist*Math.exp(-elapsed/360)+dx*.24,-50,50);
      h.velocity=THREE.MathUtils.clamp(h.velocity*Math.exp(-elapsed/100)+dx/elapsed*3,-8,8);
      h.pitch=THREE.MathUtils.clamp(h.pitch*Math.exp(-elapsed/150)+dy*.009,-.85,.85);
      h.x=e.clientX;h.y=e.clientY;h.time=e.timeStamp;
    }
    const twist=h?.twist??0;
    const {pose}=locate(rayAt(e),solids,(h?.bag?.rotation??0)+twist,twist);
    if(!pose || !preview.current){hide();last.current=null;return}
    const others=items.filter(b=>b.id!==h?.bag?.id);
    const blocks=[...fixed,...others.map(bagBox)];
    const ghost=preview.current;
    const show=(pitch:number,lean:number)=>{
      const held=handPose(room,blocks,pose,pitch,lean);
      if(!held)return false;
      last.current=held;
      ghost.visible=true;
      setBagPose(ghost,held);
      scene.current?.invalidate();
      return true;
    };
    cancelAnimationFrame(frame.current);
    const pitch=h?.pitch??0,lean=h?.lean??0;
    if(!show(pitch,lean)){
      if(!last.current)hide();
      setNotice(adminShellText(lang, 'snackEditor.blocked'));
      return last.current ? {pose:last.current,blocks} : undefined;
    }
    setNotice('');
    if(h && hand.current===h && !pose.q && !window.matchMedia?.('(prefers-reduced-motion:reduce)').matches){
      // Angular spring while held. The weighted end lags after a reversal,
      // then settles even when the pointer stops moving.
      let stamp=performance.now();
      const swing=(now:number)=>{
        if(hand.current!==h)return;
        const dt=Math.min(.035,(now-stamp)/1000);
        stamp=now;
        h.velocity+=(-96*h.lean-7*h.velocity)*dt;
        h.lean+=h.velocity*dt;
        h.pitch*=Math.exp(-dt*5);
        show(h.pitch,h.lean);
        if(Math.abs(h.lean)+Math.abs(h.velocity)+Math.abs(h.pitch)>.012)
          frame.current=requestAnimationFrame(swing);
      };
      frame.current=requestAnimationFrame(swing);
    }
    return {pose:last.current!,blocks};
  }

  async function drop(h:Hand,landing:NonNullable<ReturnType<typeof aim>>){
    saving.current=true;setBusy(true);setNotice('');
    cancelAnimationFrame(frame.current);
    const key=++epoch.current;
    const fail=()=>{
      saving.current=false;setBusy(false);
      reset(adminShellText(lang, 'snackEditor.noStableLandingTryAnotherPosition'));
    };
    try{
      const swing=h.velocity*.12;
      const simulation=await makeDrop(room,landing.blocks,landing.pose,swing,releaseSpin(swing,h.time-h.since));
      if(epoch.current!==key){simulation.dispose();return}
      stopDrop.current=simulation.dispose;
      let time=performance.now(),accum=0;
      const reduced=window.matchMedia?.('(prefers-reduced-motion:reduce)').matches;
      const animate=(now:number)=>{
        if(key!==epoch.current)return;
        accum+=reduced?4:Math.min(.12,(now-time)/1000);
        time=now;
        while(accum>=simulation.stepTime){
          accum-=simulation.stepTime;
          const {pose,done}=simulation.advance();
          if(done){
            simulation.dispose();stopDrop.current=null;
            if(!pose){fail();return}
            if(preview.current)setBagPose(preview.current,pose);
            scene.current?.invalidate();
            void save(h.bag?.id,pose,h.revision);
            return;
          }
          if(accum<simulation.stepTime && preview.current && pose){
            setBagPose(preview.current,pose);
            scene.current?.invalidate();
          }
        }
        frame.current=requestAnimationFrame(animate);
      };
      frame.current=requestAnimationFrame(animate);
    }catch{if(key===epoch.current)fail()}
  }

  function down(e:PointerEvent) {
    if(!scene.current || !e.isPrimary || e.button!==0 || hand.current || recycle || saving.current)return;
    if(!(e.target instanceof HTMLCanvasElement) && e.target!==holder.current)return;
    const bag=editing===null ? pickBag(rayAt(e),bags,solids) : undefined;
    if(editing===null && !bag)return;
    e.stopPropagation();e.preventDefault();
    holder.current!.setPointerCapture(e.pointerId);
    last.current=null;
    void warmPhysics().catch(()=>{});
    hand.current={id:e.pointerId,x:e.clientX,y:e.clientY,time:e.timeStamp,since:e.timeStamp,twist:0,lean:0,velocity:0,pitch:0,bag,moved:false,revision};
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
    else if(h.bag)reset(adminShellText(lang, 'snackEditor.occupiedReturnedToOriginalPosition'));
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
      epoch.current++;
      stopDrop.current?.();
      stopDrop.current=null;
      if(preview.current)preview.current.visible=false;
      scene.current?.invalidate();
      host.removeEventListener('pointerdown',begin,true);
      host.removeEventListener('pointermove',drag,true);
      host.removeEventListener('pointerup',end,true);
      host.removeEventListener('pointercancel',cancel,true);
      host.removeEventListener('lostpointercapture',cancel,true);
      window.removeEventListener('keydown',key);
    };
  },[preview,scene]);
  return <div className={styles.holder} ref={holder} data-placing={editing!==null} onPointerLeave={()=>{if(!hand.current&&!saving.current)hide()}}>
    <div className={styles.tools}>
      <button type="button" disabled={busy} aria-pressed={editing!==null} onClick={()=>{
        reset();if(editing===null){void warmPhysics().catch(()=>{});setEditing('')}
      }}><i aria-hidden="true"/>{adminShellText(lang, 'snackEditor.place')}</button>
      <button type="button" disabled={busy||!items.length} aria-pressed={recycle}
        onClick={()=>{reset();setRecycle(!recycle)}}>{adminShellText(lang, 'snackEditor.collect')} · {items.length}</button>
    </div>
    {recycle && items.map((s,i)=>{
      return <button key={s.id} className={styles.pin} type="button" disabled={busy}
        ref={el=>{if(el)markers.current.set(s.id,el);else markers.current.delete(s.id)}}
        aria-label={adminShellText(lang, 'snackEditor.collectBag')+' '+(i+1)} onClick={()=>remove(s)}>
        <span aria-hidden="true"/><b>#{i+1}{bags.some(b=>b.id===s.id)?'':' ⚠'}</b>
      </button>;
    })}
    {(notice||recycle||editing!==null) && <div role="status" className={styles.hint}>
      {busy && !recycle?adminShellText(lang, 'snackEditor.saving'):notice || (recycle?adminShellText(lang, 'snackEditor.collectMultipleBagsEscToFinish')
        :adminShellText(lang, 'snackEditor.clickToPlaceDragToMove'))}
    </div>}
  </div>;
}
