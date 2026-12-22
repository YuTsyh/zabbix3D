import { monitoringText } from '../../i18n/monitoring';
import {zoneLabel} from '../../lib/displayTime';
import { ZabbixWeb, eventLink } from './viewLinks';
import { useContext, useState } from 'react';
import { taipeiTime } from '../../lib/operations';
import type { DeviceData } from '../../domain/device';
import css from './Telemetry.module.css';

export type Metrics = Partial<NonNullable<DeviceData['metrics']>>;
type Alarm = NonNullable<Metrics['problems']>[number];
const severityNames = [
  monitoringText.message('telemetry.unclassified'), monitoringText.message('telemetry.info'), monitoringText.message('telemetry.warning'),
  monitoringText.message('telemetry.average'), monitoringText.message('telemetry.high'), monitoringText.message('telemetry.disaster'),
];

export { Usage } from './Usage';

function elapsed(clock: number, lang: string) {
  const minutes = Math.max(0, Math.floor((Date.now() / 1000 - clock) / 60));
  if (minutes < 60) return minutes + (monitoringText(lang, 'telemetry.m'));
  if (minutes < 1440) return Math.floor(minutes / 60) + (monitoringText(lang, 'telemetry.h'));
  return Math.floor(minutes / 1440) + (monitoringText(lang, 'telemetry.d'));
}

export function AlarmList({ problems, lang, vms, onOpen, preview }: {
  preview?: boolean;
  problems: Alarm[]; lang: string; vms?: Set<string>; onOpen?: (id: string) => void;
}) {
  const web = useContext(ZabbixWeb);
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
  const labels = {
    critical: monitoringText(lang, 'telemetry.critical'),
    warning: monitoringText(lang, 'telemetry.warning'),
    info: monitoringText(lang, 'telemetry.info'),
  };
  return <section className={css.alarms}>
    {(problems.length > 1 || groups.info.length > 0 || preview) && <>
    <div className={css.line}>
      <strong>{monitoringText(lang, 'telemetry.alerts')} · {groups.alerts.length}</strong>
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
          {([monitoringText(lang, 'telemetry.pending'), monitoringText(lang, 'telemetry.acknowledged'), monitoringText(lang, 'telemetry.suppressed'), monitoringText(lang, 'telemetry.maintenance')])[i]} {groups[key].length}
        </button>)}
    </div>}
    </>}
    {entries.slice(0, limit).map(p => {
      const href = eventLink(web,p.objectid,p.eventid);
      const host = p._hostName || p._hostId;
      const jump = p._hostId && vms?.has(p._hostId) && onOpen;
      return <article key={[p._hostId, p.eventid, p.clock, p.name].join('|')}
        data-level={p.severity >= 4 ? 'critical' : p.severity >= 2 ? 'warning' : 'info'}>
        <div className={css.line}>
          <b>{severityNames[p.severity]?.(lang) || labels.info}</b>
          {p.clock > 0 && <time title={taipeiTime(p.clock * 1000, true) + ' '+zoneLabel}>
            {taipeiTime(p.clock * 1000, true).slice(5)} · {elapsed(p.clock, lang)}
          </time>}
        </div>
        <div>{p.name} {href && <a className={css.link} href={href} rel="noreferrer" target="_blank">Zabbix ↗</a>}</div>
        {p.acknowledged && <small>{monitoringText(lang, 'telemetry.acknowledged2')}</small>}
        {p.maintenance && <small>{monitoringText(lang, 'telemetry.hostInMaintenance')}</small>}
        {p.suppressed && <small>{monitoringText(lang, 'telemetry.suppressed')}</small>}
        {jump ? <button className={css.link} type="button" onClick={() => onOpen(p._hostId!)}>
          {host} ↘
        </button> : host && <small>{host}</small>}
      </article>;
    })}
    {entries.length > 2 && <button type="button" className={css.link}
      onClick={() => setLimit(limit < entries.length ? limit + 10 : 2)}>
      {limit < entries.length ? (monitoringText(lang, 'keysSearchModal.showMore')) + ' · +' + (entries.length - limit)
        : monitoringText(lang, 'telemetry.showLess')}
    </button>}
  </section>;
}
