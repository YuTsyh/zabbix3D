import { afterEach, test, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ZabbixSettings from './ZabbixSettings';

const options = { intervalSec: 30, timeoutMs: 25000, batchSize: 25 };
const settings = { origin: 'https://monitor.example.invalid', hasToken: true, configured: true,
  options, defaults: options, limits: { intervalSec: [10, 3600], timeoutMs: [1000, 120000], batchSize: [1, 100] } };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
test('probe sends only the timeout, invalid settings cannot be saved, success clears the draft', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json(settings))
    .mockResolvedValueOnce(Response.json({ visible: true, durationMs: 22 }))
    .mockResolvedValueOnce(Response.json({ ...settings, options: { ...options, intervalSec: 60 } }));
  vi.stubGlobal('fetch', request);
  render(<ZabbixSettings zh={false} />);
  fireEvent.click(screen.getByText('Zabbix API'));
  fireEvent.click(await screen.findByText('Test connection'));
  await screen.findByText('Connected · 22 ms');
  expect(request.mock.calls[1][1].body).toBe(JSON.stringify({ timeoutMs: options.timeoutMs }));
  const interval = screen.getByLabelText(/Sync interval/);
  fireEvent.change(interval, { target: { value: '0' } });
  expect(screen.getByText('Save')).toBeDisabled();
  fireEvent.change(interval, { target: { value: '60' } });
  fireEvent.click(screen.getByText('Save'));
  await screen.findByText('Saved for the next sync.');
  expect(request.mock.calls[2][1].method).toBe('PUT');
  expect(screen.getByText('Save')).toBeDisabled();
});
test('unconfigured server never offers a connection test', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...settings, origin: '', hasToken: false, configured: false })));
  render(<ZabbixSettings zh />);
  fireEvent.click(screen.getByText('Zabbix API'));
  expect(await screen.findByText('測試連線')).toBeDisabled();
});
