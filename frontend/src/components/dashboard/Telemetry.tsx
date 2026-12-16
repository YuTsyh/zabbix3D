import { useState } from 'react';
import { taipeiTime } from '../../lib/operations';
import type { DeviceData } from '../Device3D';
import { displayPercent, formatMetricDisplay, getMetricFillColor } from './deviceMetricUtils';
import css from './Telemetry.module.css';

export type Metrics = Partial<NonNullable<DeviceData['metrics']>>;
type Alarm = NonNullable<Metrics['problems']>[number];
const severityNames = [
  ['未分類', 'Unclassified'], ['資訊', 'Info'], ['警告', 'Warning'],
  ['中度', 'Average'], ['嚴重', 'High'], ['災難', 'Disaster'],
];

export function Usage({ metrics, zh, compact = false }: { metrics: Metrics; zh: boolean; compact?: boolean }) {
  const entries = [
    ['CPU', displayPercent(metrics.cpu)], [zh ? '記憶體' : 'RAM', displayPercent(metrics.memory)],
    [zh ? '磁碟' : 'Disk', displayPercent(metrics.disk)],
  ] as const;
  const rates = [
    ['↓', metrics.netIn, metrics.netInUnits], ['↑', metrics.netOut, metrics.netOutUnits],
  ] as const;
  if (!entries.some(([, value]) => value !== null) &&
    (compact || !rates.some(([, value, units]) => value != null && units))) return null;
  return <span className={css.usage} data-compact={compact}>
    {entries.map(([name, value]) => value !== null && <span key={name}>
      {name} <b>{Number(value.toFixed(compact ? 0 : 1))}%</b>
      {!compact && <span className={css.track}><i style={{ width: Math.min(100, value) + '%', background: getMetricFillColor(value) }} /></span>}
    </span>)}
    {!compact && rates.map(([direction, value, units]) => value != null && units &&
      <small key={direction}>{direction} {formatMetricDisplay(value, units)}</small>)}
  </span>;
}

function elapsed(clock: number, zh: boolean) {
  const minutes = Math.max(0, Math.floor((Date.now() / 1000 - clock) / 60));
  if (minutes < 60) return minutes + (zh ? ' 分' : 'm');
  if (minutes < 1440) return Math.floor(minutes / 60) + (zh ? ' 小時' : 'h');
  return Math.floor(minutes / 1440) + (zh ? ' 天' : 'd');
}

export function AlarmList({ problems, zh, vms, onOpen, preview }: {
  preview?: boolean;
  problems: Alarm[]; zh: boolean; vms?: Set<string>; onOpen?: (id: string) => void;
}) {
  const [filter, setFilter] = useState<'alerts' | 'critical' | 'warning' | 'info' | 'pending' | 'ack' | 'muted' | 'maintenance'>('alerts');
  const [limit, setLimit] = useState(2);
  const groups = {
    pending: problems.filter(p => !p.acknowledged && !p.suppressed && p.severity >= 2),
    ack: problems.filter(p => p.acknowledged),
    maintenance: problems.filter(p => p.maintenance),
    muted: problems.filter(p => p.suppressed),
    alerts: problems.filter(p => p.severity >= 2),
    critical: problems.filter(p => p.severity >= 4),
    warning: problems.filter(p => p.severity >= 2 && p.severity < 4),
    info: problems.filter(p => p.severity < 2),
  };
  const active = preview
    ? (groups.critical.length ? 'critical' : groups.warning.length ? 'warning' : 'info')
    : groups[filter].length ? filter : 'alerts';
  const entries = groups[active].sort((a, b) => b.severity - a.severity || b.clock - a.clock);
  const labels = zh ? { critical: '嚴重', warning: '警告', info: '資訊' }
    : { critical: 'Critical', warning: 'Warning', info: 'Info' };
  return <section className={css.alarms}>
    {(problems.length > 1 || groups.info.length > 0 || preview) && <>
    <div className={css.line}>
      <strong>{zh ? '告警' : 'Alerts'} · {groups.alerts.length}</strong>
      {(['critical', 'warning', 'info'] as const).map(key => !!groups[key].length &&
        <button key={key} type="button" data-level={key} aria-pressed={active === key}
          onClick={() => { setFilter(active === key ? 'alerts' : key); setLimit(2); }}>
          {labels[key]} {groups[key].length}
        </button>)}
    </div>
    {(groups.ack.length > 0 || groups.muted.length > 0 || groups.maintenance.length > 0) && <div className={css.line}>
      {(['pending', 'ack', 'muted', 'maintenance'] as const).map((key,i) => !!groups[key].length &&
        <button key={key} type="button" aria-pressed={active === key}
          onClick={() => { setFilter(active === key ? 'alerts' : key); setLimit(2); }}>
          {(zh ? ['待處理', '已確認', '已抑制', '維護中'] : ['Pending', 'Acknowledged', 'Suppressed', 'Maintenance'])[i]} {groups[key].length}
        </button>)}
    </div>}
    </>}
    {entries.slice(0, limit).map(p => {
      const host = p._hostName || p._hostId;
      const jump = p._hostId && vms?.has(p._hostId) && onOpen;
      return <article key={[p._hostId, p.eventid, p.clock, p.name].join('|')}
        data-level={p.severity >= 4 ? 'critical' : p.severity >= 2 ? 'warning' : 'info'}>
        <div className={css.line}>
          <b>{severityNames[p.severity]?.[zh ? 0 : 1] || labels.info}</b>
          {p.clock > 0 && <time title={taipeiTime(p.clock * 1000, true) + ' UTC+8'}>
            {taipeiTime(p.clock * 1000, true).slice(5)} · {elapsed(p.clock, zh)}
          </time>}
        </div>
        <div>{p.name}</div>
        {p.acknowledged && <small>{zh ? '已確認 ' : 'Acknowledged '}</small>}
        {p.maintenance && <small>{zh ? '主機維護中 ' : 'Host in maintenance '}</small>}
        {p.suppressed && <small>{zh ? '已抑制' : 'Suppressed'}</small>}
        {jump ? <button className={css.link} type="button" onClick={() => onOpen(p._hostId!)}>
          {host} ↘
        </button> : host && <small>{host}</small>}
      </article>;
    })}
    {entries.length > 2 && <button type="button" className={css.link}
      onClick={() => setLimit(limit < entries.length ? limit + 10 : 2)}>
      {limit < entries.length ? (zh ? '顯示更多' : 'Show more') + ' · +' + (entries.length - limit)
        : zh ? '收合' : 'Show less'}
    </button>}
  </section>;
}
