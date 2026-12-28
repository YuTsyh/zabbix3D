import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LanguageProvider } from '../../context/LanguageContext';
import { Usage } from './Usage';
import type { Metrics } from './Telemetry';

vi.mock('../../context/AuthContext', () => {
  const expireSession = vi.fn();
  return { useAuth: () => ({ expireSession }) };
});

const rx = 'net.if.in[ifHCInOctets.7]';
const tx = 'net.if.out[ifHCOutOctets.7]';
const original = 'eth 1/0/7';
const identity = 'a'.repeat(43);
const hostId = 'test-host';
const metrics: Metrics = {
  cpu: 42, netIn: 1200, netOut: 1400, netInUnits: 'bps', netOutUnits: 'bps',
  sources: {
    cpu: { key: 'cpu.key', mode: 'percent', units: '%' },
    netIn: { key: rx, mode: 'raw' },
    netOut: { key: tx, mode: 'raw' },
  },
  interfaces: Array.from({ length: 9 }, (_, i) => i === 0 ? { label: original,
    netIn: { key: rx, value: 1200, units: 'bps' }, netOut: { key: tx, value: 1400, units: 'bps' } }
    : { label: 'eth 1/0/' + (i + 8), netIn: { key: 'rx-' + i, value: 1500, units: 'bps' } }),
};
const url = '/api/devices/switch/interface-aliases';
const mount = (admin = true, props: Partial<React.ComponentProps<typeof Usage>> = {}) =>
  render(<Usage lang="zh" metrics={metrics} device="switch" hostId={hostId} interfaceAliases
    onSourcesChanged={admin ? vi.fn() : undefined} {...props} />, { wrapper: LanguageProvider });
const response = (body: unknown, status = 200) => ({ ok: status === 200, status, json: async () => body });
const directory = (name: string | null) => ({ aliases: name ? { [rx]: name, [tx]: name } : {},
  editable: true, interfaceIds: { [rx]: identity, [tx]: identity } });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(vi.unstubAllGlobals);

async function openNetwork() {
  fireEvent.click(screen.getByRole('button', { name: /^接收.*查看趨勢/ }));
  return await screen.findByRole('dialog');
}
const openEditor = () => fireEvent.click(screen.getByRole('button', { name: '更名 · ' + original }));
const fill = (name: string) => fireEvent.change(screen.getByRole('textbox', { name: '介面別名' }), { target: { value: name } });

test('renames and restores a switch interface without replacing metric keys or reloading its trend', async () => {
  let alias: string | null = null;
  const patch = vi.fn((body: unknown) => {
    alias = (body as { alias: string | null }).alias;
    return Promise.resolve(response(directory(alias)));
  });
  const history = vi.fn();
  const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
    if (path === url && options?.method === 'PATCH') return patch(JSON.parse(String(options.body)));
    if (path.startsWith(url)) return response(directory(alias));
    if (path.endsWith('/history')) {
      history(JSON.parse(String(options?.body)));
      return response({ points: [[10, 12],[20, 20]], count: 2 });
    }
    throw new Error('Unexpected request ' + path);
  });
  vi.stubGlobal('fetch', fetcher);
  mount();
  expect(fetcher).not.toHaveBeenCalled();

  const modal = await openNetwork();
  await screen.findByRole('button', { name: '更名 · ' + original });
  await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
  expect(fetcher).toHaveBeenCalledWith(url + '?hostId=' + hostId, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  const searchBox = within(modal).getByRole('searchbox');
  const rename = screen.getByRole('button', { name: '更名 · ' + original });
  expect(searchBox.parentElement).toContainElement(rename);
  fireEvent.change(searchBox, { target: { value: '1/0/8' } });
  expect(rename).toBeDisabled();
  fireEvent.change(searchBox, { target: { value: '' } });
  const cell = within(modal).getByRole('button', { name: /eth 1\/0\/7.*↓/ }).parentElement;
  openEditor();
  const input = screen.getByRole('textbox', { name: '介面別名' });
  expect(input).toHaveFocus();
  expect(cell).toContainElement(input);
  fill('  機房上行  ');
  fireEvent.click(screen.getByRole('button', { name: '儲存' }));
  expect(await screen.findByText('已儲存別名')).toBeVisible();
  expect(within(modal).getAllByText('機房上行',{exact:true})).toHaveLength(1);
  expect(patch).toHaveBeenCalledWith({ hostId, key: rx, identity, alias: '機房上行' });

  const picker = within(modal).getByRole('group', { name: '網路介面' });
  expect(within(picker).getByRole('button', { name: /機房上行.*eth 1\/0\/7/ })).toHaveAttribute('aria-pressed', 'true');
  const search = within(modal).getByRole('searchbox');
  fireEvent.change(search, { target: { value: '機房上行' } });
  expect(within(picker).queryByRole('button', { name: /eth 1\/0\/8/ })).not.toBeInTheDocument();
  fireEvent.change(search, { target: { value: original } });
  expect(within(picker).getByRole('button', { name: /機房上行.*eth 1\/0\/7/ })).toBeVisible();
  expect(history.mock.calls.map(c => c[0].key)).toEqual([rx, tx]);
  openEditor();
  fireEvent.click(screen.getByRole('button', { name: '還原原名' }));
  expect(await screen.findByText('已還原原名')).toBeVisible();
  expect(patch).toHaveBeenLastCalledWith({ hostId, key: rx, identity, alias: null });
  expect(within(picker).queryByText('機房上行')).not.toBeInTheDocument();
  expect(within(picker).getByText(original)).toBeVisible();
  expect(history).toHaveBeenCalledTimes(2);
});

test('reader sees both names but cannot edit, and other hosts are never asked for aliases without opt-in', async () => {
  const fetcher = vi.fn(async (path: string) => path.startsWith(url) ? response(directory('外部線路')) : response({ points: [] }));
  vi.stubGlobal('fetch', fetcher);
  const reader = mount(false);
  const modal = await openNetwork();
  expect(await within(modal).findAllByText('外部線路')).not.toHaveLength(0);
  expect(within(modal).getAllByText(original, { exact: true })).not.toHaveLength(0);
  expect(screen.queryByRole('button', { name: /更名/ })).not.toBeInTheDocument();
  reader.unmount();

  fetcher.mockClear();
  mount(true, { interfaceAliases: false });
  await openNetwork();
  expect(fetcher.mock.calls.filter(([path]) => path.startsWith(url))).toHaveLength(0);
  expect(screen.queryByRole('button', { name: /更名/ })).not.toBeInTheDocument();
});

test('does not write invalid lengths and does not update names or close the trend on a stale receipt', async () => {
  const patch = vi.fn(() => Promise.resolve(response({},409)));
  vi.stubGlobal('fetch', vi.fn(async (path: string, options?: RequestInit) => {
    if (options?.method === 'PATCH') return patch();
    return path.startsWith(url) ? response(directory(null)) : response({ points: [] });
  }));
  mount();
  const modal = await openNetwork();
  await screen.findByRole('button', { name: '更名 · ' + original });
  openEditor();
  fill('📦'.repeat(49));
  fireEvent.click(screen.getByRole('button', { name: '儲存' }));
  expect(screen.getByRole('alert')).toHaveTextContent('1–48');
  expect(patch).not.toHaveBeenCalled();
  fill('測試不上');
  fireEvent.click(screen.getByRole('button', { name: '儲存' }));
  expect(await screen.findByText(/監控項目可能已更新/)).toBeVisible();
  expect(screen.getByRole('button', { name: '儲存' })).toBeDisabled();
  expect(within(modal).getByRole('textbox', { name: '介面別名' })).toHaveValue('測試不上');
  expect(within(modal).queryByText('測試不上')).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole('textbox', { name: '介面別名' }), { key: 'Escape' });
  expect(screen.queryByRole('textbox', { name: '介面別名' })).not.toBeInTheDocument();
  expect(modal).toBeVisible();
  openEditor();
  fill('再確認');
  fireEvent.click(screen.getByRole('button', { name: '儲存' }));
  await screen.findByText(/監控項目可能已更新/);
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  await screen.findByRole('button', { name: '更名 · ' + original });
  expect(patch).toHaveBeenCalledTimes(2);
});


test('a single-port reader sees the alias and original even without a port chooser', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => path.startsWith(url)
    ? response(directory('單一上行')) : response({ points: [] })));
  mount(false, { metrics: { ...metrics, interfaces: metrics.interfaces?.slice(0,1) } });
  const modal = await openNetwork();
  expect(await within(modal).findByText('單一上行')).toBeVisible();
  expect(within(modal).getByText(original)).toBeVisible();
  expect(within(modal).queryByRole('group', { name: '網路介面' })).not.toBeInTheDocument();
  expect(within(modal).queryByRole('button', { name: /更名/ })).not.toBeInTheDocument();
});


test('a lost save receipt times out without claiming success; refresh may recover a committed alias', async () => {
  let stored: string | null = null;
  const patch = vi.fn((init: RequestInit) => new Promise((_,reject) => {
    // The server committed the write; the client did not receive its reply.
    stored = '機房上聯';
    init.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'AbortError')), { once: true });
  }));
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => init?.method === 'PATCH'
    ? patch(init) : path.startsWith(url) ? response(directory(stored)) : response({ points: [] })));
  mount();
  await openNetwork();
  await screen.findByRole('button', { name: '更名 · ' + original });
  openEditor();
  fill('機房上聯');
  vi.useFakeTimers();
  try {
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    expect(screen.getByRole('button', { name: '儲存中…' })).toBeDisabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(screen.getByRole('alert')).toHaveTextContent('未能確認');
    expect(screen.queryByText('已儲存別名')).not.toBeInTheDocument();
    expect(patch).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(await screen.findByText('機房上聯',{ exact: true })).toBeVisible();
});

test('a single custom disk offers a local alias and keeps the original label without a picker', async () => {
  const key = 'custom.disk';
  let alias: string | null = null;
  const history = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (path: string, options: RequestInit) => {
    if (path.endsWith('/history')) {
      history(JSON.parse(String(options.body)).key);
      return response({ points: [] });
    }
    if (options.method === 'PATCH') {
      const payload = JSON.parse(String(options.body));
      expect(payload).toMatchObject({ hostId, key, identity });
      alias = payload.alias;
    }
    return response({ aliases: alias ? { [key]: alias } : {}, interfaceIds: { [key]: identity }, editable: true });
  }));
  mount(true, { metrics: { disk: 60, sources: { disk: { key, mode: 'percent', units: '%' } },
    items: [{ key, name: 'Storage A', value: '60', units: '%' }] } });
  fireEvent.click(screen.getByRole('button', { name: /^磁碟.*查看趨勢/ }));
  const edit = await screen.findByRole('button', { name: '更名 · Storage A' });
  fireEvent.click(edit);
  fireEvent.change(screen.getByRole('textbox', { name: '磁碟別名' }), { target: { value: '共用區' } });
  fireEvent.click(screen.getByRole('button', { name: '儲存' }));
  expect(await screen.findByText('共用區')).toBeVisible();
  expect(screen.getByText('Storage A')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '更名 · Storage A' }));
  fireEvent.click(screen.getByRole('button', { name: '還原原名' }));
  await screen.findByText('已還原原名');
  expect(screen.queryByText('共用區')).not.toBeInTheDocument();
  expect(history).toHaveBeenCalledExactlyOnceWith(key);
});
