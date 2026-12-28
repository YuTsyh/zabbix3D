import { LanguageProvider } from '../../context/LanguageContext';
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { AlarmList, Usage } from './Telemetry';
import DeviceVMList from './DeviceVMList';

const session = vi.hoisted(() => ({ expireSession: vi.fn() }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => session }));

test('keeps info separate, limits initial alerts and links a specific VM', () => {
  const onOpen = vi.fn();
  const problems = [5, 3, 2, 1, 0].map(severity => ({
    severity, clock: 1, name: 'event-' + severity, _hostId: 'vm' + severity,
  }));
  render(<AlarmList problems={problems} lang="zh" vms={new Set(['vm5'])} onOpen={onOpen} />);
  expect(screen.queryByText('event-2')).toBeNull();
  expect(screen.queryByText('event-1')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /vm5/ }));
  expect(onOpen).toHaveBeenCalledWith('vm5');
  fireEvent.click(screen.getByRole('button', { name: /顯示更多/ }));
  expect(screen.getByText('event-2')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '資訊 2' }));
  expect(screen.getByText('event-0')).toBeVisible();
  expect(screen.queryByText('event-5')).toBeNull();
});

test('only displays valid primary readings and scales bits separately from bytes', () => {
  render(<Usage lang="zh" metrics={{ cpu: 500, memory: 0, netIn: 7200000, netInUnits: 'bps', netOut: 30 }} />);
  expect(screen.getByText('0%')).toBeVisible();
  expect(screen.queryByText(/500/)).toBeNull();
  expect(screen.getByText(/7.2 Mbps/)).toBeVisible();
  expect(screen.queryByText(/30/)).toBeNull();
});

test('opening an alarm isolates its VM, preserves pins, then allows searching the full list', () => {
  const toggle = vi.fn();
  const focus = { id: '2' };
  function Panel() {
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});
    return <DeviceVMList language="zh" virtualMachines={[
      { hostId: '1', hostName: 'web', status: 'OK', metrics: {} },
      { hostId: '2', hostName: 'db', status: 'WARNING', metrics: {
        items: [{ key: 'temp', name: 'Temp', value: 50, units: 'C' }],
      } },
    ]} expandedVMs={expanded} setExpandedVMs={setExpanded} getStatusColor={() => 'red'}
      focus={focus} vmPinnedKeys={{ '2': ['temp'] }} onToggleVmPinKey={toggle} />;
  }
  render(<Panel />);
  expect(screen.queryByText('web')).toBeNull();
  expect(screen.getByText('db')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '釘選 Temp' }));
  expect(toggle).toHaveBeenCalledWith('2', 'temp');
  fireEvent.click(screen.getByRole('button', { name: /顯示全部虛擬機/ }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'web' } });
  expect(screen.getByText('web')).toBeVisible();
  expect(screen.queryByText('db')).toBeNull();
});

test('VM summary supports hover inspection, matching link units and direct history without opening the row', async () => {
  const request = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ points: [] }) });
  vi.stubGlobal('fetch', request);
  const restore = stubDialog();
  try {
    const result = render(<DeviceVMList device="device" virtualMachines={[{
      hostId: '42', hostName: 'guest', status: 'OK', metrics: {
        netIn: 125000, netInUnits: 'Bps', memory: 50, sources: {
          netIn: { key: 'rx', mode: 'raw', units: 'Bps', total: 1e9, capacityUnit: 'bps' },
          memory: { key: 'free', mode: 'inverse', total: 8 * 2 ** 30, capacityUnit: 'B' },
        },
      },
    }]} language="zh" expandedVMs={{}} setExpandedVMs={vi.fn()} getStatusColor={() => ''} />, { wrapper: LanguageProvider });
    fireEvent.click(screen.getByRole('button', { name: /虛擬機/ }));
    const row = screen.getByRole('button', { name: /guest/ });
    const rate = screen.getByRole('button', { name: /接收/ });
    fireEvent.pointerEnter(rate, { pointerType: 'mouse' });
    expect(screen.getByRole('tooltip')).toHaveTextContent('1.0 Mbps / 1.0 Gbps');
    expect(request).not.toHaveBeenCalled();
    const memory = screen.getByRole('button', { name: /記憶體/ });
    expect(memory).toHaveAccessibleName(/4.0 GB \/ 8.0 GB/);
    fireEvent.click(memory);
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ key: 'free', hours: 24, hostId: '42', metric: 'memory' });
    expect(await screen.findByText('此期間沒有歷史值。')).toBeVisible();
    result.unmount();
  } finally {
    restore();
    vi.unstubAllGlobals();
  }
});

function stubDialog() {
  const proto = HTMLDialogElement.prototype;
  const original = Object.getOwnPropertyDescriptors(proto);
  Object.defineProperties(proto, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
  return () => {
    for (const method of ['showModal', 'close'] as const) {
      if (original[method]) Object.defineProperty(proto, method, original[method]);
      else Reflect.deleteProperty(proto, method);
    }
  };
}

test('network picker preserves time range, direction, host and single-sided history', async () => {
  const restore = stubDialog();
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ points: [[10,42],[20,63]], count: 2 }) });
  vi.stubGlobal('fetch',fetcher);
  try {
    const interfaces = Array.from({ length: 10 }, (_, i) => ({
      label: 'LAN ' + i, netIn: { key: 'rx' + i, units: 'bps', value: 0 },
      netOut: i === 8 ? undefined : { key: 'tx' + i, units: 'Bps', value: 2 },
    }));
    const result = render(<Usage device="rack" hostId="vm" lang="zh" metrics={{ interfaces, netIn: 0, netOut: 2,
      netInUnits: 'bps', netOutUnits: 'Bps', sources: { netIn: { key: 'rx0', mode: 'raw' }, netOut: { key: 'tx0', mode: 'raw' } } }} />, { wrapper: LanguageProvider });
    fireEvent.click(screen.getByRole('button', { name: /傳送/ }));
    await screen.findByRole('slider');
    fireEvent.click(screen.getByText('7d'));
    await screen.findByRole('slider');
    fireEvent.change(screen.getByRole('searchbox'), {target:{value:'LAN 9'}});
    fireEvent.click(screen.getByRole('button',{name:/LAN 9/}));
    await screen.findByRole('slider');
    expect(fetcher.mock.calls.slice(-2).map(c => JSON.parse(c[1].body))).toEqual([
      {key:'rx9',hostId:'vm',hours:168,metric:'netIn'}, {key:'tx9',hostId:'vm',hours:168,metric:'netOut'},
    ]);
    expect(document.querySelectorAll('polyline')).toHaveLength(2);
    fireEvent.change(screen.getByRole('searchbox'), {target:{value:''}});
    fireEvent.click(screen.getByRole('button',{name:/LAN 8/}));
    await screen.findByRole('slider');
    expect(fetcher).toHaveBeenCalledTimes(7);
    expect(document.querySelectorAll('polyline')).toHaveLength(1);
    expect(screen.getByText(/僅接收/)).toBeVisible();
    result.unmount();
  } finally { restore(); vi.unstubAllGlobals(); }
});

test('only hides confirmed idle pairs, preserves the period and can reveal every port', async () => {
  const restore = stubDialog();
  const fetcher = vi.fn(async (url: string, _opts: RequestInit) => ({
    ok: true, json: async () => url.endsWith('/idle-interfaces')
      ? { idle: [['rx0','tx0'],['rx2','tx2']] } : { points: [[10,42],[20,63]], count: 2 },
  }));
  vi.stubGlobal('fetch',fetcher);
  try {
    const interfaces = [0,1,2].map(i => ({
      label: 'LAN ' + i, netIn: { key: 'rx' + i, units: 'bps', value: 0 },
      netOut: { key: 'tx' + i, units: 'bps', value: i === 2 ? 1 : 0 },
    }));
    const result = render(<Usage device="rack" hostId="71" lang="zh" metrics={{ interfaces, netIn: 0, netOut: 0,
      netInUnits: 'bps', netOutUnits: 'bps', sources: { netIn: { key: 'rx0', mode: 'raw' }, netOut: { key: 'tx0', mode: 'raw' } } }} />, { wrapper: LanguageProvider });
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /接收/ }));
    await screen.findByText('顯示零流量 · 1');
    expect(screen.queryByRole('button',{ name:/LAN 0/ })).toBeNull();
    expect(screen.getByRole('button',{ name:/LAN 1/ })).toHaveAttribute('aria-pressed','true');
    expect(screen.getByRole('button',{ name:/LAN 2/ })).toBeVisible();
    fireEvent.click(screen.getByText('7d'));
    fireEvent.click(screen.getByText('顯示零流量 · 1'));
    fireEvent.click(screen.getByRole('button',{name:/LAN 0/}));
    await screen.findByRole('slider');
    expect(JSON.parse(String(fetcher.mock.calls.at(-1)?.[1].body))).toMatchObject({ hours:168, key:'tx0' });
    fireEvent.click(screen.getByText('隱藏零流量 · 1'));
    expect(screen.queryByRole('button',{ name:/LAN 0/ })).toBeNull();
    result.unmount();
  } finally { restore(); vi.unstubAllGlobals(); }
});

test('idle checks have a deadline, stop while hidden and expire a stale session on return', async () => {
  const restore = stubDialog();
  vi.useFakeTimers();
  let hidden = false;
  const visibility = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  const idle = vi.fn().mockImplementationOnce(({signal}: RequestInit) => new Promise((_, reject) =>
    signal!.addEventListener('abort', () => reject(signal!.reason))))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  vi.stubGlobal('fetch', (url: string, options: RequestInit) => url.endsWith('/idle-interfaces')
    ? idle(options) : Promise.resolve(Response.json({ points: [], count: 0 })));
  try {
    const interfaces = [0,1].map(i => ({
      label: 'LAN ' + i, netIn: { key: 'rx' + i, units: 'bps', value: 0 },
      netOut: { key: 'tx' + i, units: 'bps', value: 0 },
    }));
    const result = render(<Usage device="rack" hostId="71" lang="zh" metrics={{ interfaces, netIn: 0, netOut: 0,
      netInUnits: 'bps', netOutUnits: 'bps', sources: { netIn: { key: 'rx0', mode: 'raw' }, netOut: { key: 'tx0', mode: 'raw' } } }} />, {wrapper: LanguageProvider});
    fireEvent.click(screen.getByRole('button', { name: /接收/ }));
    expect(idle).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(15000));
    expect(screen.getByText(/無法確認近 24h/)).toBeVisible();
    hidden = true;
    fireEvent(document, new Event('visibilitychange'));
    await act(() => vi.advanceTimersByTimeAsync(360000));
    expect(idle).toHaveBeenCalledTimes(1);
    hidden = false;
    fireEvent(document, new Event('visibilitychange'));
    await act(() => vi.advanceTimersByTimeAsync(180000));
    expect(idle).toHaveBeenCalledTimes(2);
    expect(session.expireSession).toHaveBeenCalledOnce();
    result.unmount();
  } finally {
    visibility.mockRestore();
    vi.useRealTimers();
    restore();
    vi.unstubAllGlobals();
  }
});
