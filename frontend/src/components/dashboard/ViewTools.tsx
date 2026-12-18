import {createPortal} from 'react-dom';
import {timeZone} from '../../lib/displayTime';
import {useEffect,useRef,useState} from 'react';
import {fitRoom,type CameraViewState as View} from '../scene/cameraTypes';
import type {RoomData} from '../scene/roomTypes';
import {deviceView,type OperationRow} from '../../lib/operations';
import {splitHostIds} from '../../utils/hostIds';
import {parseView,serialize,preset} from './viewLinks';
import {DeviceHistory} from './RackInsights';
import css from './ViewTools.module.css';

type Props={preview?:boolean; sites?:{name:string;url:string}[];admin:boolean; rackId?:string; onRack?:(id:string)=>void;room:RoomData; row?:OperationRow; username:string; web?:string; zh:boolean;
  camera:{current:View|null}; go:(view:View)=>void;};
type Favorite={name:string;view:string};
function read(key:string):Favorite[]{
  try{
    const items=JSON.parse(localStorage.getItem(key)??'[]');
    return Array.isArray(items)?items.filter(v=>typeof v?.name==='string' && typeof v.view==='string' && parseView(v.view)).slice(0,8):[];
  }catch{return []}
}
export function ViewTools({preview,sites,admin,rackId,onRack,room,row,username,web,zh,camera,go}:Props) {
  const key='twin.views.v1.'+JSON.stringify([username,room.id]);
  const [items,setItems]=useState(()=>read(key));
  const [message,setMessage]=useState('');
  const [fallback,setFallback]=useState('');
  const [open,setOpen]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const [zones]=useState(()=>Array.from(new Set([
    timeZone,Intl.DateTimeFormat().resolvedOptions().timeZone,'Asia/Taipei','UTC',
    ...((Intl as typeof Intl & {supportedValuesOf?:(k:string)=>string[]}).supportedValuesOf?.('timeZone')??[])
  ])));
  const [expanded,setExpanded]=useState(false);
  const rack = room.racks.find(r => r.id === rackId) ?? row?.rack ?? room.racks[0];
  const title=zh?'視角':'Views';
  const hosts=splitHostIds(row?.device.zabbixHostId).filter(id=>/^\d+$/.test(id));
  useEffect(()=>{
    function remember(){
      if(camera.current)try{localStorage.setItem(key+'.last',serialize(camera.current))}catch{/* optional */}
    }
    window.addEventListener('pagehide',remember);
    return ()=>window.removeEventListener('pagehide',remember);
  },[key,camera]);
  function save(next:Favorite[]){
    try{localStorage.setItem(key,JSON.stringify(next));setItems(next);setMessage('')}
    catch{setMessage(zh?'瀏覽器無法儲存':'Browser storage unavailable')}
  }
  function jump(view?:View){if(view){go(view);dialog.current?.close()}}
  async function share(){
    const q=new URLSearchParams(row?{device:row.id}:{room:room.id});
    if(camera.current)q.set('view',serialize(camera.current));
    const url=location.origin+location.pathname+'#'+q;
    try{await navigator.clipboard.writeText(url);setMessage(zh?'已複製連結，接收者需登入':'Copied. Sign-in required.')}
    catch{setFallback(url)}
  }
  const [previous]=useState(()=>{try{return parseView(localStorage.getItem(key+'.last'))}catch{return undefined}});
  return <>
    <button type="button" className={css.trigger} data-tour="view-tools" aria-haspopup="dialog" onClick={()=>{
      setMessage('');setFallback('');setOpen(true);dialog.current?.showModal();
    }}>{title}</button>
    {createPortal(<dialog ref={dialog} {...(preview?{open:true}:{})} data-preview={preview||undefined} aria-label={title} className={css.panel} onClose={()=>setOpen(false)}
      onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
      {(open || preview) && <div>
        <header><strong>{row?.name??room.name}</strong><button type="button" aria-label={zh?'關閉':'Close'} onClick={()=>dialog.current?.close()}>×</button></header>
        <section data-tour="view-presets">
          {(zh?['正面','背面','俯視']:['Front','Rear','Top']).map((text,i)=><button key={text} type="button" onClick={()=>{
            const canvas=document.querySelector('canvas[data-room-scene]');
            const aspect=canvas ? canvas.clientWidth/Math.max(1,canvas.clientHeight):1;
            jump(preset(room,row,i,row?deviceView(row):fitRoom(room.width,room.depth,room.height??3,aspect)));
          }}>{text}</button>)}
          {previous && <button type="button" onClick={()=>jump(previous)}>{zh?'上次視角':'Last view'}</button>}
        </section>
        <section>
          <button type="button" onClick={share}>{zh?'複製定位連結':'Copy view link'}</button>
          {web && hosts.map((id,i)=><a key={id} href={web+'zabbix.php?action=latest.view&filter_set=1&hostids%5B%5D='+id} rel="noreferrer" target="_blank">
            Zabbix · {row?.device.metrics?.linkedHosts?.find(h=>h.hostId===id)?.hostName || (i?id:row?.name)} ↗</a>)}
        </section>
        {fallback && <input readOnly aria-label={zh?'手動複製連結':'Copy link manually'} onFocus={e=>e.target.select()} value={fallback}/>}
        <form data-tour="view-favorite" onSubmit={e=>{
          e.preventDefault();
          const name=String(new FormData(e.currentTarget).get('label')).trim();
          if(!name||!camera.current)return;
          if(items.some(item=>item.name===name)){setMessage(zh?'名稱已使用':'Name already used');return}
          save([...items,{name,view:serialize(camera.current)}]);e.currentTarget.reset();
        }}>
          <input required name="label" maxLength={36} placeholder={zh?'收藏名稱':'Name this view'} aria-label={zh?'收藏名稱':'View name'}/>
          <button disabled={items.length>=8}>{zh?'收藏':'Save'} {items.length}/8</button>
        </form>
        {items.map(item=><section key={item.name}>
          <button type="button" onClick={()=>jump(parseView(item.view))}>{item.name}</button>
          <button type="button" aria-label={(zh?'移除 ':'Remove ')+item.name} onClick={()=>save(items.filter(i=>i!==item))}>×</button>
        </section>)}
        {rack && (onRack || preview) && <button type="button" data-tour="rack-capacity" onClick={() => {
          dialog.current?.close();
          onRack?.(rack.id);
        }}>{zh ? '查看機櫃' : 'Inspect rack'} · {rack.name} →</button>}
        {row && admin && <DeviceHistory id={row.id} zh={zh}/>}
        <details className={css.insight} data-tour="view-settings" onToggle={e=>setExpanded(e.currentTarget.open)}>
          <summary>{zh?'顯示時區':'Display time zone'} · {timeZone}</summary>
          {expanded && <select value={timeZone} aria-label={zh?'顯示時區':'Display time zone'} onChange={e=>{
            try{
              localStorage.setItem('twin.timeZone',e.target.value);
              location.reload();
            } catch {setMessage(zh?'瀏覽器無法儲存':'Browser storage unavailable')}
          }}>
            {zones.map(zone=>
              <option key={zone} value={zone}>{zone}</option>)}
          </select>}
          <div>{zh?'切換後會重新載入。合約日期維持原設定。':'Changing zone reloads the page. Contract dates stay fixed.'}</div>
        </details>
        {!!sites?.length && <details className={css.insight}>
          <summary>{zh?'其他站點':'Other sites'}</summary>
          <section>{sites.map(({name,url})=><a key={name+url} target="_blank" rel="noreferrer" href={url}>{name} ↗</a>)}</section>
        </details>}
        {message && <small role="status">{message}</small>}
      </div>}
    </dialog>,document.body)}
  </>;
}
