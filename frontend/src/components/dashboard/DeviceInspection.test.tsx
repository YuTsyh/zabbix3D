import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../context/LanguageContext';
import ConnectionMap from '../ConnectionMap';
import MetricHistory, { nearestPoint } from './MetricHistory';

afterEach(() => { vi.unstubAllGlobals(); });

it('finds the nearest actual observation in an irregular series', () => {
  const points: [number, number][] = [[20, 5], [22, 10], [90, 7]];
  expect([10, 21, 30, 80, 120].map(t => nearestPoint(points, t))).toEqual([0, 0, 1, 2, 2]);
});

it('exposes exact Taipei times, keyboard navigation, extrema and a single flat reading', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({
    points: [[0, 2000], [45, 2100], [190, 1000]], count: 3,
  }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ points: [[90, 0]], count: 1 }) });
  vi.stubGlobal('fetch', fetcher);
  render(<MetricHistory device="demo" lang="zh" item={{ name: 'Traffic', key: 'in', units: 'bps' }} close={() => {}} />);
  const plot = await screen.findByRole('slider');
  expect(plot).toHaveAttribute('aria-valuetext', '1970-01-01 08:03:10 UTC+8 · 1 Kbps');
  fireEvent.keyDown(plot, { key: 'Home' });
  expect(plot).toHaveAttribute('aria-valuenow', '1');
  fireEvent.click(screen.getByRole('button', { name: /最高/ }));
  expect(plot).toHaveAttribute('aria-valuetext', '1970-01-01 08:00:45 UTC+8 · 2.1 Kbps');
  fireEvent.click(screen.getByRole('button', { name: '1h' }));
  expect(await screen.findByRole('slider')).toHaveAttribute('aria-valuetext', '1970-01-01 08:01:30 UTC+8 · 0 bps');
});

it('orients supply by port role even when recorded in reverse and separates network peers', () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const cables = [
    { sourceDeviceId: 'pc', sourcePort: 'Power Input 1', targetDeviceId: 'ups', targetPort: 'Outlet 3' },
    { sourceDeviceId: 'pc', sourcePort: 'Port 1', targetDeviceId: 'sw', targetPort: 'Port 4' },
    { sourceDeviceId: 'pc', sourcePort: '?', targetDeviceId: 'other', targetPort: '?' },
  ];
  const index = new Map(['pc', 'ups', 'sw'].map(name => [name, { name }]));
  render(<ConnectionMap lang="zh" id="pc" cables={cables} index={index} close={() => {}} />, { wrapper: LanguageProvider });
  const feed = screen.getByRole('button', { name: /供電來源/ });
  expect(within(feed).getByText('Outlet 3 → 本機 Power Input 1')).toBeVisible();
  expect(screen.getByText('本機 Port 1 ↔ Port 4')).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('未繪製');
  fireEvent.click(feed);
  expect(screen.getByRole('button', { name: /受電設備/ })).toHaveTextContent('本機 Outlet 3 → Power Input 1');
});

it('overlays receive and send on a shared time axis with bit and byte rates', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({
    points: [[10, 125000], [20, 250000]], count: 2,
  }) }).mockResolvedValueOnce({ ok: true, json: async () => ({
    points: [[12, 0.5], [20, 1]], count: 2,
  }) });
  vi.stubGlobal('fetch', fetcher);
  const { container } = render(<MetricHistory device="d" hostId="vm" metric="netIn" lang="zh"
    item={{ key: 'rx', name: 'LAN', units: 'Bps' }} outbound={{ key: 'tx', units: 'Mbps' }} />);
  const slider = await screen.findByRole('slider');
  expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('↓ 接收 2 Mbps · ↑ 傳送 1 Mbps'));
  expect(container.querySelectorAll('polyline')).toHaveLength(2);
  expect(container.querySelectorAll('polyline')[1].getAttribute('points')).toMatch(/^20,/);
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ key: 'tx', hostId: 'vm', metric: 'netOut' });
});

it('preserves inbound history and recovery controls on an outbound failure', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({
    points: [[10, 125]], count: 1,
  }) }).mockResolvedValueOnce({ ok: false }));
  render(<MetricHistory device="d" hostId="vm" metric="netIn" lang="zh"
    item={{ key: 'rx', name: 'LAN', units: 'bps' }} outbound={{ key: 'tx', units: 'bps' }} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('傳送資料讀取失敗');
  expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', expect.stringContaining('125 bps'));
  expect(screen.getByRole('button', { name: '重試' })).toBeVisible();
});
