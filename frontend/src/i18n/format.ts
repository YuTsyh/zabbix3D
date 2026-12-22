import { timeZone } from '../lib/displayTime';
import { locale } from './runtime';

type Preference = Parameters<typeof locale>[0];
const dates = new Map<string, Intl.DateTimeFormat>();
const numbers = new Map<string, Intl.NumberFormat>();

// Preserve the configured room time zone across language changes.
export function localTimestamp(language: Preference, value: string | number, seconds = false) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  const key = locale(language) + seconds;
  if (!dates.has(key)) dates.set(key, new Intl.DateTimeFormat(locale(language), {
    dateStyle: 'medium', timeStyle: seconds ? 'medium' : 'short', timeZone,
  }));
  return dates.get(key)!.format(date);
}

export function numericFormat(language: Preference, precision: number | 'log' = 0) {
  const key = locale(language) + precision;
  if (!numbers.has(key)) numbers.set(key, new Intl.NumberFormat(locale(language),
    precision === 'log' ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: precision }));
  return numbers.get(key)!;
}
