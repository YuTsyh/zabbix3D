import { monitoringText } from '../../i18n/monitoring';
import { revealSection } from './revealSection';
import { PanelBody, usePanelBody } from '../PanelBody';
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { formatMetricDisplay } from './deviceMetricUtils';
import { AlarmList, Usage, type Metrics } from './Telemetry';
import css from './Telemetry.module.css';

type VM = NonNullable<Metrics['virtualMachines']>[number];
export interface DeviceVMListProps {
  device?: string;
  interfaceAliases?: boolean;
  onSourcesChanged?: () => void;
  previewOpen?: boolean;
  virtualMachines: VM[];
  language: string;
  expandedVMs: Record<string, boolean>;
  setExpandedVMs: Dispatch<SetStateAction<Record<string, boolean>>>;
  getStatusColor: (status: string) => string;
  vmPinnedKeys?: Record<string, string[]>;
  onToggleVmPinKey?: (hostId: string, key: string) => void;
  focus?: { id: string };
}

function VMDetails({ vm, lang, pinned, toggle }: {
  vm: VM; lang: string; pinned: string[]; toggle?: DeviceVMListProps['onToggleVmPinKey'];
}) {
  const [query, setQuery] = useState('');
  const [showItems, setShowItems] = useState(false);
  const [limit, setLimit] = useState(30);
  const m: Metrics = vm.metrics ?? {};
  const items = m.items || [];
  const itemList = usePanelBody(showItems);
  const results = itemList.present ? items.filter(item =>
    (item.name + ' ' + item.key).toLowerCase().includes(query.trim().toLowerCase())) : [];
  const itemRow = (item: typeof items[number]) => (
    <div key={item.key} className={css.metric}>
      {toggle && <button type="button" aria-label={(monitoringText(lang, 'deviceVMList.pin')) + (item.name || item.key)}
        aria-pressed={pinned.includes(item.key)} onClick={() => toggle(vm.hostId, item.key)}>
        {pinned.includes(item.key) ? '★' : '☆'}
      </button>}
      <span title={item.key}>{item.name || item.key}</span>
      <b>{formatMetricDisplay(item.value, item.units)}</b>
    </div>
  );
  return <div className={css.vmBody}>
    {!!m.problems?.length && <AlarmList problems={m.problems} lang={lang} />}
    {!showItems && items.filter(item => pinned.includes(item.key)).map(itemRow)}
    {!items.length ? <small data-tour="vm-detail">{monitoringText(lang, 'deviceVMList.noItemsAvailable')}</small> : <div data-section="">
      <button type="button" className={css.disclosure} data-tour="vm-detail" aria-expanded={showItems} onClick={() => setShowItems(!showItems)}>
        {monitoringText(lang, 'deviceVMList.items')} <small>{items.length}</small>
      </button>
      {itemList.present && <div {...itemList.props}><div className={css.vmList}>
        <input type="search" aria-label={monitoringText(lang, 'deviceVMList.searchItems')} placeholder={monitoringText(lang, 'deviceVMList.nameOrKey')}
          value={query} onChange={e => { setQuery(e.target.value); setLimit(30); }} />
        {!results.length && <small>{monitoringText(lang, 'deviceVMList.noItemsFound')}</small>}
        {results.slice(0, limit).map(itemRow)}
        {results.length > limit && <button className={css.link} type="button" onClick={() => setLimit(limit + 30)}>
          {monitoringText(lang, 'deviceVMList.more')} · +{results.length - limit}
        </button>}
      </div></div>}
    </div>}
  </div>;
}

export default function DeviceVMList({ interfaceAliases, onSourcesChanged, device, virtualMachines, language, expandedVMs, setExpandedVMs,
  getStatusColor, vmPinnedKeys, onToggleVmPinKey, focus, previewOpen }: DeviceVMListProps) {
  const lang = language;
  const [expandedList, setOpen] = useState(false);
  const open = previewOpen ?? expandedList;
  const list = usePanelBody(open);
  const [query, setQuery] = useState('');
  const [issues, setIssues] = useState(false);
  const [source, setSource] = useState<string>();
  const target = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!focus) return;
    setSource(focus.id);
    setOpen(true);
    setIssues(false);
    setQuery('');
    setExpandedVMs(prev => ({ ...prev, [focus.id]: true }));
  }, [focus, setExpandedVMs]);
  useEffect(() => {
    if (source && source === focus?.id) {
      target.current?.focus({ preventScroll: true });
      if (target.current?.parentElement) revealSection(target.current.parentElement);
    }
  }, [source, focus]);
  if (!virtualMachines.length) return null;
  const alarmed = (vm: VM) => vm.status === 'WARNING' || vm.status === 'CRITICAL';
  const affected = virtualMachines.filter(alarmed).length;
  const words = query.toLowerCase().trim().split(/\s+/);
  const rows = list.present ? virtualMachines.filter(vm => {
    if (previewOpen) return true;
    if (source) return vm.hostId === source;
    if (issues && !alarmed(vm)) return false;
    if (!query) return true;
    const search = [vm.hostId, vm.hostName, vm.originalHostName, vm.metrics?.hostName,
      ...(vm.metrics?.problems || []).map((p: { name: string }) => p.name)].join(' ').toLowerCase();
    return words.every(word => search.includes(word));
  }) : [];
  return <div className={css.vmGroup} data-tour="info-vms">
    <div className={css.line}>
      <button className={css.disclosure} type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {monitoringText(lang, 'deviceVMList.vms')} <small>{virtualMachines.length}</small>
      </button>
      {(affected > 0 || issues) && <button type="button" data-reveal="" data-level="warning" aria-pressed={issues && open}
        onClick={() => { setSource(undefined); setIssues(!(issues && open)); setQuery(''); setOpen(true); }}>
        {monitoringText(lang, 'deviceVMList.alerts')} {affected}
      </button>}
    </div>
    {list.present && <div {...list.props}><div className={css.vmList}>
      {source && <button type="button" className={css.link} onClick={() => setSource(undefined)}>
        {monitoringText(lang, 'deviceVMList.showAllVms')}
      </button>}
      <input type="search" aria-label={monitoringText(lang, 'deviceVMList.searchVms')} placeholder={monitoringText(lang, 'deviceVMList.vmIdOrAlert')}
        value={previewOpen ? '' : query} onChange={e => { setSource(undefined); setQuery(e.target.value); }} />
      {!rows.length && <p role="status">{monitoringText(lang, 'deviceVMList.noMatchingVms')}</p>}
      {rows.map(vm => {
        const id = vm.hostId;
        const expanded = !!expandedVMs[id];
        return <div data-section="" key={id} className={css.vm}>
          <button type="button" data-tour="vm-row" className={css.vmHeader} aria-expanded={expanded}
            ref={focus?.id === id ? target : undefined}
            onClick={() => setExpandedVMs(prev => ({ ...prev, [id]: !prev[id] }))}>
            <span className={css.line}>
              <strong>{vm.hostName || vm.metrics?.hostName || id}
                {vm.originalHostName && vm.originalHostName !== vm.hostName && <small
                  style={{ display: 'block', fontWeight: 400, color: 'var(--text-muted)' }}>{vm.originalHostName}</small>}
              </strong>
              <small style={{ color: getStatusColor(vm.status) }}>{vm.status}</small>
              <b>{expanded ? '−' : '+'}</b>
            </span>
          </button>
          <Usage interfaceAliases={interfaceAliases} onSourcesChanged={onSourcesChanged} metrics={vm.metrics || {}} compact={!expanded} lang={lang} device={device}
            hostId={id} hostName={vm.hostName || vm.metrics?.hostName} />
          <PanelBody open={expanded}><VMDetails vm={vm} lang={lang} pinned={vmPinnedKeys?.[id] || []} toggle={onToggleVmPinKey} /></PanelBody>
        </div>;
      })}
    </div></div>}
  </div>;
}
