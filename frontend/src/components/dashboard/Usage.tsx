import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { OrderDialog } from '../OrderDialog';
import { displayPercent, formatMetricDisplay, getMetricFillColor } from './deviceMetricUtils';
import MetricHistory from './MetricHistory';
import type { Metrics } from './Telemetry';
import css from './Telemetry.module.css';

type Field = 'cpu' | 'memory' | 'disk' | 'netIn' | 'netOut';
type Props = {
  metrics: Metrics; zh: boolean; compact?: boolean;
  device?: string; hostId?: string; hostName?: string;
};
type Source = NonNullable<Metrics['sources']>[Field];

function capacity(value: number, source: Source, rate: boolean, zh: boolean) {
  if (!source?.total || !source.capacityUnit) return '';
  const { total, capacityUnit: unit } = source;
  if (rate) {
    const bits = source.units === 'Bps' || /^bytes?\/s$/i.test(source.units ?? '') ? value * 8 : value;
    return formatMetricDisplay(bits, 'bps') + ' / ' + formatMetricDisplay(total, 'bps');
  }
  const used = total * value / 100;
  if (unit === 'cores') return '≈ ' + Number(used.toFixed(2)) + ' / ' + total + (zh ? ' 核心' : ' cores');
  return (source.mode === 'ratio' || source.mode === 'available' ? '' : '≈ ')
    + formatMetricDisplay(used, unit) + ' / ' + formatMetricDisplay(total, unit);
}

export function Usage({ metrics, zh, compact = false, device, hostId, hostName }: Props) {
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
    netIn: zh ? '接收' : 'Inbound', netOut: zh ? '傳送' : 'Outbound',
  };
  const rows = (Object.keys(labels) as Field[]).flatMap(field => {
    const source = metrics.sources?.[field];
    const rate = field === 'netIn' || field === 'netOut';
    const pct = rate ? null : displayPercent(metrics[field]);
    const value = rate ? metrics[field] : pct ?? source?.rawValue;
    const units = rate ? (field === 'netIn' ? metrics.netInUnits : metrics.netOutUnits)
      : pct != null ? '%' : source?.units;
    if (value == null || !Number.isFinite(value) || !units) return [];
    const reading = pct == null ? formatMetricDisplay(value, units) : Number(pct.toFixed(compact ? 0 : 1)) + '%';
    const pair = (n: number) => capacity(n, source, rate, zh);
    const missing = rate ? (zh ? '未提供頻寬' : 'Link speed unavailable')
      : (zh ? '未提供總容量' : 'Capacity unavailable');
    const detail = field === 'disk' && busyTime ? reading + ' / 100%'
      : pair(value) || (pct != null ? Number(pct.toFixed(2)) + '% / 100% · ' : reading + ' · ') + missing;
    return [{ field, name: labels[field], key: source?.key, rate, units, pct, reading, detail, pair, source }];
  });
  const available = rows.filter(row => row.key);
  const current = available.find(row => row.field === active);
  const hint = rows.find(row => row.field === tip?.field);
  useEffect(() => {
    if (active && !current) select(undefined);
  }, [active, current]);
  if (!rows.length) return null;

  function reveal(el: HTMLElement, field: Field) {
    const rect = el.getBoundingClientRect();
    const margin = Math.min(152, window.innerWidth / 2);
    const left = Math.max(margin, Math.min(window.innerWidth - margin, rect.left + rect.width / 2));
    const below = rect.top < 94;
    show({ field, left, below, top: below ? rect.bottom + 7 : rect.top - 7 });
  }

  return <>
    <span className={css.usage} data-compact={compact}>
      {rows.map(({ field, name, key, reading, detail, pct, rate }) => {
        const Wrapper = rate ? 'small' : 'span';
        const content = <>
          {rate ? (field === 'netIn' ? '↓' : '↑') : name} <b>{reading}</b>
          {!compact && pct != null && <span className={css.track}>
            <i style={{ width: Math.min(100, pct) + '%', background: getMetricFillColor(pct) }} />
          </span>}
        </>;
        return <Wrapper key={field}>
          {device && hostId && key ? <button type="button" data-usage={field} aria-haspopup="dialog"
            aria-label={[name, reading, detail, zh ? '查看趨勢' : 'View trend'].join(' · ')}
            onPointerEnter={e => { if (e.pointerType !== 'touch') reveal(e.currentTarget, field); }}
            onPointerLeave={() => show(undefined)}
            onFocus={e => { if (e.currentTarget.matches(':focus-visible')) reveal(e.currentTarget, field); }}
            onBlur={() => show(undefined)}
            onClick={() => { show(undefined); select(field); }}>{content}</button> : content}
        </Wrapper>;
      })}
    </span>
    {tip && hint && !current && createPortal(
      <div className={css.usageTip} role="tooltip" style={{ left: tip.left, top: tip.top }} data-below={tip.below}>
        <span>{hint.name} · {hint.field === 'disk' && busyTime ? (zh ? '忙碌率' : 'Busy time') : hint.rate ? (zh ? '流量 / 頻寬' : 'Traffic / speed') : (zh ? '已用 / 總量' : 'Used / total')}</span>
        <strong>{hint.detail}</strong>
      </div>, document.body)}
    {current?.key && device && hostId && createPortal(
      <OrderDialog wide title={(hostName || hostId) + (zh ? ' · 趨勢' : ' · Trends')} close={() => select(undefined)}>
        <div className={css.switcher} data-usage-trend="">
          {available.map(row => <button type="button" key={row.field} data-rate={row.rate} aria-pressed={row === current}
            onClick={() => select(row.field)}>{row.name} <b>{row.reading}</b></button>)}
        </div>
        <MetricHistory key={JSON.stringify([hostId, current.key, current.field])} device={device} hostId={hostId}
          metric={current.field} zh={zh} initialHours={hours} onHours={setHours}
          pair={current.pair} item={{ key: current.key, name: current.name + (zh ? ' 現值 · ' : ' now · ') + current.detail, units: current.units }} />
        {current.source?.total && <small>{zh ? '用量對照採用目前的容量或頻寬。' : 'Usage is compared with current capacity or link speed.'}</small>}
        {current.source?.mode === 'load' && <small>{zh ? 'CPU 使用率由平均負載估算。' : 'CPU is estimated from load average.'}</small>}
      </OrderDialog>, document.body)}
  </>;
}
