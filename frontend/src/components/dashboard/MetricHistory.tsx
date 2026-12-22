import { requestJson, RequestError } from '../../api/client';
import { numericFormat } from '../../i18n/format';
import { monitoringText } from '../../i18n/monitoring';
import { copyAction, quickMenu } from '../../lib/quickMenu';
import { linearTicks, logAxis } from './historyScale';
import { readingTime, type ReadingTime } from './sampleTime';
import { useEffect, useMemo, useState, type PointerEvent } from 'react';
import { byteLikeScale } from './deviceMetricUtils';
import css from './MetricHistory.module.css';

type Point = [number, number];
type Series = { interval?: number; hourly?: boolean; sample?: boolean; points: Point[]; count: number; truncated: boolean };
type Network = { incoming: Point[]; outgoing: Point[]; missing?: string };
type Data = Series & { network?: Network };
export type HistoryCache = Map<string, { series: Data; expires: number }>;
type Props = {
  cache?: HistoryCache;
  initialLog?: boolean; onLog?: (enabled: boolean) => void;
  outbound?: { key: string; units: string };
  device: string; hostId?: string; metric?: string;
  item: { key: string; name: string; units: string; identifier?: string }; lang: string; close?: () => void;
  sampled?: ReadingTime; initialHours?: number; onHours?: (hours: number) => void; pair?: (reading: number) => string;
};

export function nearestPoint(points: Point[], time: number) {
  let lo = 0, hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid][0] < time) lo = mid + 1;
    else hi = mid;
  }
  // Resolve exact midpoints to the earlier observation.
  return lo > 0 && time - points[lo - 1][0] <= points[lo][0] - time ? lo - 1 : lo;
}

function makePlot(points: Point[], units: string, log: boolean, lang: string) {
  const first = points[0][0], last = points[points.length - 1][0];
  let low = 0, high = 0;
  points.forEach(([, value], i) => {
    if (value < points[low][1]) low = i;
    if (value > points[high][1]) high = i;
  });
  const min = points[low][1], max = points[high][1];
  const x = (t: number) => last === first ? 50 : (t - first) / (last - first) * 100;
  // Use a single unit across the full axis, including across e.g. a KB/MB boundary.
  const scale = byteLikeScale(units);
  let divisor = 1, level = 0;
  while (scale && level < scale.labels.length - 1 && Math.max(Math.abs(min), Math.abs(max)) >= divisor * scale.base) {
    divisor *= scale.base;
    level++;
  }
  const suffix = scale?.labels[level] ?? units;
  const axis = log ? logAxis(points.map(([, v]) => v / divisor)) : undefined;
  const ticks = axis?.ticks ?? linearTicks(min / divisor, max / divisor);
  const span = ticks[0] - ticks[ticks.length - 1];
  const y = (v: number) => axis ? axis.y(v / divisor) : span ? 100 * (ticks[0] - v / divisor) / span : 50;
  const rough = (max - min) / divisor / 4;
  const digits = rough ? Math.max(0, Math.min(12, 1 - Math.floor(Math.log10(rough)))) : 3;
  const logFormat = numericFormat(lang, 'log');
  const format = numericFormat(lang, Math.max(2, digits));
  const value = (n: number) => {
    const scaled = n / divisor;
    const label = scaled && Math.abs(scaled) < .001 ? scaled.toExponential(3) : format.format(scaled);
    return (label + ' ' + suffix).trim();
  };
  const labels = ticks.map(n => {
    const label = n && Math.abs(n) < .0001 ? n.toExponential(2)
      : log && Math.abs(n) < 1 && digits < 4 ? logFormat.format(n) : format.format(n);
    return { label: (label + ' ' + suffix).trim(), top: y(n * divisor) + '%' };
  });
  return { x, y, low, high, value, labels, first, last };
}

function TimeDetails({ times, lang, stamp }: { stamp: ReadingTime; times: { label: string; when?: ReadingTime }[]; lang: string }) {
  const grouped = new Map<string, { when: ReadingTime; labels: string[] }>();
  for (const { label, when } of times) {
    if (!when) continue;
    const existing = grouped.get(when.iso);
    if (existing) existing.labels.push(label);
    else grouped.set(when.iso, { when, labels: [label] });
  }
  return <details className={css.timeDetails}>
    <summary aria-label={(monitoringText(lang, 'metricHistory.sampleTime')) + stamp.full}>
      <time dateTime={stamp.iso}>{stamp.short}</time>
    </summary>
    <dl>{Array.from(grouped.values(), ({ labels, when }) => <div key={when.iso}>
      {grouped.size > 1 && <dt>{labels.join(' · ')}</dt>}
      <dd><time dateTime={when.iso}>{when.full}</time></dd>
    </div>)}</dl>
  </details>;
}

function Plot({ series, units, lang, pair, sampled, log }: { log: boolean; series: Data; units: string; lang: string; pair?: Props['pair']; sampled?: ReadingTime }) {
  const { points, network } = series;
  const { x, y, low, high, value, labels, first, last } = useMemo(() => makePlot(points, units, log, lang), [points, units, log, lang]);
  const lines = useMemo(() => {
    return (network ? [network.incoming, network.outgoing] : [points]).map(rows =>
      rows.map(([t, v]) => x(t) + ',' + y(v)).join(' '));
  }, [network, points, x, y]);
  const [index, select] = useState(points.length - 1);
  const [clock, reading] = points[index];
  const position = x(clock);
  const inspect = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width) select(nearestPoint(points, first + (event.clientX - rect.left) / rect.width * (last - first)));
  };
  const comparison = pair?.(reading);
  const shortRange = last - first < 600;
  const { reference, timeTicks } = useMemo(() => {
    const reference = Date.now();
    const positions = first === last ? [.5] : [0, .25, .5, .75, 1];
    const timeTicks = positions.map(r => ({
      r, time: readingTime(Math.round(first + (last - first) * r), reference, shortRange),
    }));
    return { reference, timeTicks };
  }, [first, last, shortRange]);
  const when = readingTime(clock, reference, shortRange);
  const samples = network && [network.incoming, network.outgoing].map((rows, i) => {
    const label = i ? (monitoringText(lang, 'metricHistory.out')) : (monitoringText(lang, 'metricHistory.in'));
    const sample = rows.length ? rows[nearestPoint(rows, clock)] : null;
    return {
      label, sample, text: sample ? value(sample[1]) : '—',
      when: sample?.[0] === clock ? when : sample ? readingTime(sample[0], reference, shortRange) : undefined,
    };
  });
  // Preserve the exact source clock for each network direction: nearest
  // samples need not be captured at the same timestamp.
  const aggregation = series.interval === 300 ? (monitoringText(lang, 'metricHistory.5MinAverage'))
    : series.hourly ? (monitoringText(lang, 'metricHistory.hourlyAverage')) : '';
  const readout = [aggregation, when?.full, samples ? samples.map(s => [s.label, s.text,
    s.sample?.[0] !== clock && s.when?.full].filter(Boolean).join(' ')).join(' · ') : value(reading), comparison]
    .filter(Boolean).join(' · ');
  const times = [
    { label: monitoringText(lang, 'metricHistory.currentReading'), when: sampled },
    { label: monitoringText(lang, 'metricHistory.cursor'), when },
    ...(samples?.map(({ label, when }) => ({ label, when })) ?? []),
  ];
  return <>
    <div className={css.reading}>
      {samples ? <div className={css.directions}>
        {samples.map(({ label, text }, i) =>
          <strong key={label} data-direction={i}>{label} {text}</strong>)}
      </div> : <>
      <strong>{value(reading)}</strong>
      {comparison && <span>{comparison}</span>}
      <span className={css.jump}>
        {([[low, monitoringText(lang, 'metricHistory.min')], [high, monitoringText(lang, 'metricHistory.max')], [points.length - 1, monitoringText(lang, 'metricHistory.last')]] as const)
          .map(([i, label]) => <button type="button" key={label} onClick={() => select(i)}>{label} {value(points[i][1])}</button>)}
      </span>
      </>}
      <div className={css.readingTime}>
        {when && <TimeDetails times={times} stamp={when} lang={lang} />}
        <span>{aggregation && aggregation + ' · '}{series.sample && (monitoringText(lang, 'metricHistory.demo'))}{monitoringText(lang, 'metricHistory.samples', { count: series.count, total: numericFormat(lang).format(series.count) })}
          {series.truncated && (series.interval || series.hourly ? (monitoringText(lang, 'metricHistory.partialData'))
            : (monitoringText(lang, 'metricHistory.latest12000Only')))}</span>
      </div>
    </div>
    <div className={css.chart}>
      <div className={css.axis} aria-hidden="true">
        {labels.map(({ label, top },i) => <span key={i} style={{top}}>{label}</span>)}
        {labels.map(({ label },i) => <b key={i}>{label}</b>)}
      </div>
      <div className={css.plot} role="slider" tabIndex={0}
        aria-label={monitoringText(lang, 'metricHistory.historySamples')} aria-valuemin={1} aria-valuemax={points.length}
        aria-valuenow={index + 1} aria-valuetext={readout}
        onKeyDown={event => {
          const keys: Record<string,number> = { Home: 0, End: points.length - 1, ArrowLeft: index-1, ArrowDown: index-1,
            ArrowRight: index+1, ArrowUp: index+1, PageUp: index+10, PageDown: index-10 };
          if (Object.hasOwn(keys, event.key)) {
            event.preventDefault();
            let next = Math.max(0, Math.min(points.length - 1, keys[event.key]));
            if (next !== index && points[next][0] === clock && event.key.startsWith('Arrow')) {
              next = Math.max(0, Math.min(points.length - 1, next + Math.sign(next - index)));
            }
            select(next);
          }
        }}
        onContextMenu={event => quickMenu(event, when?.short ?? (monitoringText(lang, 'metricHistory.trend')), [
          copyAction(lang, monitoringText(lang, 'metricHistory.copyTimeAndValues'), readout),
          { label: monitoringText(lang, 'metricHistory.firstSample'), run: () => select(0) },
          { label: monitoringText(lang, 'metricHistory.lastSample'), run: () => select(points.length - 1) },
        ])}
        onPointerDown={inspect} onPointerMove={inspect}>
        {labels.map(({ top },i) => <i key={i} style={{top}} />)}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {lines.map((path, i) => path && <polyline key={i} data-direction={i}
            stroke="currentColor" strokeWidth="2" strokeDasharray={i ? '6 4' : undefined} fill="none"
            vectorEffect="non-scaling-stroke" points={path} />)}
        </svg>
        <div className={css.cursor} style={{left: position+'%'}}>{!samples && <b style={{top: y(reading)+'%'}} />}</div>
        {samples?.map(({ sample }, i) => sample && <div key={i} className={css.cursor} data-direction={i}
          style={{left: x(sample[0])+'%', border: 0}}><b style={{top: y(sample[1])+'%'}} /></div>)}
        {timeTicks.map(({ r, time }) => {
          return <span key={r} style={{left: r*100+'%', transform: 'translateX(-'+(r === 0 ? 0 : r === 1 ? 100 : 50)+'%)'}}>
            {time?.short.split(' ').at(-1)}
            {time?.short.includes(' ') && <><br/>{time.short.split(' ')[0]}</>}
          </span>;
        })}
      </div>
    </div>
  </>;
}

export function bitsPerSecond(units: string) {
  if (/^bits?\/s$/i.test(units)) return 1;
  if (/^bytes?\/s$/i.test(units)) return 8;
  const match = /^([KMGT]?)([bB])ps$/i.exec(units);
  return match ? (match[2] === 'B' ? 8 : 1) * 1000 ** ('KMGT'.indexOf(match[1].toUpperCase() || '-') + 1) : null;
}

function combine(a: Series | null, b: Series | null, inUnits: string, outUnits: string): Data | null {
  if (!a && !b) return null;
  const normalize = (data: Series | null, units: string) => {
    const factor = bitsPerSecond(units)!;
    return data?.points.map(([t, n]): Point => [t, n * factor]) ?? [];
  };
  const incoming = normalize(a, inUnits), outgoing = normalize(b, outUnits);
  return {
    network: { incoming, outgoing, missing: !a || !b ? (!a ? 'in' : 'out') : undefined },
    points: [...incoming, ...outgoing].sort((a, b) => a[0] - b[0]),
    hourly: a?.hourly || b?.hourly,
    sample: a?.sample || b?.sample, truncated: !!(a?.truncated || b?.truncated), count: (a?.count || 0) + (b?.count || 0),
  };
}

type TotalHistory = { incoming: Point[]; outgoing: Point[]; interval: number; count: number; truncated: boolean; sample?: boolean };

function totalHistory({ incoming, outgoing, ...meta }: TotalHistory): Data {
  return {
    ...meta, hourly: meta.interval === 3600, network: { incoming, outgoing },
    points: [...incoming, ...outgoing].sort((a, b) => a[0] - b[0]),
  };
}

export default function MetricHistory(props: Props) {
  const { outbound, device, item, lang, close, hostId, metric, initialHours = 24, onHours, initialLog = false, onLog } = props;
  const [localCache] = useState<HistoryCache>(() => new Map());
  const [log, setLog] = useState(initialLog);
  const [hours, setHours] = useState(initialHours);
  const queryId = JSON.stringify([device, hostId, metric, item.key, item.units, outbound?.key, outbound?.units, hours]);
  return <section className={css.trend} aria-label={monitoringText(lang, 'metricHistory.history')}>
    <header><b title={item.identifier}>{item.name || item.key}</b>
      <div className={css.controls}>
        <button type="button" aria-pressed={log} className={css.log}
          aria-label={monitoringText(lang, 'metricHistory.logScale')}
          onClick={() => { setLog(!log); onLog?.(!log); }}>Log</button>
        {[1, 24, 168].map(h => <button type="button" key={h} aria-pressed={h === hours} onClick={() => {
          if (hours !== h) { setHours(h); onHours?.(h); }
        }}>{h === 168 ? '7d' : h + 'h'}</button>)}
        {close && <button type="button" onClick={close} aria-label={monitoringText(lang, 'metricHistory.hideChart')}>⌃</button>}
      </div>
    </header>
    <HistoryBody {...props} key={queryId} queryId={queryId} log={log} hours={hours} cache={props.cache ?? localCache} />
  </section>;
}

function HistoryBody({ queryId, log, hours, cache, outbound, device, item, lang, hostId, metric, pair, sampled }:
  Props & { queryId: string; log: boolean; hours: number; cache: HistoryCache }) {
  const [cached] = useState(() => {
    const entry = cache.get(queryId);
    return entry && entry.expires > Date.now() ? entry.series : undefined;
  });
  const [data, setData] = useState<Data | null | undefined>(cached);
  const [timedOut, setTimedOut] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (cached) return;
    const controller = new AbortController();
    let timeout = false;
    const query = (key: string, metric?: string): Promise<Series | null> => {
      const url = '/api/devices/' + encodeURIComponent(device) + '/history';
      const options = { method: 'POST', signal: controller.signal, body: JSON.stringify({ key, hours, hostId, metric }) };
      const result = metric === 'networkTotal'
        ? requestJson<TotalHistory>(url, options).then(totalHistory)
        : requestJson<Series>(url, options);
      return result.catch(error => {
        if (error instanceof RequestError && error.status === 504) timeout = true;
        return null;
      });
    };
    const request: Promise<Data | null> = outbound
      ? Promise.all([query(item.key, 'netIn'), query(outbound.key, 'netOut')])
          .then(([a, b]) => combine(a, b, item.units, outbound.units))
      : query(item.key, metric);
    request.then(series => {
      if (controller.signal.aborted) return;
      // Keep complete results in this dialog only. Failures and partial
      // responses must always be retryable without waiting for expiration.
      if (series?.points.length && !series.truncated && !series.network?.missing) {
        cache.delete(queryId);
        if (cache.size >= 12) cache.delete(cache.keys().next().value!);
        cache.set(queryId, { series, expires: Date.now() + 30_000 });
      }
      setTimedOut(timeout);
      setData(series);
    });
    return () => controller.abort();
  }, [cached, cache, queryId, hours, retry, item.key, item.units, device, hostId, metric, outbound?.key, outbound?.units]);
  return <>
    {data?.network?.missing && <div role="alert">
      {data.network.missing === 'in' ? (monitoringText(lang, 'metricHistory.inboundUnavailable')) : (monitoringText(lang, 'metricHistory.outboundUnavailable'))}
      <button type="button" onClick={() => { setData(undefined); setRetry(n => n + 1); }}>{monitoringText(lang, 'metricHistory.retry')}</button>
    </div>}
    <div className={css.body}>
      {data?.points.length
        ? <Plot log={log} series={data} pair={pair} lang={lang} sampled={sampled} units={outbound ? 'bps' : item.units || ''} />
        : <div className={css.state}>
          {data === undefined ? <p role="status">{monitoringText(lang, 'metricHistory.loading')}</p>
            : !data ? <p role="alert">{timedOut
              ? (monitoringText(lang, 'metricHistory.zabbixTimedOutTryAgainShortly'))
              : (monitoringText(lang, 'metricHistory.checkConnectionAndHistoryAccess'))}
              <button type="button" onClick={() => { setData(undefined); setRetry(v => v + 1); }}>{monitoringText(lang, 'metricHistory.retry')}</button></p>
            : <p>{monitoringText(lang, 'metricHistory.noDataForThisPeriod')}</p>}
          {sampled && <TimeDetails stamp={sampled} lang={lang}
            times={[{ label: monitoringText(lang, 'metricHistory.currentReading'), when: sampled }]} />}
        </div>}
    </div>
  </>;
}
