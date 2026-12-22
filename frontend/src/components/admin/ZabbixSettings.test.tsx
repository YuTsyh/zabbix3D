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
  render(<ZabbixSettings lang="en" />);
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
  render(<ZabbixSettings lang="zh" />);
  fireEvent.click(screen.getByText('Zabbix API'));
  expect(await screen.findByText('測試連線')).toBeDisabled();
});

test('web setup tests a draft, refreshes on save, clears the token and confirms disconnect', async () => {
  const empty = { ...settings, source: 'none', configured: false, hasToken: false, origin: '' };
  const endpoint = settings.origin + '/zabbix/api_jsonrpc.php';
  const request = vi.fn().mockResolvedValueOnce(Response.json(empty))
    .mockResolvedValueOnce(Response.json({ visible: true, durationMs: 17 }))
    .mockResolvedValueOnce(Response.json({ ...settings, endpoint, source: 'web', visible: true }))
    .mockResolvedValueOnce(Response.json(empty));
  vi.stubGlobal('fetch', request);
  const changed = vi.fn();
  render(<ZabbixSettings lang="en" onConnection={changed} />);
  fireEvent.click(screen.getByText('Zabbix API'));
  const address = await screen.findByLabelText(/Zabbix URL/);
  const field = screen.getByLabelText(/Read-only API token/);
  fireEvent.change(address, { target: { value: settings.origin + '/zabbix/' } });
  expect(screen.getByText('Verify and save')).toBeDisabled();
  fireEvent.change(field, { target: { value: 'sample' } });
  fireEvent.click(screen.getByText('Test connection'));
  await screen.findByText('Connected · 17 ms');
  expect(changed).not.toHaveBeenCalled();
  expect(request.mock.calls[1][0]).toBe('/api/admin/zabbix/connection');
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ url: endpoint, token: 'sample', options });
  fireEvent.click(screen.getByText('Verify and save'));
  await screen.findByText('Connected and saved');
  expect(field).toHaveValue('');
  expect(changed).toHaveBeenCalledWith(true);
  fireEvent.change(address, { target: { value: 'https://other.example.invalid' } });
  expect(screen.getByText('Test connection')).toBeDisabled();
  fireEvent.click(screen.getByText('Disconnect'));
  expect(request).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByText('Confirm disconnect'));
  await screen.findByText(/Disconnected/);
  expect(request.mock.calls[3][1]).toEqual({ method: 'DELETE' });
  expect(changed).toHaveBeenLastCalledWith(false);
});
test('environment-controlled connections never show a token field', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...settings, source: 'environment' })));
  render(<ZabbixSettings lang="en" />);
  fireEvent.click(screen.getByText('Zabbix API'));
  await screen.findByText(/Server managed/);
  expect(screen.queryByLabelText(/Read-only API token/)).toBeNull();
});
