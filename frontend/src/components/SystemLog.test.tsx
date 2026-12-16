import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import SystemLog from './SystemLog';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('loads events only when opened, filters by category and closes with the same shortcut', async () => {
  // jsdom does not implement the native dialog methods.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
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
