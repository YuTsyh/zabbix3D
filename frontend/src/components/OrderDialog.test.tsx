import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OrderDialog } from './OrderDialog';

it('keeps the modal open until dismissal finishes, ignores repeated Escape and respects busy state', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const close = vi.fn();
  const renderPanel = (busy: boolean) =>
    <OrderDialog title="Panel" busy={busy} close={close}><input type="search" /></OrderDialog>;
  const { rerender } = render(renderPanel(true));
  const dialog = screen.getByRole('dialog');
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  const animations = vi.fn(() => [{ finished }]);
  Object.defineProperty(dialog, 'getAnimations', { value: animations });
  const cancel = () => fireEvent(dialog, new Event('cancel', { cancelable: true }));
  cancel();
  expect(animations).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  rerender(renderPanel(false));
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
  cancel();
  expect(close).not.toHaveBeenCalled();
  expect(animations).toHaveBeenCalledTimes(1);
  finish();
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
});
