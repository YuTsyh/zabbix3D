import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OrderDialog } from './OrderDialog';
import { LanguageProvider, useLanguage } from '../context/LanguageContext';

it('keeps the modal open until dismissal finishes, ignores repeated Escape and respects busy state', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const close = vi.fn();
  const renderPanel = (busy: boolean) =>
    <OrderDialog title="Panel" busy={busy} close={close}><input type="search" /></OrderDialog>;
  const { rerender } = render(renderPanel(true), { wrapper: LanguageProvider });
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


it('names the close control by its action in both languages and advertises Escape separately', () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  localStorage.setItem('app_language', 'zh');
  const close = vi.fn();
  function Fixture() {
    const { setLanguage } = useLanguage();
    return <OrderDialog title="Panel" close={close}
      tools={<button type="button" onClick={() => setLanguage('en')}>English</button>}>Content</OrderDialog>;
  }
  try {
    render(<Fixture />, { wrapper: LanguageProvider });
    expect(screen.getByRole('button', { name: '關閉' })).toHaveAttribute('aria-keyshortcuts', 'Escape');
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(close).toHaveBeenCalledOnce();
  } finally { localStorage.removeItem('app_language'); }
});
