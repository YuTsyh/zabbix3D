import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import SystemLog from './SystemLog';
import { dayOffset, formatEvent, groupEvents } from './systemLogData';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

beforeEach(() => {
  // jsdom does not implement the native dialog methods.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

it('loads events only when opened, filters by category and closes with the same shortcut', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ events: [], nextBefore: null }) });
  vi.stubGlobal('fetch', fetcher);
  render(<LanguageProvider><SystemLog /></LanguageProvider>);
  const toggle = () => fireEvent.keyDown(window, { key: 'F8', ctrlKey: true, shiftKey: true });
  expect(fetcher).not.toHaveBeenCalled();
  toggle();
  expect(await screen.findByRole('dialog')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Monitoring|監控/ }));
  await waitFor(() => expect(fetcher.mock.calls.at(-1)?.[0]).toContain('category=monitoring'));
  toggle();
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent(window, new Event('guide:open-system-log'));
  expect(await screen.findByRole('dialog')).toBeVisible();
  expect(screen.getByText(/Try Access|試試「登入與帳號」/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Access|登入/ }));
  await waitFor(() => expect(fetcher.mock.calls.at(-1)?.[0]).toContain('category=access'));
});

const entry = {
  id: 1, occurredAt: '2026-04-01T06:00:00Z', category: 'access', action: 'login',
  username: 'operator', ip: '192.0.2.3', detail: null
};

function openLog(fetcher: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetcher);
  render(<LanguageProvider><SystemLog /></LanguageProvider>);
  fireEvent.keyDown(window, { key: 'F8', metaKey: true, shiftKey: true });
}

it('merges dates across pages, preserves disclosure state and retries without dropping earlier results', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ events: [{ ...entry, id: 3 }], nextBefore: 3 }) })
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ events: [
      { ...entry, id: 2 }, { ...entry, occurredAt: '2026-03-30T06:00:00Z', username: 'other' }
    ], nextBefore: null }) });
  openLog(fetcher);
  expect(await screen.findByText('operator')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /載入更早|Load older/ }));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.getByText('operator')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /重試|Retry/ }));
  await waitFor(() => expect(screen.getAllByText('operator')).toHaveLength(2));
  expect(fetcher.mock.calls[2][0]).toContain('before=3');
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(2);
  expect(screen.queryByText('other')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /全部展開|Expand all/ }));
  expect(screen.getByText('other')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /全部收合|Collapse all/ }));
  expect(screen.queryByRole('listitem')).toBeNull();
});

it('searches older pages in bounded batches and never sends the search text to the server', async () => {
  let id = 300;
  const fetcher = vi.fn().mockImplementation(async () => ({ ok: true, json: async () => ({
    events: Array.from({ length: 50 }, () => ({ ...entry, username: id === 1 ? 'Target' : 'other', id: id-- })),
    nextBefore: id ? id + 1 : null
  }) }));
  openLog(fetcher);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'target 192.0.2' } });
  const older = await screen.findByRole('button', { name: /繼續搜尋|Search older/ });
  await waitFor(() => expect(older).toBeEnabled());
  expect(fetcher).toHaveBeenCalledTimes(5);
  fireEvent.click(older);
  expect(await screen.findByText('Target')).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(6);
  expect(fetcher.mock.calls.every(([path]) => !path.includes('target'))).toBe(true);
});

it('aborts an unfinished category request when switching and ignores stale responses', async () => {
  let finish!: (result: unknown) => void;
  const fetcher = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue({ ok: true, json: async () => ({ events: [entry], nextBefore: null }) });
  openLog(fetcher);
  fireEvent.click(screen.getByRole('button', { name: /Access|登入/ }));
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
  finish({ ok: true, json: async () => ({ events: [], nextBefore: null }) });
  expect(await screen.findByText('operator')).toBeVisible();
});

it('uses the configured calendar boundary and searches translated summaries without internal IDs', () => {
  const device = formatEvent({ ...entry, action: 'device.update', category: 'assets',
    detail: JSON.stringify({ id: 'internal-id', text: 'Lab Switch' }) }, true);
  expect(device.detail).toBe('Lab Switch');
  expect(device.search).not.toContain('internal-id');
  const older = { ...device, day: dayOffset(device.day, -1) };
  const results = groupEvents([device, older], '變更設備 switch', device.day, device.day, true);
  expect(results.count).toBe(1);
  expect(results.groups[0].title).toContain('今天');
  expect(dayOffset('2024-03-01', -1)).toBe('2024-02-29');
  expect(formatEvent({ ...entry, category: 'import', detail: 'old text' }, true).detail).toBe('old text');
});
