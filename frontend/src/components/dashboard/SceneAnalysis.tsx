import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import type { DeviceConnectionRow } from '../../lib/connectionIndex';
import { displayTime, zoneLabel } from '../../lib/displayTime';
import { isSimulatableCable, simulateFault, type Fault } from '../../lib/faultSimulation';
import { heatColor, heatStops } from '../../lib/heatmap';
import type { Inspections } from '../../lib/insights';
import { locationLabel, type OperationRow, type Operations } from '../../lib/operations';
import { withDeadline } from '../../lib/request';
import {
  analysisText as t, faultReading, frameReadings, heatReading, impacts, metrics, states, stateColors,
  type Layer, type Metric, type Paint, type Replay,
} from '../../lib/sceneAnalysis';
import s from './SceneAnalysis.module.css';

const modes = ['heat','fault','replay'] as const;
type Mode = typeof modes[number];
type Props = {
  lang: string;
  room: { id:string; name:string };
  data: Operations;
  wires?: DeviceConnectionRow[];
  wiringError: boolean;
  publish: (layer: Layer | undefined) => void;
  close: () => void;
  locate: (row?: OperationRow) => void;
};

function useReadings(mode: Mode, roomId: string) {
  const { expireSession } = useAuth();
  const [heat, setHeat] = useState<Inspections>();
  const [replay, setReplay] = useState<Replay>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    setHeat(undefined);
    setReplay(undefined);
    setFailed(false);
    if (mode === 'fault') return;
    const path = mode === 'heat' ? 'inspections' : 'replay?roomId=' + encodeURIComponent(roomId);
    let timer: number;
    let disposed = false;
    let controller: AbortController;
    async function read() {
      controller = new AbortController();
      try {
        const result = await withDeadline(async signal => {
          const response = await fetch('/api/operations/' + path, { cache:'no-store', signal });
          if (response.status === 401 && !disposed) expireSession();
          if (!response.ok) throw Error('Analysis unavailable');
          return response.json();
        }, controller);
        if (disposed) return;
        if (mode === 'heat') setHeat(result);
        else setReplay(result);
        setFailed(false);
      } catch {
        if (disposed) return;
        setHeat(undefined);
        setFailed(true);
      }
      if (mode === 'heat' && !disposed) timer = window.setTimeout(read, 30000);
    }
    void read();
    return () => {
      disposed = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [mode, roomId, reload, expireSession]);
  return { heat, replay, failed, refresh: () => setReload(n => n+1) };
}

export default function SceneAnalysis({ lang, room, data, wires, wiringError, publish, close, locate }: Props) {
  const [mode, setMode] = useState<Mode>('heat');
  const [metric, setMetric] = useState<Metric>('cpu');
  const [fault, setFault] = useState<Fault>({kind:'device',id:''});
  const [picked, setPicked] = useState('');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(40);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const back = useRef<HTMLButtonElement>(null);
  const { heat, replay, failed, refresh } = useReadings(mode,room.id);
  const last = (replay?.frames.length ?? 1) - 1;
  const current = Math.min(index,last);
  const frame = replay?.frames[current];
  const rows = useMemo(() => data.inventory.filter(row => row.room.id === room.id), [data,room.id]);
  const cables = useMemo(() => {
    if (mode !== 'fault' || !wires) return [];
    const ids = new Set(rows.map(row => row.id));
    return wires.filter(isSimulatableCable).filter(wire => ids.has(wire.sourceDeviceId) || ids.has(wire.targetDeviceId));
  }, [mode,rows,wires]);
  const cut = fault.kind === 'cable' ? cables.find(c => c.id === fault.id) : undefined;
  const validFault = fault.id && (fault.kind === 'device' ? rows.some(r => r.id === fault.id) : !!cut);
  const impact = useMemo(() => mode === 'fault' && wires && validFault ? simulateFault(wires,fault) : undefined,
    [mode,wires,validFault,fault]);
  const history = useMemo(() => mode === 'replay' && replay && frame ? frameReadings(lang,replay,current) : undefined,
    [mode,replay,frame,current,lang]);
  const details = useMemo(() => {
    if (history) return history.details;
    const result = new Map<string,Paint>();
    if (mode === 'heat' && heat) {
      const readings = new Map(heat.rows.map(row => [row.id,row]));
      for (const row of rows) result.set(row.id,heatReading(lang,metric,readings.get(row.id)));
    }
    if (mode === 'fault') {
      for (const row of rows) result.set(row.id,faultReading(lang,impact?.get(row.id)));
      impact?.forEach((outcome,id) => result.set(id,faultReading(lang,outcome)));
    }
    return result;
  }, [mode,history,rows,heat,metric,lang,impact]);
  const pick = useCallback((id: string) => {
    setPicked(id);
    if (mode === 'fault') setFault({kind:'device',id});
  }, [mode]);
  const target = fault.kind === 'device' ? data.byId.get(fault.id)?.name : t(lang,'cable');
  const caption = mode === 'heat' ? t(lang,'heat') + ' · ' + t(lang,metric)
    : mode === 'fault' ? t(lang,'simulation') + (validFault ? ' · ' + target : '')
    : t(lang,'replay') + (frame ? ' · ' + displayTime(frame.at,true) : '');

  useLayoutEffect(() => {
    const colors = new Map<string,string>();
    details.forEach((reading,id) => colors.set(id,reading.color));
    publish({ colors, details, caption, pick, cut });
  }, [details, caption, pick, cut, publish]);
  useLayoutEffect(() => {
    back.current?.focus({preventScroll:true});
    return () => publish(undefined);
  }, [publish]);
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]') &&
          !(event.target instanceof HTMLInputElement && event.target.value && event.target.type === 'search')) close();
    }
    window.addEventListener('keydown',escape);
    return () => window.removeEventListener('keydown',escape);
  }, [close]);
  useEffect(() => {
    if (!playing || mode !== 'replay' || current >= last) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setIndex(current+1),1200 / speed);
    return () => window.clearTimeout(timer);
  }, [playing,current,last,mode,speed]);
  function seek(next:number) {
    setPlaying(false);
    setIndex(next);
  }
  function changeMode(next:Mode) {
    if (mode === next) return;
    setMode(next);
    setPicked('');
    setFault({kind:'device',id:''});
    seek(0);
    setQuery('');
    setLimit(40);
  }

  const visible = useMemo(() => {
    const text = query.trim().toLowerCase();
    const candidates = impact ? data.inventory.filter(row => impact.has(row.id)) : rows;
    return candidates.filter(row => details.has(row.id) && (!text ||
      [row.name,row.rack?.name,row.room.name].some(name => name?.toLowerCase().includes(text))))
      .sort((a,b) => details.get(b.id)!.rank - details.get(a.id)!.rank);
  }, [rows,impact,data,details,query]);
  const selected = data.byId.get(picked);
  const ready = mode === 'fault' ? !!impact : mode === 'heat' ? !!heat : !!history;
  const problem = mode === 'fault' ? wiringError : failed;
  const measured = mode === 'heat' ? Array.from(details.values()).filter(v => v.rank >= 0).length : 0;
  const deviceName = (id?:string) => data.byId.get(id ?? '')?.name ?? '—';
  return <section className={s.panel} data-analysis={mode} aria-label={t(lang,'title')}>
    <div className={s.header}>
      <button ref={back} type="button" onClick={close} data-analysis-back="">‹ {t(lang,'back')}</button>
      <button type="button" onClick={() => locate()}>{t(lang,'restore')}</button>
    </div>
    <h3>{t(lang,'title')} <small>{room.name}</small></h3>
    <div className={s.tabs} role="group" aria-label={t(lang,'title')}>
      {modes.map(key => <button type="button" key={key} data-mode={key} aria-pressed={key === mode}
        onClick={() => changeMode(key)}>{t(lang,key)}</button>)}
    </div>
    {mode === 'heat' && <>
      <div className={s.tabs} role="group" aria-label={t(lang,'metric')}>
        {metrics.map(key => <button type="button" key={key} data-metric={key} aria-pressed={metric === key}
          onClick={() => setMetric(key)}>{t(lang,key)}</button>)}
      </div>
      <div>
        <div className={s.scale} style={{background:'linear-gradient(90deg,' + heatStops.map(heatColor).join(',') + ')'}}/>
        <div className={s.line}>{heatStops.map(n => <span key={n}>{n}{metric === 'risk' ? '' : '%'}</span>)}</div>
      </div>
      <div className={s.line}>
        <span><i style={{background:heatColor(null)}}/>{t(lang,'unknown')}</span>
        {heat && <strong>{t(lang,'coverage',{known:measured,total:rows.length})}</strong>}
      </div>
      <p>{t(lang,metric === 'risk' ? 'riskHint' : 'heatHint')}</p>
    </>}
    {mode === 'fault' && <>
      <div className={s.tabs} role="group" aria-label={t(lang,'target')}>
        {(['device','cable'] as const).map(kind => <button key={kind} type="button" data-fault={kind} aria-pressed={fault.kind === kind}
          onClick={() => { setFault({kind,id:''}); setPicked(''); }}>{t(lang,kind)}</button>)}
      </div>
      <select data-target="" aria-label={t(lang,'target')} disabled={!wires}
        value={validFault ? fault.id : ''} onChange={e => { setFault({...fault,id:e.target.value}); setPicked(''); }}>
        <option value="">{t(lang,fault.kind === 'device' ? 'choose' : 'chooseCable')}</option>
        {fault.kind === 'device' ? rows.map(r => <option key={r.id} value={r.id}>{r.name} · {locationLabel(r,lang)}</option>)
          : cables.map(c => <option value={c.id} key={c.id}>{deviceName(c.sourceDeviceId)} {c.sourcePort} ↔ {deviceName(c.targetDeviceId)} {c.targetPort}</option>)}
      </select>
      {wires && fault.kind === 'cable' && !cables.length && <p>{t(lang,'noWires')}</p>}
      {impact && <>
        <div className={s.line}><strong>{t(lang,'scope')}</strong>
          <button type="button" onClick={() => {setFault({...fault,id:''}); setPicked('');}}>{t(lang,'reset')}</button></div>
        <div className={s.counts} role="status">
          {impacts.map(key => {
            const count = [...impact.values()].filter(value => value === key).length;
            const item = faultReading(lang,key);
            return count > 0 && <span key={key}><i style={{background:item.color}}/>{item.label} {count}</span>;
          })}
          {!impact.size && t(lang,'unchanged')}
        </div>
      </>}
      <p>{t(lang,'faultHint')}</p>
    </>}
    {mode === 'replay' && replay && history && frame && <>
      <div className={s.line}><strong>{displayTime(frame.at,true)} {zoneLabel}</strong>
        <span>{current + 1} / {last + 1}</span></div>
      <input type="range" min={0} max={last} value={current} aria-label={t(lang,'at')} disabled={!last}
        aria-valuetext={displayTime(frame.at,true)} onChange={e => seek(Number(e.target.value))}/>
      <div className={s.transport}>
        <button type="button" aria-label={t(lang,'previous')} onClick={() => seek(current-1)} disabled={!current}>◀</button>
        <button type="button" data-play="" aria-pressed={playing} disabled={!last}
          onClick={() => { if (current === last) setIndex(0); setPlaying(!playing); }}>{t(lang,playing?'pause':'play')}</button>
        <button type="button" aria-label={t(lang,'next')} onClick={() => seek(current+1)} disabled={current === last}>▶</button>
        <select value={speed} aria-label={t(lang,'speed')} onChange={e => setSpeed(Number(e.target.value))}>
          {[1,2,4].map(n => <option key={n} value={n}>{n}×</option>)}
        </select>
      </div>
      <div className={s.counts}>
        {states.map(key => <span key={key}><i style={{background:stateColors[key]}}/>{t(lang,key)} {history.counts[key]}</span>)}
        {!!current && <strong>{t(lang,'changed',{n:history.changes})}</strong>}
      </div>
      <p>{t(lang,'replayHint',{minutes:replay.intervalSec/60})}</p>
      {replay.unavailable && <strong role="alert">{t(lang,'archiveError')}</strong>}
      {history.gap && <strong>{t(lang,'gap')}</strong>}
      {!last && <p>{t(lang,'first')}</p>}
    </>}
    {problem && <strong role="alert">{t(lang,mode === 'fault' ? 'wiresError' : 'error')}</strong>}
    {!problem && (mode === 'fault' ? !wires : !ready) && <p role="status">{t(lang,'loading')}</p>}
    {mode !== 'fault' && <div className={s.line}>
      <button type="button" onClick={() => {seek(0); refresh();}}>{t(lang,'refresh')}</button>
      <span>{mode === 'heat' ? heat && displayTime(heat.asOf) + ' ' + zoneLabel : current === last && t(lang,'now')}</span>
    </div>}
    {selected && details.has(picked) && <strong role="status">{selected.name} · {details.get(picked)!.label}</strong>}
    {ready && <>
      <input type="search" placeholder={t(lang,'search')} aria-label={t(lang,'search')} value={query}
        onChange={e => { setQuery(e.target.value); setLimit(40); }}/>
      <div className={s.results}>
        {!visible.length && <p>{t(lang,'empty')}</p>}
        {visible.slice(0,limit).map(row => {
          const item = details.get(row.id)!;
          const outside = row.room.id !== room.id;
          return <button type="button" key={row.id} data-reading={row.id} data-changed={item.changed} disabled={outside}
            title={t(lang,outside ? 'outside' : 'locate',{name:row.name})}
            onClick={() => { setPicked(row.id); locate(row); }}>
            <i style={{background:item.color}}/>
            <span>{row.name}<small>{locationLabel(row,lang)}</small></span>
            <b>{item.label}</b>
          </button>;
        })}
      </div>
      {visible.length > limit && <button type="button" onClick={() => setLimit(limit+40)}>{t(lang,'more')}</button>}
    </>}
  </section>;
}
