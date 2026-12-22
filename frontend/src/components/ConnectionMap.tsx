import { cablingText } from '../i18n/cabling';
import { ActiveAlerts } from './dashboard/viewLinks';
import { useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildGraph, impact, sharedPeers, type Edge } from '../lib/connectionGraph';
import { indexDeviceConnections, type ConnectionIndex } from '../lib/connectionIndex';
import { OrderDialog } from './OrderDialog';
import css from './ConnectionMap.module.css';
import { WireMap } from './WireMap';
import type { Filter, MapView } from './wireLayout';

type Props = {
  zh: boolean; id: string; index: Map<string, { name: string; type?: string }>;
  cables: Parameters<typeof buildGraph>[0]; connectionIndex?: ConnectionIndex;
  close: () => void; locate?: (id: string) => void;
};
type GroupState = { open?: boolean; page?: number };
type Frame = {
  id: string;
  view?: MapView;
  filter: Filter;
  simulate: boolean;
  groups: Record<string, GroupState>;
  scrollTop?: number;
  returnPeer?: string;
};
const firstFrame = (id: string): Frame => ({ id, filter: 'all', simulate: false, groups: {} });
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
    <button type="button" disabled={page === 0} onClick={() => navigate(page - 1)}>{t(...cablingText.tuple('connectionMap.previous'))}</button>
    <output ref={counter} tabIndex={-1}>{t(...cablingText.tuple('connectionMap.page'))} {page + 1} / {pages}</output>
    <button type="button" disabled={page === pages - 1} onClick={() => navigate(page + 1)}>{t(...cablingText.tuple('connectionMap.next'))}</button>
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
    <h4 id={heading}>{t(...cablingText.tuple('connectionMap.ifThisDeviceGoesOffline'))} · {title}</h4>
    <p>{t(...cablingText.tuple('connectionMap.basedOnAllRecordedCablesRedundancyRouting'))}</p>

    <Disclosure title={<>{t(...cablingText.tuple('connectionMap.noRemainingRecordedSupply'))} · {result.lost.length}</>}
      {...bind('lost')}>{result.lost.length ? list(result.lost, 'lost') : <p>{t(...cablingText.tuple('connectionMap.noDevices'))}</p>}</Disclosure>
    <Disclosure title={<>{t(...cablingText.tuple('connectionMap.alternateSupplyPath'))} · {result.alternate.length}</>}
      {...bind('alternate')}>{result.alternate.length ? list(result.alternate, 'alternate') : <p>{t(...cablingText.tuple('connectionMap.noDevices'))}</p>}</Disclosure>
    <Disclosure title={<>{t(...cablingText.tuple('connectionMap.remainingNetworkComponents'))} · {result.segments.length}</>}
      {...bind('segments')}>
      {result.segments.length ? <PageItems items={result.segments} itemKey={componentKey} t={t} {...bind('segments')}
        render={(items, i) => {
          const key = 'segment:' + componentKey(items);
          return <Disclosure {...bind(key)}
            title={<>{t(...cablingText.tuple('connectionMap.group'))} {i + 1} · {items.length} {t(...cablingText.tuple('connectionMap.devices'))}</>}>
            {list(items, key)}
          </Disclosure>;
        }} /> : <p>{t(...cablingText.tuple('connectionMap.noNetworkComponents'))}</p>}
    </Disclosure>
    {!!common.length && <Disclosure title={<>{t(...cablingText.tuple('connectionMap.peersSharedByAlertingDevicesVerifyFirst'))} · {common.length}</>}
      {...bind('shared')}>
      <PageItems items={common} itemKey={sharedKey} t={t} {...bind('shared')}
        render={g => <Disclosure {...bind('shared:' + sharedKey(g))}
          title={<>{g.kind === 'feed' ? t(...cablingText.tuple('connectionMap.supply')) : t(...cablingText.tuple('connectionMap.network'))} · {name(g.id)} · {g.devices.size}</>}>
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
    setTrail(prev => [...prev.slice(0,-1), { ...prev[prev.length - 1], scrollTop, returnPeer: target }, {
      ...firstFrame(next), filter: frame.filter,
      view: frame.view && { ...frame.view, x: 0, y: 0 },
    }]);
  };
  const back = () => {
    focusRequested.current = 'back';
    setTrail(prev => prev.length > 1 ? prev.slice(0,-1) : prev);
  };
  return { frame, content, caption, visit, back, update, canGoBack: trail.length > 1 };
}

const noLinks: Edge[] = [];
export default function ConnectionMap({ zh, id, index, cables, connectionIndex, close, locate }: Props) {
  const directory = useMemo(() => connectionIndex ?? indexDeviceConnections(cables), [connectionIndex, cables]);
  const graph = directory.getGraph();
  const { frame, content, caption, visit, back, update, canGoBack } = useMapHistory(id);
  const current = frame.id;
  const [list, setList] = useState(false);
  const t: Translate = (a,b) => zh ? a : b;
  const name = useCallback((key: string) => index.get(key)?.name ?? (cablingText(zh, 'connectionMap.unknownDevice')), [index,zh]);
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
  return <OrderDialog wide title={t(...cablingText.tuple('connectionMap.2dConnections'))} close={close}>
    <div className={css.tools} data-tour="map-tools">
      <button type="button" disabled={!canGoBack} onClick={back}>← {t(...cablingText.tuple('connectionMap.back'))}</button>
      <div className={css.tools} role="group" aria-label={t(...cablingText.tuple('connectionMap.linkType'))}>
        {(['all','network','power'] as const).map((key,i) =>
          <button type="button" key={key} aria-pressed={frame.filter === key} onClick={() => update({ filter: key, view: undefined })}>
            {([cablingText(zh, 'connectionMap.all'), cablingText(zh, 'connectionMap.network'), cablingText(zh, 'connectionMap.power')])[i]}
          </button>)}
      </div>
      <button type="button" className={css.listMode} aria-pressed={list} onClick={() => setList(!list)}>
        {t(...cablingText.tuple('connectionMap.listView'))}
      </button>
      <button type="button" data-tour="impact" aria-pressed={frame.simulate} onClick={() => update({ simulate: !frame.simulate })}>
        {t(...cablingText.tuple('connectionMap.impactPreview'))}
      </button>
    </div>
    <div className={css.content} ref={content}>
      <div className={css.caption}>
        <h3 ref={caption} tabIndex={-1} aria-describedby={toolbar} data-map-current>{name(current)}</h3>
        <span id={toolbar} aria-live="polite">{t(...cablingText.tuple('connectionMap.direct'))}{visible} {t(...cablingText.tuple('connectionMap.links'))}</span>
        {locate && index.has(current) && <button type="button" onClick={() => { close(); locate(current); }}>{t(...cablingText.tuple('connectionMap.locateIn3d'))}</button>}
      </div>
      {result && <MapImpact result={result} common={common} t={t} name={name} frame={frame} visit={visit} title={name(current)}
        group={(key, state) => update({ groups: { ...frame.groups, [key]: state } })} />}
      <div className={css.legend}>
        <span>→ {t(...cablingText.tuple('connectionMap.powerOutToIn'))}</span>
        <span>↔ {t(...cablingText.tuple('connectionMap.networkLinkNotTrafficDirection'))}</span>
      </div>
      {unknown > 0 && <p role="status">{t(...cablingText.tuple('connectionMap.unclassifiedPortsLinksOmitted'))} · {unknown}</p>}
      <WireMap key={JSON.stringify([current, frame.filter])} graph={graph} current={current}
        t={t} name={name} filter={frame.filter} view={frame.view} change={view => update({view})}
        visit={visit} list={list} inventory={inventory} />
    </div>
  </OrderDialog>;
}
