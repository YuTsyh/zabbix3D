import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../context/LanguageContext';
import { RackSlots } from './RackSlots';

it('provides focusable empty units, skipping every unit occupied by a multi-unit device', () => {
  const update = vi.fn();
  const server = { id: 'device', uPosition: 2, name: 'Compute', assetModel: { name: 'Server', heightU: 2 } };
  render(<LanguageProvider>
    <RackSlots allRacks={[{ id: 'rack', heightU: 4, devices: [server] }]} selectedRackId="rack"
      draggedDeviceId={null} draggedOverUSlot={null} setDraggedDeviceId={vi.fn()} setDraggedOverUSlot={vi.fn()}
      setDeviceForm={update} onFocusDevice={vi.fn()} onDeleteDevice={vi.fn()} onDragMoveDevice={vi.fn()} />
  </LanguageProvider>);
  expect(screen.getAllByRole('button', { name: /空槽|Available/ })).toHaveLength(2);
  const button = screen.getByRole('button', { name: /U4/ });
  expect(button).toHaveAttribute('type', 'button');
  fireEvent.click(button);
  expect(update.mock.calls[0][0]({ name: 'New' })).toEqual({ rackId: 'rack', uPosition: '4', name: 'New' });
});
