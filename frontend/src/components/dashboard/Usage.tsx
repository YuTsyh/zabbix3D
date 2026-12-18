import { sampleTime } from './sampleTime';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { OrderDialog } from '../OrderDialog';
import { displayPercent, formatMetricDisplay, getMetricFillColor } from './deviceMetricUtils';
import MetricHistory, { bitsPerSecond } from './MetricHistory';
import type { Metrics } from './Telemetry';
import css from './Telemetry.module.css';

import { ValueTables } from './ValueTables';
import { InterfaceAliasControls, InterfaceName, useInterfaceAliases } from './InterfaceAliases';
import SourceEditor, { type Field } from './SourceEditor';
type Props = {
  onSourcesChanged?: () => void;
  metrics: Metrics; zh: boolean; compact?: boolean;
  device?: string; hostId?: string; hostName?: string;
  interfaceAliases?: boolean;
};
type Source = NonNullable<Metrics['sources']>[Field];

type Port = NonNullable<Metrics['interfaces']>[number];
type Rate = NonNullable<Port['netIn']>;
const portKey = (p: Port) => p.netIn?.key || p.netOut?.key || '';
const aliasFor = (p: Port, aliases: ReadonlyMap<string, string>) =>
  aliases.get(p.netIn?.key ?? '') ?? aliases.get(p.netOut?.key ?? '');
const rateText = (s?: Rate) => s ? formatMetricDisplay(s.value, s.units) : '—';
const traffic = (p: Port) => '↓ ' + rateText(p.netIn) + ' · ↑ ' + rateText(p.netOut);

function useIdlePorts(device?: string, hostId?: string, enabled = false) {
  const [check, setCheck] = useState<{ hostId: string; idle?: Map<string,string>; failed?: boolean }>();
  useEffect(() => {
    if (!enabled || !device || !hostId || hostId.startsWith('demo:')) {
      setCheck(undefined);
      return;
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh(id: string, host: string) {
      try {
        const response = await fetch('/api/devices/' + encodeURIComponent(id) + '/idle-interfaces', {
          method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hostId: host }),
        });
        if (!response.ok) throw Error();
        const { idle } = await response.json();
        if (!Array.isArray(idle)) throw Error();
        if (!controller.signal.aborted) setCheck({ hostId: host, idle: new Map(idle) });
      } catch {
        if (!controller.signal.aborted) setCheck({ hostId: host, failed: true });
      }
      if (!controller.signal.aborted) timer = setTimeout(() => refresh(id,host), 180000);
    }
    void refresh(device,hostId);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [device,hostId,enabled]);
  return enabled && check?.hostId === hostId ? check : undefined;
}

function PortPicker({ ports, current, choose, aliases, zh, hidden, showAll, toggle, failed, searching }: {
  ports: Port[]; current: Port; choose: (key: string) => void; aliases: ReadonlyMap<string, string>; zh: boolean;
  hidden: number; showAll: boolean; toggle: () => void; failed?: boolean; searching: boolean;
}) {
  const [query, search] = useState('');
  const filter = query.trim().toLowerCase();
  const visible = ports.length <= 8 || !filter ? ports : ports.filter(p =>
    p.label.toLowerCase().includes(filter) || aliasFor(p, aliases)?.toLowerCase().includes(filter));
  return <div className={css.adapters} role="group" aria-label={zh ? '網路介面' : 'Network interfaces'}>
    {(ports.length > 8 || hidden > 0 || failed || searching) && <div>
      {ports.length > 8 && <input type="search" aria-label={zh ? '搜尋網卡' : 'Find interface'} placeholder={zh ? '搜尋網卡或連接埠' : 'Find interface or port'}
        value={query} onChange={e => search(e.target.value)} />}
      {ports.length > 8 && <small>{visible.length} / {ports.length}</small>}
      {searching && <small role="status">{zh ? '檢查近 24h…' : 'Checking 24h…'}</small>}
      {failed && <small role="status">{zh ? '無法確認近 24h 流量，已顯示全部' : '24h check unavailable. Showing all.'}</small>}
      {hidden > 0 && <button type="button" className={css.idle} aria-pressed={showAll} onClick={toggle}
        title={zh ? '近 24 小時接收與傳送皆為零' : 'No inbound or outbound traffic in 24 hours'}>
        {zh ? (showAll ? '隱藏' : '顯示') + '零流量 · ' + hidden : (showAll ? 'Hide' : 'Show') + ' idle · ' + hidden}
      </button>}
    </div>}
    <div className={css.ports}>
      {!ports.length && <small role="status">{zh ? '所有介面近 24 小時皆無流量' : 'All interfaces idle for 24 hours'}</small>}
      {ports.length > 0 && !visible.length && <small role="status">{zh ? '沒有符合的網卡' : 'No matching interfaces'}</small>}
      {visible.map(p => <button type="button" key={portKey(p)} aria-pressed={p === current}
        title={p.label + (p.speed ? ' · ' + formatMetricDisplay(p.speed,'bps') : '')}
        onClick={() => choose(portKey(p))}>
        <InterfaceName original={p.label} alias={aliasFor(p, aliases)} />
        <span>↓ {rateText(p.netIn)} <i>↑ {rateText(p.netOut)}</i></span>
      </button>)}
    </div>
  </div>;
}

function capacity(value: number, source: Source, rate: boolean, zh: boolean) {
  if (!source?.total || source.capacityUnit == null) return '';
  const { total, capacityUnit: unit } = source;
  if (rate) {
    const bits = value * (bitsPerSecond(source.units ?? '') ?? 1);
    return formatMetricDisplay(bits, 'bps') + ' / ' + formatMetricDisplay(total, 'bps');
  }
  const used = total * value / 100;
  if (unit === 'cores') return '≈ ' + Number(used.toFixed(2)) + ' / ' + total + (zh ? ' 核心' : ' cores');
  return (source.mode === 'ratio' || source.mode === 'available' ? '' : '≈ ')
    + formatMetricDisplay(used, unit) + ' / ' + formatMetricDisplay(total, unit);
}

export function Usage({ onSourcesChanged, metrics, zh, compact = false, device, hostId, hostName, interfaceAliases = false }: Props) {
  const [editing, edit] = useState<'sources' | 'tables'>();
  const [showAll, setShowAll] = useState(false);
  const [interfaceKey, choosePort] = useState('');
  const [volumeKey, pick] = useState('');
  const [active, select] = useState<Field>();
  const [hours, setHours] = useState(24);
  const [tip, show] = useState<{ field: Field; left: number; top: number; below: boolean }>();
  useEffect(() => {
    if (!tip) return;
    const hide = () => show(undefined);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [tip]);
  const busyTime = metrics.sources?.disk?.key.startsWith('vfs.dev.util[');
  const labels = {
    cpu: 'CPU', memory: zh ? '記憶體' : 'RAM', disk: busyTime ? (zh ? '磁碟 I/O' : 'Disk I/O') : (zh ? '磁碟' : 'Disk'),
    custom: metrics.sources?.custom?.label || (zh ? '自訂' : 'Custom'),
    netIn: zh ? '接收' : 'Inbound', netOut: zh ? '傳送' : 'Outbound',
  };
  const rows = (Object.keys(labels) as Field[]).flatMap(field => {
    const source = metrics.sources?.[field];
    const rate = field === 'netIn' || field === 'netOut';
    const pct = rate || field === 'custom' ? null : displayPercent(metrics[field]);
    const value = rate || field === 'custom' ? metrics[field] : pct ?? source?.rawValue;
    const units = field === 'custom' ? source?.units || '' : rate ? (field === 'netIn' ? metrics.netInUnits : metrics.netOutUnits)
      : pct != null ? '%' : source?.units || '';
    if (value == null || !Number.isFinite(value) || (!units && field !== 'custom')) return [];
    const reading = pct == null ? formatMetricDisplay(value, units) : Number(pct.toFixed(compact ? 0 : 1)) + '%';
    const pair = (n: number) => capacity(n, source, rate, zh);
    const missing = rate ? (zh ? '未提供頻寬' : 'Link speed unavailable')
      : (zh ? '未提供總容量' : 'Capacity unavailable');
    const sampled = sampleTime(metrics.items?.find(item=>item.key===source?.key),zh);
    const comparison = field === 'custom' ? reading : field === 'disk' && busyTime ? reading + ' / 100%'
      : pair(value) || (pct != null ? Number(pct.toFixed(2)) + '% / 100% · ' : reading + ' · ') + missing;
    return [{ field, sampled, name: labels[field], key: source?.key, rate, pct, reading, comparison, pair, source, units: units || '' }];
  });
  const available = rows.filter(row => row.key);
  const incoming = available.find(row => row.field === 'netIn');
  const outgoing = available.find(row => row.field === 'netOut');
  const dual = incoming && outgoing?.key && bitsPerSecond(incoming.units) && bitsPerSecond(outgoing.units)
    ? { key: outgoing.key, units: outgoing.units } : undefined;
  const selected = available.find(row => row.field === active);
  const current = selected?.rate && dual ? incoming : selected;
  const volumes = metrics.volumes || [];
  const disk = available.find(row => row.field === 'disk');
  const otherDisks = volumes.filter(v => v.key !== disk?.key);
  const volume = active === 'disk' ? otherDisks.find(v => v.key === volumeKey) : undefined;
  const ports = metrics.interfaces ?? [];
  const chosen = active === 'netOut' ? outgoing : incoming;
  const defaultPort = chosen?.key && ports.find(p => (active === 'netOut' ? p.netOut : p.netIn)?.key === chosen.key);
  const checkIdle = !!current?.rate && !!defaultPort && !!device && !!hostId && !hostId.startsWith('demo:')
    && ports.length > 1 && ports.some(p => p.netIn?.value === 0 && p.netOut?.value === 0);
  const check = useIdlePorts(device,hostId,checkIdle);
  const activePorts = check?.idle?.size ? ports.filter(p => !(p.netIn?.value === 0 && p.netOut?.value === 0
    && check.idle?.get(p.netIn.key) === p.netOut.key)) : ports;
  const visiblePorts = showAll ? ports : activePorts;
  const selectedPort = visiblePorts.find(p => portKey(p) === interfaceKey);
  const nic = current?.rate && defaultPort ? selectedPort ||
    (visiblePorts.includes(defaultPort) ? defaultPort : visiblePorts[0] ?? defaultPort) : undefined;
  const network = nic ? (nic.netIn && nic.netOut ? nic.netOut : undefined) : current?.rate ? dual : undefined;
  const channel = nic?.netIn ?? nic?.netOut;
  const direction = nic ? (nic.netIn ? 'netIn' : 'netOut') : current?.field;
  const chartKey = channel?.key || volume?.key || current?.key;
  const defaultVolume = volumes.find(v => v.key === disk?.key);
  const isDisk = current?.field === 'disk';
  const defaultLabel = defaultVolume?.label || (isDisk && metrics.items?.find(item => item.key === disk?.key)?.name)
    || (zh ? '預設' : 'Default');
  const diskLabel = volume?.label || defaultLabel;
  const aliasKey = isDisk ? chartKey : nic && visiblePorts.length ? portKey(nic) : undefined;
  const aliasDirectory = useInterfaceAliases(device, hostId, interfaceAliases && !!aliasKey);
  const alias = nic ? aliasFor(nic, aliasDirectory.aliases) : aliasKey && aliasDirectory.aliases.get(aliasKey);
  const identity = aliasKey ? aliasDirectory.identity(aliasKey) : undefined;
  const canRename = !!onSourcesChanged && !!identity;
  const hasPicker = isDisk ? otherDisks.length > 0 : ports.length > 1;
  const showAliasHeader = canRename || (!hasPicker && !!alias);
  const original = nic?.label || diskLabel;
  const nicTitle = nic && [(showAliasHeader || alias) ? (zh ? '網路流量' : 'Network traffic') : nic.label, network ? '' : nic.netIn ? (zh ? '僅接收' : 'Inbound only') : (zh ? '僅傳送' : 'Outbound only'),
    nic.speed ? formatMetricDisplay(nic.speed,'bps') : ''].filter(Boolean).join(' · ');
  const title = isDisk && (hasPicker || !showAliasHeader) ? alias || diskLabel : current?.name;
  const diskReading = volume ? Number(volume.value.toFixed(1)) + '%' : disk?.reading;
  const configure = onSourcesChanged && device && hostId ? <button type="button" className={css.configure}
    title={zh ? '指標來源' : 'Metric sources'} aria-label={zh ? '指標來源' : 'Metric sources'} onClick={() => edit('sources')}>⋯</button> : null;
  const hint = rows.find(row => row.field === tip?.field);
  useEffect(() => {
    if (active && !current) select(undefined);
  }, [active, current]);
  if (!rows.length && !configure && !metrics.tables?.length) return null;

  function reveal(el: HTMLElement, field: Field) {
    const rect = el.getBoundingClientRect();
    const margin = Math.min(152, window.innerWidth / 2);
    const left = Math.max(margin, Math.min(window.innerWidth - margin, rect.left + rect.width / 2));
    const below = rect.top < 94;
    show({ field, left, below, top: below ? rect.bottom + 7 : rect.top - 7 });
  }

  return <>
    {!available.length && configure}
    {rows.length > 0 && <span className={css.usage} data-compact={compact}>
      {rows.map(({ field, name, key, reading, comparison, pct, rate, sampled }) => {
        const stale = sampled?.stale;
        const Wrapper = rate ? 'small' : 'span';
        const content = <>
          {rate ? (field === 'netIn' ? '↓' : '↑') : name} <b>{reading}{stale && ' ◷'}</b>
          {!compact && pct != null && <span className={css.track}>
            <i style={{ width: Math.min(100, pct) + '%', background: getMetricFillColor(pct) }} />
          </span>}
        </>;
        return <Wrapper key={field} data-stale={stale || undefined}>
          {device && hostId && key ? <button type="button" data-usage={field} aria-haspopup="dialog"
            aria-label={[name, reading, reading === comparison ? '' : comparison, sampled?.warning,
              sampled && sampled.label + ' ' + sampled.full, zh ? '查看趨勢' : 'View trend'].filter(Boolean).join(' · ')}
            onPointerEnter={e => { if (e.pointerType !== 'touch') reveal(e.currentTarget, field); }}
            onPointerLeave={() => show(undefined)}
            onFocus={e => { if (e.currentTarget.matches(':focus-visible')) reveal(e.currentTarget, field); }}
            onBlur={() => show(undefined)}
            onClick={() => { show(undefined); pick(''); choosePort(''); setShowAll(false); select(field); }}>{content}</button> : content}
        </Wrapper>;
      })}
    </span>}
    {!!metrics.tables?.length && <ValueTables tables={metrics.tables} name={hostName || hostId || ''} zh={zh}
      tools={configure && <button type="button" onClick={() => edit('tables')}>{zh ? '編輯表格' : 'Edit tables'}</button>} />}
    {tip && hint && !current && createPortal(
      <div className={css.usageTip} role="tooltip" style={{ left: tip.left, top: tip.top }} data-below={tip.below}>
        <span>{hint.name}{hint.field !== 'custom' && ' · '}{hint.field === 'custom' ? '' : hint.field === 'disk' && busyTime ? (zh ? '忙碌率' : 'Busy time') : hint.rate ? (zh ? '流量 / 頻寬' : 'Traffic / speed') : (zh ? '已用 / 總量' : 'Used / total')}</span>
        <strong>{hint.comparison}</strong>
        {hint.sampled && <div className={css.sampleStamp}>
          <time dateTime={hint.sampled.iso}>{hint.sampled.label} {hint.sampled.short}</time>
          {hint.sampled.warning && <span>{hint.sampled.warning}</span>}
        </div>}
      </div>, document.body)}
    {current?.key && device && hostId && createPortal(
      <OrderDialog wide tools={configure} title={(hostName || hostId) + (zh ? ' · 趨勢' : ' · Trends')} close={() => select(undefined)}>
        <div className={css.switcher} data-usage-trend="">
          {available.filter(row => !dual || row !== outgoing).map(row => <button type="button" key={row.field}
            data-rate={row.rate} aria-pressed={row === current} onClick={() => select(row.field)}>
            {row.field === 'disk' && volume ? <>{zh ? '磁碟' : 'Disk'} <b>{diskReading}</b></> : row.rate && (nic || dual) ? <>{zh ? '網路' : 'Network'} <b>{nic ? traffic(nic) : '↓ ' + incoming?.reading + ' · ↑ ' + outgoing?.reading}</b></>
              : <>{row.name} <b>{row.reading}</b></>}
          </button>)}
        </div>
        {current.field === 'disk' && otherDisks.length > 0 && <div className={css.volumes} role="group" aria-label={zh ? '磁碟與分割區' : 'Volumes'}>
          {[defaultVolume, ...otherDisks].map((v,i) => {
            const label = v?.label || defaultLabel;
            const total = v?.total && v.capacityUnit ? formatMetricDisplay(v.total, v.capacityUnit) : '';
            const name = aliasDirectory.aliases.get(v?.key || current.key || '');
            const hint = [[name, label, total].filter(Boolean).join(' · '), v?.datastoreId].filter(Boolean).join('\n');
            return <button type="button" key={v?.key || current.key} title={hint}
              aria-pressed={i === 0 ? !volume : v === volume} onClick={() => pick(i && v ? v.key : '')}>
              <InterfaceName original={label} alias={name} /><b>{i && v ? Number(v.value.toFixed(1)) + '%' : current.reading}</b>
            </button>;
          })}
        </div>}
        {nic && ports.length > 1 && <PortPicker ports={visiblePorts} current={nic} zh={zh} choose={choosePort} aliases={aliasDirectory.aliases}
          hidden={ports.length-activePorts.length} showAll={showAll} failed={check?.failed} searching={checkIdle && !check}
          toggle={() => { choosePort(portKey(nic)); setShowAll(!showAll); }} />}
        {aliasKey && showAliasHeader && <InterfaceAliasControls
          key={JSON.stringify([device, hostId, aliasKey, identity])} disk={isDisk} original={original} alias={alias}
          identity={identity} canEdit={canRename} saving={aliasDirectory.saving} zh={zh}
          showName={!hasPicker} refresh={aliasDirectory.retry}
          save={(id, next) => aliasDirectory.save(aliasKey, id, next)} />}
        {aliasDirectory.failed && !!onSourcesChanged && <small role="status">
          {zh ? '無法載入別名。' : 'Aliases could not be loaded.'}{' '}
          <button type="button" onClick={aliasDirectory.retry}>{zh ? '重試' : 'Retry'}</button>
        </small>}
        {(!nic || visiblePorts.length > 0) && <MetricHistory key={JSON.stringify([hostId, chartKey, direction, network?.key, current.source?.mode])}
          device={device} hostId={hostId} metric={direction} zh={zh} initialHours={hours} onHours={setHours}
          outbound={network} sampled={!network && !nic && !volume ? current.sampled : undefined} pair={network || nic ? undefined : volume ? n => capacity(n, volume, false, zh) : current.pair}
          item={{ key: chartKey || current.key,
            identifier: current.field === 'disk' ? (volume ?? defaultVolume)?.datastoreId : undefined,
            name: nicTitle || (network ? (zh ? '網路收發' : 'Network traffic')
            : title + (zh ? ' 現值 · ' : ' now · ') +
              (volume ? capacity(volume.value, volume, false, zh) || Number(volume.value.toFixed(1)) + '%' : current.comparison)),
            units: channel?.units || current.units }} />}
        {!network && !nic && (volume || current.source)?.total && <small>{zh ? '用量對照採用目前的容量或頻寬。' : 'Usage is compared with current capacity or link speed.'}</small>}
        {!!metrics.unavailable?.length && <small role="status">{zh ? '部分自訂來源無資料，暫時採用預設值。' : 'Some custom items are unavailable. Using defaults where available.'}</small>}
        {current.source?.mode === 'load' && <small>{zh ? 'CPU 使用率由平均負載估算。' : 'CPU is estimated from load average.'}</small>}
      </OrderDialog>, document.body)}
    {editing && device && hostId && onSourcesChanged && createPortal(
      <SourceEditor startTables={editing === 'tables'} device={device} hostId={hostId} name={hostName || hostId} zh={zh} initial={active ?? 'cpu'}
        close={() => edit(undefined)} saved={() => { edit(undefined); select(undefined); onSourcesChanged(); }} />, document.body)}
  </>;
}
