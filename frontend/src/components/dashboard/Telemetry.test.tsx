import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { AlarmList, Usage } from './Telemetry';
import DeviceVMList from './DeviceVMList';

test('keeps info separate, limits initial alerts and links a specific VM', () => {
  const onOpen = vi.fn();
  const problems = [5, 3, 2, 1, 0].map(severity => ({
    severity, clock: 1, name: 'event-' + severity, _hostId: 'vm' + severity,
  }));
  render(<AlarmList problems={problems} zh vms={new Set(['vm5'])} onOpen={onOpen} />);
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
  render(<Usage zh metrics={{ cpu: 500, memory: 0, netIn: 7200000, netInUnits: 'bps', netOut: 30 }} />);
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
  const proto = HTMLDialogElement.prototype;
  const original = Object.getOwnPropertyDescriptors(proto);
  Object.defineProperties(proto, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
  try {
    const result = render(<DeviceVMList device="device" virtualMachines={[{
      hostId: '42', hostName: 'guest', status: 'OK', metrics: {
        netIn: 125000, netInUnits: 'Bps', memory: 50, sources: {
          netIn: { key: 'rx', mode: 'raw', units: 'Bps', total: 1e9, capacityUnit: 'bps' },
          memory: { key: 'free', mode: 'inverse', total: 8 * 2 ** 30, capacityUnit: 'B' },
        },
      },
    }]} language="zh" expandedVMs={{}} setExpandedVMs={vi.fn()} getStatusColor={() => ''} />);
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
    for (const method of ['showModal', 'close'] as const) {
      if (original[method]) Object.defineProperty(proto, method, original[method]);
      else Reflect.deleteProperty(proto, method);
    }
    vi.unstubAllGlobals();
  }
});
