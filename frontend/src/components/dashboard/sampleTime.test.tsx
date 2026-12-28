import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { Usage } from './Usage';
import MetricHistory from './MetricHistory';
import { readingTime, sampleTime } from './sampleTime';

vi.mock('../../context/AuthContext', () => {
  const expireSession = vi.fn();
  return { useAuth: () => ({ expireSession }) };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const clock = (iso: string) => Date.parse(iso) / 1000;

test('compact sampling labels use the configured time zone to detect date and year boundaries', () => {
  // Tokyo/UTC day is not inferred; dashboard default here is UTC+8.
  const now = Date.parse('2027-01-01T00:10:05+08:00');
  expect(readingTime(clock('2027-01-01T00:03:27+08:00'), now)).toEqual({
    short: '00:03', full: '2027-01-01 00:03:27 UTC+8', iso: '2026-12-31T16:03:27.000Z',
  });
  expect(readingTime(clock('2026-12-31T23:59:58+08:00'), now)?.short).toBe('2026-12-31 23:59');
  expect(readingTime(clock('2027-01-01T00:03:27+08:00'), Date.parse('2027-01-02T00:05:00+08:00'))?.short)
    .toBe('01/01 00:03');
  expect(readingTime(clock('2027-01-01T00:03:27+08:00'), now, true)?.short).toBe('00:03:27');
  expect(readingTime(Infinity, now)).toBeUndefined();
});

test('hover keeps the stale warning and exact machine timestamp out of the main reading', () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-01T01:10:00+08:00'));
  render(<Usage device="fixture" hostId="42" lang="en" metrics={{
    cpu: 22, sources: { cpu: { key: 'cpu', mode: 'percent' } }, items: [{
      key: 'cpu', name: 'CPU', value: '22', units: '%', delay: '1m', lastclock: clock('2026-12-31T23:45:38+08:00'),
    }],
  }} />);
  const button = screen.getByRole('button', { name: /View trend/ });
  fireEvent.pointerEnter(button, { pointerType: 'mouse' });
  const tooltip = screen.getByRole('tooltip');
  expect(tooltip.querySelector('strong')).not.toHaveTextContent('2026');
  expect(tooltip.querySelector('time')).toHaveTextContent('Sampled 2026-12-31 23:45');
  expect(tooltip.querySelector('time')).toHaveAttribute('datetime','2026-12-31T15:45:38.000Z');
  expect(tooltip).toHaveTextContent('Possibly stale');
  expect(button).toHaveAccessibleName(/2026-12-31 23:45:38 UTC\+8/);
  expect(sampleTime({ lastclock: Infinity, delay: '1m' }, 'en')).toBeUndefined();
  fireEvent.pointerLeave(button);
  expect(screen.queryByRole('tooltip')).toBeNull();
});

test('paired history retains the exact clocks of asynchronous directions and keyboard selection', async () => {
  const first = clock('2026-12-31T23:59:52+08:00');
  const last = clock('2027-01-01T00:00:05+08:00');
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-01T00:10:05+08:00'));
  vi.stubGlobal('fetch', vi.fn(async (_path: string, request: RequestInit) => ({
    ok: true,
    json: async () => ({ count: 1, points: [[JSON.parse(String(request.body)).key === 'rx' ? first : last, 500]] }),
  })));
  render(<MetricHistory device="fixture" hostId="42" lang="en" outbound={{ key:'tx',units:'bps' }}
    item={{ key:'rx',name:'Switch',units:'bps' }} />);
  const slider = await screen.findByRole('slider');
  expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('2026-12-31 23:59:52 UTC+8'));
  const chart = screen.getByRole('region', { name: 'History' });
  expect(chart.querySelectorAll('time:not(dl time)')).toHaveLength(1);
  const summary = screen.getByLabelText(/Sample time .*00:00:05 UTC/);
  const details = summary.closest('details')!;
  expect(details.open).toBe(false);
  expect(within(details).getByText('2026-12-31 23:59:52 UTC+8')).toHaveAttribute('datetime', '2026-12-31T15:59:52.000Z');
  expect(within(details).getAllByText('2027-01-01 00:00:05 UTC+8')).toHaveLength(1);
  expect(within(details).getByText('Cursor · ↑ Out')).toBeInTheDocument();
  fireEvent.keyDown(slider, { key: 'Home' });
  expect(slider).toHaveAttribute('aria-valuenow','1');
  expect(chart.querySelectorAll('time:not(dl time)')).toHaveLength(1);
  expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('2027-01-01 00:00:05 UTC+8'));
});
