import { splitHostIds } from '../utils/hostIds.js';
import type { UsageSource } from '../utils/metricValues.js';
import { demoHistory } from './demoTelemetry.js';
import { freshStatus } from './deviceHealth.js';
import type { scopedStatusCache } from './linkedStatusCache.js';
import type { ZabbixClient } from './zabbix.js';

const fields = ['cpu', 'memory', 'disk'] as const;
type Field = typeof fields[number];
type Point = [number, number];
type Request = {
  device: { zabbixHostId: string | null };
  slot: number;
  cache: Awaited<ReturnType<typeof scopedStatusCache>>;
  now: number;
  intervalSec: number;
  client?: Pick<ZabbixClient, 'history'>;
};
export type Forecast = {
  metric: Field;
  demo: boolean;
  quality: 'ready' | 'missing' | 'unsupported' | 'stale' | 'sparse' | 'gap' | 'noisy' | 'unavailable';
  samples: number;
  observedAt: number | null;
  current: number | null;
  baseline: number | null;
  slopePerDay: number | null;
  criticalHours: number | null;
  fullHours: number | null;
  anomaly: boolean;
  points: Point[];
};

const hour = 3_600_000;
const day = 24 * hour;
const windowHours = 168;
const historyTimeoutMs = 7000;

function hourly(points: number[][], now: number, inverse: boolean) {
  const earliest = (Math.floor(now / hour) - windowHours + 1) * hour;
  const buckets = new Map<number, { sum: number; count: number }>();
  for (const [seconds, raw] of points) {
    const at = seconds * 1000;
    if (!Number.isFinite(at) || at < earliest || at > now || !Number.isFinite(raw) || raw < 0 || raw > 100) continue;
    const start = Math.floor(at / hour) * hour;
    const bucket = buckets.get(start) ?? { sum: 0, count: 0 };
    bucket.sum += inverse ? 100 - raw : raw;
    bucket.count++;
    buckets.set(start, bucket);
  }
  return Array.from(buckets, ([time, { sum, count }]): Point => [time, sum / count]).sort(([a], [b]) => a - b);
}

function median(values: number[]) {
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return (values[mid] + values[(values.length - 1) >> 1]) / 2;
}

function trend(history: Point[], at: number) {
  const rates: number[] = [];
  for (const [i, [time, value]] of history.entries()) {
    for (let j = 0; j < i; j++) {
      const [start, initial] = history[j];
      rates.push((value - initial) * day / (time - start));
    }
  }
  const slope = median(rates);
  const estimates = history.map(([time, value]) => value + slope * (at - time) / day);
  const expected = median(estimates);
  const deviation = 1.4826 * median(estimates.map(value => Math.abs(value - expected)));
  return { slope, expected, deviation };
}

function estimate(row: Forecast, points: Point[], truncated: boolean, now: number): Forecast {
  const latest = points.at(-1);
  if (!latest) return row;
  const [observedAt, current] = latest;
  const observed = { ...row, points, samples: points.length, observedAt, current };
  if (now - observedAt > 2 * hour) return { ...observed, quality: 'stale', current: null };
  if (current >= 95) observed.criticalHours = 0;
  if (row.metric === 'disk' && current >= 100) observed.fullHours = 0;
  if (points.length < 48) return { ...observed, quality: 'sparse' };
  const span = observedAt - points[0][0];
  if (truncated || points.length < .8 * (span / hour + 1) ||
      points.some(([at], i) => i > 0 && at - points[i - 1][0] > 3 * hour)) return { ...observed, quality: 'gap' };

  const { slope, expected, deviation } = trend(points.slice(0, -1), observedAt);
  const baseline = Math.min(100, Math.max(0, expected));
  const anomaly = current - baseline >= Math.max(10, 4 * deviation);
  const change = slope * span / day;
  const noisy = deviation > 5 || Math.abs(current - expected) > Math.max(2, 3 * deviation) ||
    (Math.abs(change) >= 1 && Math.abs(change) < 4 * deviation);
  if (noisy) return { ...observed, quality: 'noisy', baseline, anomaly };

  function crossing(threshold: number) {
    if (current >= threshold) return 0;
    if (change < 1) return null;
    const hours = (threshold - current) * 24 / slope;
    return hours <= 30 * 24 ? Math.max(1, Math.ceil(hours - 1e-8)) : null;
  }
  return {
    ...observed, quality: 'ready', baseline, anomaly, slopePerDay: slope,
    criticalHours: crossing(95), fullHours: row.metric === 'disk' ? crossing(100) : null,
  };
}

export async function resourceForecast({ device, slot, cache, now, intervalSec, client }: Request): Promise<Forecast[]> {
  const host = splitHostIds(device.zabbixHostId)[slot - 1];
  const demo = !!host?.startsWith('demo:');
  const empty = (metric: Field, quality: Forecast['quality']): Forecast => ({
    metric, demo, quality, samples: 0, points: [], observedAt: null, current: null, baseline: null,
    slopePerDay: null, criticalHours: null, fullHours: null, anomaly: false,
  });
  if (!host || !cache.has(host) || (!demo && !/^\d+$/.test(host))) return fields.map(metric => empty(metric, 'missing'));
  const history = demo ? (key: string) => demoHistory(host, key, windowHours, Math.floor(now / 1000))
    : client && ((key: string) => client.history(host, key, windowHours));
  if (!history) return fields.map(metric => empty(metric, 'unavailable'));
  const { stale, status, metrics } = freshStatus({ zabbixHostId: host }, cache, now, intervalSec, !!client);
  if (stale) return fields.map(metric => empty(metric, 'stale'));
  if (status === 'UNKNOWN' || metrics.monitoringIssue) return fields.map(metric => empty(metric, 'missing'));

  return Promise.all(fields.map(async metric => {
    const source: UsageSource | undefined = metrics.sources?.[metric];
    if (!source || typeof source.key !== 'string' || !source.key.trim() ||
        (Array.isArray(metrics.unavailable) && metrics.unavailable.includes(metric))) {
      return empty(metric, 'missing');
    }
    if (!['raw', 'percent', 'inverse'].includes(source.mode) ||
        typeof source.units !== 'string' || !/^(%|percent)$/i.test(source.units.trim())) {
      return empty(metric, 'unsupported');
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const data = await Promise.race([
        history(source.key),
        new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), historyTimeoutMs); }),
      ]);
      if (data === undefined) return empty(metric, 'unavailable');
      if (!data) return empty(metric, 'missing');
      return estimate(empty(metric, 'missing'), hourly(data.points, now, source.mode === 'inverse'), data.truncated, now);
    } catch {
      return empty(metric, 'unavailable');
    } finally {
      clearTimeout(timer);
    }
  }));
}
