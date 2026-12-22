import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import type { Health, OperationRow, QueueFilter } from '../../lib/operations';
import { commonText } from '../../i18n/common';
import { dashboardText } from '../../i18n/dashboard';
import css from './StatusRail.module.css';

const categories = [
  ['OK','ok','ok','var(--tone-ok)'],
  ['WARNING','warn','warning','var(--tone-warn)'],
  ['CRITICAL','crit','critical','var(--tone-error)'],
] as const;
type Group = typeof categories[number][0];
export type StatusRows = Record<Group, readonly OperationRow[]>;
type Props = {
  lang: string; counts: {ok:number; warning:number; critical:number};
  rows?: StatusRows; active?: QueueFilter; filter?: (status:Health)=>void; locate:(id:string)=>void;
};

export default function StatusRail({lang, counts, rows, active, filter, locate}:Props) {
  const [shown,setShown] = useState<Group>();
  const [limit,setLimit] = useState(20);
  const group = useRef<HTMLDivElement>(null);
  const touch = useRef(false);
  const id=useId();
  const [closing, setClosing] = useState(false);
  const hide = () => { setClosing(false); setShown(undefined); };
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(hide, 150);
    return () => window.clearTimeout(timer);
  }, [closing]);
  const show = (health:Group) => {
    setClosing(false);
    if(shown!==health) setLimit(20);
    setShown(health);
  };
  useEffect(() => {
    if (!shown) return;
    const outside=(e:PointerEvent) => { if (!group.current?.contains(e.target as Node)) hide(); };
    const escape=(e:KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (group.current?.contains(document.activeElement)) {
        e.preventDefault();
        e.stopPropagation();
        group.current.querySelector<HTMLButtonElement>('[data-health="'+shown+'"]')?.focus({preventScroll:true});
      }
      hide();
    };
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('keydown',escape,true);
    return () => {
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('keydown',escape,true);
    };
  },[shown]);
  const apply=(health:Group) => { hide(); filter?.(health); };
  return <div ref={group} className={css.rail} data-tour="toolbar-status" role="group"
    aria-label={dashboardText(lang,'dashboardToolbar.deviceStatusAcrossAllRooms')}
    onPointerEnter={()=>setClosing(false)}
    onPointerLeave={e=>{
      if(!shown || e.pointerType!=='mouse' || group.current?.querySelector(':focus-visible')) return;
      if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) hide();
      else setClosing(true);
    }}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)) hide();}}>
    {categories.map(([health,key,count,tone])=>{
      const visible=shown===health;
      const list=rows?.[health]??[];
      const name=commonText(lang,key);
      const label=dashboardText(lang,'dashboardToolbar.allRooms')+name+' · '+counts[count];
      return <div key={health} className={css.item} style={{'--signal':tone} as CSSProperties}>
        <button type="button" data-health={health} className={css.dot} disabled={!filter}
          aria-label={label} aria-pressed={active===health} aria-expanded={visible}
          aria-controls={visible?id+health:undefined}
          onPointerEnter={e=>{if(filter && e.pointerType==='mouse') show(health);}}
          onPointerDown={e=>{touch.current=e.pointerType==='touch';}}
          onPointerCancel={()=>{touch.current=false;}}
          onFocus={()=>{if(!touch.current) show(health);}}
          onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowDown'){
            e.preventDefault();
            show(health);
            requestAnimationFrame(()=>document.getElementById(id+health)?.querySelector('button')?.focus());
          }}}
          onClick={e=>{
            if(touch.current && e.detail && !visible) show(health); else apply(health);
            touch.current=false;
          }}>
          <span>{counts[count]}</span><b>{name}</b>
        </button>
        {visible && <section id={id+health} className={css.flyout} data-closing={closing} aria-label={label}>
          <div className={css.card}>
            <button type="button" className={css.head} aria-label={label} onClick={()=>apply(health)}>
              {name} · {counts[count]}<small>{dashboardText(lang,'dashboardToolbar.allRooms').replace(/[ ·]+$/,'')}</small>
              <svg aria-hidden="true" viewBox="0 0 18 18" stroke="currentColor" fill="none" strokeWidth="1.5" strokeLinecap="round">
                <path d="M2 4h14M5 9h8m-5 5h2"/>
              </svg>
            </button>
            <div className={css.list} onScroll={e=>{
              const el=e.currentTarget;
              if(el.scrollHeight-el.scrollTop-el.clientHeight<100 && limit<list.length) setLimit(n=>n+20);
            }}>
              {list.slice(0,limit).map(row=><button type="button" key={row.id} className={css.row}
                onFocus={e=>{if(!e.currentTarget.nextElementSibling && limit<list.length)setLimit(n=>n+20);}}
                onClick={()=>{hide();locate(row.id);}}>
                <strong>{row.name}</strong>
                <small>{[row.room.name,row.rack?.name,row.uPosition!=null?'U'+row.uPosition:''].filter(Boolean).join(' · ')}</small>
                {row.alarm?.name && <small className={css.event}>{row.alarm.name}</small>}
              </button>)}
              {!list.length && <p>{dashboardText(lang,'operationsPanel.noDevicesInThisCategory')}</p>}
            </div>
          </div>
        </section>}
      </div>;
    })}
  </div>;
}
