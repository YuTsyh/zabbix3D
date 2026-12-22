import { dashboardText } from '../../i18n/dashboard';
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

type Props={fit?:()=>void;preview?:boolean; sites?:{name:string;url:string}[];admin:boolean; rackId?:string; onRack?:(id:string)=>void;room:RoomData; row?:OperationRow; username:string; web?:string; lang: string;
  camera:{current:View|null}; go:(view:View)=>void;};
type Favorite={name:string;view:string};
function read(key:string):Favorite[]{
  try{
    const items=JSON.parse(localStorage.getItem(key)??'[]');
    return Array.isArray(items)?items.filter(v=>typeof v?.name==='string' && typeof v.view==='string' && parseView(v.view)).slice(0,8):[];
  }catch{return []}
}
export function ViewTools({fit,preview,sites,admin,rackId,onRack,room,row,username,web,lang,camera,go}:Props) {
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
  const title=dashboardText(lang, 'viewTools.views');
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
    catch{setMessage(dashboardText(lang, 'viewTools.browserStorageUnavailable'))}
  }
  function jump(view?:View){if(view){go(view);dialog.current?.close()}}
  async function share(){
    const q=new URLSearchParams(row?{device:row.id}:{room:room.id});
    if(camera.current)q.set('view',serialize(camera.current));
    const url=location.origin+location.pathname+'#'+q;
    try{await navigator.clipboard.writeText(url);setMessage(dashboardText(lang, 'viewTools.copiedSignInRequired'))}
    catch{setFallback(url)}
  }
  const [previous]=useState(()=>{try{return parseView(localStorage.getItem(key+'.last'))}catch{return undefined}});
  return <>
    <button type="button" className={css.trigger} data-tour="view-tools" aria-label={title} aria-haspopup="dialog" onClick={()=>{
      setMessage('');setFallback('');setOpen(true);dialog.current?.showModal();
    }}>
      <svg aria-hidden="true" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24">
        <path d="M3 6h4l2-3h6l2 3h4a1 1 0 0 1 1 1v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a1 1 0 0 1 1-1Z"/><circle cx="12" cy="12.5" r="4.2"/>
      </svg>
    </button>
    {createPortal(<dialog ref={dialog} {...(preview?{open:true}:{})} data-preview={preview||undefined} aria-label={title} className={css.panel} onClose={()=>setOpen(false)}
      onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
      {(open || preview) && <div>
        <header><strong>{row?.name??room.name}</strong><button type="button" aria-label={dashboardText(lang, 'orderDialog.close')} onClick={()=>dialog.current?.close()}>×</button></header>
        <section data-tour="view-presets">
          {fit && <button type="button" className={css.fit} onClick={()=>{fit();dialog.current?.close();}}>{dashboardText(lang,'viewTools.overview')}</button>}
          {([dashboardText(lang, 'viewTools.front'), dashboardText(lang, 'viewTools.rear'), dashboardText(lang, 'viewTools.top')]).map((text,i)=><button key={text} type="button" onClick={()=>{
            const canvas=document.querySelector('canvas[data-room-scene]');
            const aspect=canvas ? canvas.clientWidth/Math.max(1,canvas.clientHeight):1;
            jump(preset(room,row,i,row?deviceView(row):fitRoom(room.width,room.depth,room.height??3,aspect)));
          }}>{text}</button>)}
          {previous && <button type="button" onClick={()=>jump(previous)}>{dashboardText(lang, 'viewTools.lastView')}</button>}
        </section>
        <section>
          <button type="button" onClick={share}>{dashboardText(lang, 'viewTools.copyViewLink')}</button>
          {web && hosts.map((id,i)=><a key={id} href={web+'zabbix.php?action=latest.view&filter_set=1&hostids%5B%5D='+id} rel="noreferrer" target="_blank">
            Zabbix · {row?.device.metrics?.linkedHosts?.find(h=>h.hostId===id)?.hostName || (i?id:row?.name)} ↗</a>)}
        </section>
        {fallback && <input readOnly aria-label={dashboardText(lang, 'viewTools.copyLinkManually')} onFocus={e=>e.target.select()} value={fallback}/>}
        <form data-tour="view-favorite" onSubmit={e=>{
          e.preventDefault();
          const name=String(new FormData(e.currentTarget).get('label')).trim();
          if(!name||!camera.current)return;
          if(items.some(item=>item.name===name)){setMessage(dashboardText(lang, 'viewTools.nameAlreadyUsed'));return}
          save([...items,{name,view:serialize(camera.current)}]);e.currentTarget.reset();
        }}>
          <input required name="label" maxLength={36} placeholder={dashboardText(lang, 'viewTools.nameThisView')} aria-label={dashboardText(lang, 'viewTools.viewName')}/>
          <button disabled={items.length>=8}>{dashboardText(lang, 'viewTools.save')} {items.length}/8</button>
        </form>
        {items.map(item=><section key={item.name}>
          <button type="button" onClick={()=>jump(parseView(item.view))}>{item.name}</button>
          <button type="button" aria-label={(dashboardText(lang, 'viewTools.remove'))+item.name} onClick={()=>save(items.filter(i=>i!==item))}>×</button>
        </section>)}
        {rack && (onRack || preview) && <div data-tour="rack-capacity" className={css.rackPicker}>
          <strong>{dashboardText(lang,'viewTools.inspectRack')}</strong>
          <section>{room.racks.map(r=><button type="button" key={r.id} aria-pressed={r.id===(rackId ?? row?.rack?.id)}
            onClick={()=>{dialog.current?.close();onRack?.(r.id);}}>{r.name} ↗</button>)}</section>
        </div>}
        {row && admin && <DeviceHistory id={row.id} lang={lang}/>}
        <details className={css.insight} data-tour="view-settings" onToggle={e=>setExpanded(e.currentTarget.open)}>
          <summary>{dashboardText(lang, 'viewTools.displayTimeZone')} · {timeZone}</summary>
          {expanded && <select value={timeZone} aria-label={dashboardText(lang, 'viewTools.displayTimeZone')} onChange={e=>{
            try{
              localStorage.setItem('twin.timeZone',e.target.value);
              location.reload();
            } catch {setMessage(dashboardText(lang, 'viewTools.browserStorageUnavailable'))}
          }}>
            {zones.map(zone=>
              <option key={zone} value={zone}>{zone}</option>)}
          </select>}
          <div>{dashboardText(lang, 'viewTools.changingZoneReloadsThePageContractDates')}</div>
        </details>
        {!!sites?.length && <details className={css.insight}>
          <summary>{dashboardText(lang, 'viewTools.otherSites')}</summary>
          <section>{sites.map(({name,url})=><a key={name+url} target="_blank" rel="noreferrer" href={url}>{name} ↗</a>)}</section>
        </details>}
        {message && <small role="status">{message}</small>}
      </div>}
    </dialog>,document.body)}
  </>;
}
