import { ActiveAlerts } from './dashboard/viewLinks';
import { useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildGraph, impact, sharedPeers, type Edge } from '../lib/connectionGraph';
import { indexDeviceConnections, type ConnectionIndex } from '../lib/connectionIndex';
import { OrderDialog } from './OrderDialog';
import css from './ConnectionMap.module.css';

type Props = {
  zh: boolean; id: string; index: Map<string, { name: string; type?: string }>;
  cables: Parameters<typeof buildGraph>[0]; connectionIndex?: ConnectionIndex;
  close: () => void; locate?: (id: string) => void;
};
type Filter = 'all' | 'network' | 'power';
type GroupState = { open?: boolean; page?: number };
type Frame = {
  id: string;
  page: number;
  filter: Filter;
  simulate: boolean;
  groups: Record<string, GroupState>;
  scrollTop?: number;
  returnPeer?: string;
};
const firstFrame = (id: string): Frame => ({ id, page: 0, filter: 'all', simulate: false, groups: {} });
const PAGE_SIZE = 12;
type Translate = (zh: string, en: string) => string;

function Pagination({ page, pages, go, t }: { page: number; pages: number; go: (page: number) => void; t: Translate }) {
  const counter = useRef<HTMLOutputElement>(null);
  const navigate = (next: number) => {
    // Keep a keyboard target when the pressed Previous/Next button becomes disabled.
    if (next === 0 || next === pages - 1) counter.current?.focus({ preventScroll: true });
    go(next);
  };
  if (pages <= 1) return null;
  return <div className={css.pager}>
    <button type="button" disabled={page === 0} onClick={() => navigate(page - 1)}>{t('上一頁','Previous')}</button>
    <output ref={counter} tabIndex={-1}>{t('第','Page')} {page + 1} / {pages}</output>
    <button type="button" disabled={page === pages - 1} onClick={() => navigate(page + 1)}>{t('下一頁','Next')}</button>
  </div>;
}

function PageItems<T>({ items, state, update, t, itemKey, render }: {
  items: T[]; state?: GroupState; update: (next: GroupState) => void;
  t: Translate; itemKey: (item: T) => string; render: (item: T, index: number) => ReactNode;
}) {
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const page = Math.min(state?.page ?? 0, pages - 1);
  const start = page * PAGE_SIZE;
  return <>
    <ul className={css.members}>{items.slice(start, start + PAGE_SIZE).map((item, i) =>
      <li key={itemKey(item)}>{render(item, start + i)}</li>)}</ul>
    <Pagination page={page} pages={pages} go={next => update({ ...state, page: next })} t={t} />
  </>;
}

function Disclosure({ title, state, update, children }: {
  title: ReactNode; state?: GroupState; update: (state: GroupState) => void; children: ReactNode | (() => ReactNode);
}) {
  const id = useId();
  return <div className={css.group}>
    <button type="button" className={css.groupButton} aria-expanded={!!state?.open}
      aria-controls={state?.open ? id : undefined} onClick={() => update({ ...state, open: !state?.open })}>
      <span aria-hidden="true" className={css.groupChevron}>{state?.open ? '▾' : '▸'}</span>{title}
    </button>
    {state?.open && <div id={id} className={css.groupDetails}>{typeof children === 'function' ? children() : children}</div>}
  </div>;
}

// Connected components are disjoint; their smallest device ID is a stable
// representative even when refreshes reorder equally sized groups.
const componentKey = (ids: string[]) => ids.reduce((first, id) => id < first ? id : first, ids[0]);
const sharedKey = (g: ReturnType<typeof sharedPeers>[number]) => JSON.stringify([g.kind, g.id]);

function MapImpact({ result, common, t, name, frame, group, visit, title }: {
  result: ReturnType<typeof impact>;
  common: ReturnType<typeof sharedPeers>;
  t: Translate;
  name: (id: string) => string;
  frame: Frame;
  group: (key: string, state: GroupState) => void;
  visit: (id: string, target: string) => void;
  title: string;
}) {
  const heading = useId();
  const bind = (key: string) => ({ state: frame.groups[key], update: (s: GroupState) => group(key, s) });
  const button = (id: string, key: string) => <button type="button" data-map-peer={key} onClick={() => visit(id, key)}>{name(id)}</button>;
  const list = (items: string[], key: string) => <PageItems items={items} itemKey={id => id} t={t} {...bind(key)}
    render={id => button(id, JSON.stringify([key, id]))} />;
  return <section className={css.result} data-tour="impact-results" aria-labelledby={heading}>
    <h4 id={heading}>{t('假設此設備離線','If this device goes offline')} · {title}</h4>
    <p>{t('依全部已登錄線路推算，未驗證實際備援、路由或服務狀態。','Based on all recorded cables. Redundancy, routing and service availability are unverified.')}</p>

    <Disclosure title={<>{t('失去所有已知電源路徑','No remaining recorded supply')} · {result.lost.length}</>}
      {...bind('lost')}>{result.lost.length ? list(result.lost, 'lost') : <p>{t('沒有設備','No devices')}</p>}</Disclosure>
    <Disclosure title={<>{t('另有供電路徑','Alternate supply path')} · {result.alternate.length}</>}
      {...bind('alternate')}>{result.alternate.length ? list(result.alternate, 'alternate') : <p>{t('沒有設備','No devices')}</p>}</Disclosure>
    <Disclosure title={<>{t('移除此節點後的網路分區','Remaining network components')} · {result.segments.length}</>}
      {...bind('segments')}>
      {result.segments.length ? <PageItems items={result.segments} itemKey={componentKey} t={t} {...bind('segments')}
        render={(items, i) => {
          const key = 'segment:' + componentKey(items);
          return <Disclosure {...bind(key)}
            title={<>{t('分區','Group')} {i + 1} · {items.length} {t('台設備','devices')}</>}>
            {list(items, key)}
          </Disclosure>;
        }} /> : <p>{t('沒有網路分區','No network components')}</p>}
    </Disclosure>
    {!!common.length && <Disclosure title={<>{t('告警設備的共同連接點，需再查證','Peers shared by alerting devices · verify first')} · {common.length}</>}
      {...bind('shared')}>
      <PageItems items={common} itemKey={sharedKey} t={t} {...bind('shared')}
        render={g => <Disclosure {...bind('shared:' + sharedKey(g))}
          title={<>{g.kind === 'feed' ? t('供電','Supply') : t('網路','Network')} · {name(g.id)} · {g.devices.size}</>}>
          {() => <>
            <div className={css.tools}>{button(g.id, JSON.stringify(['shared-root', g.kind, g.id]))}</div>
            {list([...g.devices], 'shared:' + sharedKey(g))}
          </>}
        </Disclosure>} />
    </Disclosure>}
  </section>;
}

function useMapHistory(id: string) {
  const [trail, setTrail] = useState(() => [firstFrame(id)]);
  const frame = trail[trail.length - 1];
  const content = useRef<HTMLDivElement>(null);
  const caption = useRef<HTMLHeadingElement>(null);
  const focusRequested = useRef<'forward' | 'back' | null>(null);
  useLayoutEffect(() => {
    if (!focusRequested.current) return;
    const reverse = focusRequested.current === 'back';
    focusRequested.current = null;
    const container = content.current;
    if (!container) return;
    const origin = reverse && frame.returnPeer ? [...container.querySelectorAll<HTMLButtonElement>('[data-map-peer]')]
      .find(el => el.dataset.mapPeer === frame.returnPeer) : undefined;
    (origin ?? caption.current)?.focus({ preventScroll: true });
    container.scrollTop = reverse ? frame.scrollTop ?? 0 : 0;
  }, [frame]);
  const update = (next: Partial<Frame>) => setTrail(prev => [
    ...prev.slice(0,-1), { ...prev[prev.length - 1], ...next },
  ]);
  const visit = (next: string, target: string) => {
    const scrollTop = content.current?.scrollTop;
    focusRequested.current = 'forward';
    setTrail(prev => [...prev.slice(0,-1), { ...prev[prev.length - 1], scrollTop, returnPeer: target }, firstFrame(next)]);
  };
  const back = () => {
    focusRequested.current = 'back';
    setTrail(prev => prev.length > 1 ? prev.slice(0,-1) : prev);
  };
  return { frame, content, caption, visit, back, update, canGoBack: trail.length > 1 };
}

function WireGraph({ known, current, t, name, frame, update, visit, list }: {
  known: Edge[];
  current: string; t: Translate; name: (key: string) => string; frame: Frame;
  update: (patch: Partial<Frame>) => void; visit: (id: string, target: string) => void; list: boolean;
}) {
  const sides = useMemo(() => {
    const groups: typeof known[] = [[], []];
    // Keep power sources on the left and loads on the right, even if a wire was drawn backwards.
    if (frame.filter !== 'network') for (const edge of known) {
      if (edge.kind === 'feed') groups[0].push(edge);
      else if (edge.kind === 'load') groups[1].push(edge);
    }
    if (frame.filter !== 'power') for (const edge of known) {
      if (edge.kind === 'network') groups[groups[0].length <= groups[1].length ? 0 : 1].push(edge);
    }
    return groups;
  }, [known, frame.filter]);
  const singleSide = sides.some(col => !col.length);
  const perSide = singleSide ? 8 : 4;
  const pages = Math.max(1, Math.ceil(Math.max(...sides.map(col => col.length)) / perSide));
  const page = Math.min(frame.page, pages - 1);
  const start = perSide * page;
  const columns = sides.map(col => col.slice(start, start + perSide));
  const count = Math.max(...columns.map(col => col.length));
  const center = singleSide ? (columns[0].length ? 80 : 20) : 50;
  return <>
    {count ? <div className={css.graph} data-tour="graph" data-dense={count > 4} data-list={list}
      style={{ minHeight: `max(12.875rem, ${count * (count > 4 ? 3.45 : 6.55)}rem)` }}>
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
      {columns.map((col, side) => col.map((edge, i) => {
        const top = (i + .5) * 100 / col.length + '%';
        const arrow = edge.kind === 'network' ? '↔' : '→';
        const description = edge.kind === 'network' ? t('網路互連','Network peer')
          : edge.kind === 'feed' ? t('供電來源','Power source') : t('受電設備','Powered device');
        const ports = side ? [edge.local, edge.peer] : [edge.peer, edge.local];
        const local = t('本機', 'Local');
        const caption = side ? [local + ' ' + ports[0], ports[1]] : [ports[0], local + ' ' + ports[1]];
        const target = JSON.stringify(['wire', edge.kind, edge.id, edge.local, edge.peer]);
        return <div key={side + ':' + i + ':' + target} data-kind={edge.kind}>
          <span aria-hidden="true" className={css.arrow} style={{top, left: side ? '67%' : '33%'}}>{arrow}</span>
          <button type="button" className={css.peer} data-kind={edge.kind} data-map-peer={target}
            style={{top, left: side ? '70%' : '0%'}} onClick={() => visit(edge.id, target)}
            title={name(edge.id)+' · '+description+' · '+ports.join(' '+arrow+' ')}>
            <small>{description}</small>
            <b>{name(edge.id)}</b>
            <small>{caption[0]} {arrow} {caption[1]}</small>
          </button>
        </div>;
      }))}
    </div> : <p role="status">{t('此分類沒有線路。','No links in this category.')}</p>}
    <Pagination t={t} page={page} pages={pages} go={next => update({ page: next })} />
  </>;
}

const noLinks: Edge[] = [];
export default function ConnectionMap({ zh, id, index, cables, connectionIndex, close, locate }: Props) {
  const directory = useMemo(() => connectionIndex ?? indexDeviceConnections(cables), [connectionIndex, cables]);
  const graph = directory.getGraph();
  const { frame, content, caption, visit, back, update, canGoBack } = useMapHistory(id);
  const current = frame.id;
  const [list, setList] = useState(false);
  const t: Translate = (a,b) => zh ? a : b;
  const name = (key: string) => index.get(key)?.name ?? t('未知設備','Unknown device');
  const result = useMemo(() => frame.simulate ? impact(graph, current) : null, [graph, current, frame.simulate]);
  const inventory = useContext(ActiveAlerts)?.inventory;
  const common = useMemo(() => frame.simulate && inventory ? sharedPeers(graph,new Set(inventory
    .filter(r=>r.status==='CRITICAL'||r.status==='WARNING').map(r=>r.id)))
    .filter(g=>g.id===current || g.devices.has(current)) : [],[frame.simulate,graph,inventory,current]);
  const known = graph.get(current) ?? noLinks;
  const unknown = directory.forDevice(current).incident.length - known.length;
  const visible = useMemo(() => frame.filter === 'all' ? known.length : known.reduce((count, edge) =>
    count + Number((edge.kind === 'network') === (frame.filter === 'network')), 0), [known, frame.filter]);
  const toolbar = useId();
  return <OrderDialog wide title={t('2D 連接圖','2D connections')} close={close}>
    <div className={css.tools} data-tour="map-tools">
      <button type="button" disabled={!canGoBack} onClick={back}>← {t('上一台','Back')}</button>
      <div className={css.tools} role="group" aria-label={t('線路類型','Link type')}>
        {(['all','network','power'] as const).map((key,i) =>
          <button type="button" key={key} aria-pressed={frame.filter === key} onClick={() => update({ filter: key, page: 0 })}>
            {(zh ? ['全部','網路','供電'] : ['All','Network','Power'])[i]}
          </button>)}
      </div>
      <button type="button" className={css.listMode} aria-pressed={list} onClick={() => setList(!list)}>
        {t('清單顯示','List view')}
      </button>
      <button type="button" data-tour="impact" aria-pressed={frame.simulate} onClick={() => update({ simulate: !frame.simulate })}>
        {t('影響預覽','Impact preview')}
      </button>
    </div>
    <div className={css.content} ref={content}>
      <div className={css.caption}>
        <h3 ref={caption} tabIndex={-1} aria-describedby={toolbar} data-map-current>{name(current)}</h3>
        <span id={toolbar} aria-live="polite">{visible} {t('條線路','links')}</span>
        {locate && index.has(current) && <button type="button" onClick={() => { close(); locate(current); }}>{t('3D 定位','Locate in 3D')}</button>}
      </div>
      {result && <MapImpact result={result} common={common} t={t} name={name} frame={frame} visit={visit} title={name(current)}
        group={(key, state) => update({ groups: { ...frame.groups, [key]: state } })} />}
      <div className={css.legend}>
        <span>→ {t('電源輸出至輸入', 'Power out to in')}</span>
        <span>↔ {t('網路互連，非流量方向', 'Network link, not traffic direction')}</span>
      </div>
      {unknown > 0 && <p role="status">{t('埠類型不明，未繪製', 'Unclassified ports, links omitted')} · {unknown}</p>}
      <WireGraph known={known} current={current} t={t} name={name} frame={frame} update={update} visit={visit} list={list} />
    </div>
  </OrderDialog>;
}
