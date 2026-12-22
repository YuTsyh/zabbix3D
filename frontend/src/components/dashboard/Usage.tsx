import { commonText } from '../../i18n/common';
import { monitoringText } from '../../i18n/monitoring';
import { copyAction, quickMenu } from '../../lib/quickMenu';
import { sampleTime } from './sampleTime';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { OrderDialog } from '../OrderDialog';
import { displayPercent, formatMetricDisplay, getMetricFillColor } from './deviceMetricUtils';
import MetricHistory, { bitsPerSecond, type HistoryCache } from './MetricHistory';
import type { Metrics } from './Telemetry';
import css from './Telemetry.module.css';

import { ValueTables } from './ValueTables';
import { AliasPicker, useInterfaceAliases } from './InterfaceAliases';
import SourceEditor, { type Field } from './SourceEditor';
type Props = {
  onSourcesChanged?: () => void;
  metrics: Metrics; lang: string; compact?: boolean;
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

function capacity(value: number, source: Source, rate: boolean, lang: string) {
  if (!source?.total || source.capacityUnit == null) return '';
  const { total, capacityUnit: unit } = source;
  if (rate) {
    const bits = value * (bitsPerSecond(source.units ?? '') ?? 1);
    return formatMetricDisplay(bits, 'bps') + ' / ' + formatMetricDisplay(total, 'bps');
  }
  const used = total * value / 100;
  if (unit === 'cores') return '≈ ' + Number(used.toFixed(2)) + ' / ' + total + (monitoringText(lang, 'usage.cores'));
  return (source.mode === 'ratio' || source.mode === 'available' ? '' : '≈ ')
    + formatMetricDisplay(used, unit) + ' / ' + formatMetricDisplay(total, unit);
}

export function Usage({ onSourcesChanged, metrics, lang, compact = false, device, hostId, hostName, interfaceAliases = false }: Props) {
  const [editing, edit] = useState<'sources' | 'tables'>();
  const [showAll, setShowAll] = useState(false);
  const [interfaceKey, choosePort] = useState('');
  const [volumeKey, pick] = useState('');
  const [active, select] = useState<Field>();
  const open = !!active;
  const historyCache = useMemo<HistoryCache | undefined>(() => open ? new Map() : undefined, [open, device, hostId]);
  const [log, setLog] = useState(false);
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
  const total = metrics.networkTotal;
  const totalLabel = monitoringText(lang, 'usage.networkTotal');
  const totalText = total && '↓ ' + formatMetricDisplay(total.netIn, 'bps') + ' · ↑ ' + formatMetricDisplay(total.netOut, 'bps');
  const busyTime = metrics.sources?.disk?.key.startsWith('vfs.dev.util[');
  const labels = {
    cpu: 'CPU', memory: monitoringText(lang, 'usage.ram'), disk: busyTime ? (monitoringText(lang, 'usage.diskIO')) : (commonText(lang, 'diskSpace')),
    custom: metrics.sources?.custom?.label || (monitoringText(lang, 'usage.custom')),
    netIn: monitoringText(lang, 'sourceEditor.inbound'), netOut: monitoringText(lang, 'sourceEditor.outbound'),
  };
  const rows = (Object.keys(labels) as Field[]).flatMap(field => {
    const source = metrics.sources?.[field];
    const rate = field === 'netIn' || field === 'netOut';
    const pct = rate || field === 'custom' ? null : displayPercent(metrics[field]);
    const combined = rate ? total : undefined;
    const value = rate && total ? total[field] : rate || field === 'custom' ? metrics[field] : pct ?? source?.rawValue;
    const units = combined ? 'bps' : field === 'custom' ? source?.units || '' : rate ? (field === 'netIn' ? metrics.netInUnits : metrics.netOutUnits)
      : pct != null ? '%' : source?.units || '';
    if (value == null || !Number.isFinite(value) || (!units && field !== 'custom')) return [];
    const reading = pct == null ? formatMetricDisplay(value, units) : Number(pct.toFixed(compact ? 0 : 1)) + '%';
    const pair = (n: number) => capacity(n, source, rate, lang);
    const missing = rate ? (monitoringText(lang, 'usage.linkSpeedUnavailable'))
      : (monitoringText(lang, 'usage.capacityUnavailable'));
    const sampled = combined ? undefined : sampleTime(metrics.items?.find(item=>item.key===source?.key),lang);
    const comparison = combined || field === 'custom' ? reading : field === 'disk' && busyTime ? reading + ' / 100%'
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
  const showingTotal = !!(total && current?.rate && !selectedPort);
  const network = showingTotal ? undefined : nic ? (nic.netIn && nic.netOut ? nic.netOut : undefined) : current?.rate ? dual : undefined;
  const channel = nic?.netIn ?? nic?.netOut;
  const direction = showingTotal ? 'networkTotal' : nic ? (nic.netIn ? 'netIn' : 'netOut') : current?.field;
  const chartKey = showingTotal ? '@network-total' : channel?.key || volume?.key || current?.key;
  const defaultVolume = volumes.find(v => v.key === disk?.key);
  const isDisk = current?.field === 'disk';
  const defaultLabel = defaultVolume?.label || (isDisk && metrics.items?.find(item => item.key === disk?.key)?.name)
    || (monitoringText(lang, 'sourceEditor.default'));
  const diskLabel = volume?.label || defaultLabel;
  const aliasKey = showingTotal ? undefined : isDisk ? chartKey : nic && visiblePorts.length ? portKey(nic) : undefined;
  const aliasDirectory = useInterfaceAliases(device, hostId, interfaceAliases && (!!aliasKey || showingTotal));
  const alias = showingTotal ? undefined : nic ? aliasFor(nic, aliasDirectory.aliases) : aliasKey && aliasDirectory.aliases.get(aliasKey);
  const identity = aliasKey ? aliasDirectory.identity(aliasKey) : undefined;
  const canRename = !!onSourcesChanged && !!identity;
  const hasPicker = isDisk ? otherDisks.length > 0 : ports.length > 1;
  const showAliasHeader = canRename || (!hasPicker && !!alias);
  const hiddenPorts = ports.length - activePorts.length;
  const countText = total && (total.inbound === total.ports && total.outbound === total.ports
    ? total.ports + (monitoringText(lang, 'usage.interfaces')) : '↓ ' + total.inbound + ' · ↑ ' + total.outbound + (monitoringText(lang, 'usage.interfaces')));
  const nicTitle = showingTotal ? totalLabel + ' · ' + countText : nic && [(showAliasHeader || alias) ? (monitoringText(lang, 'usage.networkTraffic')) : nic.label, network ? '' : nic.netIn ? (monitoringText(lang, 'usage.inboundOnly')) : (monitoringText(lang, 'usage.outboundOnly')),
    nic.speed ? formatMetricDisplay(nic.speed,'bps') : ''].filter(Boolean).join(' · ');
  const title = isDisk && (hasPicker || !showAliasHeader) ? alias || diskLabel : current?.name;
  const diskReading = volume ? Number(volume.value.toFixed(1)) + '%' : disk?.reading;
  const configure = onSourcesChanged && device && hostId ? <button type="button" className={css.configure}
    title={monitoringText(lang, 'usage.metricSources')} aria-label={monitoringText(lang, 'usage.metricSources')} onClick={() => edit('sources')}>⋯</button> : null;
  const hint = rows.find(row => row.field === tip?.field);
  useEffect(() => {
    if (active && !current) select(undefined);
  }, [active, current]);
  if (!rows.length && !configure && !metrics.tables?.length) return null;

  function openTrend(field: Field, range?: number) {
    show(undefined);
    pick('');
    choosePort('');
    setShowAll(false);
    if (range) setHours(range);
    select(field);
  }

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
            aria-label={[rate && total ? totalLabel : '', name, reading, reading === comparison ? '' : comparison, sampled?.warning,
              sampled && sampled.label + ' ' + sampled.full, monitoringText(lang, 'deviceInfoPanel.viewTrend')].filter(Boolean).join(' · ')}
            onPointerEnter={e => { if (e.pointerType !== 'touch') reveal(e.currentTarget, field); }}
            onPointerLeave={() => show(undefined)}
            onFocus={e => { if (e.currentTarget.matches(':focus-visible')) reveal(e.currentTarget, field); }}
            onBlur={() => show(undefined)}
            onContextMenu={event => {
              show(undefined);
              quickMenu(event, name + ' · ' + reading, [
                ...[1, 24, 168].map(range => ({
                  label: (monitoringText(lang, 'deviceInfoPanel.viewTrend')) + ' · ' + (range === 168 ? '7d' : range + 'h'),
                  run: () => openTrend(field, range),
                })),
                copyAction(lang, monitoringText(lang, 'usage.copyReading'), name + ' ' + reading),
              ]);
            }}
            onClick={() => openTrend(field)}>{content}</button> : content}
        </Wrapper>;
      })}
    </span>}
    {!!metrics.tables?.length && <ValueTables tables={metrics.tables} name={hostName || hostId || ''} lang={lang}
      tools={configure && <button type="button" onClick={() => edit('tables')}>{monitoringText(lang, 'usage.editTables')}</button>} />}
    {tip && hint && !current && createPortal(
      <div className={css.usageTip} role="tooltip" style={{ left: tip.left, top: tip.top }} data-below={tip.below}>
        <span>{hint.name}{hint.field !== 'custom' && ' · '}{hint.field === 'custom' ? '' : hint.field === 'disk' && busyTime ? (monitoringText(lang, 'usage.busyTime')) : hint.rate && total ? totalLabel + ' · ' + countText : hint.rate ? (monitoringText(lang, 'usage.trafficSpeed')) : (monitoringText(lang, 'usage.usedTotal'))}</span>
        <strong>{hint.comparison}</strong>
        {hint.sampled && <div className={css.sampleStamp}>
          <time dateTime={hint.sampled.iso}>{hint.sampled.label} {hint.sampled.short}</time>
          {hint.sampled.warning && <span>{hint.sampled.warning}</span>}
        </div>}
      </div>, document.body)}
    {current?.key && device && hostId && createPortal(
      <OrderDialog wide tools={configure} title={(hostName || hostId) + (monitoringText(lang, 'usage.trends'))} close={() => select(undefined)}>
        <div className={css.switcher} data-usage-trend="">
          {available.filter(row => !dual || row !== outgoing).map(row => <button type="button" key={row.field}
            data-rate={row.rate} aria-pressed={row === current} onClick={() => { if (row.rate && total) choosePort(''); select(row.field); }}>
            {row.field === 'disk' && volume ? <>{commonText(lang, 'diskSpace')} <b>{diskReading}</b></> : row.rate && total ? <>{totalLabel} <b>{totalText}</b></> : row.rate && (nic || dual) ? <>{monitoringText(lang, 'usage.network')} <b>{nic ? traffic(nic) : '↓ ' + incoming?.reading + ' · ↑ ' + outgoing?.reading}</b></>
              : <>{row.name} <b>{row.reading}</b></>}
          </button>)}
        </div>
        {(isDisk || nic) && (hasPicker || showAliasHeader) && <AliasPicker
          key={isDisk ? 'disk' : 'network'} disk={isDisk} lang={lang} multiple={hasPicker}
          selected={aliasKey} identity={canRename ? identity : undefined}
          identityFor={onSourcesChanged ? aliasDirectory.identity : undefined}
          saving={aliasDirectory.saving} refresh={aliasDirectory.retry}
          save={(id, next) => aliasDirectory.save(aliasKey!, id, next)}
          choose={key => isDisk ? pick(key === current.key ? '' : key) : choosePort(key)}
          tools={nic && (total || (checkIdle && !check) || check?.failed || hiddenPorts > 0) && <>
            {total && <button type="button" className={css.idle} aria-pressed={showingTotal}
              onClick={() => choosePort('')}>{monitoringText(lang, 'usage.total')}</button>}
            {checkIdle && !check && <small role="status">{monitoringText(lang, 'usage.checking24h')}</small>}
            {check?.failed && <small role="status">{monitoringText(lang, 'usage.24hCheckUnavailableShowingAll')}</small>}
            {hiddenPorts > 0 && <button type="button" className={css.idle} aria-pressed={showAll}
              onClick={() => { if (!showingTotal) choosePort(portKey(nic)); setShowAll(!showAll); }}
              title={monitoringText(lang, 'usage.noInboundOrOutboundTrafficIn24')}>
              {monitoringText(lang, showAll ? 'interfaces.hideIdle' : 'interfaces.showIdle', { ports: hiddenPorts })}
            </button>}
          </>}
          options={isDisk ? [defaultVolume, ...otherDisks].map((v, i) => {
            const key = v?.key || current.key!;
            const label = v?.label || defaultLabel;
            const total = v?.total && v.capacityUnit ? formatMetricDisplay(v.total, v.capacityUnit) : '';
            const alias = aliasDirectory.aliases.get(key);
            return { key, label, alias, hint: [[alias, label, total].filter(Boolean).join(' · '), v?.datastoreId].filter(Boolean).join('\n'),
              value: <b>{i && v ? Number(v.value.toFixed(1)) + '%' : current.reading}</b> };
          }) : visiblePorts.map(p => ({
            key: portKey(p), label: p.label, alias: aliasFor(p, aliasDirectory.aliases),
            hint: p.label + (p.speed ? ' · ' + formatMetricDisplay(p.speed,'bps') : ''),
            value: <span>↓ {rateText(p.netIn)} <i>↑ {rateText(p.netOut)}</i></span>,
          }))} />}
        {aliasDirectory.failed && !!onSourcesChanged && <small role="status">
          {monitoringText(lang, 'usage.aliasesCouldNotBeLoaded')}{' '}
          <button type="button" onClick={aliasDirectory.retry}>{monitoringText(lang, 'metricHistory.retry')}</button>
        </small>}
        {(showingTotal || !nic || visiblePorts.length > 0) && <MetricHistory key={JSON.stringify([hostId, chartKey, direction, network?.key, current.source?.mode])}
          device={device} hostId={hostId} metric={direction} lang={lang} initialHours={hours} onHours={setHours}
          initialLog={log} onLog={setLog} cache={historyCache}
          outbound={network} sampled={!network && !nic && !volume ? current.sampled : undefined} pair={network || nic ? undefined : volume ? n => capacity(n, volume, false, lang) : current.pair}
          item={{ key: chartKey || current.key,
            identifier: current.field === 'disk' ? (volume ?? defaultVolume)?.datastoreId : undefined,
            name: nicTitle || (network ? (monitoringText(lang, 'usage.networkTraffic2'))
            : title + (monitoringText(lang, 'usage.now')) +
              (volume ? capacity(volume.value, volume, false, lang) || Number(volume.value.toFixed(1)) + '%' : current.comparison)),
            units: showingTotal ? 'bps' : channel?.units || current.units }} />}
        {!!metrics.unavailable?.length && <small role="status">{monitoringText(lang, 'usage.someCustomItemsAreUnavailableUsingDefaults')}</small>}
        {current.source?.mode === 'load' && <small>{monitoringText(lang, 'usage.cpuIsEstimatedFromLoadAverage')}</small>}
      </OrderDialog>, document.body)}
    {editing && device && hostId && onSourcesChanged && createPortal(
      <SourceEditor startTables={editing === 'tables'} device={device} hostId={hostId} name={hostName || hostId} lang={lang} initial={active ?? 'cpu'}
        close={() => edit(undefined)} saved={() => { edit(undefined); select(undefined); onSourcesChanged(); }} />, document.body)}
  </>;
}
