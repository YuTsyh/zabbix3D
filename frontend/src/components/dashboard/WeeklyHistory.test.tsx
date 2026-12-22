import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import MetricHistory from './MetricHistory';

const item = { name: 'Network', key: 'rx', units: 'bps' };
const series = { hourly: true, count: 120, points: [[1735700400, 5], [1735704000, 10]] };
afterEach(() => vi.unstubAllGlobals());

test('weekly traffic displays both hourly series and warns on incomplete history', async () => {
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json(series))
    .mockResolvedValueOnce(Response.json({ ...series, truncated: true })));
  render(<MetricHistory item={item} device="demo" lang="zh" initialHours={168} outbound={{ key: 'tx', units: 'bps' }} />);
  const slider = await screen.findByRole('slider');
  expect(slider.getAttribute('aria-valuetext')).toMatch(/每小時平均.*接收.*傳送/);
  expect(screen.getByText(/每小時平均.*240 筆.*部分資料/)).toBeVisible();
});

test('a timeout is distinct from permissions and retry keeps 7d selected', async () => {
  const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 504 }))
    .mockResolvedValueOnce(Response.json(series));
  vi.stubGlobal('fetch', request);
  render(<MetricHistory item={item} device="demo" lang="zh" initialHours={168} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('查詢逾時');
  fireEvent.click(screen.getByRole('button', { name: '重試' }));
  expect(await screen.findByRole('slider')).toBeVisible();
  expect(JSON.parse(request.mock.calls[1][1].body).hours).toBe(168);
});
