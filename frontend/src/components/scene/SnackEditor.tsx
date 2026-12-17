import { useEffect, useMemo, useRef, useState, type RefObject, type PointerEvent } from 'react';
import * as THREE from 'three';
import { fits, halfSize, packet, roomSolids, type Pose, type Solid, type Snack } from '../../../../backend/src/utils/kuai';
import { useLanguage } from '../../context/LanguageContext';
import type { RoomData } from './roomTypes';
import styles from './Kuai.module.css';

export type SnackScene = { camera: THREE.Camera; invalidate: () => void };
export function visibleSnacks(room: RoomData) {
  const solids = roomSolids(room);
  const visible: Snack[] = [];
  for(const bag of room.snacks?.items ?? []) {
    if(fits(room,solids,visible,bag)) visible.push(bag);
  }
  return visible;
}

// Intersect oriented enclosures, including their glass and non-raycast trim.
// Clicking a side puts the bag on top and brings its entire footprint inboard.
function locate(ray: THREE.Ray, solids: Solid[], turn: number, height: number | null): Pose | null {
  const hit = new THREE.Vector3();
  let distance = Infinity, pose: Pose | null = null;
  if (ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-(height ?? -.01)),hit)) {
    pose = { x:hit.x, y:hit.z, z:height ?? 0, rotation:turn };
    distance = ray.origin.distanceTo(hit);
  }
  if (height !== null) return pose;
  for (const s of solids) {
    const yaw=s.rotation*Math.PI/180;
    const origin=new THREE.Vector3(s.x,s.z,s.y);
    const local=ray.clone().applyMatrix4(new THREE.Matrix4().makeRotationY(-yaw)
      .multiply(new THREE.Matrix4().makeTranslation(-s.x,-s.z,-s.y)));
    if(!local.intersectBox(new THREE.Box3(new THREE.Vector3(-s.width/2,0,-s.depth/2),
      new THREE.Vector3(s.width/2,s.height,s.depth/2)),hit)) continue;
    const d=local.origin.distanceTo(hit);
    if (d>=distance) continue;
    distance=d;
    const rotation=((s.rotation+turn)%360+360)%360;
    const half=halfSize({...s,...packet,rotation},s.rotation);
    const dx=Math.max(0,s.width/2-half.x-.004), dy=Math.max(0,s.depth/2-half.y-.004);
    hit.set(THREE.MathUtils.clamp(hit.x,-dx,dx),s.height,THREE.MathUtils.clamp(hit.z,-dy,dy));
    hit.applyAxisAngle(new THREE.Vector3(0,1,0),yaw).add(origin);
    pose={x:hit.x,y:hit.z,z:hit.y,rotation};
  }
  return pose;
}

type EditorProps = {
  room:RoomData; scene:RefObject<SnackScene|null>; preview:RefObject<THREE.Group|null>;
  refresh:()=>Promise<void>; editing:string|null; setEditing:(id:string|null)=>void;
};
export function SnackEditor({room,scene,preview,refresh,editing,setEditing}: EditorProps) {
  const zh=useLanguage().language==='zh';
  const t=(a:string,b:string)=>zh?a:b;
  const [turn,setTurn]=useState(0);
  const [height,setHeight]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const saving=useRef(false);
  const solids=useMemo(()=>roomSolids(room),[room]);
  const items=room.snacks?.items ?? [];
  const selected=items.find(s=>s.id===editing);
  const visible=useMemo(()=>visibleSnacks(room),[room]);
  useEffect(()=>{
    if(editing && !selected) setEditing('');
  },[editing,selected,setEditing]);
  const hide=()=>{
    if(preview.current) preview.current.visible=false;
    scene.current?.invalidate();
  };
  const select=(id:string|null)=>{
    hide();setEditing(id);setTurn(0);setNotice('');setHeight('');
  };
  useEffect(()=>{
    const cancel=(event:KeyboardEvent)=>{
      if(event.key==='Escape' && !saving.current) setEditing(null);
    };
    window.addEventListener('keydown',cancel);
    return ()=>window.removeEventListener('keydown',cancel);
  },[setEditing]);
  async function save(pose:Pose|null){
    if(saving.current) return;
    saving.current=true;setBusy(true);hide();
    try{
      const response=await fetch('/api/rooms/'+encodeURIComponent(room.id)+'/snacks',{
        method:'PUT', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:editing || undefined,revision:room.snacks?.revision ?? '',pose}),
      });
      if(response.status===409){
        await refresh();select('');
        setNotice(t('位置衝突或資料已更新，請重新選取','Room changed or position occupied. Select again.'));
        return;
      }
      if(!response.ok)throw new Error();
      await refresh(); select(null);
    }catch{setNotice(t('儲存失敗，請重試','Save failed. Try again.'))}
    finally{saving.current=false;setBusy(false)}
  }
  function aim(e:PointerEvent<HTMLDivElement>,commit=false){
    if(!scene.current || !preview.current || saving.current)return;
    const {camera,invalidate}=scene.current;
    const box=e.currentTarget.getBoundingClientRect();
    const pointer=new THREE.Vector2((e.clientX-box.left)/box.width*2-1,1-(e.clientY-box.top)/box.height*2);
    const ray=new THREE.Raycaster();
    ray.setFromCamera(pointer,camera);
    const pose=locate(ray.ray,solids,turn,height===''?null:Number(height));
    const ghost=preview.current;
    if(!pose || !fits(room,solids,items.filter(s=>s.id!==editing),pose)) {
      hide();setNotice(t('超出邊界或空間不足','Out of bounds or occupied'));return;
    }
    ghost.visible=true;
    ghost.position.set(pose.x,pose.z,pose.y);
    ghost.rotation.y=pose.rotation*Math.PI/180;
    invalidate();setNotice('');
    if(commit) void save(pose);
  }

  if(editing===null)return <button type="button" className={styles.open} onClick={()=>select('')}>
    <i aria-hidden="true"/> {t('放乖乖','Kuai Kuai')}{items.length>0?' · '+items.length:''}
  </button>;
  return <>
    <div className={styles.target} onPointerMove={e=>aim(e)} onPointerLeave={hide}
      onPointerUp={e=>{if(e.button===0 && e.isPrimary)aim(e,true)}}/>
    <div className={styles.panel}>
      <fieldset disabled={busy}>
        <select aria-label={t('選擇乖乖','Choose bag')} value={editing} onChange={e=>select(e.target.value)}>
          <option value="">{t('＋ 綠色乖乖','＋ Kuai Kuai')}</option>
          {items.map((s,i)=><option value={s.id} key={s.id}>{t('移動','Move')} #{i+1} {visible.includes(s)?'':'⚠'}</option>)}
        </select>
        <button type="button" onClick={()=>{hide();setTurn(t=>(t+45)%360)}} aria-label={t('旋轉','Rotate')}>↻ {turn}°</button>
        <label>{t('高度','Height')} <input type="number" min="0" step=".05" value={height}
          placeholder={t('自動','Auto')} onChange={e=>{hide();setHeight(e.target.value)}}/> m</label>
        {selected && <button type="button" onClick={()=>save(null)}>{t('移除','Remove')}</button>}
        <button type="button" onClick={()=>select(null)}>{t('取消','Cancel')}</button>
      </fieldset>
      <div role="status">{busy?t('儲存中…','Saving…'):notice || t('點地板、機櫃或設備放置，留空自動吸附頂面','Click floor, rack or device. Blank height snaps to top.')}</div>
    </div>
  </>;
}
