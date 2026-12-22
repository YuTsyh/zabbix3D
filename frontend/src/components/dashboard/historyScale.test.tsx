import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { linearTicks, logAxis } from './historyScale';
import MetricHistory from './MetricHistory';

afterEach(() => vi.unstubAllGlobals());

test('equal ratios have equal vertical spacing, with labels in the original units', () => {
  const axis = logAxis([1, 10, 100, 1000, 10000]);
  expect(axis.ticks).toEqual([10000, 1000, 100, 10, 1]);
  expect(axis.ticks.map(axis.y)).toEqual([0, 25, 50, 75, 100]);
  expect(logAxis([0, 0]).y(0)).toBe(50);
  expect(logAxis([4]).y(4)).toBe(50);
});

test('zero, negative, fractional and high dynamic range samples stay finite and ordered', () => {
  for (const values of [[-100, -10, -1], [-10, 0, 10], [0, 1, 2, 10000], [0.001, 0.01, 0.1], [-1e12, 0, 1e-7, 1e12]]) {
    const { ticks, y } = logAxis(values);
    const positions = values.map(y);
    expect(positions[0]).toBeCloseTo(100);
    expect(positions.at(-1)).toBeCloseTo(0);
    expect(positions.every((v, i) => Number.isFinite(v) && (!i || v < positions[i - 1]))).toBe(true);
    expect(ticks.length).toBeLessThanOrEqual(5);
  }
});

test('Log reuses samples, retains the cursor and restores the original plot', async () => {
  const request = vi.fn(async () => Response.json({ points: [[1, 1], [2, 10], [3, 100]], count: 3 }));
  vi.stubGlobal('fetch', request);
  const { container } = render(<MetricHistory item={{ name: 'Load', key: 'cpu', units: '%' }} device="d" lang="zh" />);
  const slider = await screen.findByRole('slider');
  fireEvent.keyDown(slider, { key: 'ArrowLeft' });
  const reading = slider.getAttribute('aria-valuetext');
  const line = container.querySelector('polyline')!;
  const original = line.getAttribute('points');
  const toggle = screen.getByRole('button', { name: 'Log 對數刻度' });
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect(line).toHaveAttribute('points', '0,100 50,50 100,0');
  expect(slider.getAttribute('aria-valuetext')).toBe(reading);
  fireEvent.click(toggle);
  expect(line.getAttribute('points')).toBe(original);
  expect(request).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/滑動或按|完整時間/)).toBeNull();
  fireEvent.click(container.querySelector('summary')!);
  expect(container.querySelector('details')).toHaveAttribute('open');
});

test('linear and log scales round limits outwards in display units', () => {
  expect(linearTicks(696, 816)).toEqual([850, 800, 750, 700, 650]);
  const log = logAxis([696, 816]);
  expect(log.ticks[0]).toBe(850);
  expect(log.ticks.at(-1)).toBe(650);
  for (const values of [[696, 816], [0.22, 0.23], [0, 765.5], [-741, -32], [-0.9, 90], [99.91, 99.97]]) {
    const axis = logAxis(values);
    expect(axis.ticks[0]).toBeGreaterThanOrEqual(values[1]);
    expect(axis.ticks.at(-1)).toBeLessThanOrEqual(values[0]);
    for (const value of values) {
      expect(axis.y(value)).toBeGreaterThanOrEqual(0);
      expect(axis.y(value)).toBeLessThanOrEqual(100);
    }
  }
});

test('revisiting a complete chart within 30 seconds skips fetch and isolates host changes', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
  try {
    const fetcher = vi.fn(async () => Response.json({ points: [[1, 17]], count: 1 }));
    vi.stubGlobal('fetch', fetcher);
    const item = { name: 'Load', key: 'cpu', units: '%' };
    const view = render(<MetricHistory device="a" hostId="1" item={item} lang="zh" />);
    await screen.findByRole('slider');
    fireEvent.click(screen.getByText('1h'));
    await screen.findByRole('slider');
    fireEvent.click(screen.getByText('24h'));
    expect(screen.getByRole('slider')).toBeVisible();
    expect(fetcher).toHaveBeenCalledTimes(2);
    now.mockReturnValue(31001);
    fireEvent.click(screen.getByText('1h'));
    await screen.findByRole('slider');
    expect(fetcher).toHaveBeenCalledTimes(3);
    view.rerender(<MetricHistory device="a" hostId="2" item={item} lang="zh" />);
    await screen.findByRole('slider');
    expect(fetcher).toHaveBeenCalledTimes(4);
  } finally { now.mockRestore(); }
});
