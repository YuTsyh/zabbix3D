import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import DashboardToolbar from './DashboardToolbar';

test('viewer search supports keyboard selection, Escape, and floor devices', () => {
  const select = vi.fn();
  const change = vi.fn();
  render(<DashboardToolbar
    t={key => key} language="en" rooms={[]} selectedRoomId="" onSelectRoom={vi.fn()}
    showDeviceLabels onToggleLabels={vi.fn()} canSync={false} syncComplete={false}
    syncingZabbix={false} onSyncZabbix={vi.fn()} searchQuery="server" onSearchChange={change}
    filteredDevices={[
      { id: 'a', name: 'Server A', rackName: 'Rack A', uPosition: 2 },
      { id: 'b', name: 'Server B', rackName: 'Floor', uPosition: null },
    ]}
    onSelectDeviceFromList={select} getStatusColor={() => 'white'}
    overview={{ ok: 2, warning: 0, critical: 0, unknown: 0 }}
  />);
  expect(screen.queryByText('syncZabbix')).toBeNull();
  const input = screen.getByRole('combobox', { name: 'searchPlaceholder' });
  fireEvent.focus(input);
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  const selected = screen.getByRole('option', { selected: true, name: /Server B/ });
  expect(input).toHaveAttribute('aria-activedescendant', selected.id);
  expect(selected).not.toHaveTextContent('null');
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(select).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }));
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(change).toHaveBeenLastCalledWith('');
  fireEvent.blur(input);
  expect(input).toHaveAttribute('aria-expanded', 'false');
});
