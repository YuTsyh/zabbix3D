import { useMemo, useState } from 'react';
import { buildGraph, impact } from '../lib/connectionGraph';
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
  const edges = (graph.get(current) ?? []).filter(e => filter === 'all' || (filter === 'network') === (e.kind === 'network'));
  const pages = Math.max(1, Math.ceil(edges.length / 8));
  const start = 8 * Math.min(page, pages - 1);
  const slice = edges.slice(start, start + 8);
  const count = Math.max(1, Math.ceil(slice.length / 2));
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
        <b>{t('失去所有已知電源路徑','No remaining recorded supply')} · {result.lost.length}</b>
        {!!result.lost.length && <div className={css.tools}>{show(result.lost)}</div>}
        {!!result.alternate.length && <><b>{t('另有供電路徑','Alternate supply path')} · {result.alternate.length}</b>
          <div className={css.tools}>{show(result.alternate)}</div></>}
        <b>{t('移除此節點後的網路分區','Remaining network components')} · {result.segments.length}</b>
        {result.segments.map((list, i) => <details key={i}><summary>
          {t('分區','Group')} {i+1} · {list.length} {t('台設備','devices')}</summary>
          <div className={css.tools}>{show(list)}</div></details>)}
      </section>}
      <p>{t('點設備可沿線查看。每條線先列本機埠，再列對端埠。','Follow a device to explore its links. Ports are listed local first.')}</p>
      {slice.length ? <div className={css.graph} data-tour="graph" style={{ minHeight: Math.max(192,count * 99) }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {slice.map((edge,i) => {
            const left = i % 2 === 0;
            const y = (Math.floor(i/2) + .5) * 100 / count;
            return <path key={i} d={`M50 50 C${left ? 26 : 74} 50 ${left ? 41 : 59} ${y} ${left ? 28 : 72} ${y}`}
              stroke={edge.kind === 'network' ? 'var(--color-neon)' : 'var(--tone-warn)'} fill="none"
              strokeWidth="2" vectorEffect="non-scaling-stroke" strokeDasharray={edge.kind === 'network' ? undefined : '5 3'} />;
          })}
        </svg>
        <strong className={css.center}>{name(current)}</strong>
        {slice.map((edge,i) => <button type="button" key={start+i} className={css.peer} data-kind={edge.kind}
          style={{ top: (Math.floor(i/2) + .5) * 100 / count + '%', left: i % 2 ? '70%' : '0%' }}
          onClick={() => visit(edge.id)} title={name(edge.id) + ' · ' + edge.local + ' / ' + edge.peer}>
          <b>{name(edge.id)}</b>
          <small>{edge.kind === 'network' ? t('網路','Network') : edge.kind === 'load' ? t('供電至','Feeds') : t('電源來自','Fed by')}</small>
          <small>{edge.local} {edge.kind === 'network' ? '↔' : edge.kind === 'load' ? '→' : '←'} {edge.peer}</small>
        </button>)}
      </div> : <p role="status">{t('此分類沒有線路。','No links in this category.')}</p>}
      {pages > 1 && <div className={css.tools}>
        <button disabled={!start} onClick={() => setPage(page-1)}>{t('上一頁','Previous')}</button>
        {start/8+1} / {pages}
        <button disabled={start/8+1 >= pages} onClick={() => setPage(page+1)}>{t('下一頁','Next')}</button>
      </div>}

    </div>
  </OrderDialog>;
}
