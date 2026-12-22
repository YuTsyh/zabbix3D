import { monitoringText } from '../../i18n/monitoring';
import { displayTime, timeZone, zoneLabel } from '../../lib/displayTime';

const offsetFormatter = new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'longOffset' });

export function readingTime(clock: number, reference = Date.now(), seconds = false) {
  const date = new Date(clock * 1000);
  if (!Number.isFinite(date.getTime())) return undefined;
  const dateText = displayTime(date.getTime(), true).slice(0, 10);
  const anchor = displayTime(reference, true).slice(0, 10);
  const time = displayTime(date.getTime());
  const day = dateText === anchor ? '' : dateText.slice(0, 4) === anchor.slice(0, 4)
    ? dateText.slice(5).replace('-', '/') + ' ' : dateText + ' ';
  const offset = zoneLabel === 'UTC+8' ? '' : offsetFormatter.formatToParts(date)
    .find(part => part.type === 'timeZoneName')?.value;
  return {
    short: day + (seconds ? time : time.slice(0, 5)),
    full: [dateText, time, zoneLabel, offset ? '(' + offset + ')' : ''].filter(Boolean).join(' '),
    iso: date.toISOString(),
  };
}

export type ReadingTime = NonNullable<ReturnType<typeof readingTime>>;

// Allow three polling periods, with a 15 minute floor. A flexible Zabbix
// schedule is not predictable from the base delay, so show the timestamp only.
export function sampleTime(item: { lastclock?: number; delay?: string } | undefined, lang: string, now = Date.now()) {
  if (!item?.lastclock) return;
  const when = readingTime(item.lastclock, now);
  if (!when) return;
  const m = /^(\d+)([smhdw]?)$/.exec(item.delay ?? '');
  const seconds = m ? Number(m[1]) * ({ s: 1, m: 60, h: 3600, d: 86400, w: 604800 }[m[2]] ?? 1) : 0;
  const age = now / 1000 - item.lastclock;
  const stale = seconds > 0 && age > Math.max(900, seconds * 3);
  return {
    ...when, stale,
    label: monitoringText(lang, 'sampleTime.sampled'),
    warning: stale ? (monitoringText(lang, 'sampleTime.possiblyStale')) : '',
  };
}
