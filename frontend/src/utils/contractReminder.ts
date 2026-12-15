import { useSyncExternalStore } from 'react';

const DAY = 86400000;
const TAIPEI_OFFSET = 8 * 3600000;
export const reminderOptions = [7, 14, 30, 60, 90];
const today = () => Math.floor((Date.now() + TAIPEI_OFFSET) / DAY);
let snapshot = { day: today(), days: 30 };
let revision = 0;
export const currentReminderRevision = () => revision;
export function acceptReminderDays(days: number, expectedRevision: number) {
  if (expectedRevision === revision && reminderOptions.includes(days)) update(days);
}
const subscribers = new Set<() => void>();
let timer: ReturnType<typeof setInterval>;
function update(days = snapshot.days) {
  const day = today();
  if (snapshot.days === days && snapshot.day === day) return;
  snapshot = { day, days };
  subscribers.forEach(notify => notify());
}
function refresh() { update(); }
function subscribe(notify: () => void) {
  subscribers.add(notify);
  if (subscribers.size === 1) {
    refresh();
    timer = setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
  }
  return () => {
    subscribers.delete(notify);
    if (!subscribers.size) {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    }
  };
}
export async function setReminderDays(days: number) {
  const response = await fetch('/api/settings/contract-reminder', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ days })
  });
  if (!response.ok) throw new Error('Could not save reminder window');
  const saved = await response.json();
  if (saved.days !== days) throw new Error('Unexpected reminder window');
  revision++;
  update(days);
}
export function remainingContractDays(end: string | null | undefined, day: number, threshold: number) {
  if (!end || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;
  const timestamp = Date.parse(end + 'T00:00:00Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== end) return null;
  const remaining = timestamp / DAY - day;
  return remaining <= threshold ? remaining : null;
}
export function useContractReminder(end: string | null | undefined) {
  const { day, days } = useSyncExternalStore(subscribe, () => snapshot);
  return { day, days, remaining: remainingContractDays(end, day, days) };
}
