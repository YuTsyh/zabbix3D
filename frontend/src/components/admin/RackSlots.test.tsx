import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../context/LanguageContext';
import { RackSlots } from './RackSlots';

it('provides focusable empty units, skipping every unit occupied by a multi-unit device', () => {
  const update = vi.fn();
  const server = { id: 'device', uPosition: 2, name: 'Compute', assetModel: { name: 'Server', heightU: 2 } };
  render(<LanguageProvider>
    <RackSlots allRacks={[{ id: 'rack', heightU: 4, devices: [server] }]} selectedRackId="rack"
      setDeviceForm={update} onFocusDevice={vi.fn()} onDeleteDevice={vi.fn()} onDragMoveDevice={vi.fn()} />
  </LanguageProvider>);
  expect(screen.getAllByRole('button', { name: /空槽|Available/ })).toHaveLength(2);
  const button = screen.getByRole('button', { name: /U4/ });
  expect(button).toHaveAttribute('type', 'button');
  fireEvent.click(button);
  expect(update.mock.calls[0][0]({ name: 'New' })).toEqual({ rackId: 'rack', uPosition: '4', name: 'New' });
});

function dragFixture(units = 2) {
  const move = vi.fn().mockResolvedValue(undefined);
  const devices = [
    { id: 'device', uPosition: 2, name: 'Compute', assetModel: { name: 'Server', heightU: units } },
    { id: 'other', uPosition: 7, name: 'Router', assetModel: { name: 'Network', heightU: 1 } }
  ];
  const { container } = render(<LanguageProvider>
    <RackSlots allRacks={[{ id: 'rack', heightU: 8, devices }]} selectedRackId="rack"
      setDeviceForm={vi.fn()} onFocusDevice={vi.fn()} onDeleteDevice={vi.fn()} onDragMoveDevice={move} />
  </LanguageProvider>);
  const card = container.querySelector<HTMLElement>('[data-rack-u="2"]')!;
  const stack = card.parentElement!;
  stack.style.rowGap = '3px';
  vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({ height: 47 * units - 3 } as DOMRect);
  const dataTransfer = { setData: vi.fn() };
  const drag = (type: string, y: number, element = card) => {
    const event = new MouseEvent(type, { clientY: y, bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    fireEvent(element, event);
  };
  return { card, stack, move, drag, preview: () => container.querySelector('[data-target-u]') };
}

it('moves a 2U device up one step when the drop is on its own upper half', () => {
  const { card, move, drag, preview } = dragFixture();
  expect(card.style.gridRow).toBe('6 / span 2');
  drag('dragstart', 180);
  drag('dragover', 133);
  expect(preview()).toHaveTextContent('U3–U4');
  expect(preview()).toHaveAttribute('data-shifts', 'false');
  expect((preview() as HTMLElement).style.gridRow).toBe('5 / span 2');
  drag('drop', 133);
  expect(move).toHaveBeenCalledExactlyOnceWith('device', 3);
  expect(preview()).toBeNull();
});

it('preserves the grab point through scrolling and handles drops in row gaps', () => {
  const { stack, move, drag, preview } = dragFixture(4);
  stack.scrollTop = 94;
  drag('dragstart', 250);
  stack.scrollTop = 47;
  drag('dragover', 250, stack);
  expect(preview()).toHaveTextContent('U3–U6');
  drag('drop', 250, stack);
  expect(move).toHaveBeenCalledExactlyOnceWith('device', 3);
});

it('keeps the entire range inside the rack, warns about other devices and ignores cancelled or unchanged drops', () => {
  const { move, drag, preview } = dragFixture();
  drag('dragstart', 360);
  drag('dragover', 40);
  expect(preview()).toHaveTextContent('U7–U8');
  expect(preview()).toHaveAttribute('data-shifts', 'true');
  drag('dragend', 40);
  expect(preview()).toBeNull();
  drag('dragstart', 250);
  drag('drop', 253);
  expect(move).not.toHaveBeenCalled();
  drag('dragstart', 250);
  drag('drop', 600);
  expect(move).toHaveBeenCalledExactlyOnceWith('device', 1);
});
