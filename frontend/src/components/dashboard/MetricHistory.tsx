import { readingTime, type ReadingTime } from './sampleTime';
import { useEffect, useMemo, useState, type PointerEvent } from 'react';
import { byteLikeScale } from './deviceMetricUtils';
import css from './MetricHistory.module.css';

type Point = [number, number];
type Series = { hourly?: boolean; sample?: boolean; points: Point[]; count: number; truncated: boolean };
type Network = { incoming: Point[]; outgoing: Point[]; missing?: string };
type Data = Series & { network?: Network };
type Props = {
  outbound?: { key: string; units: string };
  device: string; hostId?: string; metric?: string;
  item: { key: string; name: string; units: string; identifier?: string }; zh: boolean; close?: () => void;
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

function makePlot(points: Point[], units: string) {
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
  const rough = (max - min) / divisor / 4;
  const order = rough > 0 ? 10 ** Math.floor(Math.log10(rough)) : 1;
  const step = order * ([1, 2, 2.5, 5, 10].find(n => n * order >= rough) ?? 10);
  const bottom = Math.floor(min / divisor / step);
  const top = Math.ceil(max / divisor / step);
  const ticks = min === max ? [min] : Number.isFinite(top - bottom) && top > bottom && top - bottom <= 8
    ? Array.from({ length: top - bottom + 1 }, (_, i) => (top - i) * step * divisor)
    : [max, min];
  const span = ticks[0] - ticks[ticks.length - 1];
  const y = (v: number) => span ? 100 * (ticks[0] - v) / span : 50;
  const digits = rough ? Math.max(0, Math.min(12, 1 - Math.floor(Math.log10(step)))) : 3;
  const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: Math.max(2, digits) });
  const value = (n: number) => {
    const scaled = n / divisor;
    const label = scaled && Math.abs(scaled) < .001 ? scaled.toExponential(3) : format.format(scaled);
    return (label + ' ' + suffix).trim();
  };
  const line = points.map(([t, v]) => x(t) + ',' + y(v)).join(' ');
  return { x, y, low, high, value, line, ticks, first, last };
}

function TimeDetails({ times, zh }: { times: { label: string; when?: ReadingTime }[]; zh: boolean }) {
  if (!times.some(({ when }) => when)) return null;
  return <details className={css.timeDetails}>
    <summary>{zh ? '完整時間' : 'Exact times'}</summary>
    <dl>{times.map(({ label, when }) => when && <div key={label}>
      <dt>{label}</dt><dd><time dateTime={when.iso}>{when.full}</time></dd>
    </div>)}</dl>
  </details>;
}

function Plot({ series, units, zh, pair, sampled }: { series: Data; units: string; zh: boolean; pair?: Props['pair']; sampled?: ReadingTime }) {
  const { points, network } = series;
  const { x, y, low, high, value, line, ticks, first, last } = useMemo(() => makePlot(points, units), [points, units]);
  const lines = useMemo(() => {
    if (!network) return [];
    return [network.incoming, network.outgoing].map(rows =>
      rows.map(([t, v]) => x(t) + ',' + y(v)).join(' '));
  }, [network, x, y]);
  const [index, select] = useState(points.length - 1);
  const [clock, reading] = points[index];
  const position = x(clock);
  const inspect = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width) select(nearestPoint(points, first + (event.clientX - rect.left) / rect.width * (last - first)));
  };
  const timeTicks = first === last ? [.5] : [0, .25, .5, .75, 1];
  const comparison = pair?.(reading);
  const shortRange = last - first < 600;
  const reference = Date.now();
  const when = readingTime(clock, reference, shortRange);
  const samples = network && [network.incoming, network.outgoing].map((rows, i) => {
    const label = i ? (zh ? '↑ 傳送' : '↑ Out') : (zh ? '↓ 接收' : '↓ In');
    const sample = rows.length ? rows[nearestPoint(rows, clock)] : null;
    return {
      label, sample, text: sample ? value(sample[1]) : '—',
      when: sample ? readingTime(sample[0], reference, shortRange) : undefined,
    };
  });
  // Preserve the exact source clock for each network direction: nearest
  // samples need not be captured at the same timestamp.
  const aggregation = series.hourly ? (zh ? '每小時平均' : 'Hourly average') : '';
  const readout = [aggregation, when?.full, samples ? samples.map(s => [s.label, s.text,
    s.sample?.[0] !== clock && s.when?.full].filter(Boolean).join(' ')).join(' · ') : value(reading), comparison]
    .filter(Boolean).join(' · ');
  const times = [
    { label: zh ? '目前讀值' : 'Current reading', when: sampled },
    { label: zh ? '游標' : 'Cursor', when },
    ...(samples?.map(({ label, when }) => ({ label, when })) ?? []),
  ];
  return <>
    <div className={css.reading}>
      {samples ? <>
        {samples.map(({ label, text, sample, when }, i) => <div className={css.directionReading} key={label}>
          <strong data-direction={i}>{label} {text}</strong>
          {sample?.[0] !== clock && when && <time dateTime={when.iso}>{when.short}</time>}
        </div>)}
      </> : <>
      <strong>{value(reading)}</strong>
      {comparison && <span>{comparison}</span>}
      <span className={css.jump}>
        {([[low, zh ? '最低' : 'Min'], [high, zh ? '最高' : 'Max'], [points.length - 1, zh ? '末筆' : 'Last']] as const)
          .map(([i, label]) => <button type="button" key={label} onClick={() => select(i)}>{label} {value(points[i][1])}</button>)}
      </span>
      </>}
      {when && <div className={css.readingTime}>
        <time dateTime={when.iso}>{when.short}</time>
        <TimeDetails times={times} zh={zh} />
      </div>}
    </div>
    <div className={css.chart}>
      <div className={css.axis} aria-hidden="true">
        {ticks.map((v,i) => <span key={i} style={{top: y(v)+'%'}}>{value(v)}</span>)}
        {ticks.map((v,i) => <b key={i}>{value(v)}</b>)}
      </div>
      <div className={css.plot} role="slider" tabIndex={0}
        aria-label={zh ? '歷史取樣點' : 'History samples'} aria-valuemin={1} aria-valuemax={points.length}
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
        onPointerDown={inspect} onPointerMove={inspect}>
        {ticks.map((v,i) => <i key={i} style={{top: y(v)+'%'}} />)}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {(network ? lines : [line]).map((path, i) => path && <polyline key={i} data-direction={i}
            stroke="currentColor" strokeWidth="2" strokeDasharray={i ? '6 4' : undefined} fill="none"
            vectorEffect="non-scaling-stroke" points={path} />)}
        </svg>
        <div className={css.cursor} style={{left: position+'%'}}>{!samples && <b style={{top: y(reading)+'%'}} />}</div>
        {samples?.map(({ sample }, i) => sample && <div key={i} className={css.cursor} data-direction={i}
          style={{left: x(sample[0])+'%', border: 0}}><b style={{top: y(sample[1])+'%'}} /></div>)}
        {timeTicks.map(r => {
          const time = readingTime(Math.round(first + (last - first) * r), reference, shortRange);
          return <span key={r} style={{left: r*100+'%', transform: 'translateX(-'+(r === 0 ? 0 : r === 1 ? 100 : 50)+'%)'}}>
            {time?.short.split(' ').at(-1)}
            {time?.short.includes(' ') && <><br/>{time.short.split(' ')[0]}</>}
          </span>;
        })}
      </div>
    </div>
    <div className={css.hint}>
      <span>{zh ? '滑動或按 ← → 查看取樣點' : 'Slide or use ← → to inspect'}</span>
      <span>{aggregation && aggregation + ' · '}{series.sample && (zh ? '模擬 · ' : 'Demo · ')}{series.count.toLocaleString()} {zh ? '筆' : 'samples'}
        {series.truncated && (series.hourly ? (zh ? '（部分資料）' : ' (partial data)')
          : (zh ? '（僅最近 12,000 筆）' : ' (latest 12,000 only)'))}</span>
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

export default function MetricHistory({ outbound, device, item, zh, close, hostId, metric, pair, sampled, initialHours = 24, onHours }: Props) {
  const [hours, setHours] = useState(initialHours);
  const [data, setData] = useState<Data | null>();
  const [timedOut, setTimedOut] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timeout = false;
    const query = (key: string, metric?: string): Promise<Series | null> =>
      fetch('/api/devices/' + encodeURIComponent(device) + '/history', {
        method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, hours, hostId, metric }),
      }).then(r => {
        if (r.status === 504) timeout = true;
        return r.ok ? r.json() : null;
      }).catch(() => null);
    const request = outbound
      ? Promise.all([query(item.key, 'netIn'), query(outbound.key, 'netOut')])
          .then(([a, b]) => combine(a, b, item.units, outbound.units))
      : query(item.key, metric);
    request.then(series => {
      if (controller.signal.aborted) return;
      setTimedOut(timeout);
      setData(series);
    });
    return () => controller.abort();
  }, [hours, retry, item.key, item.units, device, hostId, metric, outbound?.key, outbound?.units]);
  return <section className={css.trend} aria-label={zh ? '歷史趨勢' : 'History'}>
    <header><b title={item.identifier}>{item.name || item.key}</b>
      {[1, 24, 168].map(h => <button type="button" key={h} aria-pressed={h === hours} onClick={() => {
        if (hours !== h) { setData(undefined); setHours(h); onHours?.(h); }
      }}>{h === 168 ? '7d' : h + 'h'}</button>)}
      {close && <button type="button" onClick={close} aria-label={zh ? '收合趨勢圖' : 'Hide chart'}>⌃</button>}
    </header>
    {data?.network?.missing && <div role="alert">
      {data.network.missing === 'in' ? (zh ? '接收資料讀取失敗' : 'Inbound unavailable') : (zh ? '傳送資料讀取失敗' : 'Outbound unavailable')}
      <button type="button" onClick={() => { setData(undefined); setRetry(n => n + 1); }}>{zh ? '重試' : 'Retry'}</button>
    </div>}
    <div className={css.body}>
      {data?.points.length
        ? <Plot series={data} pair={pair} zh={zh} sampled={sampled} units={outbound ? 'bps' : item.units || ''} />
        : <div className={css.state}>
          {data === undefined ? <p role="status">{zh ? '讀取中…' : 'Loading…'}</p>
            : !data ? <p role="alert">{timedOut
              ? (zh ? 'Zabbix 查詢逾時，請稍後重試。' : 'Zabbix timed out. Try again shortly.')
              : (zh ? '無法讀取歷史值，請檢查連線和權限。' : 'Check connection and history access.')}
              <button type="button" onClick={() => { setData(undefined); setRetry(v => v + 1); }}>{zh ? '重試' : 'Retry'}</button></p>
            : <p>{zh ? '此期間沒有歷史值。' : 'No data for this period.'}</p>}
          {sampled && <TimeDetails zh={zh}
            times={[{ label: zh ? '目前讀值' : 'Current reading', when: sampled }]} />}
        </div>}
    </div>
  </section>;
}
