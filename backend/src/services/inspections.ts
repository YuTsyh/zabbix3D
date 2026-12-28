import { randomUUID } from 'node:crypto';
import { lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import type { HealthRow } from './deviceHealth.js';

export const hour = 3600000;
const day = 24 * hour;
const localDay = (at: number) => Math.floor((at + 8 * hour) / day);
const iso = (date: number) => new Date(date * day).toISOString().slice(0, 10);

export function capture(rows: HealthRow[], at: number, reminder: number) {
  let alerting = 0, critical = 0, gaps = 0, scored = 0, sum = 0, due = 0, expired = 0, unlinked = 0;
  const peaks = { cpu: null, memory: null, disk: null } as Record<'cpu'|'memory'|'disk', number|null>;
  const attention: { id: string; score: number|null; rank: number }[] = [];
  for (const row of rows) {
    if (row.issue === 'unlinked') unlinked++;
    else if (row.issue) gaps++;
    if (row.score !== null) { sum += row.score; scored++; }
    if (row.status === 'CRITICAL' || row.status === 'WARNING') alerting++;
    if (row.status === 'CRITICAL') critical++;
    if (row.dueInDays !== null && row.dueInDays <= reminder) {
      if (row.dueInDays < 0) expired++;
      else due++;
    }
    if (row.issue !== 'stale' && row.issue !== 'missing') {
      for (const k of ['cpu', 'memory', 'disk'] as const) {
        const value = row[k];
        if (value !== null) peaks[k] = Math.max(peaks[k] ?? 0, value);
      }
    }
    const rank = row.status === 'CRITICAL' ? 0 : row.status === 'WARNING' ? 1
      : row.score !== null && row.score < 80 ? 2 : row.issue && row.issue !== 'unlinked' ? 3
      : row.dueInDays !== null && row.dueInDays <= reminder ? 4 : null;
    if (rank !== null) attention.push({ id:row.id, score:row.score, rank });
  }
  attention.sort((a,b) => a.rank-b.rank || (a.score ?? 101)-(b.score ?? 101) || a.id.localeCompare(b.id));
  return { at, total:rows.length, demo:rows.filter(r => r.demo).length, alerting, critical, gaps, unlinked,
    average:scored ? Math.round(sum / scored) : null, scored, ...peaks, due, expired, reminder,
    attention:attention.slice(0,5) };
}

type Sample = ReturnType<typeof capture>;

function summarize(samples: Sample[], weekly: boolean) {
  const groups = new Map<number, Sample[]>();
  for (const sample of samples) {
    const date = localDay(sample.at);
    const start = weekly ? date - (date + 3) % 7 : date;
    const group = groups.get(start) ?? [];
    group.push(sample);
    groups.set(start, group);
  }
  return [...groups].reverse().map(([start, group]) => {
    const latest = group[group.length-1];
    const peak = (k: 'cpu'|'memory'|'disk') => group.reduce<number|null>((value, s) =>
      s[k] === null ? value : Math.max(value ?? 0, s[k]), null);
    return { ...latest, start:iso(start), first:group[0].at, samples:group.length,
      peakAlerting:Math.max(...group.map(s => s.alerting)), cpu:peak('cpu'), memory:peak('memory'), disk:peak('disk') };
  });
}

export function periods(samples: Sample[]) {
  return { days:summarize(samples,false), weeks:summarize(samples,true) };
}

function validSample(value: Sample) {
  const template = capture([], 0, 30);
  const fields = Object.keys(template) as (keyof Sample)[];
  return value && Object.keys(value).length === fields.length && fields.every(key => {
    const field = value[key];
    if (key === 'attention') return Array.isArray(field) && field.length <= 5 && field.every(entry =>
      entry && Object.keys(entry).length === 3 && typeof entry.id === 'string' &&
      Number.isInteger(entry.rank) && entry.rank >= 0 && entry.rank <= 4 &&
      (entry.score === null || Number.isFinite(entry.score)));
    return field === null ? template[key] === null : Number.isFinite(field);
  }) && Number.isSafeInteger(value.at) && value.at > 0 && value.at < 8e15;
}

export async function archive(path: string, sample?: Sample): Promise<Sample[]> {
  let samples: Sample[] = [];
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.size > 4 * 1024 * 1024) throw Error('Unexpected inspection file');
    const data = JSON.parse(await readFile(path, 'utf8'));
    if (data?.format !== 'twin-inspections-v1' || !Array.isArray(data.samples) ||
        data.samples.length > 35 * 24 || !data.samples.every(validSample)) throw Error('Invalid inspection archive');
    samples = data.samples;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (!sample) return samples;
  const last = samples.at(-1);
  if (last && Math.floor(last.at/hour) >= Math.floor(sample.at/hour)) return samples;
  samples = samples.filter(s => localDay(sample.at) - localDay(s.at) < 35);
  samples.push(sample);
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify({format:'twin-inspections-v1',samples}), { mode:0o600, flag:'wx' });
    await rename(temp,path);
  } finally {
    await unlink(temp).catch(() => {});
  }
  return samples;
}
