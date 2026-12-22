import { cablingText } from '../i18n/cabling';
import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { Edge } from '../lib/connectionGraph';
import type { Operations } from '../lib/operations';
import { easeWires, fitWires, matches, wireLayout, wireViewport, zoomWires, type Filter, type MapView, type WireLink } from './wireLayout';
import css from './ConnectionMap.module.css';

type Props = {
  graph: Map<string, Edge[]>; current: string; filter: Filter; list: boolean;
  inventory?: Operations['inventory']; name: (id: string) => string; t: (zh: string, en: string) => string;
  visit: (id: string, key: string) => void;
  view?: MapView; change: (view: MapView | undefined) => void;
};
type Point = { x: number; y: number };

function gesture(points: Map<number, Point>) {
  const [a, b] = points.values();
  return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.hypot(a.x-b.x, a.y-b.y) }
    : { ...a, span: 0 };
}

type Motion = {
  from: MapView; target: MapView; start: number; duration: number; reset: boolean;
};

function useWireMotion(camera: MapView, initial: MapView, change: Props['change']) {
  const raf = useRef(0);
  const pending = useRef<Motion | null>(null);
  const lastFrame = useRef<number | null>(null);
  const currentView = () => pending.current?.target ?? camera;
  const stop = () => {
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    pending.current = null;
    lastFrame.current = null;
  };
  const tick = (now: number) => {
    const motion = pending.current;
    if (!motion) return;
    // A slow first paint (e.g. a busy 3D scene) must not consume the tween.
    if (lastFrame.current === null) motion.start = Math.max(motion.start, now - 20);
    lastFrame.current = now;
    const progress = motion.duration ? (now - motion.start) / motion.duration : 1;
    if (progress >= 1) {
      raf.current = 0;
      pending.current = null;
      lastFrame.current = null;
      change(motion.reset ? undefined : motion.target);
    } else {
      change(easeWires(motion.from, motion.target, progress));
      raf.current = requestAnimationFrame(tick);
    }
  };
  // Coalesce wheel bursts on one timeline. Direct manipulation is applied
  // on the very next paint, without a tail after the fingers lift.
  const schedule = (next?: MapView, direct = false) => {
    if (!direct && (!window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      stop();
      change(next);
      return;
    }
    const start = lastFrame.current ?? pending.current?.start ?? performance.now();
    pending.current = { from: camera, target: next ?? initial, start, duration: direct ? 0 : 170, reset: !next };
    if (!raf.current) raf.current = requestAnimationFrame(tick);
  };
  const interrupt = () => { if (pending.current?.duration) stop(); };
  return { currentView, schedule, stop, interrupt };
}

function usePanZoom({ graph, current, filter, list, view, change }: Props) {
  const plane = useRef<HTMLDivElement>(null);
  const [size, resize] = useState({ width: 900, height: 490 });
  const spread = size.width < 510 ? 2.55 : 1;
  const layout = useMemo(() => wireLayout(graph, current, filter, spread), [graph, current, filter, spread]);
  const initial = useMemo(() => fitWires(layout, size, false), [layout,size]);
  const all = useMemo(() => fitWires(layout, size, true), [layout, size]);
  const camera = view ?? initial;
  const pointers = useRef(new Map<number, Point>());
  const start = useRef<Point>({x:0,y:0});
  const moved = useRef(false);
  const { currentView, schedule, stop, interrupt } = useWireMotion(camera, initial, change);
  function zoom(factor: number, x = 0, y = 0) {
    return zoomWires(currentView(), factor, x, y, initial.zoom, layout.depth, Math.min(.08, all.zoom));
  }
  const wheel = useRef<(event: WheelEvent) => void>(() => {});
  useLayoutEffect(() => {
    wheel.current = event => {
      event.preventDefault();
      const box = plane.current!.getBoundingClientRect();
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size.height : 1);
      schedule(zoom(Math.exp(-Math.max(-180, Math.min(180, pixels)) * .003),
        event.clientX - box.left - box.width/2, event.clientY - box.top - box.height/2));
    };
  });
  useLayoutEffect(() => {
    const el = plane.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth, height = el.clientHeight;
      if (width && height) resize(old => old.width === width && old.height === height ? old : {width,height});
    };
    measure();
    const onWheel = (event: WheelEvent) => wheel.current(event);
    el.addEventListener('wheel', onWheel, { passive: false });
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    return () => {
      el.removeEventListener('wheel', onWheel);
      observer?.disconnect();
      stop();
      pointers.current.clear();
    };
  }, [list, layout.depth > 0]);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    interrupt();
    const points = pointers.current;
    start.current = {x:e.clientX, y:e.clientY};
    moved.current = points.size > 0;
    points.set(e.pointerId, start.current);
    ((e.target as Element).closest('button') ?? e.currentTarget).setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const points = pointers.current;
    if (!points.has(e.pointerId)) return;
    if (!moved.current && Math.hypot(e.clientX-start.current.x, e.clientY-start.current.y) < 5) return;
    moved.current = true;
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
    const before = gesture(points);
    points.set(e.pointerId, {x:e.clientX, y:e.clientY});
    const after = gesture(points);
    let next = currentView();
    if (before.span > 1 && after.span > 1) {
      const box = e.currentTarget.getBoundingClientRect();
      next = zoom(after.span / before.span, before.x-box.left-box.width/2, before.y-box.top-box.height/2);
    }
    schedule({...next, x:next.x+after.x-before.x, y:next.y+after.y-before.y}, true);
  };
  const up = (e: PointerEvent) => { pointers.current.delete(e.pointerId); };
  const pan = (dx: number, dy: number) => {
    interrupt();
    const previous = currentView();
    schedule({ ...previous, x: previous.x + dx, y: previous.y + dy }, true);
  };
  return { plane, layout, camera, size, all, schedule, zoom, pan, moved, down, move, up };
}

function curve(link: WireLink, x: number, y: number, z: number, half: number, height = 0) {
  const { from: a, to: b, lane } = link;
  const side = a.x === b.x ? Math.sign(a.x) : Math.sign(b.x-a.x);
  const sx = x + a.x*z + side*half, sy = y + a.y*z + link.startSlot*height;
  const tx = x + b.x*z + (a.x === b.x ? side : -side)*half, ty = y + b.y*z + link.endSlot*height;
  const extra = !link.network ? 0 : (lane % 2 ? 1 : -1) * Math.ceil(lane/2) * 20*z;
  if (a.x === b.x) {
    const bend = sx + side * (42 + lane * 12)*z;
    return 'M'+sx+' '+sy+' C'+bend+' '+sy+' '+bend+' '+ty+' '+tx+' '+ty;
  }
  const mid = (sx+tx)/2;
  const bend = a.x*b.x < 0 && Math.abs(sy-ty) < 100*z
    ? (sy < y ? -1 : 1)*112*z + extra : extra;
  return 'M'+sx+' '+sy+' C'+mid+' '+(sy+bend)+' '+mid+' '+(ty+bend)+' '+tx+' '+ty;
}

export function WireMap(props: Props) {
  const { graph, current, filter, t, name, visit, list, inventory } = props;
  const { plane, layout, camera, size, all, schedule, zoom, pan, moved, down, move, up } = usePanZoom(props);
  const marker = useId();
  const [hover, setHover] = useState('');
  const warnings = useMemo(() => new Map(inventory?.filter(r =>
    r.status === 'CRITICAL' || r.status === 'WARNING').map(r => [r.id, r.status])), [inventory]);
  const describe = (edge: Edge) => edge.kind === 'network' ? t(...cablingText.tuple('wireMap.networkPeer'))
    : edge.kind === 'feed' ? t(...cablingText.tuple('wireMap.powerSource')) : t(...cablingText.tuple('wireMap.poweredDevice'));
  const ports = (edge: Edge, direct = true) => {
    const local = (direct ? t(...cablingText.tuple('wireMap.local')) : '') + edge.local;
    return edge.kind === 'feed' ? edge.peer + ' → ' + local
      : local + (edge.kind === 'network' ? ' ↔ ' : ' → ') + edge.peer;
  };
  const prefix = useMemo(() => {
    const word = name(current).match(/^\S+\s+/)?.[0];
    return word && layout.nodes.every(n => name(n.id).startsWith(word)) ? word : '';
  }, [layout, current, name]);
  if (!layout.depth) return <p role="status">{t(...cablingText.tuple('wireMap.noLinksInThisCategory'))}</p>;
  if (list) return <div className={css.linkList} data-tour="graph" data-list="true">
    {graph.get(current)?.filter(edge => matches(edge, filter)).map((edge, i) => {
      const key = JSON.stringify([edge.id,edge.local,edge.peer,i]);
      return <button key={key} type="button" data-map-peer={key} onClick={() => visit(edge.id,key)}>
        <b>{name(edge.id)}</b> <small>{describe(edge)} · {ports(edge)}</small>
      </button>;
    })}
  </div>;

  const { width, height } = size;
  const x = width/2 + camera.x, y = height/2 + camera.y, z = camera.zoom;
  const detail = z >= .82, dots = z < .16;
  const names = z >= .23 || (layout.spread > 1 && !dots);
  const { card, box, depth } = wireViewport(camera, width, layout.spread, layout.depth);
  const arrow = Math.min(8, Math.max(3, z * 16), box * .26);
  const active = layout.nodes.filter(n => n.depth <= depth);
  const onscreen = active.filter(n => Math.abs(x + n.x*z - width/2) < (width+card)/2 + 32
    && Math.abs(y + n.y*z - height/2) < (height+box)/2 + 32);
  const paths = layout.paths.filter(({from:a,to:b}) =>
    Math.max(a.depth,b.depth) <= depth && (depth > 1 || !a.depth || !b.depth)
    && x+Math.max(a.x,b.x)*z >= -100 && x+Math.min(a.x,b.x)*z <= width+100
    && y+Math.max(a.y,b.y)*z >= -100 && y+Math.min(a.y,b.y)*z <= height+100);
  // Overview batches very large connected components into a few SVG paths.
  // Zoom in around any point to recover the interactive nodes and ports.
  const overview = dots ? {
    network: [] as string[], power: [] as string[], normal: [] as string[], alarm: [] as string[],
  } : null;
  if (overview) {
    for (const link of paths) overview[link.network ? 'network' : 'power'].push(curve(link,x,y,z,0));
    for (const n of onscreen) overview[warnings.has(n.id) ? 'alarm' : 'normal']
      .push('M'+(x+n.x*z)+' '+(y+n.y*z)+'h.1');
  }
  const related = new Set([hover]);
  if (hover) for (const {from,to} of paths) {
    if (from.id === hover) related.add(to.id);
    if (to.id === hover) related.add(from.id);
  }
  return <div className={css.explorer} data-tour="graph" data-list="false" data-depth={depth}>
    <div className={css.zoom}>
      <span>{t(...cablingText.tuple('wireMap.map'))}{active.length}{t(...cablingText.tuple('wireMap.devices'))}</span>
      <button type="button" aria-label={t(...cablingText.tuple('wireMap.zoomMapOut'))} onClick={() => schedule(zoom(.61))}>−</button>
      <button type="button" aria-label={t(...cablingText.tuple('wireMap.resetMap'))} onClick={() => schedule()}>{Math.max(1,Math.round(z*100))}%</button>
      <button type="button" aria-label={t(...cablingText.tuple('wireMap.zoomMapIn'))} onClick={() => schedule(zoom(1/.61))}>＋</button>
      <button type="button" onClick={() => schedule(all)}>{t(...cablingText.tuple('wireMap.fitAll'))}</button>
    </div>
    {filter === 'power' && layout.sources.length > 0 && <div className={css.sources}>
      {t(...cablingText.tuple('wireMap.recordedUpstreamSources'))} · {layout.sources.map(name).join(t('、', ', '))}
    </div>}
    <div className={css.plane} ref={plane} tabIndex={0} role="group" aria-label={t(...cablingText.tuple('wireMap.connectionsDragOrUseArrowKeysTo'))}
      onDoubleClick={e => {
        if ((e.target as Element).closest('button')) return;
        const rect = e.currentTarget.getBoundingClientRect();
        schedule(zoom(2, e.clientX - rect.left - width/2, e.clientY - rect.top - height/2));
      }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onPointerLeave={() => setHover('')}
      onClickCapture={e => { if (e.detail && moved.current) { e.preventDefault(); e.stopPropagation(); } }}
      onKeyDown={e => {
        if (e.key === '+' || e.key === '=') schedule(zoom(1/.61));
        else if (e.key === '-') schedule(zoom(.61));
        else if (e.key === 'Home') schedule();
        else if (e.key.startsWith('Arrow')) pan(
          e.key === 'ArrowLeft' ? 90 : e.key === 'ArrowRight' ? -90 : 0,
          e.key === 'ArrowUp' ? 90 : e.key === 'ArrowDown' ? -90 : 0);
        else return;
        e.preventDefault();
      }}>
      <svg width="100%" height="100%" aria-hidden="true">
        <defs>
          <marker id={marker} viewBox="0 0 10 10" refX="10" refY="5" markerUnits="userSpaceOnUse" markerWidth={arrow} markerHeight={arrow} orient="auto">
            <polygon points="0,0 10,5 0,10" fill="var(--tone-warn)"/>
          </marker>
        </defs>
        {overview ? <>
          <path d={overview.network.join('')} stroke="var(--accent)" fill="none" opacity=".42"/>
          <path d={overview.power.join('')} stroke="var(--tone-warn)" fill="none" opacity=".52"/>
          <path d={overview.normal.join('')} stroke="var(--text-muted)" strokeWidth="4" strokeLinecap="round"/>
          <path d={overview.alarm.join('')} stroke="var(--tone-error)" strokeWidth="6" strokeLinecap="round"/>
          <circle cx={x} cy={y} r="5" fill="var(--accent)"/>
        </> : paths.map((link,i) => {
          const hot = hover && (link.from.id === hover || link.to.id === hover);
          return <path key={i} d={curve(link,x,y,z,card/2,box)} fill="none"
            stroke={link.network ? 'var(--accent)' : 'var(--tone-warn)'}
            strokeWidth={hot ? 2.6 : 1.45} opacity={hover ? hot ? 1 : .14 : link.from.depth && link.to.depth ? .68 : .9}
            strokeDasharray={link.network ? undefined : '5 3'}
            markerEnd={link.network ? undefined : 'url(#'+marker+')'}/>;
        })}
      </svg>
      {!overview && onscreen.map(node => {
        const edge = node.direct[0] ?? node.via?.edge;
        const root = !node.depth;
        const label = name(node.id);
        const kind = root ? t(...cablingText.tuple('wireMap.selected')) : node.via ? t(...cablingText.tuple('wireMap.via')) + name(node.via.parent) : edge ? describe(edge) : '';
        const text = node.via ? ports(node.via.edge,false) : node.direct.map(e=>ports(e)).join(' · ');
        const compactPorts = node.direct.length > 1 && node.direct.every(e => e.kind === 'feed')
          ? node.direct.map(e => e.peer + ' → ' + e.local.replace(/^Power Input /, 'IN ')).join(' · ')
          : text;
        const key = 'device:' + node.id;
        const compact = card < 138;
        const short = compact && prefix ? label.slice(prefix.length) || label : label;
        const limit = Math.max(5, Math.floor((card - 7) / 6.1));
        const title = compact && short.length > limit * (box > 32 ? 2 : 1)
          ? short.slice(0, 2) + '…' + short.slice(3-limit) : short;
        return <button type="button" key={node.id} className={css.node} data-compact={compact && box >= 32}
          style={{left:x+node.x*z, top:y+node.y*z, width:card, height:box, opacity:hover && !related.has(node.id) ? .5 : 1}}
          data-root={root} data-kind={edge?.kind} data-status={warnings.get(node.id)}
          data-map-peer={key} title={[label,kind,text].filter(Boolean).join(' · ')}
          aria-label={[kind,label,text].filter(Boolean).join(' ')}
          onPointerEnter={e=>{if(e.pointerType==='mouse' && !e.buttons) setHover(node.id);}}
          onPointerLeave={() => setHover('')}
          onFocus={()=>setHover(node.id)} onBlur={()=>setHover('')}
          onClick={() => root ? schedule() : visit(node.id,key)}>
          {detail && kind && <small>{kind}</small>}
          {names && <b style={compact ? {fontSize:card < 78 ? 10 : 12} : undefined}>{title}</b>}
          {detail && text && <small>{compactPorts}</small>}
        </button>;
      })}
    </div>
  </div>;
}
