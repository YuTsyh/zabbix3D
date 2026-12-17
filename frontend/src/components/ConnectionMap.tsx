import {ActiveAlerts} from './dashboard/viewLinks';
import { useContext, useMemo, useState } from 'react';
import { buildGraph, impact, sharedPeers } from '../lib/connectionGraph';
import { OrderDialog } from './OrderDialog';
import css from './ConnectionMap.module.css';

type Props = {
  zh: boolean; id: string; index: Map<string, { name: string; type?: string }>;
  cables: Parameters<typeof buildGraph>[0]; close: () => void; locate?: (id: string) => void;
};
export default function ConnectionMap({ zh, id, index, cables, close, locate }: Props) {
  const graph = useMemo(() => buildGraph(cables), [cables]);
  const [trail, setTrail] = useState([id]);
  const current = trail[trail.length - 1];
  const [page, setPage] = useState(0);
  const [simulate, setSimulate] = useState(false);
  const [filter, setFilter] = useState('all');
  const t = (a: string, b: string) => zh ? a : b;
  const name = (key: string) => index.get(key)?.name ?? t('未知設備','Unknown device');
  const result = useMemo(() => simulate ? impact(graph, current) : null, [graph, current, simulate]);
  const ops=useContext(ActiveAlerts);
  const common=useMemo(()=>simulate && ops ? sharedPeers(graph,new Set(ops.inventory
    .filter(r=>r.status==='CRITICAL'||r.status==='WARNING').map(r=>r.id)))
    .filter(g=>g.id===current || g.devices.has(current)):[],[simulate,graph,ops,current]);
  const edges = (graph.get(current) ?? []).filter(e => filter === 'all' || (filter === 'network') === (e.kind === 'network'));
  const known = graph.get(current) ?? [];
  const unknown = cables.filter(w => w.sourceDeviceId === current || w.targetDeviceId === current).length - known.length;
  // Keep power sources on the left and loads on the right, even if a wire was drawn backwards.
  const sides = [edges.filter(e => e.kind === 'feed'), edges.filter(e => e.kind === 'load')];
  for (const edge of edges) {
    if (edge.kind === 'network') sides[sides[0].length <= sides[1].length ? 0 : 1].push(edge);
  }
  const singleSide = sides.some(col => !col.length);
  const perSide = singleSide ? 8 : 4;
  const pages = Math.max(1, Math.ceil(Math.max(...sides.map(col => col.length)) / perSide));
  const start = perSide * Math.min(page, pages - 1);
  const columns = sides.map(col => col.slice(start, start + perSide));
  const count = Math.max(...columns.map(col => col.length));
  const center = singleSide ? (columns[0].length ? 80 : 20) : 50;
  const focus = (next: string[]) => {
    setPage(0); setSimulate(false); setFilter('all'); setTrail(next);
  };
  const visit = (key: string) => focus([...trail, key]);
  const show = (list: string[]) => list.map(key =>
    <button key={key} type="button" onClick={() => visit(key)}>{name(key)}</button>);
  return <OrderDialog wide title={t('2D 連接圖','2D connections')} close={close}>
    <div className={css.tools} data-tour="map-tools">
      <button type="button" disabled={trail.length === 1} onClick={() => focus(trail.slice(0,-1))}>← {t('上一台','Back')}</button>
      {['all','network','power'].map((key,i) =>
        <button type="button" key={key} aria-pressed={filter === key} onClick={() => { setFilter(key); setPage(0); }}>
          {(zh ? ['全部','網路','供電'] : ['All','Network','Power'])[i]}
        </button>)}
      <button type="button" data-tour="impact" aria-pressed={simulate} onClick={() => setSimulate(!simulate)}>
        {t('影響預覽','Impact preview')}
      </button>
    </div>
    <div className={css.content} key={current + String(simulate)}>
      <div className={css.caption}>
        <b>{name(current)} · {edges.length} {t('條線路','links')}</b>
        {locate && index.has(current) && <button type="button" onClick={() => { close(); locate(current); }}>{t('3D 定位','Locate in 3D')}</button>}
      </div>
      {result && <section className={css.result} data-tour="impact-results" aria-live="polite">
        <h3>{t('假設此設備離線','If this device goes offline')} · {name(current)}</h3>
        <p>{t('依全部已登錄線路推算，未驗證實際備援、路由或服務狀態。','Based on all recorded cables. Redundancy, routing and service availability are unverified.')}</p>
        {!!common.length && <details open>
          <summary>{t('告警設備的共同連接點，需再查證','Peers shared by alerting devices · verify first')}</summary>
          {common.map(g=><div key={g.kind+g.id}>
            {g.kind==='feed'?t('供電','Supply'):t('網路','Network')} · {show([g.id])} · {g.devices.size}
            <div className={css.tools}>{show([...g.devices])}</div>
          </div>)}
        </details>}
        <b>{t('失去所有已知電源路徑','No remaining recorded supply')} · {result.lost.length}</b>
        {!!result.lost.length && <div className={css.tools}>{show(result.lost)}</div>}
        {!!result.alternate.length && <><b>{t('另有供電路徑','Alternate supply path')} · {result.alternate.length}</b>
          <div className={css.tools}>{show(result.alternate)}</div></>}
        <b>{t('移除此節點後的網路分區','Remaining network components')} · {result.segments.length}</b>
        {result.segments.map((list, i) => <details key={i}><summary>
          {t('分區','Group')} {i+1} · {list.length} {t('台設備','devices')}</summary>
          <div className={css.tools}>{show(list)}</div></details>)}
      </section>}
      <div className={css.legend}>
        <span>→ {t('電源輸出至輸入', 'Power out to in')}</span>
        <span>↔ {t('網路互連，非流量方向', 'Network link, not traffic direction')}</span>
      </div>
      {unknown > 0 && <p role="status">{t('埠類型不明，未繪製', 'Unclassified ports, links omitted')} · {unknown}</p>}
      {count ? <div className={css.graph} data-tour="graph" data-dense={count > 4} style={{ minHeight: Math.max(206, count * (count > 4 ? 55 : 105)) }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {columns.map((col, side) => col.map((edge,i) => {
            const y = (i + .5) * 100 / col.length;
            return <path key={side+'-'+i} d={side
              ? 'M'+center+' 50 C'+(center+15)+' 50 60 '+y+' 65 '+y+' H71'
              : 'M'+center+' 50 C'+(center-15)+' 50 40 '+y+' 35 '+y+' H29'}
              stroke={edge.kind === 'network' ? 'var(--accent)' : 'var(--tone-warn)'} fill="none"
              strokeWidth="2" vectorEffect="non-scaling-stroke" strokeDasharray={edge.kind === 'network' ? undefined : '5 3'} />;
          }))}
        </svg>
        <strong className={css.center} style={{left: (center - 12)+'%'}}><small>{t('本機','Selected')}</small>{name(current)}</strong>
        {columns.map((col, side) => col.map((edge,i) => {
          const top = (i + .5) * 100 / col.length + '%';
          const net = edge.kind === 'network';
          const arrow = net ? '↔' : '→';
          const description = net ? t('網路互連','Network peer')
            : edge.kind === 'feed' ? t('供電來源','Power source') : t('受電設備','Powered device');
          const ports = side ? [edge.local, edge.peer] : [edge.peer, edge.local];
          const local = t('本機', 'Local');
          const caption = side ? [local + ' ' + ports[0], ports[1]] : [ports[0], local + ' ' + ports[1]];
          return <div key={side+'-'+i} data-kind={edge.kind}>
            <span aria-hidden="true" className={css.arrow} style={{top, left: side ? '67%' : '33%'}}>{arrow}</span>
            <button type="button" className={css.peer} data-kind={edge.kind}
              style={{top, left: side ? '70%' : '0%'}} onClick={() => visit(edge.id)}
              title={name(edge.id)+' · '+description+' · '+ports.join(' '+arrow+' ')}>
              <small>{description}</small>
              <b>{name(edge.id)}</b>
              <small>{caption[0]} {arrow} {caption[1]}</small>
            </button>
          </div>;
        }))}
      </div> : <p role="status">{t('此分類沒有線路。','No links in this category.')}</p>}
      {pages > 1 && <div className={css.tools}>
        <button disabled={!start} onClick={() => setPage(start/perSide-1)}>{t('上一頁','Previous')}</button>
        {start/perSide+1} / {pages}
        <button disabled={start/perSide+1 >= pages} onClick={() => setPage(page+1)}>{t('下一頁','Next')}</button>
      </div>}

    </div>
  </OrderDialog>;
}
