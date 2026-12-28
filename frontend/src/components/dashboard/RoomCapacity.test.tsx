import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { RackData } from '../Rack3D';
import { occupiedPorts } from '../../lib/devicePorts';
import { capacity } from './capacity';
import RoomCapacity from './RoomCapacity';

const device = (id: string, uPosition: number | null, heightU = 2, networkPorts = 4) => ({
  id, name: id, uPosition, zabbixHostId: null, zabbixHostName: null,
  assetModel: { name: 'Server', type: 'SERVER', heightU, networkPorts, glbPath: null },
});
const rack: RackData = {
  id: 'a', name: 'Alpha', heightU: 10, x: 1, y: 1, width: .6, depth: 1, rotation: 0,
  devices: [device('one', 2), device('two', 7)],
};
const room = { id: 'room', name: 'Lab', width: 8, depth: 8, racks: [
  rack, { ...rack, id: 'b', name: 'Beta', devices: [device('three', 1)] },
] };
const ports = occupiedPorts([
  { sourceDeviceId: 'one', sourcePort: 'Port 1', targetDeviceId: 'two', targetPort: 'Port 1' },
  { sourceDeviceId: 'one', sourcePort: 'Port 1', targetDeviceId: 'three', targetPort: 'Port 2' },
  { sourceDeviceId: 'one', sourcePort: 'Power Input 1', targetDeviceId: 'bank', targetPort: 'Outlet 3' },
]);

afterEach(cleanup);

test('capacity counts distinct cable ends and only contiguous units', () => {
  expect(capacity(rack, ports)).toMatchObject({ free: 6, largest: 3, start: 4, connected: 2, network: 8 });
  expect(capacity({ ...rack, devices: [] }, ports)).toMatchObject({ free: 10, largest: 10, start: 1, network: 0 });
  expect(capacity({ ...rack, devices: [device('full', 1, 10)] }, ports)).toMatchObject({ free: 0, largest: 0, gaps: [] });
});

test('invalid or overlapping placements cannot yield a fit, and incomplete ports are not free', () => {
  for (const invalid of [device('x', null), device('x', 0), device('x', 9, 3), device('x', 1, 0), device('x', 3)]) {
    expect(capacity({ ...rack, devices: [...rack.devices, invalid] }, ports)).toMatchObject({
      free: null, largest: null, gaps: [],
    });
  }
  expect(capacity(rack, undefined).connected).toBeNull();
  expect(capacity(rack, new Map([['one', new Set(['Port 8'])]])).connected).toBeNull();
  expect(capacity({ ...rack, devices: [device('x', 1, 2, -1)] }, ports).network).toBeNull();
});

test('a request must fit one rack and never combines two gaps or different racks', () => {
  const onRack = vi.fn();
  const view = render(<RoomCapacity lang="en" room={room} ports={ports} onRack={onRack}/>);
  const toggle = screen.getByRole('button', { name: /Room capacity/ });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(toggle);
  expect(screen.getByText('14U')).toBeVisible();
  expect(screen.getByRole('button', { name: /Alpha/ })).toHaveTextContent('U4–6');
  const size = screen.getByLabelText('Required U');
  const net = screen.getByLabelText('Free ports needed');
  fireEvent.change(size, { target: { value: '4' } });
  expect(screen.queryByRole('button', { name: /Alpha/ })).toBeNull();
  fireEvent.change(net, { target: { value: '4' } });
  expect(screen.queryByRole('button', { name: /Beta/ })).toBeNull();
  fireEvent.change(net, { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: /Beta/ }));
  expect(onRack).toHaveBeenCalledWith('b', { units: '4', network: '3' });
  view.rerender(<RoomCapacity lang="en" room={room} onRack={onRack}/>);
  expect(screen.getByText(/Cabling unavailable/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Beta/ })).toBeNull();
  fireEvent.change(net, { target: { value: '0' } });
  expect(screen.getByRole('button', { name: /Beta/ })).toBeVisible();
  fireEvent.change(size, { target: { value: '1.5' } });
  expect(screen.queryByRole('button', { name: /Beta/ })).toBeNull();
  view.rerender(<RoomCapacity lang="zh" room={{ ...room, id: 'other', racks: [rack] }} ports={ports} onRack={onRack}/>);
  expect(screen.getByRole('button', { name: /機房容量/ })).toHaveAttribute('aria-expanded', 'false');
});
