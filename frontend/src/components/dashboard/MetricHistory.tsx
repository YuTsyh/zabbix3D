import { useEffect, useState } from 'react';
import { taipeiTime } from '../../lib/operations';
import { formatMetricDisplay } from './deviceMetricUtils';

type Series = { sample?: boolean; points: [number, number][]; count: number; truncated: boolean };
export default function MetricHistory({ device, item, zh }: {
  device: string; item: { key: string; name: string; units: string }; zh: boolean;
}) {
  const [hours, setHours] = useState(24);
  const [data, setData] = useState<Series | null>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(undefined);
    fetch('/api/devices/' + encodeURIComponent(device) + '/history', {
      method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: item.key, hours }),
    }).then(async r => {
      if (!r.ok) throw Error();
      const series = await r.json();
      if (!controller.signal.aborted) setData(series);
    }).catch(() => { if (!controller.signal.aborted) setData(null); });
    return () => controller.abort();
  }, [hours, retry, item.key, device]);
  const points = data?.points ?? [];
  const values = points.map(p => p[1]);
  const min = Math.min(...values), max = Math.max(...values);
  const start = points[0]?.[0], end = points[points.length - 1]?.[0] ?? start;
  const x = (clock: number) => end === start ? 240 : 6 + (clock - start) / (end - start) * 468;
  const y = (n: number) => max === min ? 60 : 112 - (n - min) / (max - min) * 104;
  const time = (clock: number) => taipeiTime(clock * 1000, true).slice(5);
  const value = (n: number) => formatMetricDisplay(String(n), item.units);
  return <section aria-label={zh ? '歷史趨勢' : 'History'} style={{ marginBlock: 12 }}>
    <header><b>{item.name || item.key}</b><span>
      {[1, 24, 168].map(h => <button type="button" key={h} aria-pressed={h === hours} onClick={() => setHours(h)}>
        {h === 168 ? '7d' : h + 'h'}</button>)}
    </span></header>
    {data === undefined ? <p role="status">{zh ? '讀取中…' : 'Loading…'}</p>
      : !data ? <p role="alert">{zh ? '無法讀取歷史值，請檢查連線和權限。' : 'Check connection and history access.'}
        <button onClick={() => setRetry(v => v + 1)}>{zh ? '重試' : 'Retry'}</button></p>
      : !points.length ? <p>{zh ? '此期間沒有歷史值。' : 'No data for this period.'}</p>
      : <>
        <p>{data.sample && (zh ? '模擬數據 · ' : 'Simulated · ')}{value(min)} – {value(max)} · {data.count} {zh ? '筆' : 'samples'}{data.truncated && (zh ? '（僅最近 12,000 筆）' : ' (latest 12,000 only)')}</p>
        <svg viewBox="0 0 480 120" style={{ width: '100%', maxHeight: 150, color: 'var(--color-neon)' }}
          role="img" aria-label={item.name + ' ' + value(min) + ' – ' + value(max)}>
          <path stroke="currentColor" opacity=".18" d="M6 8H474M6 60H474M6 112H474" />
          <polyline stroke="currentColor" strokeWidth="1.4" fill="none" points={points.map(([t,v]) => x(t)+','+y(v)).join(' ')} />
          {points.map(([t,v], i) => <circle key={i} cx={x(t)} cy={y(v)} fill="currentColor" r={points.length > 40 ? 0.85 : 3}>
            <title>{time(t)} · {value(v)}</title></circle>)}
        </svg>
        <small>{time(start)} — {time(end)} UTC+8</small>
      </>}
  </section>;
}
